/**
 * Guardian abilities: what a player's mat (guardian) does in the one official game.
 *
 * Michael, 7 December 2026:
 *  - "all players should start off with 1 basic attack dice"
 *  - Embers: "on the location reveal, you could discard a rune to gain 2 damage for this turn,
 *    up to 4 times."
 *  - "myrtle's ability should be to start with 8 barriers instead of 4."
 *  - Petra: "petra should be able to remove augments from spirits, and hold up to 4 in your
 *    reserve." / "at the [end of the] game, each augment in reserve is worth 1 point". This
 *    replaced "petra should always deal 1 more damage" the same day (his answer: replace).
 *  - "nox should start the game as Corrupted, but ignore player status VP conditions. instead,
 *    they gain 4 VP when they corrupt players."
 *  - "Nox should start with 2 max barriers instead of 4"
 *  - "for illumina, if you have an even number of moon and sun spirits, gain 1 damage each."
 *  - "Taron's ability should be that If you are alone with a single Evil player, you may initiative
 *    combat on them. If you corrupt them, gain 3 points."
 * A guardian that is not named here has no ability yet.
 */
import { nextId } from './rng';
import { pvpAllowedAt } from './rules';
import { isEvilAlignment, STATUS_LADDER } from './types';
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
/** Spirit Augments Petra may keep off her spirits from round to round (her reserve). */
export const PETRA_RESERVE = 4;
/** VP at the end of the game for each Spirit Augment in Petra's reserve. */
export const PETRA_RESERVE_VP = 1;
export const PETRA_KIND = 'petraTakeAugment';

export const ILLUMINA = 'Illumina';
/** Damage Illumina deals more for each of her Sun and Moon spirits, while she has as many Sun as Moon spirits. */
export const ILLUMINA_DAMAGE_PER_SPIRIT = 1;
/** Illumina's [Sun, Moon] spirits: every spirit on her board, awake or face-down (as origins are counted). */
export function illuminaSpirits(player: Pick<PrivatePlayerState, 'spirits'>): [number, number] {
	const of = (origin: string) => (player.spirits ?? []).filter((s) => ((s.origins?.[origin] ?? 0) as number) > 0).length;
	return [of('Sun'), of('Moon')];
}
/** Illumina's extra damage now: 1 for each Sun and Moon spirit while she has an equal number of each
 *  (Michael, 7 December 2026: "i mean an equal amount of sun and moon spirits"), and at least one of each; else 0. */
export function illuminaDamage(player: Pick<PrivatePlayerState, 'spirits' | 'selectedGuardian'>): number {
	if (!isGuardian(player, ILLUMINA)) return 0;
	const [sun, moon] = illuminaSpirits(player);
	return sun > 0 && sun === moon ? (sun + moon) * ILLUMINA_DAMAGE_PER_SPIRIT : 0;
}

export const TARON = 'Taron';
/** VP Taron gains when the Evil player he started a combat with is corrupted in it. */
export const TARON_CORRUPT_VP = 3;
/**
 * The Evil player Taron may start a combat with: the only other player at Taron's location, and
 * Evil (Taron's own status does not matter). Null when there is none.
 */
export function taronDuelTarget(state: PublicGameState, seat: SeatColor): SeatColor | null {
	const me = state.players[seat];
	if (!me || !isGuardian(me, TARON)) return null;
	const dest = me.navigationDestination;
	if (!pvpAllowedAt(dest)) return null;
	const others = state.activeSeats.filter((s) => s !== seat && state.players[s]?.navigationDestination === dest);
	if (others.length !== 1) return null;
	return isEvilAlignment(state.players[others[0]]?.statusLevel ?? 0) ? others[0] : null;
}

export const NOX = 'Nox';
/** Nox's status at the start of the game: Corrupt. */
export const NOX_START_STATUS = 2;
/** Nox's Barrier and Max Barrier at the start of the game (4 for everyone else). */
export const NOX_START_BARRIER = 2;
/** VP Nox gains for each player corrupted in an attack Nox made. Nox gets no other VP for an attack. */
export const NOX_CORRUPT_VP = 4;

/** Guardians that cannot be chosen for now (Michael, 7 December 2026: "Disable pixia, pip, and
 *  exclipse"): they have no ability yet. Their art and data stay. */
// Pip is back in the game without an ability (Michael, 2026-12-07: "also add in pip guardian but just give no
// ability", "just so i ahve a baseline"): the guardian the six with abilities are measured against.
export const DISABLED_GUARDIANS: ReadonlySet<string> = new Set(['Pixia', 'Eclipse']);
/** The guardians a player may choose, in the given order. */
export const playableGuardians = (names: readonly string[]): string[] => names.filter((name) => !DISABLED_GUARDIANS.has(name));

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
		player.maxBarrier = NOX_START_BARRIER;
		player.barrier = NOX_START_BARRIER;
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
	const light = illuminaDamage(player);
	if (light > 0) {
		player.combatDamageBonus += light;
		log.push(`Illumina: as many Sun as Moon spirits (${illuminaSpirits(player)[0]} each) — deal ${light} more damage.`);
	}
	const burn = isGuardian(player, EMBERS) ? (player.embersDamageThisRound ?? 0) : 0;
	if (burn > 0) {
		player.combatDamageBonus += burn;
		log.push(`Embers: deal ${burn} more damage (runes discarded at the reveal).`);
	}
}

// ── Petra: the Spirit Augment reserve ────────────────────────────────────────

/** The placed Spirit Augments of a player (attachments that carry a class). */
function placedAugments(player: PrivatePlayerState) {
	return (player.spiritAugmentAttachments ?? []).filter((a) => a.classId || a.className);
}
const augmentKey = (a: { spiritSlotIndex: number; className?: string; name?: string }) =>
	`${a.spiritSlotIndex}|${a.className ?? a.name ?? ''}`;

/** Spirit Augments a player keeps when the round ends: Petra her reserve (up to 4), nobody else any. */
export function augmentsKeptAtRoundEnd(player: PrivatePlayerState) {
	return isGuardian(player, PETRA) ? (player.unplacedAugments ?? []).slice(0, PETRA_RESERVE) : [];
}

/**
 * The Location step: Petra may take a Spirit Augment off one of her spirits into her reserve
 * (while the reserve holds fewer than 4). One card lists her placed augments and "No"; after a
 * take the card comes again. It ends unanswered at the Benefits step.
 */
export function offerPetraTake(state: PublicGameState, seat: SeatColor): void {
	const player = state.players[seat];
	if (!player || !isGuardian(player, PETRA)) return;
	player.pendingDecisions = (player.pendingDecisions ?? []).filter((d) => d.kind !== PETRA_KIND);
	if ((player.unplacedAugments?.length ?? 0) >= PETRA_RESERVE) return;
	const seen = new Set<string>();
	const options: { id: string; label: string }[] = [];
	for (const a of placedAugments(player)) {
		const key = augmentKey(a);
		if (seen.has(key)) continue;
		seen.add(key);
		const spirit = player.spirits.find((sp) => sp.slotIndex === a.spiritSlotIndex);
		options.push({
			id: `take:${key}`,
			label: `Take the ${a.className ?? 'Spirit'} augment off ${spirit?.name ?? `slot ${a.spiritSlotIndex}`} into your reserve`
		});
	}
	if (options.length === 0) return;
	player.pendingDecisions.push({
		id: nextId(state.rng, 'dec'),
		source: 'class',
		kind: PETRA_KIND,
		sourceLabel: 'Guardian: Petra',
		prompt: `Petra: you may take a Spirit Augment off one of your spirits into your reserve (at most ${PETRA_RESERVE} there). A reserve augment can be placed again later, with a class you choose then; each one still in the reserve at the end of the game is worth ${PETRA_RESERVE_VP} VP.`,
		options: [...options, { id: 'no', label: 'No: leave my augments where they are' }],
		expiresAt: 'benefits',
		expiryOptionId: 'no'
	});
}

/** Answer of Petra's card: the augment leaves its spirit and goes to the reserve as a plain Spirit Augment. */
export function resolvePetraTake(state: PublicGameState, seat: SeatColor, optionId: string, log: string[]): void {
	const player = state.players[seat];
	if (!player || !optionId.startsWith('take:')) return;
	if ((player.unplacedAugments?.length ?? 0) >= PETRA_RESERVE) {
		log.push(`Petra: the reserve already holds ${PETRA_RESERVE} Spirit Augments.`);
		return;
	}
	const list = player.spiritAugmentAttachments ?? [];
	const index = list.findIndex((a) => (a.classId || a.className) && `take:${augmentKey(a)}` === optionId);
	if (index < 0) {
		log.push('Petra: that augment is no longer there.');
		return;
	}
	const [taken] = list.splice(index, 1);
	(player.unplacedAugments ??= []).push({ runeId: taken.runeId, name: 'Spirit Augment' });
	const spirit = player.spirits.find((sp) => sp.slotIndex === taken.spiritSlotIndex);
	log.push(`Petra: took the ${taken.className ?? 'Spirit'} augment off ${spirit?.name ?? 'a spirit'} into the reserve (${player.unplacedAugments.length} of ${PETRA_RESERVE}).`);
	// The card comes again while there is room and an augment to take; it is removed first by the
	// caller (resolveDecision drops the answered card after this runs), so offer on the next tick.
	player.petraTakeAgain = true;
}

/** The end of the game: 1 VP for each Spirit Augment in Petra's reserve. Returns the seats that scored. */
export function applyGuardianFinalScoring(state: PublicGameState): SeatColor[] {
	const scored: SeatColor[] = [];
	for (const seat of state.activeSeats) {
		const player = state.players[seat];
		if (!player || !isGuardian(player, PETRA)) continue;
		const vp = Math.min(PETRA_RESERVE, player.unplacedAugments?.length ?? 0) * PETRA_RESERVE_VP;
		if (vp <= 0) continue;
		player.victoryPoints += vp;
		player.petraReserveVp = vp;
		if (player.vpHistory?.length) player.vpHistory[player.vpHistory.length - 1] = player.victoryPoints;
		scored.push(seat);
	}
	return scored;
}

// ── The ability of each guardian, as printed on its player mat (second person) ──

export const GUARDIAN_ABILITY_TEXT: Record<string, string> = {
	[EMBERS]: `At the reveal, you may discard up to ${EMBERS_MAX_RUNES} runes. For each, deal ${EMBERS_DAMAGE_PER_RUNE} more damage this round.`,
	[MYRTLE]: `Start with ${MYRTLE_START_BARRIER} Barrier and Max Barrier ${MYRTLE_START_BARRIER}.`,
	[PETRA]: `You may keep up to ${PETRA_RESERVE} Spirit Augments in reserve and take augments off your spirits into it. At the end of the game, each augment in reserve is worth ${PETRA_RESERVE_VP} VP.`,
	[TARON]: `When you are alone with one Evil player, you may start a combat with them. If you corrupt them, gain ${TARON_CORRUPT_VP} VP.`,
	[ILLUMINA]: `While you have as many Sun spirits as Moon spirits, deal ${ILLUMINA_DAMAGE_PER_SPIRIT} more damage for each of them.`,
	[NOX]: `Start Corrupt with ${NOX_START_BARRIER} Barrier and Max Barrier ${NOX_START_BARRIER}. You gain no VP for attacking. Gain ${NOX_CORRUPT_VP} VP for each player you corrupt.`
};
/** The guardian's ability text, or null when it has none yet. */
export const guardianAbilityText = (name: string | null | undefined): string | null =>
	(name && GUARDIAN_ABILITY_TEXT[name]) || null;

/** What a guardian starts the game with, for the screens that introduce it. */
export function guardianStart(name: string | null | undefined): { barrier: number; status: string; basicDice: number } {
	const barrier = name === MYRTLE ? MYRTLE_START_BARRIER : name === NOX ? NOX_START_BARRIER : 4;
	return { barrier, status: STATUS_LADDER[name === NOX ? NOX_START_STATUS : 0], basicDice: STARTING_BASIC_DICE };
}
