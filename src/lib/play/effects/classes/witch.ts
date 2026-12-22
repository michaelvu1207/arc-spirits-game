import { nextId } from '../../rng';
import type { MonsterState, SeatColor } from '../../types';
import { runAction } from '../actions';
import type { EffectContext } from '../context';
import type { ClassAbility, ClassDecisions } from './types';

// Witch (Night Witch) — "When you Cultivate, you may restore up to 2 Barrier of another player's
// monster. If you do, restore up to 2 Barrier." (2 since 2026-12-15; 4 before.) (Michael, 2026-11-29: "for the character Night Witch,
// when you cultivate, you may restore 4 barriers for another player's monster and restore 4
// barriers for yourself", and "you have to restore another monster's barrier in order to restore
// your barriers".)
//  - Another player's monster: a monster card in another player's hand. Only a card that has lost
//    Barrier can be restored, so with no such card the Witch gives nothing and no card is made.
//  - The monster gets up to 2 (never above its printed Barrier). The owner then restores up to 2.
//  - The card is made when the owner Cultivates and ends unanswered when the Benefits step starts.
// The text of 2026-11-28 (follow the player with the most VP at Navigation Reveal) is gone.

export const WITCH_RESTORE_KIND = 'witchRestore';
export const WITCH_RESTORE = 2;

/** Monster cards of the other players that have lost Barrier. */
export function witchMonsterTargets(
	ctx: Pick<EffectContext, 'state' | 'seat'>
): { seat: SeatColor; index: number; monster: MonsterState }[] {
	const out: { seat: SeatColor; index: number; monster: MonsterState }[] = [];
	for (const seat of ctx.state.activeSeats) {
		if (seat === ctx.seat) continue;
		(ctx.state.players[seat]?.monsterHand ?? []).forEach((monster, index) => {
			if (monster.hp < monster.maxHp) out.push({ seat, index, monster });
		});
	}
	return out;
}

export const ability: ClassAbility[] = [
	{
		on: 'onCultivate',
		run(ctx) {
			const { player, state } = ctx;
			const targets = witchMonsterTargets(ctx);
			if (targets.length === 0) {
				ctx.log.push('Night Witch: no other player has a monster that lost Barrier — nothing to restore.');
				return;
			}
			if ((player.pendingDecisions ?? []).some((d) => d.kind === WITCH_RESTORE_KIND)) return;
			player.pendingDecisions = player.pendingDecisions ?? [];
			player.pendingDecisions.push({
				id: nextId(state.rng, 'dec'),
				source: 'class',
				kind: WITCH_RESTORE_KIND,
				sourceLabel: 'Night Witch',
				prompt: `Night Witch: you Cultivated. You may restore up to ${WITCH_RESTORE} Barrier of another player's monster. If you do, restore up to ${WITCH_RESTORE} Barrier.`,
				options: [
					{ id: 'skip', label: 'Restore nothing' },
					...targets.map(({ seat, index, monster }) => {
						const after = Math.min(monster.maxHp, monster.hp + WITCH_RESTORE);
						return {
							id: `restore|${seat}|${index}`,
							label: `${seat}'s ${monster.name}: Barrier ${monster.hp} → ${after} of ${monster.maxHp}. You restore up to ${WITCH_RESTORE} Barrier.`
						};
					})
				],
				expiresAt: 'benefits'
			});
			ctx.log.push("Decision: restore Barrier of another player's monster.");
		}
	}
];

export const decisions: ClassDecisions = {
	[WITCH_RESTORE_KIND](ctx, optionId) {
		const [what, seat, index] = optionId.split('|') as [string, SeatColor, string];
		if (what !== 'restore' || seat === ctx.seat) return;
		const target = ctx.state.players[seat];
		const monster = target?.monsterHand?.[Number(index)];
		if (!target || !monster) return;
		const restored = Math.min(WITCH_RESTORE, monster.maxHp - monster.hp);
		// The owner restores Barrier only when the monster did.
		if (restored <= 0) {
			ctx.log.push(`Night Witch: ${seat}'s ${monster.name} has all its Barrier — nothing is restored.`);
			return;
		}
		monster.hp += restored;
		ctx.log.push(`Night Witch: restored ${restored} Barrier of ${seat}'s ${monster.name} (${monster.hp} of ${monster.maxHp}).`);
		target.lastAction = {
			key: 'class:Witch',
			label: 'Night Witch',
			log: [`${ctx.seat}'s Night Witch restored ${restored} Barrier of your ${monster.name} (${monster.hp} of ${monster.maxHp}).`]
		};
		runAction(ctx, { kind: 'restoreBarrier', amount: WITCH_RESTORE });
	}
};
