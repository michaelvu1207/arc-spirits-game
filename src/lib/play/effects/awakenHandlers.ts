import { baseRuneIdForSlot } from '../baseRunes';
import { ABYSS_SUMMON_USED } from '../locationInteractions';
import { runesAreWild } from './matMatch';
/**
 * Scripted `text`-awaken handlers (Phase 6).
 *
 * The generic `rune_cost` awakening path lives in {@link ./awaken}. This module
 * scripts the encodable `text` conditions, keyed by spirit id, each as a
 * `{ check, pay }` pair mirroring the rune-cost gate:
 *
 *   - `check(ctx)`  → `{ ok, reason? }`: can the condition be satisfied RIGHT NOW
 *                     without mutating state? (Read-only.)
 *   - `pay(ctx)`    → perform the satisfying mutation (discard runes/
 *                     spirits/dice, clear progress flags). Only called after a
 *                     successful `check`.
 *
 * Three text categories are scripted with shared helpers:
 *
 *   1. discard costs — Meteor Shower, Twin Pyres, the "or discard Abyss spirits" kings.
 *   2. cultivate progress — Contessa, Arcane Huntress and the three location
 *      Fairies. `applyCultivate` records the matching progress flags.
 *   3. event progress — Shadowtaker (The Corruptor), Traveling Trader and the Moon rework spirits
 *      (Shadow Fighter, Night Witch, Exiled Princess); Dark Mystic checks Fallen. Every Moon awaken except The Corruptor
 *      needs the owner Fallen at the moment of awakening ({@link fallenToAwaken}).
 *
 * Every spirit listed here is "scripted"; a text spirit NOT keyed here falls to
 * the manual-confirm path ({@link MANUAL_AWAKEN}). Encoding reads ONLY the English
 * DB description (translation columns are mojibake).
 */

import { STATUS_LADDER, isEvilAlignment } from '../types';
import { colocatedPlayers } from './colocated';
import { hasCursedSpirit } from './classes/strategist';
import type {
	AwakenDiscardOption,
	AwakenDiscardRef,
	AwakenPaymentAlternative,
	PlaySpirit,
	PrivatePlayerState,
	PublicGameState,
	SeatColor
} from '../types';
import type { EffectContext } from './context';

/** Result of an awaken handler's `check`: satisfiable + an optional reason. */
export interface AwakenHandlerCheck {
	ok: boolean;
	reason?: string;
}

/** The awaken context: the standard effect context + the spirit being flipped. */
export interface AwakenHandlerContext extends EffectContext {
	/** The face-down spirit slot being awakened. */
	spirit: PlaySpirit;
}

/** What a discard handler may let the owner choose: how many to spend, the
 * candidates, and whether those candidates are materially different. */
export interface AwakenDiscardChoice {
	count: number;
	options: AwakenDiscardOption[];
	/** True only when choosing changes which materially different items remain. */
	requiresSelection?: true;
	/** Two or more ways to pay that are possible now (the first equals count/options). */
	alternatives?: AwakenPaymentAlternative[];
}

/** One scripted text-awaken: a read-only check + a state-mutating payment. */
export interface AwakenHandler {
	check(ctx: AwakenHandlerContext): AwakenHandlerCheck;
	pay(ctx: AwakenHandlerContext): void;
	/** Discard-style handlers expose their candidate items so the Cleanup UI can
	 *  let the owner choose which to spend. Returns null when nothing is payable
	 *  or there is nothing to choose (event-flag / fixed-cost handlers). */
	discardChoice?(ctx: AwakenHandlerContext): AwakenDiscardChoice | null;
}

/** Stable identity for an {@link AwakenDiscardRef} (augment tokens are fungible). */
function refKey(ref: AwakenDiscardRef): string {
	if (ref.kind === 'augment') return 'augment';
	if (ref.kind === 'attackDie') return `attackDie:${ref.instanceId}`;
	return `${ref.kind}:${ref.slotIndex}`;
}

/** The owner's chosen discard items off the `awakenSpirit` command, if any. */
function selectionFrom(ctx: AwakenHandlerContext): AwakenDiscardRef[] | undefined {
	const cmd = ctx.command;
	if (cmd && typeof cmd === 'object' && 'discardRefs' in cmd) {
		const refs = (cmd as { discardRefs?: AwakenDiscardRef[] }).discardRefs;
		if (Array.isArray(refs)) return refs;
	}
	return undefined;
}

// ── Spirit ids (from hex_spirits; text awaken_condition rows) ─────────────────

export const AWAKEN_SPIRIT_IDS = {
	arcaneHuntress: 'cafb6cfb-11f8-476c-a275-a5b8179630d2',
	/** Dark Mystic (Sorcerer): "Be Evil in the Awakening Phase." */
	argentLoom: 'e75cb10c-fee4-488b-a213-e663c0fecae7',
	astrobiologist: '67c591ab-4227-4656-8697-247243975076',
	/** Archived; retained only as a stable id for old replays/tests. */
	bloodHound: 'fc5835e9-156b-44fd-8037-832124df724c',
	contessa: 'e4822f18-98f0-44fd-8711-756f946f6cd5',
	cosmicGuardian: 'e9e12faa-0add-4fab-b251-a9dec5a8bae9',
	floralFairy: 'ae827012-29ff-406e-bcbe-afe3a5258607',
	hollowEyes: '70ed3fcd-a7c2-4443-b5e7-9b6de8491917',
	lanternFairy: 'c0d12557-4615-4c60-a93c-622e5fc70eae',
	meteorShower: '5dc44c85-8224-4c49-89ff-90a37aa10040',
	shadowtaker: 'fc667265-edd6-4c28-b96e-6e505188ce72',
	/** Shadow Fighter (once Moonrend, the Twice-Striking; Assassin): "Attack another player." */
	moonrend: 'b3068fcf-d197-4030-ba55-29ac1621f9a9',
	tidalFairy: '36bb656c-49fe-4d50-a037-b29dbd1bfa91',
	// "Have 7 <Origin> Spirits, or discard 3 Arcane Abyss Spirits." (November 2026 catalog)
	caldera: '504c77b5-8f46-427d-a339-1ef11160b0d7',
	stormKing: 'be2072ea-ccdb-4941-b1b3-26890a7b64cf',
	hollowbloom: 'e5dff9be-ac58-47bb-bd9d-69efb03dc393',
	// "Discard 2 Fire Runes, or discard 5 of any attack dice." (Sentinel spirit, 2026-11-12)
	twinPyres: 'd89f5d3a-5519-4b96-baf0-1f0a49c0ada1',
	// "Do no location actions at the Spirit Sanctuary." (Traveling Trader spirit, wording of 2026-12-24;
	// before: "Go to the Spirit Sanctuary; do no interactions."; older data:
	// "Navigate to the Water Region and do no location interactions."). Spirit Sanctuary is the
	// displayed name of the 'Water Region' location; the handler is keyed by this id, not the text.
	travelingTrader: 'ac981bdb-c271-46df-be9e-55f698cd3f55',
	// Moon rework (approved 2026-11-12).
	nightWitch: 'f5b691f1-f0e7-411c-adda-8c724d7c1a36', // "Become Corrupted."
	moonCultist: '2f15b8f6-9ef0-4d6b-a495-a44730fcb5a2', // "Sacrifice a spirit."
	veiledAcolyte: '1dbf151e-6c27-470c-b3fe-e32a6f735b93', // "Deal damage to another player."
	// "Have 3 awakened Fairy Spirits." (2026-12-25; from 23 December: "Rest while you have Arcane
	// spirits of 6 different elements.")
	fairyQueen: '624e294e-ec84-496c-9d9b-f9db6d0b393d',
	// Fire Fox costs 2 Fire Runes again since 27 December 2026 (from 24 December: "Enter Combat while another player
	// is at your location."). The id stays for old records; she has no handler here.
	fireFox: '9a69825b-f604-487e-a35b-10c0b7312334',
	// "Do a Spirit World Summon while you have no Cursed Spirits." (2026-12-24)
	mountainMonk: '9f457095-6b6f-4175-a426-097ee9dd2a64'
} as const;

/**
 * Keys written to `player.awakenProgress` by the event sources (cultivate / PvP /
 * take-damage), and read by the matching `AWAKEN_HANDLERS.check`. Centralized so
 * the producer and consumer never drift.
 */
export const AWAKEN_PROGRESS_KEYS = {
	/** World Ender (Contessa id): ended a Location step with no location action while Fallen. */
	contessa: 'awaken:contessa',
	/** Dark Mystic: ended a Location step with no location action while Fallen. */
	argentLoom: 'awaken:argentLoom',
	/** Cosmic Guardian: became corrupted during combat. */
	cosmicGuardian: 'awaken:cosmicGuardian',
	/** The Corruptor (Shadowtaker id): visited the Arcane Abyss without fighting (any status). */
	shadowtaker: 'awaken:shadowtaker',
	/** Arcane Huntress: cultivated while Fallen with ≥10 max barrier. */
	arcaneHuntress: 'awaken:arcaneHuntress',
	/** Legacy key retained for replay compatibility; no longer written. */
	meteorShower: 'awaken:meteorShower',
	/** Hollow Eyes: failed combat and became corrupted in that combat. */
	hollowEyes: 'awaken:hollowEyes',
	floralFairy: 'awaken:floralFairy',
	lanternFairy: 'awaken:lanternFairy',
	tidalFairy: 'awaken:tidalFairy',
	/** Traveling Trader: ended a Location step at the Water Region with no location interaction. */
	travelingTrader: 'awaken:travelingTrader',
	/** Shadow Fighter: ended a Location step with no location action while Fallen (Night Witch: while Evil, since 2026-12-27).
	 *  Exiled Princess (veiledAcolyte): the Arcane Abyss with no location action while Good.
	 *  (moonCultist: no longer written; Moon Cultist awakens by a Moon discard.) */
	moonrend: 'awaken:moonrend',
	nightWitch: 'awaken:nightWitch',
	moonCultist: 'awaken:moonCultist',
	veiledAcolyte: 'awaken:veiledAcolyte',
	/** Apothecary Fairy until 25 December 2026 (a Rest with Arcane spirits of 6 elements). No longer
	 *  written: she awakens by a board count now. Kept so old records still read. */
	fairyQueen: 'awaken:fairyQueen',
	/** Fire Fox from 24 to 27 December 2026 (entered a combat while another player was at the same location).
	 *  No longer written: she costs 2 Fire Runes. Kept so old records still read. */
	fireFox: 'awaken:fireFox',
	/** Mountain Monk: did a Spirit World Summon while having no Cursed Spirit. */
	mountainMonk: 'awaken:mountainMonk'
} as const;

/** The engine's Fallen status (the top of the corruption ladder, statusLevel 3). Evil is Corrupt
 *  or Fallen (`isEvilAlignment` = statusLevel ≥ 2). */
export function isFallen(player: Pick<PrivatePlayerState, 'statusLevel'>): boolean {
	return (player.statusLevel ?? 0) >= STATUS_LADDER.length - 1;
}

/** Moon spirits (Michael, 2026-11-12): "For all moon spirits you need to be fallen to awaken them." (The Corruptor excepted.)
 *  The owner must ALSO be Fallen at the moment of awakening, on top of the spirit's own text. */
function fallenToAwaken(inner: AwakenHandler): AwakenHandler {
	return {
		...inner,
		check(ctx) {
			if (!isFallen(ctx.player)) return { ok: false, reason: 'fallen_required' };
			return inner.check(ctx);
		}
	};
}

/** Night Witch (Michael, 2026-12-27): "for night witch, you just have to go to the arcane abyss while evil and do no
 *  location actions." Evil is Corrupt or Fallen. The owner must be Evil at the Abyss visit and at the moment of awakening
 *  (the same model as {@link fallenToAwaken}; no status moves back toward Good, so the second check never bites). */
function evilToAwaken(inner: AwakenHandler): AwakenHandler {
	return {
		...inner,
		check(ctx) {
			if (!isEvilAlignment(ctx.player.statusLevel ?? 0)) return { ok: false, reason: 'evil_required' };
			return inner.check(ctx);
		}
	};
}

/** Exiled Princess (named Moon Traitor then; Michael, 2026-12-22): "moon traitor can only be awakened by good players, put that
 *  in the awakening requirements." Good is Pure or Tainted. The owner must be Good at the Abyss
 *  visit and at the moment of awakening (the same model as {@link fallenToAwaken}). */
function goodToAwaken(inner: AwakenHandler): AwakenHandler {
	return {
		...inner,
		check(ctx) {
			if (isEvilAlignment(ctx.player.statusLevel ?? 0)) return { ok: false, reason: 'good_required' };
			return inner.check(ctx);
		}
	};
}

/** Set an awaken progress flag, but only while the player holds that spirit face-down (the same
 *  rule as the other event flags). The flag stays until the spirit awakens. */
export function recordAwakenProgress(player: PrivatePlayerState, spiritId: string, key: string): void {
	if (!player.spirits.some((s) => s.id === spiritId && s.isFaceDown)) return;
	(player.awakenProgress ??= {})[key] = true;
}

/** Did the player do a location action this round? A location row (`row:N`: rest, cultivate,
 *  summon, gain and trade rows). Navigation Powers and class cards are not location
 *  actions. (The cards said "location interactions" until 2026-12-24.) */
export function didLocationInteraction(player: PrivatePlayerState): boolean {
	return (player.actionsUsedThisRound ?? []).some((a) => a.startsWith('row:'));
}

/**
 * The Moon spirits that awaken by a Location step with no location action.
 *  - Night Witch — "While Evil, do no actions at the Arcane Abyss." (Michael, 2026-12-27: "for night witch, you
 *    just have to go to the arcane abyss while evil and do no location actions.") Evil is Corrupt or Fallen.
 *    Until then she was one of the Fallen cards of the next line.
 *  - Shadow Fighter, Dark Mystic, World Ender — "While Fallen, do no actions at the
 *    Arcane Abyss." (Michael, 2026-12-26, BALANCE thread: "be fallen and do no location actions is
 *    too vague. it should be While Evil, do no actions at the Arcane Abyss.", then "Evil//fallen
 *    whatever the original text said": the text said Fallen, so Fallen stays.) The Arcane Abyss is
 *    needed again. From 24 to 26 December the text was "Be Fallen and do no location actions." and
 *    any location counted; before that "Go to the Arcane Abyss while Fallen. Do no location
 *    interactions."
 *    READING, NOT HIS WORDS: "no actions" are the location actions of the Arcane Abyss (a monster
 *    draw, a monster fight, the Arcane Abyss Summon), as before; an attack on players is not one.
 *  - The Corruptor — "Go to the Arcane Abyss. Do no location actions." (any status; Michael,
 *    2026-11-30: "you should be able to use nhal from any status.")
 *  - Exiled Princess — "Go to the Arcane Abyss while Good. Do no location actions." (Michael,
 *    2026-12-22: only Good players awaken it. From 2026-12-15 it was any status: "navigate to
 *    Arcane Abyss and you don't have to be fallen".)
 * History: 2026-11-29, "the awakening requirements for all moon spirits should be the same as nhal,
 * but they must be fallen": "Navigate to the Arcane Abyss while Fallen, but don't fight the monster."
 */
const NO_LOCATION_ACTION_AWAKENS: { spiritId: string; key: string; status: 'any' | 'fallen' | 'evil' | 'good'; abyss: boolean }[] = [
	{ spiritId: AWAKEN_SPIRIT_IDS.shadowtaker, key: AWAKEN_PROGRESS_KEYS.shadowtaker, status: 'any', abyss: true },
	{ spiritId: AWAKEN_SPIRIT_IDS.moonrend, key: AWAKEN_PROGRESS_KEYS.moonrend, status: 'fallen', abyss: true },
	{ spiritId: AWAKEN_SPIRIT_IDS.argentLoom, key: AWAKEN_PROGRESS_KEYS.argentLoom, status: 'fallen', abyss: true },
	{ spiritId: AWAKEN_SPIRIT_IDS.contessa, key: AWAKEN_PROGRESS_KEYS.contessa, status: 'fallen', abyss: true },
	{ spiritId: AWAKEN_SPIRIT_IDS.nightWitch, key: AWAKEN_PROGRESS_KEYS.nightWitch, status: 'evil', abyss: true },
	{ spiritId: AWAKEN_SPIRIT_IDS.veiledAcolyte, key: AWAKEN_PROGRESS_KEYS.veiledAcolyte, status: 'good', abyss: true }
];

/** Whether the player did any location action in round `round`, at whatever location: a location
 *  row (Rest, Cultivate, a summon, a gain or a trade), a monster draw (or taking the permanent
 *  monster), a monster fight, or the Arcane Abyss Summon action. An attack on players is not a
 *  location action. */
export function didAnyLocationAction(player: PrivatePlayerState, round?: number): boolean {
	const used = player.actionsUsedThisRound ?? [];
	if (used.includes('combat') || used.includes(ABYSS_SUMMON_USED) || didLocationInteraction(player)) return true;
	return round !== undefined && player.monsterDrawRound === round;
}

/** Called when a player ends the Location step having done no location action (Michael,
 *  2026-12-15: "you cannot do any location interactions in the Arcane Abyss"; until then only a
 *  fight was barred). Each spirit of {@link NO_LOCATION_ACTION_AWAKENS} that the player holds
 *  face-down gets its flag if the player's status fits and the player is at the Arcane Abyss
 *  (all six cards need the Arcane Abyss since 2026-12-26). The flag is kept until the spirit awakens. */
export function recordNoLocationActionAwakenProgress(player: PrivatePlayerState, round?: number): void {
	if (didAnyLocationAction(player, round)) return;
	const atAbyss = player.navigationDestination === 'Arcane Abyss';
	for (const { spiritId, key, status, abyss } of NO_LOCATION_ACTION_AWAKENS) {
		if (abyss && !atAbyss) continue;
		// The Corruptor: any status. Exiled Princess: Good (Pure or Tainted). Night Witch: Evil (Corrupt or Fallen). The others: Fallen.
		if (status === 'fallen' && !isFallen(player)) continue;
		if (status === 'evil' && !isEvilAlignment(player.statusLevel ?? 0)) continue;
		if (status === 'good' && isEvilAlignment(player.statusLevel ?? 0)) continue;
		recordAwakenProgress(player, spiritId, key);
	}
}

/**
 * Traveling Trader — "Navigate to the Water Region and do no location interactions." Same model
 * as The Corruptor ("Navigate to the Arcane Abyss, but don't fight the monster."): when the Location step
 * ends (`enterBenefits`), a player who holds the spirit face-down, whose destination was the Water
 * Region and who did no location interaction gets a progress flag. The flag is kept until the
 * spirit awakens (like The Corruptor), so it can also awaken in a later round.
 */
export function recordTravelingTraderProgress(player: PrivatePlayerState): void {
	if (player.navigationDestination !== 'Water Region') return;
	if (didLocationInteraction(player)) return;
	if (!player.spirits.some((s) => s.id === AWAKEN_SPIRIT_IDS.travelingTrader && s.isFaceDown)) return;
	(player.awakenProgress ??= {})[AWAKEN_PROGRESS_KEYS.travelingTrader] = true;
}

/**
 * Apothecary Fairy (named Fairy Queen until 26 December 2026) — "Have 3 awakened Fairy Spirits."
 * Michael, 25 December 2026 (BALANCE thread), after Test 89, where six of six players who built for
 * her won: "Okay instead of having it be such that the Fairy Queen requires three awakened Fairy
 * Spirits and that's referring to the fairy, forest fairy, the fire fairy, and the water fairy".
 * The Fairy spirits are Forest Fairy, Fire Fairy and Water Fairy (Arcane, cost 7, one copy each;
 * since 26 December each awakens by 1 rune of its element paid while another player is at the
 * location). All three must be face-up on the owner's board; then she
 * can be awakened in an Awakening phase, with no runes and with no Rest (the same model as
 * "Have 6 awakened Fire Spirits." of Fire Queen).
 * Before (23 to 25 December): "Rest while you have Arcane spirits of 6 different elements."
 * READINGS, NOT HIS WORDS: this replaces the old requirement (no Rest is needed any more); her
 * card text is unchanged.
 */
export const FAIRY_QUEEN_FAIRIES = 3;

/** The three Fairy spirits Apothecary Fairy counts: Forest Fairy, Fire Fairy, Water Fairy. */
export const FAIRY_SPIRIT_IDS: readonly string[] = [
	AWAKEN_SPIRIT_IDS.floralFairy,
	AWAKEN_SPIRIT_IDS.lanternFairy,
	AWAKEN_SPIRIT_IDS.tidalFairy
];

/** How many different Fairy spirits the player has face-up (awakened). */
export function awakenedFairyCount(player: Pick<PrivatePlayerState, 'spirits'>): number {
	const awake = new Set<string>();
	for (const s of player.spirits) if (!s.isFaceDown && FAIRY_SPIRIT_IDS.includes(s.id)) awake.add(s.id);
	return awake.size;
}

/** "Have 3 awakened Fairy Spirits.": free while the three Fairy spirits are face-up; nothing is paid. */
function haveAwakenedFairies(): AwakenHandler {
	return {
		check(ctx) {
			return awakenedFairyCount(ctx.player) >= FAIRY_QUEEN_FAIRIES
				? { ok: true }
				: { ok: false, reason: 'need_awakened_fairy_spirits' };
		},
		pay() {}
	};
}

/**
 * The three Fairy spirits — "Discard 1 <Forest / Fire / Water> Rune while you are in the same
 * location as another player." Michael, 26 December 2026 (BALANCE thread): "lets rework all
 * fairies. fairy awakenign requirement should be discarding a forest/water/fire rune while being in
 * the same location as another player." Until then each awakened for 1 rune of its element, at
 * any place.
 * The other player is counted at the moment of awakening (the Awakening phase): an active player
 * whose destination this round is the same location. The rune is paid then, too.
 * READING, NOT HIS WORDS: each Fairy takes the rune of its own element (Forest Fairy a Forest
 * Rune, Fire Fairy a Fire Rune, Water Fairy a Water Rune), as before.
 */
function discardRuneWithAnotherPlayer(runeId: string): AwakenHandler {
	const held = (ctx: AwakenHandlerContext) =>
		ctx.player.mats.filter((slot) => slot?.hasRune && baseRuneIdForSlot(slot) === runeId);
	const options = (ctx: AwakenHandlerContext): AwakenDiscardOption[] =>
		held(ctx).map((slot) => ({
			ref: { kind: 'rune', slotIndex: slot.slotIndex },
			label: slot.name ?? 'Rune',
			runeId: slot.id
		}));
	return {
		check(ctx) {
			if (ctx.colocated.length === 0) return { ok: false, reason: 'another_player_at_location_required' };
			return held(ctx).length >= 1 ? { ok: true } : { ok: false, reason: 'insufficient_runes' };
		},
		discardChoice(ctx) {
			if (ctx.colocated.length === 0) return null;
			const opts = options(ctx);
			// The candidates are runes of one type, so there is nothing to choose between.
			return opts.length >= 1 ? { count: 1, options: opts } : null;
		},
		pay(ctx) {
			const opts = options(ctx);
			const sel = selectionFrom(ctx);
			const picked =
				sel && sel.length === 1 && sel[0].kind === 'rune'
					? opts.find((o) => refKey(o.ref) === refKey(sel[0]))
					: undefined;
			const ref = (picked ?? opts[0])?.ref;
			if (ref) discardRefs(ctx.player, [ref], ctx.log);
		}
	};
}

/**
 * Mountain Monk — "Do a Spirit World Summon while you have no Cursed Spirits." Michael,
 * 24 December 2026: "change the awakening req of mountain monk to instead be have 0 cursed spirits
 * and do a spirit world summon" (until then 2 Mountain Runes). Called when a Spirit World Summon
 * starts: a player who holds Mountain Monk face-down and has no Cursed Spirit at that moment
 * (counted as in his ability: on a spirit's card or as a placed augment, face-down spirits too)
 * gets the progress flag, kept until he awakens.
 * READINGS, NOT HIS WORDS: measured when the summon starts, so a Cursed Spirit taken in that same
 * summon does not undo it; every Spirit World Summon counts (the location action and a reward).
 */
export function recordSpiritWorldSummonAwakenProgress(player: PrivatePlayerState): void {
	if (hasCursedSpirit(player)) return;
	recordAwakenProgress(player, AWAKEN_SPIRIT_IDS.mountainMonk, AWAKEN_PROGRESS_KEYS.mountainMonk);
}

// ── Shared discard helper ─────────────────────────────────────────────────────

export type DiscardWhat = 'rune' | 'classTrait';

export interface DiscardAtLocationSpec {
	/** What to discard: a held rune, or a class-trait (spirit/augment). */
	what: DiscardWhat;
	/** Optional display-name filter for runes (substring, case-insensitive). */
	name?: string;
	/** For `classTrait`: the class whose spirits/augments count (e.g. 'Cultivator'). */
	className?: string;
	/** How many to discard. */
	count: number;
	/** When set, the player must be navigating to this location to satisfy. */
	locationName?: string;
	/** Optional barrier filter retained for replay-compatible custom content. */
	maxBarrier?: number;
	/**
	 * "X or Y" conditions (Floral/Lantern/Tidal Fairy): a second alternative spec.
	 * The condition is satisfiable if EITHER `this` or `or` can be paid; `pay`
	 * spends whichever the player can afford (this first, then the alternative).
	 */
	or?: DiscardAtLocationSpec;
}

/** The candidate items that satisfy ONE spec branch (no `or` alternative). For a
 *  classTrait branch these are the matching spirits plus the player's augment
 *  tokens; otherwise the matching held rune slots. */
function optionsForBranch(
	player: PrivatePlayerState,
	spec: DiscardAtLocationSpec
): AwakenDiscardOption[] {
	if (spec.what === 'classTrait' && spec.className) {
		const out: AwakenDiscardOption[] = [];
		// Class traits = spirits of that class + spirit augments (Spirits/Augments).
		for (const s of player.spirits) {
			if ((s.classes?.[spec.className] ?? 0) > 0) {
				out.push({ ref: { kind: 'spirit', slotIndex: s.slotIndex }, label: s.name });
			}
		}
		for (let i = 0; i < (player.spiritAugments ?? 0); i += 1) {
			out.push({ ref: { kind: 'augment' }, label: `${spec.className} Augment` });
		}
		return out;
	}
	// rune candidates, keyed by their held-slot identity.
	const out: AwakenDiscardOption[] = [];
	for (const slot of player.mats) {
		if (!slot?.hasRune) continue;
		if (spec.name && !(slot.name ?? '').toLowerCase().includes(spec.name.toLowerCase())) continue;
		out.push({
			ref: { kind: 'rune', slotIndex: slot.slotIndex },
			label: slot.name ?? 'Rune',
			runeId: slot.id
		});
	}
	return out;
}

/** Is the player at the required location (if the spec names one)? */
function atRequiredLocation(player: PrivatePlayerState, spec: DiscardAtLocationSpec): boolean {
	if (!spec.locationName) return true;
	return player.navigationDestination === spec.locationName;
}

/** Every branch of `spec` (itself, then its `or`) the player can pay RIGHT NOW —
 *  i.e. at the required location with enough matching items. */
function payableBranches(
	player: PrivatePlayerState,
	spec: DiscardAtLocationSpec
): DiscardAtLocationSpec[] {
	const out: DiscardAtLocationSpec[] = [];
	for (let branch: DiscardAtLocationSpec | undefined = spec; branch; branch = branch.or) {
		if (
			atRequiredLocation(player, branch) &&
			optionsForBranch(player, branch).length >= branch.count
		) {
			out.push(branch);
		}
	}
	return out;
}

/** Can `spec` (or its `or` alternative) be paid right now? */
function canDiscard(player: PrivatePlayerState, spec: DiscardAtLocationSpec): boolean {
	return payableBranches(player, spec).length > 0;
}

/**
 * The owner's discard choice for `spec`: how many to spend + the union of every
 * payable branch's candidates (so an "X or Y" Faerie offers both kinds). Null
 * when nothing is payable. All shipped `or` branches share the primary count, so
 * one `count` covers the union.
 */
function discardChoiceFor(
	player: PrivatePlayerState,
	spec: DiscardAtLocationSpec
): AwakenDiscardChoice | null {
	const branches = payableBranches(player, spec);
	if (branches.length === 0) return null;
	const count = branches[0].count;
	const seen = new Set<string>();
	const options: AwakenDiscardOption[] = [];
	for (const branch of branches) {
		for (const opt of optionsForBranch(player, branch)) {
			// Augment tokens are fungible — keep them all so the player can pick N.
			const key = opt.ref.kind === 'augment' ? `augment:${options.length}` : refKey(opt.ref);
			if (seen.has(key)) continue;
			seen.add(key);
			options.push(opt);
		}
	}
	const identities = new Set(
		options.map((option) =>
			option.ref.kind === 'rune'
				? (option.runeId ?? option.label)
				: option.ref.kind === 'augment'
					? option.label
					: option.ref.kind === 'spirit'
						? option.label
						: refKey(option.ref)
		)
	);
	const genericOrAlternative =
		branches.length > 1 ||
		branches.some((branch) => branch.what === 'classTrait' || branch.name == null);
	const requiresSelection =
		options.length > count && identities.size > 1 && genericOrAlternative;
	return { count, options, ...(requiresSelection ? { requiresSelection: true as const } : {}) };
}

/** Are `refs` a legal, exact payment for `spec` (right count, all real candidates,
 *  no rune/spirit slot picked twice, augment picks within budget)? */
function validRefs(
	player: PrivatePlayerState,
	spec: DiscardAtLocationSpec,
	refs: AwakenDiscardRef[]
): boolean {
	const choice = discardChoiceFor(player, spec);
	if (!choice || refs.length !== choice.count) return false;
	const slotKeys = new Set(
		choice.options.filter((o) => o.ref.kind !== 'augment').map((o) => refKey(o.ref))
	);
	const augmentBudget = choice.options.filter((o) => o.ref.kind === 'augment').length;
	const usedSlots = new Set<string>();
	let augmentsUsed = 0;
	for (const ref of refs) {
		if (ref.kind === 'attackDie') return false;
		if (ref.kind === 'augment') {
			if (++augmentsUsed > augmentBudget) return false;
			continue;
		}
		const key = refKey(ref);
		if (!slotKeys.has(key) || usedSlots.has(key)) return false;
		usedSlots.add(key);
	}
	return true;
}

/** Discard the exact items named by `refs` (after {@link validRefs}). */
function discardRefs(player: PrivatePlayerState, refs: AwakenDiscardRef[], log: string[]): boolean {
	for (const ref of refs) {
		if (ref.kind === 'rune') {
			const slot = player.mats.find((r) => r.slotIndex === ref.slotIndex && r.hasRune);
			if (!slot) return false;
			slot.hasRune = false;
			log.push(`Discarded ${slot.name ?? 'rune'}.`);
		} else if (ref.kind === 'spirit') {
			const idx = player.spirits.findIndex((s) => s.slotIndex === ref.slotIndex);
			if (idx < 0) return false;
			const [removed] = player.spirits.splice(idx, 1);
			log.push(`Discarded trait spirit ${removed.name}.`);
		} else if (ref.kind === 'augment') {
			if ((player.spiritAugments ?? 0) <= 0) return false;
			player.spiritAugments -= 1;
			log.push('Discarded an augment.');
		} else {
			return false;
		}
	}
	return true;
}

/**
 * Spend `spec` (after a successful `canDiscard`). When the owner supplied a valid
 * `refs` selection (which items to discard), spend exactly those; otherwise
 * auto-pick the first payable branch's first `count` candidates. Returns whether
 * the cost was fully paid.
 */
function performDiscard(
	player: PrivatePlayerState,
	spec: DiscardAtLocationSpec,
	log: string[],
	refs?: AwakenDiscardRef[]
): boolean {
	if (refs && validRefs(player, spec, refs)) {
		return discardRefs(player, refs, log);
	}
	const branches = payableBranches(player, spec);
	if (branches.length === 0) return false;
	const branch = branches[0];
	const auto = optionsForBranch(player, branch)
		.slice(0, branch.count)
		.map((o) => o.ref);
	return discardRefs(player, auto, log);
}

/**
 * Build a `{ check, pay }` handler for a discard-N-of-X(-at-location) condition.
 * `check` gates on the named location + a payable count; `pay` performs the
 * discard. Shared by all the discard-text spirits.
 */
export function discardAtLocation(spec: DiscardAtLocationSpec): AwakenHandler {
	return {
		check(ctx) {
			if (canDiscard(ctx.player, spec)) return { ok: true };
			if (spec.locationName && !atRequiredLocation(ctx.player, spec) && !spec.or) {
				return { ok: false, reason: 'wrong_location' };
			}
			return { ok: false, reason: 'cannot_discard' };
		},
		pay(ctx) {
			performDiscard(ctx.player, spec, ctx.log, selectionFrom(ctx));
		},
		discardChoice(ctx) {
			return discardChoiceFor(ctx.player, spec);
		}
	};
}

// ── Alignment + cultivate handlers (read a cultivate-time progress flag) ──────

/** A handler satisfied purely by a prior event recorded on `awakenProgress`. */
function progressFlagHandler(key: string, reason: string): AwakenHandler {
	return {
		check(ctx) {
			return ctx.player.awakenProgress?.[key] ? { ok: true } : { ok: false, reason };
		},
		pay(ctx) {
			// The condition was the event itself; awakening consumes the progress flag.
			if (ctx.player.awakenProgress) delete ctx.player.awakenProgress[key];
		}
	};
}

// ── Combat / PvP event handlers ───────────────────────────────────────────────

const FIRE_RUNE_ID = '480cd5f7-adea-481d-8ea9-aad776599d7b';
/** The basic rune each Fairy spirit discards to awaken: the rune of its own element. */
const FAIRY_RUNE_IDS = {
	forest: '34b2a963-f8c6-4fc0-8272-ddc50b0036a8',
	fire: FIRE_RUNE_ID,
	water: '5eba8681-16b8-4563-b017-22c80a84b35b'
} as const;
/**
 * "Discard 2 Arcane Abyss Spirits" (Arcane Synthesizer, Astrobiologist). Candidates
 * are the player's OTHER Arcane Abyss spirits — cost 7–9, the abyss-bag range (see
 * bags.ts ARCANE_ABYSS_COST_MIN/MAX) — excluding the spirit being awakened. The
 * owner picks which to discard; an invalid/absent selection auto-picks the first N.
 */
function discardAbyssSpirits(count: number): AwakenHandler {
	const candidates = (ctx: AwakenHandlerContext) =>
		ctx.player.spirits.filter(
			(s) => s.cost >= 7 && s.cost <= 9 && s.slotIndex !== ctx.spirit.slotIndex
		);
	return {
		check(ctx) {
			return candidates(ctx).length >= count
				? { ok: true }
				: { ok: false, reason: 'need_abyss_spirits' };
		},
		discardChoice(ctx) {
			const opts: AwakenDiscardOption[] = candidates(ctx).map((s) => ({
				ref: { kind: 'spirit', slotIndex: s.slotIndex },
				label: s.name
			}));
			return opts.length >= count
				? {
						count,
						options: opts,
						...(opts.length > count ? { requiresSelection: true as const } : {})
					}
				: null;
		},
		pay(ctx) {
			const valid = new Set(candidates(ctx).map((s) => s.slotIndex));
			const sel = selectionFrom(ctx);
			const refs: AwakenDiscardRef[] =
				sel &&
				sel.length === count &&
				sel.every((r) => r.kind === 'spirit' && valid.has(r.slotIndex))
					? sel
					: candidates(ctx)
							.slice(0, count)
							.map((s) => ({ kind: 'spirit', slotIndex: s.slotIndex }));
			discardRefs(ctx.player, refs, ctx.log);
		}
	};
}

/**
 * Moon Cultist — "Discard another Moon spirit." (Michael, 2026-12-23: "Moon cultist should awaken
 * by discarding another moon spirit". Until then: the Arcane Abyss visit while Fallen, like the
 * other Moon spirits.) Candidates are the player's other spirits of the Moon element, awake or
 * face-down. The owner picks which one; an absent or invalid selection takes the first. The spirit
 * leaves through the normal discard: the handler puts its slot in `queuedSpiritDiscards`, and the
 * runtime discards it right after the payment (its augments go with it, its discard effects fire,
 * the card goes back to its bag). Readings, not his words: any status (the Fallen requirement went
 * with the old condition); a face-down Moon spirit counts.
 */
function discardOtherMoonSpirit(): AwakenHandler {
	const candidates = (ctx: AwakenHandlerContext) =>
		ctx.player.spirits.filter((s) => (s.origins?.Moon ?? 0) > 0 && s.slotIndex !== ctx.spirit.slotIndex);
	return {
		check(ctx) {
			return candidates(ctx).length >= 1 ? { ok: true } : { ok: false, reason: 'need_other_moon_spirit' };
		},
		discardChoice(ctx) {
			const opts: AwakenDiscardOption[] = candidates(ctx).map((s) => ({
				ref: { kind: 'spirit', slotIndex: s.slotIndex },
				label: s.name
			}));
			return opts.length >= 1
				? { count: 1, options: opts, ...(opts.length > 1 ? { requiresSelection: true as const } : {}) }
				: null;
		},
		pay(ctx) {
			const valid = candidates(ctx);
			const sel = selectionFrom(ctx);
			const picked =
				sel && sel.length === 1 && sel[0].kind === 'spirit'
					? valid.find((s) => s.slotIndex === (sel[0] as { slotIndex: number }).slotIndex)
					: undefined;
			const gone = picked ?? valid[0];
			if (!gone) return;
			ctx.player.queuedSpiritDiscards = [...(ctx.player.queuedSpiritDiscards ?? []), gone.slotIndex];
			ctx.log.push(`Discarded ${gone.name} to awaken ${ctx.spirit.name}.`);
		}
	};
}

/**
 * The two numbers of a "Have N <Origin> Spirits, or discard M Arcane Abyss Spirits." text, or
 * null when the text does not have that shape.
 */
export function parseHaveOriginOrDiscard(
	text: string | undefined
): { need: number; discard: number; awakened?: boolean } | null {
	// "Have N awakened <Origin> Spirits" counts awakened spirits only (Michael, 2 December 2026: "for
	// all capstone spirits, their awakening requirement should be 6 Awakened water/fire/etc spirits").
	const awakened = /^\s*have\s+\d+\s+awakened\b/i.test(text ?? '') ? { awakened: true } : {};
	const match = /\bhave\s+(\d+)\b[^.,]*?spirits?\s*,?\s*or\s+discard\s+(\d+)\s+arcane\s+abyss\s+spirits?/i.exec(text ?? '');
	if (match) return { need: Number(match[1]), discard: Number(match[2]), ...awakened };
	// "Have N <Origin> Spirits." with no second half: the origin spirits are the only way
	// (`discard` 0 = there is no discard branch).
	const only = /^\s*have\s+(\d+)\b[^.,]*?spirits?\s*\.?\s*$/i.exec(text ?? '');
	return only ? { need: Number(only[1]), discard: 0, ...awakened } : null;
}

/**
 * "Have 7 <Origin> Spirits, or discard 3 Arcane Abyss Spirits." (Fire Queen; Ocean King;
 * Forest Queen). The first branch is free once the player holds `need` spirits of the origin
 * (awakened or not; the spirit itself counts). Since 2 December 2026 the game data reads "Have 6 awakened
 * <Origin> Spirits.": with the word "awakened" only face-up spirits of the origin count (so the face-down
 * capstone does not count itself). Otherwise the cost is the Abyss-spirit discard.
 * The two numbers are read from the catalog's awaken text (game data), so a data edit such as
 * "Have 5 …, or discard 2 …" is the rule; `need` / `discard` are used only when the text has no
 * numbers (the November 2026 text says 7 and 3, so old records replay unchanged).
 */
function haveOriginOrDiscardAbyss(origin: string, need: number, discard: number): AwakenHandler {
	const numbers = (ctx: AwakenHandlerContext) => {
		const awaken = ctx.catalog.spirits.find((s) => s.id === ctx.spirit.id)?.awaken;
		return (
			parseHaveOriginOrDiscard(awaken?.kind === 'text' ? awaken.text : undefined) ??
			({ need, discard } as { need: number; discard: number; awakened?: boolean })
		);
	};
	const fallbackFor = (ctx: AwakenHandlerContext) => discardAbyssSpirits(numbers(ctx).discard);
	const haveOrigin = (ctx: AwakenHandlerContext) =>
		ctx.player.spirits.reduce(
			(total, s) =>
				total + ((s.origins?.[origin] ?? 0) > 0 && (!numbers(ctx).awakened || !s.isFaceDown) ? 1 : 0),
			0
		) >= numbers(ctx).need;
	return {
		check(ctx) {
			if (haveOrigin(ctx)) return { ok: true };
			if (numbers(ctx).discard <= 0) return { ok: false, reason: 'need_origin_spirits' };
			const viaDiscard = fallbackFor(ctx).check(ctx);
			return viaDiscard.ok ? viaDiscard : { ok: false, reason: 'need_origin_spirits_or_abyss_spirits' };
		},
		discardChoice(ctx) {
			if (haveOrigin(ctx) || numbers(ctx).discard <= 0) return null;
			return fallbackFor(ctx).discardChoice?.(ctx) ?? null;
		},
		pay(ctx) {
			if (haveOrigin(ctx) || numbers(ctx).discard <= 0) return;
			fallbackFor(ctx).pay(ctx);
		}
	};
}

// ── The registry ──────────────────────────────────────────────────────────────

const IDS = AWAKEN_SPIRIT_IDS;
const KEYS = AWAKEN_PROGRESS_KEYS;

/**
 * Scripted text-awaken handlers, keyed by spirit id. A spirit here is satisfied
 * automatically by `awakenSpirit` (no manual confirm). Anything text-typed but
 * NOT here routes to {@link MANUAL_AWAKEN}.
 */
export const AWAKEN_HANDLERS: Record<string, AwakenHandler> = {
	// ── Category 1: state checks ──────────────────────────────────────────────
	// (Astrobiologist, Cosmic Guardian and the text cost of Arcane Huntress are not in the
	// November 2026 catalog: the first two spirits are gone, Tide Huntress (cafb6cfb) now has
	// a rune cost. Their ids/keys stay above for old replays only.)

	// ── Category 2: event progress flags ──────────────────────────────────────
	// Moon: The Corruptor — "Go to the Arcane Abyss. Do no location actions." (any status,
	// 2026-11-30). Shadow Fighter, Dark Mystic, World Ender, Night Witch — "While Fallen, do no
	// actions at the Arcane Abyss." (2026-12-26), and the owner must be Fallen at the moment of
	// awakening too (Michael, 2026-11-12: "For all moon spirits you need to be fallen to awaken
	// them", The Corruptor excepted).
	[IDS.shadowtaker]: progressFlagHandler(KEYS.shadowtaker, 'abyss_without_combat_required'),
	[IDS.moonrend]: fallenToAwaken(progressFlagHandler(KEYS.moonrend, 'abyss_while_fallen_without_actions_required')),
	[IDS.argentLoom]: fallenToAwaken(progressFlagHandler(KEYS.argentLoom, 'abyss_while_fallen_without_actions_required')),
	[IDS.contessa]: fallenToAwaken(progressFlagHandler(KEYS.contessa, 'abyss_while_fallen_without_actions_required')),
	// Night Witch — "While Evil, do no actions at the Arcane Abyss." (2026-12-27): Corrupt or Fallen, at the visit and when she awakens.
	[IDS.nightWitch]: evilToAwaken(progressFlagHandler(KEYS.nightWitch, 'abyss_while_evil_without_actions_required')),
	// Moon Cultist — "Discard another Moon spirit." (Michael, 2026-12-23; any status.)
	[IDS.moonCultist]: discardOtherMoonSpirit(),
	[IDS.veiledAcolyte]: goodToAwaken(progressFlagHandler(KEYS.veiledAcolyte, 'abyss_while_good_required')),

	// ── Category 3: combat / pvp event ────────────────────────────────────────
	// (Hollow Eyes / The Threefold Watcher, 70ed3fcd, is not in the design data since
	// 2026-11-11 22:53. Its id and progress key stay above for old replays only.)

	// ── Category 4: origin count OR Abyss discard ─────────────────────────────
	[IDS.caldera]: haveOriginOrDiscardAbyss('Fire Region', 7, 3),
	[IDS.stormKing]: haveOriginOrDiscardAbyss('Water Region', 7, 3),
	[IDS.hollowbloom]: haveOriginOrDiscardAbyss('Forest Region', 7, 3),

	// (Category 5, rune OR attack-dice discard, is empty: Raged Berserker awakens for 2 Fire Runes
	// as a rune cost since 2026-12-24. Her id stays in AWAKEN_SPIRIT_IDS for old records.)

	// ── Category 6: navigate-and-hold-back ────────────────────────────────────
	[IDS.travelingTrader]: progressFlagHandler(KEYS.travelingTrader, 'water_region_without_interactions_required'),

	// ── Category 7: a board count of named spirits ────────────────────────────
	// Apothecary Fairy — "Have 3 awakened Fairy Spirits." (Forest Fairy, Fire Fairy, Water Fairy)
	[IDS.fairyQueen]: haveAwakenedFairies(),

	// ── Category 8: an event at a location (2026-12-24) ───────────────────────
	// Mountain Monk — "Do a Spirit World Summon while you have no Cursed Spirits."
	[IDS.mountainMonk]: progressFlagHandler(KEYS.mountainMonk, 'spirit_world_summon_without_cursed_spirits_required'),

	// ── Category 9: a rune, paid while another player is at your location (2026-12-26) ──
	// Forest Fairy, Fire Fairy, Water Fairy — "Discard 1 <element> Rune while you are in the same
	// location as another player."
	[IDS.floralFairy]: discardRuneWithAnotherPlayer(FAIRY_RUNE_IDS.forest),
	[IDS.lanternFairy]: discardRuneWithAnotherPlayer(FAIRY_RUNE_IDS.fire),
	[IDS.tidalFairy]: discardRuneWithAnotherPlayer(FAIRY_RUNE_IDS.water)
};

/**
 * Text spirits intentionally routed to the manual-confirm path because the engine
 * lacks a deterministic way to script them. Owner/host resolves the condition by
 * hand and confirms via the `manualAwaken` command (which emits the verbatim DB
 * text as a prompt first). Empty today — every text spirit is scripted — but kept
 * as an exported Set so the coverage harness and the runtime share one allowlist.
 */
export const MANUAL_AWAKEN = new Set<string>([]);

/** True iff this spirit id has a scripted text-awaken handler. */
export function hasAwakenHandler(spiritId: string): boolean {
	return Object.prototype.hasOwnProperty.call(AWAKEN_HANDLERS, spiritId);
}

/**
 * Record cultivate-time awakening progress for the alignment/cultivate text
 * spirits (Contessa, Cosmic Guardian, Shadowtaker). Called from `applyCultivate`
 * for the acting seat at cultivate resolution time, so the flag reflects the
 * global alignment counts + the player's own alignment + summoned-spirit count at
 * that instant. Only sets a flag when the player actually holds the relevant
 * (face-down) spirit, so it never grants progress a player can't use.
 */
export function recordCultivateAwakenProgress(
	player: PrivatePlayerState,
	_allPlayers: PrivatePlayerState[]
): void {
	// No spirit of today's game awakens by a Cultivate. The three Fairies did ("Cultivate.",
	// November 2026); since 26 December 2026 they awaken by a rune paid while another player is at
	// the location (`discardRuneWithAnotherPlayer`). The call stays for a later text of this kind.
	player.awakenProgress ??= {};
}
