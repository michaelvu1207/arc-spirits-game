import { LOG_CORRUPTED_BEFORE_ATTACK } from '$lib/play/combat';
import type { CombatState, SeatColor } from '$lib/play/types';

/** Encounters resolve before location fights. Always show the latest result for
 * this seat, including when someone else fought again after us. */
export function latestSeatCombat(
	combats: CombatState[],
	seat: SeatColor | null
): CombatState | null {
	if (!seat) return null;
	for (let i = combats.length - 1; i >= 0; i--) {
		if (combats[i].sides.some((side) => side.seat === seat)) return combats[i];
	}
	return null;
}

/** Pre-monster-die records sometimes stored 0 even on a successful roll.
 * A reroll by itself says nothing about initiative. */
function legacyOrder(combat: CombatState) {
	const side = combat.sides[0];
	if (combat.log.includes(LOG_CORRUPTED_BEFORE_ATTACK)) return 'monster';
	if (side.attackedFirst || side.initiative > 1) return 'player';
	if (
		side.initiative === 1 ||
		combat.log.some(
			(line) =>
				/you attack at the same time|lets you attack at the same time|(?:gain the initiative|have 1 initiative) through an ability/i.test(
					line
				) ||
				/^You (?:re)?roll (?:the|another) initiative die: .*— (?:gains the initiative|hit, 1 initiative|shows \w+, 1 initiative)/.test(
					line
				)
		)
	)
		return 'tie';
	return combat.log.some((line) => /initiative die:|it attacks first/.test(line))
		? 'monster'
		: null;
}

/** Summarize the resolved hit immediately, independently of the typewriter log. */
export function monsterReport(combat: CombatState | null) {
	if (combat?.kind !== 'monster' || !combat.monster || !combat.sides[0]) return null;
	const side = combat.sides[0];
	const hit = combat.monsterOutcome;
	const mine = side.initiative;
	const theirs = side.opponentInitiative;
	const order =
		theirs == null
			? legacyOrder(combat)
			: mine > theirs
				? 'player'
				: mine === theirs
					? 'tie'
					: 'monster';
	const orderText =
		order === 'player'
			? 'You attacked first'
			: order === 'tie'
				? 'Both attacked at the same time'
				: order === 'monster'
					? 'Monster attacked first'
					: '';
	const initiative = theirs == null ? orderText : `Initiative ${mine}–${theirs} · ${orderText}`;
	const before = hit?.barrierBefore;
	const after = combat.monster.hp;
	const barrier = before == null ? `${after}/${combat.monster.maxHp}` : `${before} → ${after}`;
	const attacked = hit
		? side.rolled
		: !combat.log.includes(LOG_CORRUPTED_BEFORE_ATTACK) && side.rolled;
	const killedFirst =
		order === 'player' &&
		combat.killed &&
		(hit
			? side.damageDealt >= hit.barrierBefore
			: combat.log.some((line) => / is defeated before it attacks\.$/.test(line)));
	const verdict = killedFirst
		? 'Defeated before it could attack!'
		: combat.killed
			? 'Defeated!'
			: 'Still standing';
	// Only in old stored games: a Power defeated the monster without any dice (Navigation Powers
	// were removed, 28 December 2026).
	if (!hit && !attacked && combat.killed && !order) {
		return { verdict, initiative, barrier, damage: 'Defeated without combat', detail: '' };
	}
	const notes: string[] = [];
	if (!attacked) notes.push('Corrupted before you could strike');
	else if (hit?.reduction) {
		notes.push(
			`${side.damageDealt + hit.reduction} attack − ${hit.reduction} (${hit.statusBefore})`
		);
	} else if (hit && side.damageDealt === 0) {
		notes.push(
			hit.attackDice === 0
				? 'No attack dice or bonus'
				: hit.attackDice === 1
					? 'Attack die rolled 0'
					: 'Attack dice rolled 0'
		);
	}
	if (hit) {
		if (hit.deflected) notes.push(`${hit.deflected} deflected`);
		const overkill = side.damageDealt + hit.deflected - hit.barrierLost;
		if (overkill > 0) notes.push(`${overkill} overkill`);
		const restored = after - (hit.barrierBefore - hit.barrierLost);
		if (restored > 0) notes.push(`Monster restored ${restored} Barrier`);
	}
	return {
		verdict,
		initiative,
		barrier,
		damage: attacked ? `${side.damageDealt} attack damage` : 'No attack',
		detail: notes.join(' · ')
	};
}
