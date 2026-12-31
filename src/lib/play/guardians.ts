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
 *  - "Nox should start with 2 max barriers instead of 4" (until 30 December 2026: "put Nox's max
 *    barrier back to 4", after the status token rule made Nox too weak in Tests 180 to 184)
 *  - "for illumina, if you have an even number of moon and sun spirits, gain 1 damage each."
 *  - "Taron's ability should be that If you are alone with a single Evil player, you may initiative
 *    combat on them. If you corrupt them, gain 3 points."
 * Michael, 26 December 2026:
 *  - "pip should have an ability where he gains 1 attack damage for every unique hero he has." Replaced the same
 *    evening (Figma thread): "for pip, just have it such that heroes do not need to be good for him to use them".
 *  - Pixia (Figma thread): "ok lets give pixia an ability. pixia no longer has a spirit world navigator.
 *    Instead, she chooses a player to navigate with. When she navigates with someone, she can grant
 *    herself and her teammate 1 basic attack dice or 1 max barrier, or 1 dice upgrade in the encounter
 *    phase." Three minutes later: "pixia only grants herself stuff actually."
 *  - Eclipse and Illumina (Figma thread): "change eclipse's ability to illumina's. then transfer all the data
 *    to eclipse. illumina's ability should be that when you cultivate and gain at least 1 rune, gain 1 sun
 *    rune (not affected by mystic 3)"; "i'm thinking illumina can have 2 variations, the one i just described,
 *    and one where if you cultivate with at least 4 spirits of the same origin, you can get 1 additional sun
 *    rune. so like if you cultivated with 4 plant spirits, then you get a plant and sun. if you just had 3,
 *    then you just get the plant."; "implement these two variations with the balance agent and run 32 games".
 *  - "swap eclipse's ability with taron": Taron has the Sun-and-Moon damage, Eclipse starts the combat with a
 *    more corrupt player.
 * A guardian that is not named here has no ability yet.
 */
import { barrierTokens, runAction } from './effects/actions';
import type { EffectContext } from './effects/context';
import { fairyUpgradeTargets } from './effects/classes/fairy';
import { syncJungleGirl } from './effects/classes/wildling';
import { gainOriginRunes } from './effects/originCultivate';
import { nextId } from './rng';
import { pvpAllowedAt } from './rules';
import { DICE_TIER_ORDER, isEvilAlignment, STATUS_LADDER } from './types';
import type { NavigationDestination, PendingDecision, PrivatePlayerState, PublicGameState, SeatColor } from './types';

/** Basic attack dice every player starts the game with. */
export const STARTING_BASIC_DICE = 1;

export const EMBERS = 'Embers';
/** Damage Embers deals more this round for each rune discarded at the reveal. */
export const EMBERS_DAMAGE_PER_RUNE = 3; // 2 until 7 December 2026 (Michael: "for embers, each rune should deal 3 damage")
/** Runes Embers may discard at one reveal. */
export const EMBERS_MAX_RUNES = 4;
export const EMBERS_KIND = 'embersBurn';

export const MYRTLE = 'Myrtle';
/** Myrtle's Barrier and Max Barrier at the start of the game (4 for everyone else). */
export const MYRTLE_START_BARRIER = 6; // 7 until 11 December 2026 (Michael: "myrtle gets 1 less starting barrier"); 8 until 7 December 2026 (Michael: "myrtle should startt with 7 max barrier and barrier instead")

export const PETRA = 'Petra';
/** Where Petra may take augments off her spirits: the Great Plains (the destination is still named 'Forest Region' in the data). */
export const PETRA_PLACE = 'Forest Region';
export const PETRA_PLACE_NAME = 'Great Plains';
export const PETRA_KIND = 'petraTakeAugment';

export const TARON = 'Taron';
/** Damage Taron deals more for each of his Sun and Moon spirits, while he has as many Sun as Moon spirits.
 *  Illumina's ability from 7 to 26 December 2026, then Eclipse's for some hours of that day; Michael, 26 December:
 *  "swap eclipse's ability with taron". */
export const TARON_DAMAGE_PER_SPIRIT = 1;
/** Taron's [Sun, Moon] spirits: every spirit on his board, awake or face-down (as origins are counted). */
export function taronSpirits(player: Pick<PrivatePlayerState, 'spirits'>): [number, number] {
	const of = (origin: string) => (player.spirits ?? []).filter((s) => ((s.origins?.[origin] ?? 0) as number) > 0).length;
	return [of('Sun'), of('Moon')];
}
/** Taron's extra damage now: 1 for each Sun and Moon spirit while he has an equal number of each
 *  (Michael, 7 December 2026, then for Illumina: "i mean an equal amount of sun and moon spirits"), and at least one of each; else 0. */
export function taronDamage(player: Pick<PrivatePlayerState, 'spirits' | 'selectedGuardian'>): number {
	if (!isGuardian(player, TARON)) return 0;
	const [sun, moon] = taronSpirits(player);
	return sun > 0 && sun === moon ? (sun + moon) * TARON_DAMAGE_PER_SPIRIT : 0;
}

export const ILLUMINA = 'Illumina';
/** Sun Runes Illumina gains for one Spirit World Summon. */
export const ILLUMINA_SUN_RUNES = 1;
/** Illumina's Barrier and Max Barrier at the start of the game (4 for everyone else), and her Basic attack dice
 *  (Michael, 27 December 2026: "the present illumina version is fine, but decrease her starting barrier to 1, and
 *  have her start with 0 attack dice"). READING (mine): Max Barrier 1 too, as with Myrtle and Nox. */
export const ILLUMINA_START_BARRIER = 1;
export const ILLUMINA_START_BASIC_DICE = 0;
/**
 * Illumina: "gain a sun rune when you do a spirit world summon" (Michael, 26 December 2026, his fourth version of
 * that day). Called when a Spirit World Summon starts, where Mountain Monk's condition is recorded.
 * READINGS (mine): every Spirit World Summon counts, the location action and one from a reward; the rune comes
 * when the summon starts, also when no spirit is taken from the draw; an Arcane Abyss Summon gives nothing; the
 * rune is never doubled.
 * History, all 26 December 2026: "when you cultivate and gain at least 1 rune, gain 1 sun rune (not affected by
 * mystic 3)" (Test 94: 8 wins of 16, 5.2 Sun Runes a game); "if you cultivate with at least 4 spirits of the same
 * origin" (Test 95: 7 of 16, 4.1 a game); "yeah try 5 spirits for the rune now" (Test 96: 8 of 16, 0.9 a game, no
 * rune at all in 11 of 16 games).
 * 27 December 2026: two more versions were played beside this one on the same 16 deals (Tests 125 to 127): this one
 * 5 wins of 16, 3.2 Sun Runes a game; "gains 1 sun rune on arcane abyss summon instead of spirit world" 6 of 16,
 * 4.9 a game; "gains a sun rune when she does a spirit world summon, but summons no spirits" 1 of 16, 0.3 a game.
 * Michael kept this one ("the present illumina version is fine") with a weaker start.
 */
export function illuminaSummonRune(player: PrivatePlayerState, log: string[]): void {
	if (!isGuardian(player, ILLUMINA)) return;
	gainOriginRunes(player, 'Sun', ILLUMINA_SUN_RUNES, []);
	log.push(`Illumina: gained ${ILLUMINA_SUN_RUNES} Sun Rune for this Spirit World Summon.`);
}

export const PIP = 'Pip';
/** Pip's Basic attack dice at the start (Michael, 27 December 2026: "pip can start off with 4 basic attack dice"). */
export const PIP_START_BASIC_DICE = 4;
/**
 * Does the "While you are Good" of the Heroes apply to this player? To everyone but Pip: his awake Heroes keep
 * their abilities while he is Corrupt or Fallen (Michael, 26 December 2026: "for pip, just have it such that
 * heroes do not need to be good for him to use them"). Every other condition of a Hero stays. From the afternoon
 * to the evening of that day Pip had "Deal 1 more damage for every unique Hero you have" instead.
 */
export function heroesNeedGood(player: Pick<PrivatePlayerState, 'selectedGuardian'> | null | undefined): boolean {
	return !isGuardian(player, PIP);
}

export const ECLIPSE = 'Eclipse';
/** Does this guardian get a rune at the start of the game? Everyone but Eclipse (Michael, 27 December 2026:
 *  "eclipse should not have a starting rune"; until then Eclipse, whose mat has no rune of its own, chose one)
 *  and Nox (Michael, 28 December 2026: "remove the starting rune from nox"; a Moon Rune until then). */
export const startsWithRune = (name: string | null | undefined): boolean => name !== ECLIPSE && name !== NOX;
/** VP Eclipse gains when the more corrupt player she started a combat with is corrupted in it. Taron's ability
 *  until 26 December 2026 (Michael: "swap eclipse's ability with taron"). */
export const ECLIPSE_CORRUPT_VP = 1; // 2 until 11 December 2026 (Michael: "taron should get 1 less vp from corrupting"); 3 until 8 December 2026 (Michael: "for taron reduce it by 1"); said of Taron, who had this ability then
/**
 * The player Eclipse may start a combat with: the only other player at Eclipse's location, if that player is
 * more corrupt than she is. Null when there is none.
 */
export function eclipseDuelTarget(state: PublicGameState, seat: SeatColor): SeatColor | null {
	const me = state.players[seat];
	if (!me || !isGuardian(me, ECLIPSE)) return null;
	const dest = me.navigationDestination;
	if (!pvpAllowedAt(dest)) return null;
	const others = state.activeSeats.filter((s) => s !== seat && state.players[s]?.navigationDestination === dest);
	if (others.length !== 1) return null;
	// Only a player of a lower status than Eclipse (Michael, 8 December 2026, of Taron, who had this ability then:
	// "Taron should actually be only able to fight a player who has a lower status than themselves"): further down
	// the ladder Pure, Tainted, Corrupt, Fallen ("the more corrupt status"). The player need not be Evil: a Pure
	// Eclipse may fight a Tainted player. A Fallen Eclipse can fight nobody this way.
	const theirs = state.players[others[0]]?.statusLevel ?? 0;
	return theirs > (me.statusLevel ?? 0) ? others[0] : null;
}

export const NOX = 'Nox';
/** Nox's status at the start of the game: Corrupt. */
export const NOX_START_STATUS = 2;
/** Nox's Barrier and Max Barrier at the start of the game: the usual 4 (only Myrtle and Illumina start with another number; Michael, 30 December 2026:
 *  "put Nox's max barrier back to 4"; 2 until then). READING (mine): Nox also starts with
 *  all 4 Barrier, as before the 2. The mat text no longer names the Barrier, since it is the usual one. */
export const NOX_START_BARRIER = 4;
/** VP Nox steals from each player corrupted in an attack Nox made (stolen since 20 December 2026, like the usual VP). */
export const NOX_CORRUPT_VP = 1; // 2 until 11 December 2026 (Michael: "nox should gain 1 vp per corrupted player"); 4 until 8 December 2026 (Michael: "for nox, reduce their vp gained for corrupting others by 2")
/** VP Nox gains for making an attack (Michael, 2026-12-07: "i would give nox 1 VP for initiating combat in addition for 4 for every corruption"). */
export const NOX_ATTACK_VP = 1;
/** Basic attack dice Nox starts with (Michael, 11 December 2026: "nox could also start with 0 starting attack dice"). */
export const NOX_START_BASIC_DICE = 0;
/** The Basic attack dice a guardian starts the game with. */
export const startingBasicDice = (name: string | null | undefined): number =>
	name === NOX ? NOX_START_BASIC_DICE : name === ILLUMINA ? ILLUMINA_START_BASIC_DICE : name === PIP ? PIP_START_BASIC_DICE : STARTING_BASIC_DICE;

/** Guardians that cannot be chosen for now (Michael, 7 December 2026: "Disable pixia, pip, and
 *  exclipse"): they have no ability yet. Their art and data stay. Pixia has an ability since
 *  26 December 2026 and can be chosen. */
// Pip was back in the game without an ability from 7 December 2026 (Michael: "also add in pip guardian but just give no
// ability", "just so i ahve a baseline"); since 26 December 2026 he has one (heroesNeedGood).
export const DISABLED_GUARDIANS: ReadonlySet<string> = new Set<string>(); // Eclipse has an ability since 26 December 2026
/** The guardians a player may choose, in the given order. */
export const playableGuardians = (names: readonly string[]): string[] => names.filter((name) => !DISABLED_GUARDIANS.has(name));

type Guarded = Pick<PrivatePlayerState, 'selectedGuardian'>;
export const isGuardian = (player: Guarded | null | undefined, name: string): boolean =>
	player?.selectedGuardian === name;

/** The start of the game: the Basic attack dice of every player, the Barrier of Myrtle and Illumina, Nox's status. */
export function applyGuardianStart(_state: PublicGameState, player: PrivatePlayerState): void {
	// The id is fixed (not drawn from the game's random numbers), so the dice change nothing else in the game's order of draws.
	for (let i = 0; i < startingBasicDice(player.selectedGuardian); i += 1)
		player.attackDice.push({ instanceId: `die-start-${player.playerColor}-${i + 1}`, tier: 'basic' });
	if (isGuardian(player, MYRTLE)) {
		player.maxBarrier = MYRTLE_START_BARRIER;
		player.barrier = MYRTLE_START_BARRIER;
	}
	if (isGuardian(player, ILLUMINA)) {
		player.maxBarrier = ILLUMINA_START_BARRIER;
		player.barrier = ILLUMINA_START_BARRIER;
	}
	if (isGuardian(player, NOX)) {
		player.maxBarrier = NOX_START_BARRIER;
		player.barrier = NOX_START_BARRIER;
		player.statusLevel = NOX_START_STATUS;
		player.statusToken = STATUS_LADDER[NOX_START_STATUS];
	}
}

/** The runes a player holds (no class runes, no augments). */
function heldRunes(player: PrivatePlayerState) {
	return (player.mats ?? []).filter(
		(r) =>
			r.hasRune &&
			!r.classId &&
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
 * The reveal: Embers may discard up to 4 runes, each for 3 more damage this round. One card lists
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
	const light = taronDamage(player);
	if (light > 0) {
		player.combatDamageBonus += light;
		log.push(`Taron: as many Sun as Moon spirits (${taronSpirits(player)[0]} each) — deal ${light} more damage.`);
	}
	const burn = isGuardian(player, EMBERS) ? (player.embersDamageThisRound ?? 0) : 0;
	if (burn > 0) {
		player.combatDamageBonus += burn;
		log.push(`Embers: deal ${burn} more damage (runes discarded at the reveal).`);
	}
}

// ── Pixia: no Realm Navigator; she navigates with a player ───────────────────
//
// How it is played (READINGS, shown to Michael on 26 December 2026; he corrected only who gains):
//  - Navigation: Pixia cannot set a destination. A card lets her choose one other player, in secret, while
//    the others set their navigators. At the reveal she goes where that player goes (also when that player
//    changes its destination at the reveal, as Ocean King may). Out of time: a player at random.
//  - "in the encounter phase": when the Location step of the round begins (after every attack on players of
//    that round, the moment the Fairies give), a card: 1 Basic Attack Dice, 1 Max Barrier, 1 dice upgrade
//    (her weakest attack die that can still go up, one step, as for the Fairies), or nothing. Only Pixia gains.
//    The card ends unanswered at the Benefits step.
//  - Every round; she may choose the same player again. Who fights whom does not change.

export const PIXIA = 'Pixia';
export const PIXIA_NAVIGATE_KIND = 'pixiaNavigate';
export const PIXIA_GAIN_KIND = 'pixiaGain';
/** Basic Attack Dice / Max Barrier of one Pixia gain. */
export const PIXIA_BASIC_DICE = 1;
export const PIXIA_MAX_BARRIER = 1;

/** The same check runs on the server and on the redacted player view. */
type GuardianTable = {
	activeSeats: readonly SeatColor[];
	players: Partial<Record<SeatColor, Guarded>>;
};

/** The players Pixia may navigate with: every other player in the game. */
export function pixiaPartners(state: GuardianTable, seat: SeatColor): SeatColor[] {
	return isGuardian(state.players[seat], PIXIA) ? state.activeSeats.filter((s) => s !== seat) : [];
}
/** Pixia in a game with another player: she has no navigator and may not set a destination. */
export const navigatesWithAPlayer = (state: GuardianTable, seat: SeatColor): boolean =>
	isGuardian(state.players[seat], PIXIA) && state.activeSeats.some((s) => s !== seat);
export const pixiaNavigateCard = (player: Pick<PrivatePlayerState, 'pendingDecisions'> | null | undefined): PendingDecision | undefined =>
	(player?.pendingDecisions ?? []).find((d) => d.kind === PIXIA_NAVIGATE_KIND);
/** Match by kind, not position: an opening rune or another class card may precede Pixia's. */
export function pixiaDecisionInPhase(
	phase: PublicGameState['phase'],
	player: Pick<PrivatePlayerState, 'pendingDecisions'>
): PendingDecision | undefined {
	if (phase === 'navigation') return pixiaNavigateCard(player);
	if (phase === 'location') return player.pendingDecisions?.find((d) => d.kind === PIXIA_GAIN_KIND);
}

const dropCards = (player: PrivatePlayerState, kind: string) => {
	player.pendingDecisions = (player.pendingDecisions ?? []).filter((d) => d.kind !== kind);
};
const seatLabel = (state: PublicGameState, seat: SeatColor): string => {
	const guardian = state.players[seat]?.selectedGuardian;
	return guardian ? `${seat} (${guardian})` : seat;
};

/** Navigation: the card on which Pixia chooses the player she navigates with this round. */
export function offerPixiaNavigate(state: PublicGameState, seat: SeatColor): void {
	const player = state.players[seat];
	if (!player) return;
	dropCards(player, PIXIA_NAVIGATE_KIND);
	const partners = pixiaPartners(state, seat);
	if (partners.length === 0) return;
	player.navigateWith = null;
	player.pendingDecisions.push({
		id: nextId(state.rng, 'dec'),
		source: 'class',
		kind: PIXIA_NAVIGATE_KIND,
		sourceLabel: 'Guardian: Pixia',
		prompt: 'Pixia, Navigation: you have no Realm Navigator. Choose a player to navigate with: at the reveal you go where that player goes. Your choice is secret until the reveal.',
		options: partners.map((s) => ({ id: `with:${s}`, label: `Navigate with ${seatLabel(state, s)}` }))
	});
}

/** Answer of the Navigation card: Pixia's choice is locked like a destination. */
export function resolvePixiaNavigate(state: PublicGameState, seat: SeatColor, optionId: string, log: string[]): void {
	const player = state.players[seat];
	const target = optionId.replace(/^with:/, '') as SeatColor;
	if (!player || !pixiaPartners(state, seat).includes(target)) return;
	player.navigateWith = target;
	if (state.phase === 'navigation' && !state.revealedDestinations) state.navigation[seat] = { locked: true };
	log.push(`Pixia: you navigate with ${seatLabel(state, target)} this round.`);
}

/** The reveal: Pixia's destination is the destination of the player she chose (a player at random when she chose none). */
export function resolvePixiaDestination(state: PublicGameState, seat: SeatColor, pick: (n: number) => number): void {
	const player = state.players[seat];
	const partners = pixiaPartners(state, seat);
	if (!player || partners.length === 0) return;
	dropCards(player, PIXIA_NAVIGATE_KIND);
	if (!player.navigateWith || !partners.includes(player.navigateWith)) player.navigateWith = partners[pick(partners.length)];
	const theirs = state.players[player.navigateWith]?.pendingDestination ?? null;
	if (theirs) player.pendingDestination = theirs;
}

/** The Location step begins: Pixia may gain 1 Basic Attack Dice, 1 Max Barrier or 1 dice upgrade. */
export function offerPixiaGain(state: PublicGameState, seat: SeatColor): void {
	const player = state.players[seat];
	if (!player || !isGuardian(player, PIXIA)) return;
	dropCards(player, PIXIA_GAIN_KIND);
	const partner = player.navigateWith;
	if (!partner || !player.navigationDestination) return;
	const canUpgrade = fairyUpgradeTargets(player).length > 0;
	player.pendingDecisions.push({
		id: nextId(state.rng, 'dec'),
		source: 'class',
		kind: PIXIA_GAIN_KIND,
		sourceLabel: 'Guardian: Pixia',
		prompt: `Pixia: you navigated with ${seatLabel(state, partner)}. You may gain ${PIXIA_BASIC_DICE} Basic Attack Dice, ${barrierTokens(PIXIA_MAX_BARRIER)} or 1 dice upgrade.`,
		options: [
			{ id: 'die', label: `Gain ${PIXIA_BASIC_DICE} Basic Attack Dice` },
			{ id: 'barrier', label: `Gain ${barrierTokens(PIXIA_MAX_BARRIER)}` },
			...(canUpgrade ? [{ id: 'upgrade', label: 'Upgrade my weakest attack die by one step' }] : []),
			{ id: 'no', label: 'No: gain nothing' }
		],
		expiresAt: 'benefits',
		expiryOptionId: 'no'
	});
}

/** Answer of Pixia's gain card. */
export function resolvePixiaGain(ctx: EffectContext, optionId: string): void {
	if (optionId === 'die') runAction(ctx, { kind: 'gainAttackDice', tier: 'basic', amount: PIXIA_BASIC_DICE });
	else if (optionId === 'barrier') runAction(ctx, { kind: 'gainMaxBarrier', amount: PIXIA_MAX_BARRIER });
	else if (optionId === 'upgrade') {
		const [die] = fairyUpgradeTargets(ctx.player);
		if (!die) return;
		die.tier = DICE_TIER_ORDER[DICE_TIER_ORDER.indexOf(die.tier) + 1];
		ctx.log.push(`Pixia: upgraded 1 attack die to ${die.tier}.`);
	}
}

/** A player changed its destination after the reveal (Ocean King): a Pixia who navigates with it goes along. */
export function pixiaFollows(state: PublicGameState, moved: SeatColor, log: string[]): void {
	const dest = state.players[moved]?.navigationDestination;
	if (!dest) return;
	for (const seat of state.activeSeats) {
		const player = state.players[seat];
		if (seat === moved || !player || !isGuardian(player, PIXIA) || player.navigateWith !== moved) continue;
		if (player.navigationDestination === dest) continue;
		player.navigationDestination = dest;
		player.pendingDestination = dest as NavigationDestination;
		// The follower's own Abyss-only battle action moves with her, just like the leader's.
		syncJungleGirl(player, log);
		log.push(`Pixia (${seat}) navigates with ${moved} and goes along.`);
	}
}

// ── Petra: the Spirit Augment reserve ────────────────────────────────────────

/** The placed Spirit Augments of a player (attachments that carry a class). */
function placedAugments(player: PrivatePlayerState) {
	return (player.spiritAugmentAttachments ?? []).filter((a) => a.classId || a.className);
}
const augmentKey = (a: { spiritSlotIndex: number; className?: string; name?: string }) =>
	`${a.spiritSlotIndex}|${a.className ?? a.name ?? ''}`;

/** Spirit Augments a player keeps when the round ends: Petra all of hers (her hand), nobody else any. */
export function augmentsKeptAtRoundEnd(player: PrivatePlayerState) {
	return isGuardian(player, PETRA) ? [...(player.unplacedAugments ?? [])] : [];
}

/** Whether `player` has done a location interaction (a row of the location) this round. */
const usedLocationRow = (player: PrivatePlayerState): boolean =>
	(player.actionsUsedThisRound ?? []).some((a) => a.startsWith('row:'));

/** Petra took augments off at the Great Plains this round: she does no location interaction there. */
export const petraRearranging = (state: PublicGameState, player: PrivatePlayerState | null | undefined): boolean =>
	!!player && isGuardian(player, PETRA) && player.petraRearrangedRound === state.round;

/**
 * Petra at the Great Plains (Michael, 7 December 2026: "when you go to the great plains, if you do no
 * location interactions, you can take on/off as many spirit augments as you need into your hand,
 * rearrange augments etc."). In the Location step there, while she has done no location interaction,
 * one card lists her placed augments and "No"; after a take the card comes again, with no limit. A
 * taken augment is a plain Spirit Augment in her hand: she places it again on any spirit and chooses
 * its class then. Once she has taken one she does no location interaction this round; a location
 * interaction made first closes the card (lapsePetraCard). It ends unanswered at the Benefits step.
 */
export function offerPetraTake(state: PublicGameState, seat: SeatColor): void {
	const player = state.players[seat];
	if (!player || !isGuardian(player, PETRA)) return;
	player.pendingDecisions = (player.pendingDecisions ?? []).filter((d) => d.kind !== PETRA_KIND);
	if (player.navigationDestination !== PETRA_PLACE || usedLocationRow(player)) return;
	const seen = new Set<string>();
	const options: { id: string; label: string }[] = [];
	for (const a of placedAugments(player)) {
		const key = augmentKey(a);
		if (seen.has(key)) continue;
		seen.add(key);
		const spirit = player.spirits.find((sp) => sp.slotIndex === a.spiritSlotIndex);
		options.push({
			id: `take:${key}`,
			label: `Take the ${a.className ?? 'Spirit'} augment off ${spirit?.name ?? `slot ${a.spiritSlotIndex}`} into your hand`
		});
	}
	if (options.length === 0) return;
	const began = petraRearranging(state, player);
	player.pendingDecisions.push({
		id: nextId(state.rng, 'dec'),
		source: 'class',
		kind: PETRA_KIND,
		sourceLabel: 'Guardian: Petra',
		prompt: began
			? `Petra at the ${PETRA_PLACE_NAME}: take another Spirit Augment off a spirit into your hand? You place augments from your hand on any of your spirits and choose the class then.`
			: `Petra at the ${PETRA_PLACE_NAME}: INSTEAD of the location's actions this round, you may take any number of Spirit Augments off your spirits into your hand, then place them again on any of your spirits with a class you choose then. If you take one, you do no location action here this round; if you do a location action first, this offer ends.`,
		options: [...options, { id: 'no', label: began ? 'No: I have taken what I need' : 'No: leave my augments where they are' }],
		expiresAt: 'benefits',
		expiryOptionId: 'no'
	});
}

/** A location interaction was made: Petra's card (not yet used this round) is closed. */
export function lapsePetraCard(player: PrivatePlayerState | null | undefined): void {
	if (!player?.pendingDecisions?.length) return;
	player.pendingDecisions = player.pendingDecisions.filter((d) => d.kind !== PETRA_KIND);
}

/** Answer of Petra's card: the augment leaves its spirit and goes to her hand as a plain Spirit Augment. */
export function resolvePetraTake(state: PublicGameState, seat: SeatColor, optionId: string, log: string[]): void {
	const player = state.players[seat];
	if (!player || !optionId.startsWith('take:')) return;
	if (player.navigationDestination !== PETRA_PLACE || usedLocationRow(player)) {
		log.push(`Petra: augments come off only at the ${PETRA_PLACE_NAME}, in a round without a location action.`);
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
	player.petraRearrangedRound = state.round;
	const spirit = player.spirits.find((sp) => sp.slotIndex === taken.spiritSlotIndex);
	log.push(`Petra: took the ${taken.className ?? 'Spirit'} augment off ${spirit?.name ?? 'a spirit'} into her hand (${player.unplacedAugments.length} there). No location action this round.`);
	// The card comes again while there is an augment to take; it is removed first by the caller
	// (resolveDecision drops the answered card after this runs), so offer on the next tick.
	player.petraTakeAgain = true;
}

/** The end of the game. No guardian scores here now: Petra's reserve VP ended with her rework of 7 December 2026. */
export function applyGuardianFinalScoring(_state: PublicGameState): SeatColor[] {
	return [];
}

// ── The ability of each guardian, as printed on its player mat (second person) ──

export const GUARDIAN_ABILITY_TEXT: Record<string, string> = {
	[EMBERS]: `At the reveal, you may discard up to ${EMBERS_MAX_RUNES} runes. For each, deal ${EMBERS_DAMAGE_PER_RUNE} more damage this round.`,
	[MYRTLE]: `Start with ${MYRTLE_START_BARRIER} Barrier and Max Barrier ${MYRTLE_START_BARRIER}.`,
	[PETRA]: `When you go to the ${PETRA_PLACE_NAME} and do no location action there, you may take any number of Spirit Augments off your spirits and place them again, on any spirit and with any class.`,
	[TARON]: `While you have as many Sun spirits as Moon spirits, deal ${TARON_DAMAGE_PER_SPIRIT} more damage for each of them.`,
	[ILLUMINA]: `Start with ${ILLUMINA_START_BARRIER} Barrier, Max Barrier ${ILLUMINA_START_BARRIER} and ${ILLUMINA_START_BASIC_DICE === 0 ? 'no' : ILLUMINA_START_BASIC_DICE} Basic attack dice. When you do a Spirit World Summon, gain ${ILLUMINA_SUN_RUNES} Sun Rune.`,
	[ECLIPSE]: `Start with no rune. When you are alone with one player who is more corrupt than you, you may start a combat with them. If you corrupt them, gain ${ECLIPSE_CORRUPT_VP} VP.`,
	[PIP]: `Start with ${PIP_START_BASIC_DICE} Basic attack dice. You do not need to be Good to use the abilities of your Heroes.`,
	[PIXIA]: `Instead of using a Realm Navigator, choose a player to navigate with. In [Encounter], you may gain ${PIXIA_BASIC_DICE} Basic Attack Dice, ${barrierTokens(PIXIA_MAX_BARRIER)} or 1 dice upgrade.`,
	[NOX]: `Start Corrupt with ${NOX_START_BASIC_DICE === 0 ? 'no' : NOX_START_BASIC_DICE} Basic attack dice and no rune. Gain ${NOX_ATTACK_VP} VP when you attack and steal ${NOX_CORRUPT_VP} VP from each player you corrupt, in place of the usual VP for attacks.`
};
/** The guardian's ability text, or null when it has none yet. */
export const guardianAbilityText = (name: string | null | undefined): string | null =>
	(name && GUARDIAN_ABILITY_TEXT[name]) || null;

/** What a guardian starts the game with, for the screens that introduce it. */
export function guardianStart(name: string | null | undefined): { barrier: number; status: string; basicDice: number } {
	const barrier =
		name === MYRTLE ? MYRTLE_START_BARRIER : name === NOX ? NOX_START_BARRIER : name === ILLUMINA ? ILLUMINA_START_BARRIER : 4;
	return { barrier, status: STATUS_LADDER[name === NOX ? NOX_START_STATUS : 0], basicDice: startingBasicDice(name) };
}
