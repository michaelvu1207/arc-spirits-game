/**
 * Guardian abilities: what a player's mat (guardian) does in the one official game.
 *
 * Michael, 7 December 2026:
 *  - "all players should start off with 1 basic attack dice"
 *  - Embers: "on the location reveal, you could discard a rune to gain 2 damage for this turn,
 *    up to 4 times."
 *  - "myrtle's ability should be to start with 8 barriers instead of 4."
 *  - "petra should always deal 1 more damage."
 *  - "nox should start the game as Corrupted, but ignore player status VP conditions. instead,
 *    they gain 4 VP when they corrupt players."
 * A guardian that is not named here has no ability yet.
 */
import { nextId } from './rng';
import { STATUS_LADDER } from './types';
import type { PendingDecision, PrivatePlayerState, PublicGameState, SeatColor } from './types';

/** Basic attack dice every player starts the game with. */
export const STARTING_BASIC_DICE = 1;

export const EMBERS = 'Embers';
/** Damage Embers deals more this round for each rune discarded at the reveal. */
export const EMBERS_DAMAGE_PER_RUNE = 2;
/** Runes Embers may discard at one reveal. */
export const EMBERS_MAX_RUNES = 4;
export const EMBERS_KIND = 'embersBurn';

export const MYRTLE = 'Myrtle';
/** Myrtle's Barrier and Max Barrier at the start of the game (4 for everyone else). */
export const MYRTLE_START_BARRIER = 8;

export const PETRA = 'Petra';
/** Damage Petra deals more in every combat. */
export const PETRA_DAMAGE = 1;

export const NOX = 'Nox';
/** Nox's status at the start of the game: Corrupt. */
export const NOX_START_STATUS = 2;
/** VP Nox gains for each player corrupted in an attack Nox made. Nox gets no other VP for an attack. */
export const NOX_CORRUPT_VP = 4;

type Guarded = Pick<PrivatePlayerState, 'selectedGuardian'>;
export const isGuardian = (player: Guarded | null | undefined, name: string): boolean =>
	player?.selectedGuardian === name;

/** The start of the game: the Basic attack dice of every player, Myrtle's Barrier, Nox's status. */
export function applyGuardianStart(_state: PublicGameState, player: PrivatePlayerState): void {
	// The id is fixed (not drawn from the game's random numbers), so the dice change nothing else in the game's order of draws.
	for (let i = 0; i < STARTING_BASIC_DICE; i += 1)
		player.attackDice.push({ instanceId: `die-start-${player.playerColor}-${i + 1}`, tier: 'basic' });
	if (isGuardian(player, MYRTLE)) {
		player.maxBarrier = MYRTLE_START_BARRIER;
		player.barrier = MYRTLE_START_BARRIER;
	}
	if (isGuardian(player, NOX)) {
		player.statusLevel = NOX_START_STATUS;
		player.statusToken = STATUS_LADDER[NOX_START_STATUS];
	}
}

/** The runes a player holds (no relics, no class runes, no augments). */
function heldRunes(player: PrivatePlayerState) {
	return (player.mats ?? []).filter(
		(r) =>
			r.hasRune &&
			!r.classId &&
			r.type !== 'relic' &&
			r.type !== 'augment' &&
			(r.type === 'rune' || (!r.type && !!r.originId))
	);
}

export const embersCard = (player: PrivatePlayerState | null | undefined): PendingDecision | undefined =>
	(player?.pendingDecisions ?? []).find((d) => d.kind === EMBERS_KIND);

/** Take the Embers card away unanswered (the player did something else first: no rune discarded). */
export function lapseEmbersCard(player: PrivatePlayerState | null | undefined): void {
	if (!player || !embersCard(player)) return;
	player.pendingDecisions = player.pendingDecisions.filter((d) => d.kind !== EMBERS_KIND);
}

/**
 * The reveal: Embers may discard up to 4 runes, each for 2 more damage this round. One card lists
 * every different set of the runes held (1 to 4 of them) and "No". It is answered before anything
 * else the player does after the reveal; it ends unanswered at the Benefits step.
 */
export function offerEmbersBurn(state: PublicGameState, seat: SeatColor): void {
	const player = state.players[seat];
	if (!player || !isGuardian(player, EMBERS)) return;
	player.embersDamageThisRound = 0;
	lapseEmbersCard(player);
	const runes = heldRunes(player);
	if (runes.length === 0) return;
	// Distinct multisets of the held runes, by rune id, smallest first.
	const names = new Map<string, string>();
	const have = new Map<string, number>();
	for (const r of runes) {
		const id = String(r.id);
		names.set(id, r.name ?? 'Rune');
		have.set(id, (have.get(id) ?? 0) + 1);
	}
	const ids = [...have.keys()].sort((a, b) => (names.get(a)! < names.get(b)! ? -1 : 1));
	const sets: string[][] = [];
	const walk = (i: number, picked: string[]) => {
		if (i === ids.length) {
			if (picked.length > 0 && picked.length <= EMBERS_MAX_RUNES) sets.push(picked);
			return;
		}
		for (let n = 0; n <= have.get(ids[i])! && picked.length + n <= EMBERS_MAX_RUNES; n += 1)
			walk(i + 1, [...picked, ...Array(n).fill(ids[i])]);
	};
	walk(0, []);
	sets.sort((a, b) => a.length - b.length);
	const label = (set: string[]) => {
		const parts = ids
			.map((id) => [names.get(id)!, set.filter((x) => x === id).length] as const)
			.filter(([, n]) => n > 0)
			.map(([name, n]) => (n === 1 ? `1 ${name}` : `${n} ${name}s`));
		return `Discard ${parts.join(' and ')}: deal ${set.length * EMBERS_DAMAGE_PER_RUNE} more damage this round`;
	};
	player.pendingDecisions.push({
		id: nextId(state.rng, 'dec'),
		source: 'class',
		kind: EMBERS_KIND,
		sourceLabel: 'Guardian: Embers',
		prompt: `Embers, at the reveal: you may discard up to ${EMBERS_MAX_RUNES} runes. For each, deal ${EMBERS_DAMAGE_PER_RUNE} more damage in every combat this round. Choose now: any other action this round skips this.`,
		options: [...sets.map((set) => ({ id: `burn:${set.join(',')}`, label: label(set) })), { id: 'no', label: 'No: keep my runes' }],
		expiresAt: 'benefits',
		expiryOptionId: 'no'
	});
}

/** Answer of the Embers card: discard the chosen runes and set the round's extra damage. */
export function resolveEmbersBurn(player: PrivatePlayerState, optionId: string, log: string[]): void {
	if (!optionId.startsWith('burn:')) return;
	const want = optionId.slice(5).split(',').filter(Boolean).slice(0, EMBERS_MAX_RUNES);
	const gone: string[] = [];
	for (const id of want) {
		const slot = heldRunes(player).find((r) => String(r.id) === id);
		if (!slot) continue;
		slot.hasRune = false;
		gone.push(slot.name ?? 'Rune');
	}
	if (gone.length === 0) return;
	player.embersDamageThisRound = (player.embersDamageThisRound ?? 0) + gone.length * EMBERS_DAMAGE_PER_RUNE;
	log.push(
		`Embers: discarded ${gone.join(', ')} — deal ${gone.length * EMBERS_DAMAGE_PER_RUNE} more damage in every combat this round.`
	);
}

/** The guardian's flat damage in a combat (added with the class effects of the combat). */
export function applyGuardianCombat(player: PrivatePlayerState, log: string[]): void {
	if (isGuardian(player, PETRA)) {
		player.combatDamageBonus += PETRA_DAMAGE;
		log.push(`Petra: deal ${PETRA_DAMAGE} more damage.`);
	}
	const burn = isGuardian(player, EMBERS) ? (player.embersDamageThisRound ?? 0) : 0;
	if (burn > 0) {
		player.combatDamageBonus += burn;
		log.push(`Embers: deal ${burn} more damage (runes discarded at the reveal).`);
	}
}
