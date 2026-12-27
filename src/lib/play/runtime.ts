import { BASE_RUNES, RELIC_TO_RUNE, upgradeRelicRuneSlots } from './baseRunes';
import { activeReaders, applyReasoningPresence, isReasoningPresenceCommand } from './seatHistory';
import { REGION_ACTIONS_VERSION, upgradeRegionActionUses } from './regionRules';
import { regionText } from './regions';
import { WILDCARD_MAT_IDS } from './awakenConditions';
import { currentClassCounts, currentClassName } from './classNames';
import { isNavigationPowerId, navigationPowerPool, type NavigationPowerId } from './navigationPowers';
import { resolveNavigationPowerChoice, refreshNavigationPowerOffers, navigationPowerBlockers } from './navigationPowerEffects';
import { proposePowerTrade, respondPowerTrade } from './navigationPowerTrades';
import type { BagsData } from '$lib/types';
import type { CommandResult, GameActor, GameCommand, HistorySnapshotRow, BagSpiritSummary, LobbySeatState, MonsterPoolRow, PlayCatalog, PlayCatalogDie, PlayCatalogRune, PlayCatalogSpirit, PlayCatalogMonster, PlayerProjection, PlaySpirit, PrivatePlayerState, PublicGameState, RuntimeBagEntry, RuntimeBagsState, SeatColor, SpiritSourceBag, SpectatorProjection, MonsterDeckSummary, MonsterState } from './types';
import { SEAT_COLORS, SPIRIT_WORLD_LOCATIONS, ALL_DESTINATIONS, RUNE_CARRY_LIMIT, DEFAULT_NAVIGATION_DURATION_MS, DEADLINE_EXTENSION_MS, DEADLINE_MAX_EXTENSIONS, phaseDurationMs } from './types';
import { createRng, hashString, nextId, nextInt, type RngState } from './rng';
import { applySpiritWorldReward, type SpiritWorldRewardId } from './spiritWorldRewards';
import { hashGameState } from './stateHash';
import {
	CURSED_SPIRIT_DICE_TIER,
	difficulty3Restore,
	MONSTER_HAND_LIMIT,
	permanentMonsterHolder,
	DIFFICULTY_2_ENRAGED_KILLS,
	permanentMonsterHolders,
	pvpAllowedAt,
	SACRIFICE_MAX
} from './rules';
import { abyssDrawBlockedBy } from './abyssDrawOrder';
import { bagForSpiritCost, deckCopiesForCost, shuffleBag, SPIRIT_WORLD_BAG, ARCANE_ABYSS_BAG } from './bags';
import { initRoundLoop, tryAdvanceFromLocation, tryAdvanceFromBenefits, tryAdvanceFromAwakening, tryAdvanceFromCleanup, tryAdvanceFromEncounter, encounterAggressors, recomputeAwakenEligibility, autoAdvanceResolution, seatHasResolutionWork, forceAdvancePhase as forceAdvancePhaseMachine } from './phases';
import { gainBaseRune, offerRuneOfChoice, runeIdOfOrigin } from './effects/runeChoice';
import { resetCombatFlags, takeDamage, fightMonster, pvpVpForAttack, pvpVpPerCorrupted, resolveEncounterCombat } from './combat';
import { applyTrigger, applyCultivate, applyRest, awakenedClassCounts } from './effects/apply';
import { gainSpiritAugments, runAction, GENERIC_AUGMENT_RUNE_ID } from './effects/actions';
import { ownerAugmentCapacity, isSpiritAugmentClass } from './augments';
import { buildLocationInteractions, matchRewardCost, originRuneOptions, type ResolvedRune, type GainEffect, ABYSS_SUMMON_USED, monsterFightsLeft, plainsFightCredit, isAbyssSummonRow, monsterDrawsLeft, monsterDrawsAllowed, countMonsterDraw, locationRowAllowance, isMonsterFightRow, monsterFightTradeAt } from './locationInteractions';
import { buildMonsterRewards, rewardChoiceOf, rewardClaimCount } from './monsterRewards';
import { applyStatusChange } from './effects/status';
import { buildEffectContext, EMPTY_CATALOG } from './effects/context';
import { DECISION_RESOLVERS } from './effects/decisions';
import { applyGuardianStart, EMBERS_KIND, illuminaSummonRune, illuminaAbyssSummonRune, illuminaNoSpiritRune, navigatesWithAPlayer, offerPixiaNavigate, embersCard, isGuardian, lapseEmbersCard, NOX, NOX_ATTACK_VP, NOX_CORRUPT_VP, offerPetraTake, lapsePetraCard, petraRearranging, PETRA_PLACE_NAME, playableGuardians, ECLIPSE_CORRUPT_VP, eclipseDuelTarget } from './guardians';
import { awakePrinceSpirits } from './effects/classes/prince';
import { worldEnderVp } from './effects/classes/worldEnder';
import { upgradeNyraOptions } from './effects/classes/arcMage';
import { lapseOceanKingRedirect } from './effects/classes/deepSeaHunter';
import { decisionPickerSpec, diceReplacementError, validateDecisionSelection } from './decisionPicker';
import { keepPendingDice, pendingDiceReplacement, refreshDiceReplacements, replaceAttackDice } from './diceReplacement';
import { checkAwakenCondition, payAwakenCondition, needsManualAwaken } from './effects/awaken';
import { runesAreWild } from './effects/matMatch';
import { locationLabel } from './locations';
import { applyCorruptionEffects } from './effects/corruption';
import { AWAKEN_PROGRESS_KEYS, recordNoLocationActionAwakenProgress, recordSpiritWorldSummonAwakenProgress } from './effects/awakenHandlers';
import { STATUS_LADDER, isEvilAlignment, isEncounterAttacker, isEncounterDefender, setCorruptionDiscardObligation, settleUnpayableCorruptionDebt } from './types';

const DICE_GRID_START_X = -0.5;
const DICE_GRID_START_Z = 0;
const DICE_GRID_SPACING = 0.25;
const DICE_GRID_COLS = 5;
const MAT_ITEM_SLOT_POSITIONS = [
	{ x: 0.176, z: -0.034 },
	{ x: 0.013, z: -0.279 },
	{ x: -0.141, z: -0.515 },
	{ x: -0.284, z: -0.764 }
] as const;
const MAT_ITEM_RESERVE_START = { x: -0.42, z: -0.95 };
const MAT_ITEM_RESERVE_SPACING = 0.18;

/**
 * JSON-semantics deep clone WITHOUT the string round-trip. Produces byte-identical output to
 * JSON.parse(JSON.stringify(v)) for plain-JSON values — drops undefined/function/symbol-valued
 * keys, maps undefined/function/symbol array elements and non-finite numbers to null, preserves
 * key order — but ~5x faster on the game state (measured: 5.4k → 30k clones/s on a mid-game
 * state) because it skips serialize+parse entirely. The state is pure JSON (no Maps/Sets/Dates),
 * so the two are equivalent; parity is gated by sim/_parity.test.ts (byte-identical shards).
 */
function jsonClone<T>(v: T): T {
	if (v === null) return v;
	const t = typeof v;
	if (t === 'number') return (Number.isFinite(v as unknown as number) ? v : null) as unknown as T;
	if (t !== 'object') return v;
	if (Array.isArray(v)) {
		const n = new Array(v.length);
		for (let i = 0; i < v.length; i++) {
			const e = v[i];
			const et = typeof e;
			n[i] = e === undefined || et === 'function' || et === 'symbol' ? null : jsonClone(e);
		}
		return n as unknown as T;
	}
	const n: Record<string, unknown> = {};
	for (const k in v) {
		if (!Object.prototype.hasOwnProperty.call(v, k)) continue;
		const val = (v as Record<string, unknown>)[k];
		const vt = typeof val;
		if (val === undefined || vt === 'function' || vt === 'symbol') continue;
		n[k] = jsonClone(val);
	}
	return n as unknown as T;
}

export function cloneState(state: PublicGameState): PublicGameState {
	// The game state is fully JSON-serializable (no Maps/Sets/Dates/functions; the RNG is
	// {seed,cursor}), so a JSON round-trip is an exact deep clone. MEASURED faster than
	// structuredClone in the real self-play/bot-search loop (structuredClone regressed random
	// self-play 2.4→1.7 games/s — the structuredClone micro-bench win did not hold in situ).
	// The hot path avoids this entirely via `mutate:true`; this clone remains for dry-runs / search.
	//
	// `bags.history` is a derived snapshot that ALIASES the same bag objects already on
	// `state.bags` (buildHistoryBags copies references, not contents). JSON.stringify can't see
	// the aliasing, so it serializes every bag's contents TWICE — ~30% of clone cost (measured).
	// Since history is a pure function of the current bags (re-snapshotted at every bag mutation,
	// see the 8 `state.bags.history = buildHistoryBags(...)` sites) and is read only at the
	// persistence boundary (buildHistorySnapshotRows), we detach it before serializing and rebuild
	// it by reference on the clone — adding zero serialized bytes. Parity-gated by
	// sim/_parity.test.ts (byte-identical state vs the naive full clone across seeds).
	const history = state.bags?.history as BagsData | undefined;
	if (!history) return jsonClone(state);
	state.bags.history = undefined as unknown as BagsData; // transient detach (restored below; sync, unobservable)
	const cloned = jsonClone(state);
	state.bags.history = history; // restore original ref — contents were never mutated
	cloned.bags.history = buildHistoryBags(cloned.bags); // rebuild by reference: no extra serialized bytes
	return cloned;
}

function toBagEntry(spirit: PlayCatalogSpirit, guidSuffix: string): RuntimeBagEntry {
	return {
		name: spirit.name,
		guid: `play_${guidSuffix}_${spirit.id}`,
		id: spirit.id,
		cost: spirit.cost
	};
}

function buildHistoryBags(state: Omit<RuntimeBagsState, 'history'>): BagsData {
	return {
		hexSpirits: state.hexSpirits,
		monsters: state.monsters,
		abyssFallen: state.abyssFallen,
		stageDeck: state.stageDeck,
		purgeBags: state.purgeBags
	};
}

function createEmptyBags(): RuntimeBagsState {
	const base = {
		hexSpirits: { count: 0, contents: [] },
		monsters: { count: 0, contents: [] },
		abyssFallen: { count: 0, contents: [] },
		stageDeck: { count: 0, contents: [] },
		rewardHexes: { count: 0, contents: [] },
		purgeBags: [] as []
	};

	return {
		...base,
		history: buildHistoryBags(base)
	};
}

function createSeatRecord(guardianPool: string[]): Record<SeatColor, LobbySeatState> {
	const seats = {} as Record<SeatColor, LobbySeatState>;
	for (const seatColor of SEAT_COLORS) {
		seats[seatColor] = {
			seatColor,
			memberId: null,
			displayName: null,
			selectedGuardian: guardianPool.length === 0 ? null : null,
			isBot: false
		};
	}
	return seats;
}

/**
 * The starting rune (Michael, 2 December 2026: "players just start off with a rune of their origin
 * type." / "their player mat type"): one rune of the origin of the player's mat (guardian). A mat
 * whose origin has no rune (no origin, or one outside Fire, Forest, Mountain, Water, Sun, Moon)
 * gets one rune of the player's choice instead. Nobody starts with a wild Any Rune any more.
 */
function giveStartingRune(state: PublicGameState, player: PrivatePlayerState, catalog: PlayCatalog): void {
	const mat = catalog.guardians.find((g) => g.name === player.selectedGuardian);
	const runeId = runeIdOfOrigin(mat?.originId);
	if (runeId) gainBaseRune(player, runeId);
	else offerRuneOfChoice(state, player, 'Starting rune', []);
}

function buildPlayerState(seatColor: SeatColor, seat: LobbySeatState): PrivatePlayerState {
	return {
		playerColor: seatColor,
		displayName: seat.displayName,
		selectedGuardian: seat.selectedGuardian ?? 'Unknown Guardian',
		navigationDestination: null,
		brokenBarrier: 0,
		victoryPoints: 0,
		vpHistory: [],
		barrier: 4,
		maxBarrier: 4,
		statusLevel: 0,
		statusToken: STATUS_LADDER[0],
		corruptionCount: 0,
		spirits: [],
		monsterHand: [],
		pendingMonsterDraw: null,
		// The starting rune is added at the start of the game (giveStartingRune): the rune of the
		// player mat's type.
		mats: [],
		handDraws: [],
		pendingDraw: null,
		pendingReward: null,
		pendingAwakenReward: null,
		pendingCorruptionDiscard: null,
		pendingDrawQueue: [],
		spawnedDice: [],
		spawnedItems: [],
		spiritAugmentAttachments: [],
		pendingDestination: null,
		pendingNavigationPower: null,
		navigationPower: null,
		attackDice: [],
		initiative: 0,
		actionsUsedThisRound: [],
		awakenEligible: [],
		awakenOffers: [],
		awakenLocked: [],
		phaseReady: false,
		manualPrompts: [],
		pendingDecisions: [],
		lastAction: null,
		// Effect-framework fields (default 0/false ⇒ no behavior change).
		damageReduction: 0,
		deflect: 0,
		combatDamageBonus: 0,
		stunImmune: false,
		stunned: false,
		encounterVote: null,
		spiritAugments: 0,
		extraActions: {},
		// P4 per-combat flags (reset at the start of each combat).
		combatDamageMultiplier: 1,
		attackRollAdvantage: false,
		halveIncoming: false,
		skipTakeDamage: false,
		alwaysAttackFirst: false,
		// P5 per-turn / per-round flags (reset at navigation start each round).
		doubleRunes: false,
		redrawAvailable: false,
		becameTaintedThisRound: false,
		becameCorruptThisRound: false,
		becameFallenThisRound: false,
		corruptedThisRound: false,
		// P6 awakening-progress flags (event-driven text-awaken scripts).
		awakenProgress: {}
	};
}

function createInstanceId(rng: RngState, prefix: string): string {
	return nextId(rng, prefix);
}

function createDieRoll(rng: RngState, diceType: PlayCatalogDie['diceType']) {
	const faceCount = diceType === 'defense' ? 12 : 6;
	return {
		faceIndex: nextInt(rng, faceCount),
		rollRotation: {
			x: nextInt(rng, 360) * (Math.PI / 180),
			y: nextInt(rng, 360) * (Math.PI / 180),
			z: nextInt(rng, 360) * (Math.PI / 180)
		}
	};
}

function findCatalogDie(catalog: PlayCatalog, diceId: string): PlayCatalogDie | null {
	return catalog.dice.find((entry) => entry.id === diceId) ?? null;
}

function findCatalogRune(catalog: PlayCatalog, runeId: string): PlayCatalogRune | null {
	return catalog.mats.find((entry) => entry.id === runeId) ?? null;
}

function nextDicePosition(index: number) {
	const col = index % DICE_GRID_COLS;
	const row = Math.floor(index / DICE_GRID_COLS);
	return {
		x: DICE_GRID_START_X - col * DICE_GRID_SPACING,
		z: DICE_GRID_START_Z + row * DICE_GRID_SPACING
	};
}

function nextMatItemPosition(index: number) {
	if (index < MAT_ITEM_SLOT_POSITIONS.length) {
		const slot = MAT_ITEM_SLOT_POSITIONS[index]!;
		return { x: slot.x, z: slot.z };
	}

	const reserveIndex = index - MAT_ITEM_SLOT_POSITIONS.length;
	const col = reserveIndex % 3;
	const row = Math.floor(reserveIndex / 3);
	return {
		x: MAT_ITEM_RESERVE_START.x - col * MAT_ITEM_RESERVE_SPACING,
		z: MAT_ITEM_RESERVE_START.z - row * MAT_ITEM_RESERVE_SPACING
	};
}

function syncBarrierFromBrokenBarrier(player: PrivatePlayerState) {
	player.brokenBarrier = Math.max(0, Math.min(player.maxBarrier, player.brokenBarrier));
	player.barrier = Math.max(0, player.maxBarrier - player.brokenBarrier);
}

function buildInitialSpiritBag(
	catalog: PlayCatalog,
	sourceBag: SpiritSourceBag
): RuntimeBagEntry[] {
	// Partition by cost exactly like TTS's two filterSpiritsByCost(regular, …) calls:
	// cost 1–5 → Spirit World Bag, 7–9 → Arcane Abyss Bag, anything else (cost-6
	// boundary, cost-15 spirits) → no regular draw bag at all.
	// Seed `deckCopiesForCost` copies of each spirit (rev-2's rarity multiplier),
	// each with a distinct guid — so the Spirit World bag is large enough to last a
	// multiplayer game (cost 1–3 spirits appear twice) rather than one-of-each.
	const entries: RuntimeBagEntry[] = [];
	let seq = 0;
	for (const spirit of catalog.spirits) {
		if (bagForSpiritCost(spirit.cost) !== sourceBag) continue;
		const copies = deckCopiesForCost(spirit.cost, catalog.costDuplicates);
		for (let copy = 0; copy < copies; copy += 1) {
			seq += 1;
			entries.push(toBagEntry(spirit, String(seq).padStart(3, '0')));
		}
	}
	return entries;
}

/** Opening hand: each player begins with four Spirit World spirits, awakened. */
function drawStartingSpirits(
	state: PublicGameState,
	catalog: PlayCatalog,
	player: PrivatePlayerState
): void {
	const bag = state.bags.hexSpirits;
	for (let slotIndex = 1; slotIndex <= 4; slotIndex += 1) {
		const entry = bag.contents.shift();
		if (!entry?.id) break;
		const spirit = catalog.spirits.find((candidate) => candidate.id === entry.id);
		if (!spirit) continue;
		player.spirits.push({
			slotIndex,
			id: spirit.id,
			name: spirit.name,
			cost: spirit.cost,
			classes: spirit.classes,
			origins: spirit.origins,
			isFaceDown: false
		});
	}
	bag.count = bag.contents.length;
}

/**
 * Tests only (`startGame.openingSpirits`): make a seat's opening four include the spirits named in
 * `wanted`, after the normal deal. For each name the seat does not already hold, the first copy
 * still in the Spirit World bag is swapped with one of the seat's dealt spirits (the last slot that
 * is not itself wanted); the dealt spirit takes that copy's place in the bag. So the other seats'
 * opening hands are as dealt, the bag keeps its size and order, and no random number is drawn. A
 * name with no copy left in the bag (or not a Spirit World spirit) is skipped. An entry
 * `class:<Class>` stands for any spirit of that class (the first one in the bag's order).
 */
function seedOpeningSpirits(
	state: PublicGameState,
	catalog: PlayCatalog,
	player: PrivatePlayerState,
	wanted: string[]
): void {
	const bag = state.bags.hexSpirits;
	const kept = new Set<number>(); // slots that hold a wanted spirit
	for (const name of wanted) {
		// `class:<Class>` asks for any spirit of that class; anything else is a spirit's name.
		const cls = name.startsWith('class:') ? name.slice(6).trim() : null;
		const fits = (s: { name: string; classes?: Record<string, number> } | undefined): boolean =>
			!!s && (cls ? (s.classes?.[cls] ?? 0) > 0 : s.name === name);
		const held = player.spirits.find((s) => fits(s) && !kept.has(s.slotIndex));
		if (held) {
			kept.add(held.slotIndex);
			continue;
		}
		const at = bag.contents.findIndex((entry) => fits(catalog.spirits.find((c) => c.id === entry.id)));
		const spirit = at < 0 ? undefined : catalog.spirits.find((c) => c.id === bag.contents[at].id);
		const out = [...player.spirits].reverse().find((s) => !kept.has(s.slotIndex));
		if (!spirit || !out) continue;
		const outSpirit = catalog.spirits.find((c) => c.id === out.id);
		if (!outSpirit) continue;
		// The dealt spirit goes into the bag where the wanted copy was, under that copy's number.
		bag.contents[at] = toBagEntry(outSpirit, bag.contents[at].guid.split('_')[1] ?? 'seed');
		out.id = spirit.id;
		out.name = spirit.name;
		out.cost = spirit.cost;
		out.classes = spirit.classes;
		out.origins = spirit.origins;
		kept.add(out.slotIndex);
	}
}

function refillSingleMarketSlot(state: PublicGameState, slotIndex: number) {
	const next = state.bags.hexSpirits.contents.shift() ?? null;
	state.market[slotIndex].spiritId = next?.id ?? null;
	state.bags.hexSpirits.count = state.bags.hexSpirits.contents.length;
	state.bags.history = buildHistoryBags(state.bags);
}

function runtimeBagForSource(state: PublicGameState, sourceBag: SpiritSourceBag) {
	return sourceBag === ARCANE_ABYSS_BAG ? state.bags.abyssFallen : state.bags.hexSpirits;
}

function returnHandDrawsToBags(state: PublicGameState, player: PrivatePlayerState) {
	let returnedToWorld = false;
	let returnedToAbyss = false;
	for (const draw of player.handDraws) {
		if (draw.rewardId) {
			state.bags.rewardHexes ??= { count: 0, contents: [] };
			state.bags.rewardHexes.contents.push({ guid: draw.guid, name: draw.name ?? 'Reward Hex', rewardId: draw.rewardId, rewardLabel: draw.rewardLabel });
			state.bags.rewardHexes.count = state.bags.rewardHexes.contents.length;
			continue;
		}
		const sourceBag = draw.sourceBag === ARCANE_ABYSS_BAG ? ARCANE_ABYSS_BAG : SPIRIT_WORLD_BAG;
		runtimeBagForSource(state, sourceBag).contents.push({
			guid: draw.guid,
			id: draw.id,
			name: draw.name ?? 'Unknown Spirit',
			cost: draw.cost
		});
		if (sourceBag === ARCANE_ABYSS_BAG) returnedToAbyss = true;
		else returnedToWorld = true;
	}

	// TTS re-shuffles a bag whenever spirits go back into it (MarketLib reshuffles
	// on refill), so returned spirits don't sit predictably at the end of the bag.
	// Only reshuffle the bag(s) that actually received returns.
	if (returnedToWorld) shuffleBag(state.bags.hexSpirits.contents, state.rng);
	if (returnedToAbyss) shuffleBag(state.bags.abyssFallen.contents, state.rng);

	state.bags.hexSpirits.count = state.bags.hexSpirits.contents.length;
	state.bags.abyssFallen.count = state.bags.abyssFallen.contents.length;
	if (state.bags.rewardHexes) {
		shuffleBag(state.bags.rewardHexes.contents, state.rng);
		state.bags.rewardHexes.count = state.bags.rewardHexes.contents.length;
	}
	state.bags.history = buildHistoryBags(state.bags);
	player.handDraws = [];
	player.pendingDraw = null;
}

/** Illumina B (test-only guardian): a Spirit World Summon that ends with no spirit summoned gives her 1 Sun Rune.
 *  Call when a draw ends otherwise than by a summon, before the draw goes back to its bag. */
function illuminaDrawEnds(player: PrivatePlayerState): void {
	const draw = player.pendingDraw;
	if (!draw || draw.sourceBag === ARCANE_ABYSS_BAG || draw.summonedCount > 0) return;
	const line = illuminaNoSpiritRune(player);
	if (line) player.lastAction = { key: 'guardian', label: 'Illumina', log: [line] };
}

/**
 * Draw `drawCount` spirits from `sourceBag` into the player's hand and open a
 * pendingDraw (the DrawTray summon flow). Returns false (without mutating) when
 * the bag lacks enough spirits. Shared by the draw commands, reward-row summon
 * gains, and the draw queue.
 */
/** Draw size and summon limit of a summon from `sourceBag`: draw 4, summon 2 (Spirit World and
 *  Arcane Abyss). The Power Tidal Calling at the Water Region: draw 8. */
export function summonDrawSizes(
	sourceBag: SpiritSourceBag,
	catalog?: unknown,
	player?: Pick<PrivatePlayerState, 'navigationPower' | 'navigationDestination'> | null
): { draw: number; pick: number } {
	if (sourceBag !== ARCANE_ABYSS_BAG) {
		// Power "Tidal Calling", committed at the Water Region: draw 8.
		const tidalCalling =
			player?.navigationPower === 'tidal-calling' &&
			player.navigationDestination === 'Water Region';
		return { draw: tidalCalling ? 8 : 4, pick: 2 };
	}
	return { draw: 4, pick: 2 };
}

/** The log line of an Arcane Abyss Summon, with its sizes. */
function abyssSummonLogLine(catalog?: unknown): string {
	const { draw, pick } = summonDrawSizes(ARCANE_ABYSS_BAG, catalog);
	return `Summon from the Arcane Abyss — draw ${draw}, summon up to ${pick}.`;
}

function startDraw(
	state: PublicGameState,
	player: PrivatePlayerState,
	sourceBag: SpiritSourceBag,
	autoAwaken = false,
	sizes: { draw: number; pick: number } = summonDrawSizes(sourceBag)
): boolean {
	const requested = sizes.draw;
	const baseLimit = sizes.pick;
	const runtimeBag = runtimeBagForSource(state, sourceBag);
	// Draw as many as the bag can offer (a near-empty bag still lets you summon
	// fewer rather than the action silently doing nothing). Empty ⇒ no draw.
	// A summon draws spirits only (Michael, 2026-12-24: "i would remove the random
	// runes/barriers/non-spirit stuff from spirit world summon"). Until then one of the four cards
	// of a Spirit World Summon was a reward hex (a basic rune or "restore 2 Barrier").
	const drawCount = Math.min(requested, runtimeBag.contents.length);
	if (drawCount <= 0) return false;
	const summonLimit = Math.min(baseLimit, drawCount);
	const draws = runtimeBag.contents.splice(0, drawCount);
	player.handDraws = draws.map((entry) => ({
		guid: entry.guid,
		id: entry.id,
		name: entry.name,
		cost: entry.cost,
		sourceBag
	}));
	player.pendingDraw = { sourceBag, drawCount, summonLimit, summonedCount: 0, autoAwaken };
	runtimeBag.count = runtimeBag.contents.length;
	state.bags.history = buildHistoryBags(state.bags);
	// Mystic: "On a Spirit World or Abyss Summon, you may put all spirits back
	// and draw again." Arm the redraw the moment the fresh hand opens (when it is most
	// useful — before any pick), so the DrawTray surfaces the ↻ Redraw affordance.
	if ((awakenedClassCounts(player)['Mystic'] ?? 0) >= 1) {
		player.redrawAvailable = true;
	}
	return true;
}

export { rewardChoiceOf };

/** Begin a reward-granted draw now, or queue it behind the active one. */
function queueOrBeginDraw(
	state: PublicGameState,
	player: PrivatePlayerState,
	sourceBag: SpiritSourceBag,
	autoAwaken = false,
	catalog?: unknown
) {
	const sizes = summonDrawSizes(sourceBag, catalog, player);
	// Mountain Monk awakens by a Spirit World Summon done with no Cursed Spirit.
	if (sourceBag === SPIRIT_WORLD_BAG) recordSpiritWorldSummonAwakenProgress(player);
	if (player.pendingDraw || player.handDraws.length > 0) {
		player.pendingDrawQueue.push({
			sourceBag,
			drawCount: sizes.draw,
			summonLimit: sizes.pick,
			autoAwaken
		});
	} else {
		// No spirits left ⇒ silently skip (the reward simply yields no summon).
		startDraw(state, player, sourceBag, autoAwaken, sizes);
	}
}

/** Once the active draw resolves, auto-start the next queued draw (if any). */
function advanceDrawQueue(state: PublicGameState, player: PrivatePlayerState) {
	if (player.pendingDraw) return;
	while (player.pendingDrawQueue.length > 0) {
		const next = player.pendingDrawQueue.shift();
		// A queued draw keeps the sizes it was queued with.
		if (
			next &&
			startDraw(state, player, next.sourceBag, next.autoAwaken, {
				draw: next.drawCount,
				pick: next.summonLimit
			})
		)
			return;
		// bag shortage for this queued draw ⇒ drop it and try the next.
	}
}

/** Add a reward-gained rune to the player's rune slots, carrying its identity. Exported for tests. */
export function addGainedRune(player: PrivatePlayerState, rune: ResolvedRune, log?: string[]) {
	// "Any Spirit Augment" (ANY_AUGMENT_RUNE): a generic augment; its owner picks the type at placement.
	if (rune.runeId === GENERIC_AUGMENT_RUNE_ID) {
		gainSpiritAugments(player, [{ runeId: GENERIC_AUGMENT_RUNE_ID, name: 'Spirit Augment' }], log);
		return;
	}
	// An id of one of the removed relics resolves to a base rune (old data only).
	const runeId = RELIC_TO_RUNE[rune.runeId];
	const base = runeId ? BASE_RUNES[runeId] : undefined;
	if (base) rune = { runeId, name: base.name, originId: base.originId, classId: null, special: false, type: 'rune' };
	// Spirit augments (class-linked runes) never occupy rune slots — they wait in the
	// to-place pouch until the owner attaches one to a hex spirit. Origin runes take a
	// rune slot.
	if (rune.type === 'augment' && rune.classId) {
		gainSpiritAugments(player, [{ runeId: rune.runeId, name: rune.name, classId: rune.classId }], log);
		return;
	}
	player.mats.push({
		slotIndex: player.mats.length + 1,
		hasRune: true,
		id: rune.runeId,
		name: rune.name,
		type: rune.type,
		originId: rune.originId ?? undefined,
		classId: rune.classId ?? undefined,
		special: rune.special
	});
}

/** Runes the player is currently carrying (occupied slots). */
function heldRuneCount(player: PrivatePlayerState): number {
	return player.mats.filter((slot) => slot.hasRune).length;
}

/**
 * Apply one resolved reward gain to a player. Shared by the monster-reward
 * handler and the force-advance auto-claim. `choice` selects the option for a
 * `chooseRune` gain (ignored otherwise). Appends human-readable lines to `log`.
 */
function applyRewardGain(
	state: PublicGameState,
	seat: SeatColor,
	player: PrivatePlayerState,
	gain: GainEffect,
	choice: number,
	log: string[],
	catalog: PlayCatalog
): void {
	switch (gain.type) {
		case 'vp':
			player.victoryPoints += gain.amount;
			log.push(`Gained ${gain.amount} Victory Point${gain.amount === 1 ? '' : 's'}.`);
			break;
		case 'gainMaxBarrier': {
			const ctx = buildEffectContext({
				state,
				seat,
				player,
				trigger: 'onLocationInteraction',
				log,
				traitCount: 0,
				catalog
			});
			runAction(ctx, { kind: 'gainMaxBarrier', amount: gain.amount });
			break;
		}
		case 'attackDice': {
			// The engine's one dice-gain path: the cap of 10 and Druid apply as for any gain.
			const ctx = buildEffectContext({
				state,
				seat,
				player,
				trigger: 'onLocationInteraction',
				log,
				traitCount: 0,
				catalog
			});
			runAction(ctx, { kind: 'gainAttackDice', tier: gain.tier, amount: gain.amount });
			break;
		}
		case 'restoreBarrier': {
			// Restore barrier: flip broken-barrier tokens back to the intact side. Does NOT
			// raise max barrier — that requires a separate gain-max-barrier effect.
			const before = player.barrier;
			player.barrier = Math.min(player.maxBarrier, player.barrier + gain.amount);
			player.brokenBarrier = Math.max(0, player.maxBarrier - player.barrier);
			log.push(`Restored ${player.barrier - before} barrier.`);
			break;
		}
		case 'rune':
			log.push(`Gained ${gain.rune.name}.`);
			addGainedRune(player, gain.rune, log);
			break;
		case 'chooseRune': {
			const chosen = gain.options[choice] ?? gain.options[0];
			if (chosen) {
				log.push(`Gained ${chosen.name}.`);
				addGainedRune(player, chosen, log);
			}
			break;
		}
		case 'action':
			if (gain.action === 'spiritWorldSummon') {
				queueOrBeginDraw(state, player, SPIRIT_WORLD_BAG, false, catalog);
				log.push('Summon from the Spirit World — draw 4, summon up to 2.');
				illuminaSummonRune(player, log); // Illumina (guardian): 1 Sun Rune for a Spirit World Summon
			} else if (gain.action === 'abyssSummon') {
				queueOrBeginDraw(state, player, ARCANE_ABYSS_BAG, false, catalog);
				log.push(abyssSummonLogLine(catalog));
				illuminaAbyssSummonRune(player, log); // Illumina A (test-only guardian)
			} else if (gain.action === 'cultivate') {
				applyCultivate(state, seat, log, { catalog });
				awakenQueuedSpirits(state, seat, log, catalog);
			} else {
				applyRest(state, seat, log, { catalog });
			}
			break;
	}
}

/**
 * Auto-claim a player's pending monster reward: every reward on the card (the first
 * option of any "choose a rune" token). Used when the host force-advances the
 * Location phase so a timeout never silently forfeits rewards.
 */
function autoClaimReward(
	state: PublicGameState,
	seat: SeatColor,
	player: PrivatePlayerState,
	catalog: PlayCatalog
): void {
	const pending = player.pendingReward;
	if (!pending) return;
	const picks = buildMonsterRewards(pending.rewardTrack);
	const log: string[] = [];
	for (const opt of picks) {
		applyRewardGain(state, seat, player, opt.effect, 0, log, catalog);
	}
	player.pendingReward = null;
	player.lastAction = {
		key: 'reward',
		label: `${pending.monsterName} rewards`,
		log: log.length ? log : ['Claimed monster rewards.']
	};
}

/**
 * Apply a player's pending Awakening-Phase (Benefits) reward claim and clear it.
 * Shared by the `resolveAwakenReward` command and the deadline/force-advance drain
 * (which calls it with default picks so an idle player still receives their grants
 * rather than forfeiting them). Each corruption-stage choice is applied from the
 * split counts and basic-rune picks supplied by the claimant.
 */
function applyAwakenRewardClaim(
	state: PublicGameState,
	seat: SeatColor,
	player: PrivatePlayerState,
	taintedMaxBarrier: number,
	corruptMaxBarrier: number,
	corruptRunePicks: number[],
	fallenMaxBarrier: number,
	catalog: PlayCatalog
): void {
	const pending = player.pendingAwakenReward;
	if (!pending) return;
	const log: string[] = [];
	const ctx = buildEffectContext({
		state,
		seat,
		player,
		trigger: 'awakeningPhase',
		log,
		traitCount: 0,
		catalog
	});
	const runes = originRuneOptions();
	let runeCursor = 0;
	for (const grant of pending.grants) {
		if (grant.kind === 'taintedChoice') {
			// Cursed Spirit, Tainted: split the N units between max barrier and attack dice
			// (Basic).
			const maxBarrier = Math.max(0, Math.min(grant.amount, taintedMaxBarrier));
			const dice = grant.amount - maxBarrier;
			if (maxBarrier > 0) runAction(ctx, { kind: 'gainMaxBarrier', amount: maxBarrier });
			if (dice > 0)
				runAction(ctx, { kind: 'gainAttackDice', tier: CURSED_SPIRIT_DICE_TIER, amount: dice });
		} else if (grant.kind === 'corruptChoice') {
			const maxBarrier = Math.max(0, Math.min(grant.amount, corruptMaxBarrier));
			const runeCount = grant.amount - maxBarrier;
			if (maxBarrier > 0) runAction(ctx, { kind: 'gainMaxBarrier', amount: maxBarrier });
			for (let i = 0; i < runeCount; i += 1) {
				const pick = corruptRunePicks[runeCursor] ?? 0;
				runeCursor += 1;
				const rune = runes[Math.max(0, Math.min(runes.length - 1, pick))];
				if (rune) {
					log.push(`Gained ${rune.name}.`);
					addGainedRune(player, rune, log);
				}
			}
		} else if (grant.kind === 'fallenChoice') {
			const maxBarrier = Math.max(0, Math.min(grant.amount, fallenMaxBarrier));
			const augments = grant.amount - maxBarrier;
			if (maxBarrier > 0) runAction(ctx, { kind: 'gainMaxBarrier', amount: maxBarrier });
			if (augments > 0) runAction(ctx, { kind: 'gainAugment', amount: augments });
		} else if (grant.kind === 'augment') {
			if (grant.amount > 0) runAction(ctx, { kind: 'gainAugment', amount: grant.amount });
		} else if (grant.kind === 'attackDice') {
			if (grant.amount > 0)
				runAction(ctx, { kind: 'gainAttackDice', tier: grant.tier, amount: grant.amount });
		} else if (grant.kind === 'vp') {
			if (grant.amount > 0) runAction(ctx, { kind: 'gainVP', amount: grant.amount });
		}
	}
	player.pendingAwakenReward = null;
	player.lastAction = {
		key: 'awaken-reward',
		label: 'Benefits',
		log: log.length ? log : ['Claimed Awakening-Phase rewards.']
	};
}

/**
 * Before a forced/timed-out phase advance, drain any in-progress Location-phase
 * reward/draw so it isn't abandoned mid-resolution (which would leak the drawn
 * spirits out of their bag). Shared by the host `forceAdvancePhase` command and
 * the server's deadline enforcement so both behave identically.
 */
function drainPendingBeforeAdvance(state: PublicGameState, catalog: PlayCatalog): void {
	if (state.phase === 'encounter') {
		// A defender's dice choice can be the last thing holding an already
		// unanimous attack. A timeout must not silently cancel that combat.
		const held = new Set<string>();
		for (const seat of state.activeSeats) {
			const p = state.players[seat];
			if (!p || !pendingDiceReplacement(p)) continue;
			if (p.navigationDestination) held.add(p.navigationDestination);
			keepPendingDice(p);
		}
		for (const location of held) resolveEncounterLocationIfReady(state, catalog, location);
		return;
	}
	// In the Location phase, return any in-progress reward/draw to its bag so it is not
	// abandoned mid-resolution. (Corruption is no longer resolved here — it's a cleanup
	// ritual now.)
	if (state.phase === 'location') {
		for (const seat of state.activeSeats) {
			const seatPlayer = state.players[seat];
			if (!seatPlayer) continue;
			// Auto-claim any unclaimed monster reward FIRST (so a reward summon's draw is
			// then returned below rather than leaking out of its bag).
			if (seatPlayer.pendingReward) {
				autoClaimReward(state, seat, seatPlayer, catalog);
			}
			if (seatPlayer.handDraws.length > 0 || seatPlayer.pendingDraw) {
				illuminaDrawEnds(seatPlayer);
				returnHandDrawsToBags(state, seatPlayer);
			}
			seatPlayer.pendingDrawQueue = [];
		}
		return;
	}
	// In the Benefits phase, auto-claim any unclaimed Awakening-Phase rewards with default
	// picks (all-Enchanted Tainted split, first rune) so an idle/disconnected player still
	// receives their grants instead of forfeiting them — and the claim gate can never deadlock.
	if (state.phase === 'benefits') {
		for (const seat of state.activeSeats) {
			const seatPlayer = state.players[seat];
			if (!seatPlayer?.pendingAwakenReward) continue;
			applyAwakenRewardClaim(state, seat, seatPlayer, 0, 0, [], 0, catalog);
		}
		return;
	}
	// In the Cleanup phase, auto-resolve any outstanding corruption ritual so an
	// idle/disconnected player can never deadlock the round: restore barrier to full + auto-discard
	// the highest-slot spirits until the owed count is satisfied + clear the obligation.
	if (state.phase === 'cleanup') {
		for (const seat of state.activeSeats) {
			const seatPlayer = state.players[seat];
			if (!seatPlayer) continue;
			autoResolveCorruptionDiscard(state, seat, seatPlayer, catalog);
		}
	}
}

/**
 * Timeout fallback for the forced corruption discard. Auto-resolves it so the round can never
 * deadlock: auto-discards the highest-slot spirits (returning each to its source bag, exactly
 * like the `discardSpirit` command) until `pendingCorruptionDiscard.count` is satisfied, then
 * clears the obligation. Used only by the deadline / host-force-advance drain. (Corruption
 * already restored the player's barrier instantly in takeDamage — there is no restore to apply here.)
 */
function autoResolveCorruptionDiscard(
	state: PublicGameState,
	seat: SeatColor,
	player: PrivatePlayerState,
	catalog?: PlayCatalog
): void {
	const obligation = player.pendingCorruptionDiscard;
	if (!obligation) return;
	if (obligation.count <= 0) {
		player.pendingCorruptionDiscard = null;
		return;
	}
	let owed = Math.min(obligation.count, player.spirits.length);
	while (owed > 0 && player.spirits.length > 0) {
		// Pick the highest slot index — the OLD trim behavior.
		const victim = [...player.spirits].sort((a, b) => b.slotIndex - a.slotIndex)[0];
		player.spirits = player.spirits.filter((entry) => entry.slotIndex !== victim.slotIndex);
		player.spiritAugmentAttachments = (player.spiritAugmentAttachments ?? []).filter(
			(attachment) => attachment.spiritSlotIndex !== victim.slotIndex
		);
		const sourceBag =
			bagForSpiritCost(victim.cost) ?? (victim.isFaceDown ? ARCANE_ABYSS_BAG : SPIRIT_WORLD_BAG);
		const runtimeBag = runtimeBagForSource(state, sourceBag);
		runtimeBag.contents.push({
			name: victim.name,
			guid: nextId(state.rng, 'discard'),
			id: victim.id,
			cost: victim.cost
		});
		shuffleBag(runtimeBag.contents, state.rng);
		runtimeBag.count = runtimeBag.contents.length;
		if (!victim.isFaceDown) {
			const discardLog: string[] = [];
			applyTrigger(state, seat, 'onSpiritDiscard', discardLog, {
				catalog,
				counts: victim.classes ?? {}
			});
			if (discardLog.length > 0)
				player.lastAction = { key: 'discard', label: 'Discard', log: discardLog };
		}
		owed -= 1;
	}
	state.bags.history = buildHistoryBags(state.bags);
	player.pendingCorruptionDiscard = null;
}

/**
 * Server-authoritative, host-INDEPENDENT phase advance, used when a phase runs past
 * its {@link PublicGameState.phaseDeadline}. Identical to the host `forceAdvancePhase`
 * command minus the host check — the caller (the server boundary) owns the clock
 * comparison so the reducer stays pure. Mutates `state` in place and bumps the
 * revision so the persistence CAS sees a change. No-op unless the game is active.
 */
export function applyDeadlineAdvance(state: PublicGameState, catalog: PlayCatalog): void {
	if (state.status !== 'active') return;
	drainPendingBeforeAdvance(state, catalog);
	forceAdvancePhaseMachine(state, catalog);
	state.revision += 1;
}

/**
 * Location-phase seats that still hold an obligation a forced advance would silently
 * auto-resolve. Mirrors the `endLocationActions` legality guard (`legality.ts`) EXACTLY —
 * "the deadline can't advance past it" is the server-side twin of "the player can't end
 * their turn with it open": an unclaimed monster reward (whose auto-claim silently makes
 * `chooseRune` picks), an in-flight draw / summon, unresolved combat, or a payable
 * corruption discard. Empty outside the Location phase. Pure — the caller decides who among
 * these is a present human.
 */
function locationDeadlineBlockingSeats(state: PublicGameState): SeatColor[] {
	if (state.phase !== 'location') return [];
	const inUnresolvedCombat = new Set<SeatColor>();
	for (const combat of state.combats) {
		if (combat.step === 'resolved') continue;
		for (const side of combat.sides) {
			if (side.seat) inUnresolvedCombat.add(side.seat);
		}
	}
	return state.activeSeats.filter((seat) => {
		const p = state.players[seat];
		if (!p) return false;
		if (pendingDiceReplacement(p)) return true;
		if (p.pendingReward || p.navigationPowerOffers?.length || p.pendingNavigationTrade) return true;
		if (inUnresolvedCombat.has(seat)) return true;
		if (p.pendingDraw || (p.handDraws?.length ?? 0) > 0 || (p.pendingDrawQueue?.length ?? 0) > 0)
			return true;
		if (p.pendingCorruptionDiscard && p.spirits.length > 0) return true;
		return false;
	});
}

/**
 * Seats that still hold an honest-choice obligation a forced advance would silently
 * resolve, for whichever phase can be extended. Dispatches per phase:
 *   - Location → {@link locationDeadlineBlockingSeats} (endLocationActions legality twin).
 *   - Benefits / Awakening / Cleanup → {@link seatHasResolutionWork}, the exact engine-side
 *     definition of "this seat has real resolution work" (phases.ts) that already gates
 *     auto-ready — so extending mirrors each phase's own commit/holdout guards: an unclaimed
 *     Benefits reward (auto-defaulted split + rune picks), an un-flipped Awakening spirit /
 *     decision / augment, or a Cleanup rune overflow / payable corruption sacrifice.
 * At reveal, an attack-dice choice can hold a defender's combat. Pure — the caller
 * decides who is present.
 */
export function deadlineBlockingSeats(state: PublicGameState): SeatColor[] {
	if (state.phase === 'location') return locationDeadlineBlockingSeats(state);
	if (state.phase === 'benefits' || state.phase === 'awakening' || state.phase === 'cleanup')
		return state.activeSeats.filter((seat) => seatHasResolutionWork(state, seat));
	return state.activeSeats.filter((seat) => !!pendingDiceReplacement(state.players[seat]));
}

/**
 * Give an actively responding player a fresh clock whenever their accepted command leaves
 * an honest-choice obligation open. The Location deadline/extension budget belongs to the
 * whole phase, but combat can consume most of it before a kill opens `pendingReward`; claiming
 * an Abyss Summon then replaces that reward with `pendingDraw`. Without refreshing here, the
 * next server poll can exhaust the OLD budget and force-advance before the player can click the
 * reward or choose a spirit. Empty summons create no pending draw and therefore do not refresh
 * (there is genuinely nothing left to interact with).
 *
 * Pure with an injected clock. It does not bump revision because it is called while persisting
 * an already-successful command, whose reducer result has bumped revision itself.
 */
export function refreshActiveChoiceDeadline(
	state: PublicGameState,
	seat: SeatColor,
	now: number
): boolean {
	if (!deadlineBlockingSeats(state).includes(seat)) return false;
	state.phaseDeadlineExtensions = 0;
	state.phaseDeadline = now + phaseDurationMs(state.phase);
	return true;
}

/**
 * Resolve a phase deadline that has PASSED (the caller owns the clock comparison, so
 * the reducer stays clock-free — `now` is injected). If a present, non-bot seat still
 * holds a blocking obligation for an extendable phase and the grace budget remains,
 * re-stamp a short extension ({@link DEADLINE_EXTENSION_MS}) instead of advancing — an
 * active player mid-choice is never yanked and nothing is silently picked for them.
 * Otherwise force-advance (the anti-deadlock backstop; auto-resolve allowed — deadlock
 * beats hostage). The budget ({@link PublicGameState.phaseDeadlineExtensions}) is
 * per-phase-entry, so each extendable phase gets its own fresh grace.
 *
 * `botSeats` are excluded from the "present human" set: bots resolve their obligations
 * during their own tick, so a bot-held obligation must advance immediately (extending would
 * stall bot games). Returns whether it `extended` (deadline moved, no advance) or `advanced`.
 */
export function resolvePassedDeadline(
	state: PublicGameState,
	catalog: PlayCatalog,
	now: number,
	botSeats: readonly SeatColor[]
): 'extended' | 'advanced' {
	if (state.status === 'active') {
		const humanBlocking = deadlineBlockingSeats(state).filter((seat) => !botSeats.includes(seat));
		if (humanBlocking.length > 0 && state.phaseDeadlineExtensions < DEADLINE_MAX_EXTENSIONS) {
			state.phaseDeadlineExtensions += 1;
			state.phaseDeadline = now + DEADLINE_EXTENSION_MS;
			state.revision += 1;
			return 'extended';
		}
	}
	applyDeadlineAdvance(state, catalog);
	return 'advanced';
}

function firstOpenSpiritSlot(player: PrivatePlayerState) {
	return Array.from({ length: 7 }, (_, index) => index + 1).find(
		(index) => !player.spirits.some((candidate) => candidate.slotIndex === index)
	);
}

/**
 * Discard one spirit from a player's board (the `discardSpirit` command, and the spirit a summon
 * replaces when all spirit slots are full): remove it and its augment, fire its discard effects
 * when it is awake, and return the card to the bag it came from (reshuffled). Returns the effect
 * log lines.
 */
function discardBoardSpirit(
	state: PublicGameState,
	seat: SeatColor,
	spirit: PlaySpirit,
	catalog: PlayCatalog
): string[] {
	const player = state.players[seat]!;
	const sourceBag =
		bagForSpiritCost(spirit.cost) ?? (spirit.isFaceDown ? ARCANE_ABYSS_BAG : SPIRIT_WORLD_BAG);

	// Remove it from the tableau (freeing the slot for a new summon) and drop
	// any runes attached to that slot.
	player.spirits = player.spirits.filter((entry) => entry.slotIndex !== spirit.slotIndex);
	player.spiritAugmentAttachments = (player.spiritAugmentAttachments ?? []).filter(
		(attachment) => attachment.spiritSlotIndex !== spirit.slotIndex
	);
	const discardLog: string[] = [];
	if (!spirit.isFaceDown) {
		applyTrigger(state, seat, 'onSpiritDiscard', discardLog, {
			catalog,
			counts: spirit.classes ?? {}
		});
	}

	// Return the card to the bag it came from (face-down ⇒ Arcane Abyss,
	// otherwise by cost) and reshuffle so it isn't predictably drawn next.
	const runtimeBag = runtimeBagForSource(state, sourceBag);
	runtimeBag.contents.push({
		name: spirit.name,
		guid: nextId(state.rng, 'discard'),
		id: spirit.id,
		cost: spirit.cost
	});
	shuffleBag(runtimeBag.contents, state.rng);
	runtimeBag.count = runtimeBag.contents.length;
	state.bags.history = buildHistoryBags(state.bags);
	return discardLog;
}

/**
 * Pay the Great Plains Monster Fight trade once (2 basic runes): the payment gives 1 monster draw
 * from any deck and 1 monster fight this round (Michael, 2026-12-15: "a two-rune cost to draw a
 * monster card and do a monster fight"). Returns null when the player cannot pay.
 */
function payPlainsFight(
	state: PublicGameState,
	player: PrivatePlayerState,
	trade: { cost: Parameters<typeof matchRewardCost>[0]; rowIndex: number },
	costChoices: number[] | undefined
): { runes: number; paid: string[] } | 'petra' | null {
	if (petraRearranging(state, player)) return 'petra';
	const matched = matchRewardCost(trade.cost, player.mats, costChoices, { runesWild: runesAreWild(player) });
	if (!matched.ok) return null;
	const paid: string[] = [];
	for (const arrayIndex of matched.consumedArrayIndexes) {
		const slot = player.mats[arrayIndex];
		if (!slot) continue;
		slot.hasRune = false;
		paid.push(slot.name ?? 'rune');
	}
	const credit = plainsFightCredit(player, state.round);
	player.plainsFight = { round: state.round, draws: credit.draws + 1, fights: credit.fights + 1 };
	player.actionsUsedThisRound.push(`row:${trade.rowIndex}`);
	return { runes: paid.length, paid };
}

/** Prince: "After a combat in which you defeat an enemy, discard this spirit." */
function discardSpentPrinces(state: PublicGameState, seat: SeatColor, catalog: PlayCatalog | undefined): string[] {
	const player = state.players[seat];
	if (!player) return [];
	const log: string[] = [];
	for (const prince of awakePrinceSpirits(player)) {
		log.push(`${seat} Fire Assassin: defeated an enemy — ${prince.name} is discarded.`);
		log.push(...discardBoardSpirit(state, seat, prince, catalog ?? EMPTY_CATALOG));
	}
	return log;
}

function refillEmptyMarketSlots(state: PublicGameState) {
	for (const slot of state.market) {
		if (!slot.spiritId) {
			refillSingleMarketSlot(state, slot.index);
		}
	}
}

function ensurePlayerCollections(player: PrivatePlayerState) {
	// Migrate saved spirit traits and bound augments without changing their IDs.
	for (const spirit of player.spirits ?? [])
		spirit.classes = currentClassCounts(spirit.classes ?? {}, spirit);
	for (const augment of player.unplacedAugments ?? []) {
		if (augment.hostClass) augment.hostClass = currentClassName(augment.hostClass);
	}
	// Placed Spirit Augments count toward class totals by className (Soul Weaver → Mystic, …).
	for (const attachment of player.spiritAugmentAttachments ?? []) {
		if (typeof attachment.className === 'string')
			attachment.className = currentClassName(attachment.className);
	}

	player.handDraws ??= [];
	player.vpHistory ??= [];
	player.mats ??= [];
	player.spirits ??= [];
	player.spawnedDice ??= [];
	player.spawnedItems ??= [];
	player.spiritAugmentAttachments ??= [];
	player.unplacedAugments ??= [];
	player.pendingDraw ??= null;
	player.monsterHand ??= [];
	player.pendingMonsterDraw ??= null;
	player.pendingReward ??= null;
	player.pendingAwakenReward ??= null;
	player.pendingCorruptionDiscard ??= null;
	player.pendingDrawQueue ??= [];
	// Rules-engine fields (tolerate states persisted before these existed).
	player.attackDice ??= [];
	player.actionsUsedThisRound ??= [];
	player.awakenEligible ??= [];
	player.awakenOffers ??= [];
	player.awakenLocked ??= [];
	player.manualPrompts ??= [];
	player.pendingDecisions ??= [];
	for (const decision of player.pendingDecisions) upgradeNyraOptions(decision);
	player.initiative ??= 0;
	player.phaseReady ??= false;
	player.pendingDestination ??= null;
	player.powerInventory ??= [];
	player.pendingPowerDrafts ??= [];
	player.navigationPowerOffers ??= [];
	player.pendingNavigationTrade ??= null;
	player.pendingNavigationPower ??= null;
	player.navigationPower ??= null;
	player.lastAction ??= null;
	// Effect-framework fields (tolerate snapshots persisted before these existed).
	player.damageReduction ??= 0;
	player.deflect ??= 0;
	player.combatDamageBonus ??= 0;
	player.stunImmune ??= false;
	player.stunned ??= false;
	player.encounterVote ??= null;
	player.spiritAugments ??= 0;
	// Back-compat: `blood`→`brokenBarrier` and `maxTokens`→`maxBarrier` renamed these JSON
	// keys. Copy the legacy keys forward so in-flight saved games still load.
	{
		const legacy = player as unknown as { blood?: number; maxTokens?: number };
		if (player.brokenBarrier === undefined && legacy.blood !== undefined)
			player.brokenBarrier = legacy.blood;
		if (player.maxBarrier === undefined && legacy.maxTokens !== undefined)
			player.maxBarrier = legacy.maxTokens;
	}
	// Broken barrier is now derived (maxBarrier − barrier); strip any stale standalone
	// field from states persisted before that change.
	delete (player as unknown as { arcaneBlood?: number }).arcaneBlood;
	player.extraActions ??= {};
	// P4 per-combat flags.
	player.combatDamageMultiplier ??= 1;
	player.attackRollAdvantage ??= false;
	player.halveIncoming ??= false;
	player.skipTakeDamage ??= false;
	player.alwaysAttackFirst ??= false;
	// P5 per-turn / per-round flags.
	player.doubleRunes ??= false;
	player.redrawAvailable ??= false;
	player.becameTaintedThisRound ??= false;
	player.becameCorruptThisRound ??= false;
	player.becameFallenThisRound ??= false;
	player.corruptedThisRound ??= false;
	// P6 awakening-progress flags.
	player.awakenProgress ??= {};
}

/**
 * Backfill rules-engine fields on a state that may have been persisted before
 * those fields existed (or created via the legacy lobby path). Keeps the reducer
 * and projection robust against older JSON snapshots.
 */
export function ensureStateShape(state: PublicGameState): PublicGameState {
	upgradeRegionActionUses(state);
	upgradeRelicRuneSlots(state);
	state.rng ??= createRng(hashString(state.roomCode));
	state.phase ??= 'navigation';
	state.navigation ??= {};
	state.revealedDestinations ??= false;
	// `null` is a valid value (no-limit timer), so default only when the key is absent
	// (old persisted state) — never coalesce an intentional null back to the default.
	if (state.navigationDurationMs === undefined) {
		state.navigationDurationMs = DEFAULT_NAVIGATION_DURATION_MS;
	}
	state.navigationDeadline ??= null;
	state.navigationFullDeadline ??= null;
	state.phaseDeadline ??= null;
	state.phaseDeadlineExtensions ??= 0;
	state.locationOccupancy ??= {};
	state.combats ??= [];
	state.winnerSeat ??= null;
	for (const seat of state.activeSeats ?? []) {
		const player = state.players[seat];
		if (!player) continue;
		ensurePlayerCollections(player);
		// Rooms saved before the round-boundary fix may still hold a stale redirect.
		if (state.phase === 'navigation' && !state.revealedDestinations) lapseOceanKingRedirect(player);
	}
	return state;
}

function activePlayerForActor(
	state: PublicGameState,
	actor: GameActor
): { seatColor: SeatColor; player: PrivatePlayerState } | null {
	const seatColor = actor.seatColor;
	if (!seatColor) return null;
	const player = state.players[seatColor];
	if (!player) return null;
	ensurePlayerCollections(player);
	return { seatColor, player };
}

/** The releaseSeat reducer's "nothing to release" rejection message. Exported as
 *  a constant because the HTTP layer erases the machine code (`seat_missing`)
 *  when it rethrows reducer rejections — leaveRoomAsUser matches THIS message to
 *  tell the one benign already-unseated case apart from real failures (which
 *  must fail closed rather than delete a membership out from under a seat). */
export const SEAT_MISSING_MESSAGE = 'No claimed seat found for this member.';

function failure(code: string, message: string): CommandResult {
	return {
		ok: false,
		error: { code, message }
	};
}

function success(state: PublicGameState): CommandResult {
	state.revision += 1;
	return { ok: true, state };
}

function occupiedSeatForMember(state: PublicGameState, memberId: string): SeatColor | null {
	for (const seatColor of SEAT_COLORS) {
		if (state.seats[seatColor].memberId === memberId) return seatColor;
	}
	return null;
}

function selectedGuardianTaken(
	state: PublicGameState,
	guardianName: string,
	excludeSeat: SeatColor | null
) {
	return SEAT_COLORS.some((seatColor) => {
		if (seatColor === excludeSeat) return false;
		return state.seats[seatColor].selectedGuardian === guardianName;
	});
}

function makeGameId(rng: RngState, now = new Date()): string {
	const pad = (value: number) => String(value).padStart(2, '0');
	const y = now.getUTCFullYear();
	const m = pad(now.getUTCMonth() + 1);
	const d = pad(now.getUTCDate());
	const hh = pad(now.getUTCHours());
	const mm = pad(now.getUTCMinutes());
	const ss = pad(now.getUTCSeconds());
	const random = nextInt(rng, 10000).toString().padStart(4, '0');
	return `game_${y}${m}${d}_${hh}${mm}${ss}_${random}`;
}

/** Abyss deck for a catalog monster: the card's `stage` (1, 2 or 3), so a Barrier edit never moves a
 *  card to another deck. A card with no stage goes by its Barrier: 1–3 → Difficulty 1, 4–7 → 2, 8+ → 3. */
export function monsterDifficulty(
	monster: { barrier: number; stage?: number },
	catalog?: unknown
): 1 | 2 | 3 {
	if (monster.stage === 1 || monster.stage === 2 || monster.stage === 3)
		return monster.stage;
	if (monster.barrier >= 8) return 3;
	if (monster.barrier >= 4) return 2;
	return 1;
}

/** Deck names shown on the card backs; also name cards whose catalog name is only a code. */
export const MONSTER_DECK_NAMES: Record<1 | 2 | 3, string> = { 1: 'Restless', 2: 'Ravenous', 3: 'Calamity' };

/** The catalog's placeholder names ("S1Monster") are codes, not names; show the deck instead. */
function monsterCardName(name: string, difficulty: 1 | 2 | 3): string {
	return /^s\d+monster$/i.test(name.trim()) ? `${MONSTER_DECK_NAMES[difficulty]} Monster` : name;
}

/** A monster card in play. Its catalog `barrier` (damage to defeat it) is tracked in hp/maxHp. */
export function monsterCardFromCatalog(
	monster: PlayCatalogMonster,
	catalog?: unknown
): MonsterState {
	const difficulty = monsterDifficulty(monster, catalog);
	return {
		id: monster.id,
		name: monsterCardName(monster.name, difficulty),
		hp: monster.barrier,
		maxHp: monster.barrier,
		difficulty,
		damage: monster.damage,
		rewardTrack: [...monster.rewardTrack],
		// A kill grants every reward on the card; the catalog's choose_amount is ignored.
		chooseAmount: rewardClaimCount(monster.rewardTrack),
		livesRemaining: 1,
		livesTotal: 1,
		ladderIndex: monster.order,
		ladderMax: 0,
		// A monster's initiative is not on the card: it rolls its die in each fight (combat.ts rollMonsterInitiative).
		...(monster.permanent ? { permanent: true } : {}),
		// The ability of a Difficulty 3 card that is not the permanent monster: Barrier restored after a fight it survives.
		...(!monster.permanent && difficulty3Restore(difficulty) > 0 ? { restoreAfterCombat: difficulty3Restore(difficulty) } : {}),
		// A Difficulty 3 card takes 2 less damage from a Corrupt player, 5 less from a Fallen player (rules.ts difficulty3DamageReduction); not the permanent monster.
		...(!monster.permanent && difficulty === 3 ? { statusDamageReduction: true as const } : {}),
		// A Difficulty 2 card is stronger against a player who has defeated 2 Difficulty 2 cards (rules.ts difficulty2Enraged).
		// Difficulty 1 deck cards have it too and count Difficulty 1 defeats (12 December 2026).
		...(!monster.permanent && (difficulty === 1 || difficulty === 2) ? { enragedAfterKills: DIFFICULTY_2_ENRAGED_KILLS } : {})
	};
}

/** The catalog's permanent monster (see PlayCatalogMonster.permanent), if it has one. */
export function permanentMonsterOf(
	catalog: Pick<PlayCatalog, 'monsters'> | null | undefined
): PlayCatalogMonster | undefined {
	return (catalog?.monsters ?? []).find((m) => m.permanent);
}

/** Victory Points a kill of `monster` grants (every VP reward on the card). */
function rewardVp(monster: PlayCatalogMonster): number {
	return buildMonsterRewards(monster.rewardTrack).reduce(
		(sum, option) => sum + (option.effect.type === 'vp' ? option.effect.amount : 0),
		0
	);
}

/** Arcane Abyss Summons a kill of `monster` grants. */
function rewardSummons(monster: PlayCatalogMonster): number {
	return buildMonsterRewards(monster.rewardTrack).filter(
		(option) => option.effect.type === 'action' && option.effect.action === 'abyssSummon'
	).length;
}

/** Short reward-kind label for the card backs. */
function rewardKind(effect: ReturnType<typeof buildMonsterRewards>[number]['effect']): string {
	switch (effect.type) {
		case 'vp':
			return 'VP';
		case 'action':
			return effect.action === 'abyssSummon' ? 'Abyss Summon' : 'Action';
		case 'chooseRune':
		case 'rune':
			return 'Rune';
		case 'restoreBarrier':
			return 'Restore Barrier';
		case 'gainMaxBarrier':
			return 'Max Barrier';
		case 'attackDice':
			return 'Attack Dice';
		default:
			return 'Reward';
	}
}

/** Pool size for `difficulty` at `players` seats, or null (unlimited: deal every card). */
export function monsterPoolSize(
	pools: MonsterPoolRow[] | undefined,
	players: number,
	difficulty: 1 | 2 | 3
): number | null {
	const row = (pools ?? []).find((r) => Number(r.players) === players && Number(r.difficulty) === difficulty);
	const size = Number(row?.size);
	return row && Number.isFinite(size) && size >= 0 ? Math.floor(size) : null;
}

/** The shuffled deck cut to the pool sizes. A card in `always` (PlayCatalogMonster.alwaysInPool) is
 *  in its pool at every player count; the other places of a pool go to the first cards of that
 *  difficulty in the shuffled order. The deck keeps its shuffled order. */
function limitMonsterPools<T extends { id?: string; difficulty?: number }>(
	deck: T[],
	pools: MonsterPoolRow[] | undefined,
	players: number,
	always: ReadonlySet<string> = new Set()
): T[] {
	if (!pools?.length) return deck;
	const isAlways = (card: T) => card.id !== undefined && always.has(card.id);
	const taken: Record<number, number> = {};
	for (const card of deck) {
		if (isAlways(card)) taken[card.difficulty ?? 1] = (taken[card.difficulty ?? 1] ?? 0) + 1;
	}
	return deck.filter((card) => {
		const d = (card.difficulty ?? 1) as 1 | 2 | 3;
		const size = monsterPoolSize(pools, players, d);
		if (size === null || isAlways(card)) return true;
		taken[d] = (taken[d] ?? 0) + 1;
		return taken[d] <= size;
	});
}

/** Card-back facts for the three Abyss difficulty decks, from the catalog. `total` is the
 *  number of cards dealt into each deck (the pool size when the catalog limits it). */
function buildMonsterDecks(
	catalog: PlayCatalog,
	dealt?: { difficulty?: number }[]
): MonsterDeckSummary[] {
	return ([1, 2, 3] as const).map((difficulty) => {
		const cards = (catalog.monsters ?? []).filter(
			(m) => !m.permanent && monsterDifficulty(m, catalog) === difficulty
		);
		const barriers = cards.map((m) => m.barrier);
		const vps = cards.map(rewardVp);
		const summons = cards.map(rewardSummons);
		const extras = new Set(
			cards.flatMap((m) => buildMonsterRewards(m.rewardTrack).map((o) => rewardKind(o.effect)))
		);
		const span = (values: number[]) =>
			values.length ? [Math.min(...values), Math.max(...values)] : [0, 0];
		const [summonMin, summonMax] = span(summons);
		const [barrierMin, barrierMax] = span(barriers);
		return {
			difficulty,
			total: dealt ? dealt.filter((c) => c.difficulty === difficulty).length : cards.length,
			barrierMin,
			barrierMax,
			vpValues: [...new Set(vps)].sort((a, b) => a - b),
			summonMin,
			summonMax,
			extraRewards: ['Attack Dice', 'Rune', 'Restore Barrier', 'Max Barrier', 'Action', 'Reward'].filter((k) =>
				extras.has(k)
			)
		};
	});
}

/** Reveal the top card of one difficulty deck into the player's pending draw. */
function drawMonsterCardsForPlayer(
	state: PublicGameState,
	player: PrivatePlayerState,
	difficulty: 1 | 2 | 3,
	catalog: PlayCatalog
): boolean {
	if (player.pendingMonsterDraw?.cards.length) return false;
	const selected = state.bags.monsters.contents.filter((entry) => entry.difficulty === difficulty).slice(0, 1);
	if (selected.length === 0) return false;
	const selectedGuids = new Set(selected.map((entry) => entry.guid));
	state.bags.monsters.contents = state.bags.monsters.contents.filter((entry) => !selectedGuids.has(entry.guid));
	state.bags.monsters.count = state.bags.monsters.contents.length;
	player.pendingMonsterDraw = {
		cards: selected.map((entry) => {
			const catalogMonster = (catalog.monsters ?? []).find((monster) => monster.id === entry.id);
			return catalogMonster
				? monsterCardFromCatalog(catalogMonster, catalog)
				: monsterCardFromCatalog({
						id: entry.id ?? entry.guid,
						name: entry.name,
						damage: entry.damage ?? 0,
						barrier: entry.barrier ?? 1,
						rewardTrack: [],
						dicePool: [],
						chooseAmount: 2,
						stage: 1,
						order: 0
					});
		}),
		maxCards: 1
	};
	return true;
}

/** Put a monster card on TOP of its deck at full Barrier: the next draw from that deck reveals it. */
function returnMonsterCardToTop(state: PublicGameState, card: MonsterState): void {
	state.bags.monsters.contents.unshift({ guid: `monster-card-${card.id}-${nextId(state.rng, 'return')}`, id: card.id, name: card.name, barrier: card.maxHp, damage: card.damage, difficulty: card.difficulty });
	state.bags.monsters.count = state.bags.monsters.contents.length;
}

export function createLobbyState(input: {
	roomCode: string;
	guardianNames: string[];
}): PublicGameState {
	return {
		regionActionsVersion: REGION_ACTIONS_VERSION,
		roomCode: input.roomCode.toUpperCase(),
		revision: 0,
		status: 'lobby',
		gameId: null,
		scenario: null,
		round: 0,
		guardianPool: playableGuardians(input.guardianNames),
		seats: createSeatRecord(playableGuardians(input.guardianNames)),
		activeSeats: [],
		players: {},
		market: Array.from({ length: 6 }, (_, index) => ({ index, spiritId: null })),
		bags: createEmptyBags(),
		rng: createRng(hashString(input.roomCode)),
		phase: 'navigation',
		navigation: {},
		revealedDestinations: false,
		navigationDurationMs: DEFAULT_NAVIGATION_DURATION_MS,
		navigationDeadline: null,
		navigationFullDeadline: null,
		phaseDeadline: null,
		phaseDeadlineExtensions: 0,
		locationOccupancy: {},
		combats: [],
		winnerSeat: null
	};
}

export function applyGameCommand(
	currentState: PublicGameState,
	actor: GameActor,
	command: GameCommand,
	catalog: PlayCatalog,
	opts?: { mutate?: boolean }
): CommandResult {
	// `mutate: true` skips the defensive deep-clone and mutates `currentState` IN PLACE — the
	// hot-path fast mode for self-play / training loops, where the prior state is discarded each
	// step (the clone is ~60% of per-command cost; see docs/sim-optimization-plan.md). It is
	// parity-tested against the cloning path across thousands of random rollouts (sim/_parity.test.ts).
	// Callers that must preserve the input state — dry-runs, bot search (`legalActions`,
	// `planBotPhaseActions`), the live server — MUST omit it (default = safe deep clone).
	const state = opts?.mutate
		? ensureStateShape(currentState)
		: ensureStateShape(cloneState(currentState));

	// Saying who reads a bot's reasoning is not a game action: no rule, readiness or phase
	// hook runs for it (see seatHistory.ts).
	if (isReasoningPresenceCommand(command)) return applyReasoningPresence(state, actor, command);
	if ('destination' in command && typeof command.destination === 'string') {
		command = { ...command, destination: regionText(command.destination) } as GameCommand;
	}
	// Embers' card is answered before anything else the player does at the location: another
	// accepted action takes the card away unanswered (no rune discarded).
	const lapsesEmbers =
		state.status === 'active' &&
		state.phase === 'location' &&
		!EMBERS_KEEP.has(command.type) &&
		!!actor.seatColor &&
		!!embersCard(state.players[actor.seatColor]);
	const result = reduceCommand(state, actor, command, catalog);
	if (result.ok && lapsesEmbers) lapseEmbersCard(result.state.players[actor.seatColor!]);
	// Petra's Great Plains card is for a round without a location interaction: one made closes it.
	if (result.ok && actor.seatColor && (command.type === 'resolveLocationInteraction' || command.type === 'startCombat')) {
		const acted = result.state.players[actor.seatColor];
		if (acted?.actionsUsedThisRound?.some((a) => a.startsWith('row:'))) lapsePetraCard(acted);
	}
	// An augment Petra placed again can come off again in the same visit.
	if (result.ok && actor.seatColor && command.type === 'placeAugmentOnSpirit' && result.state.phase === 'location') offerPetraTake(result.state, actor.seatColor);
	// Whenever a command resolves the last piece of a seat's resolution-phase work
	// (claimed the benefits grant, awakened the last eligible spirit, trimmed the last
	// overflow rune, paid off the corruption debt, …), silently ready that seat — and
	// advance the phase if that was everyone. This keeps players from ever facing an
	// empty "Continue" step; phase entry does the same via the enter* helpers.
	if (result.ok) {
		const owner = actor.seatColor && result.state.players[actor.seatColor];
		if (owner) refreshDiceReplacements(owner);
		refreshNavigationPowerOffers(result.state);
		autoAdvanceResolution(result.state, catalog);
	}
	return result;
}

/** Commands that leave an open Embers card alone. */
const EMBERS_KEEP = new Set<GameCommand['type']>(['resolveDecision', 'dismissManualPrompt', 'forceAdvancePhase', 'debugGrant']);

function reduceCommand(
	state: PublicGameState,
	actor: GameActor,
	command: GameCommand,
	catalog: PlayCatalog
): CommandResult {
	// A game started before the catalog had a permanent monster gets it with its next command.
	if (state.status === 'active' && !state.permanentMonster) {
		const permanent = permanentMonsterOf(catalog);
		if (permanent) state.permanentMonster = monsterCardFromCatalog(permanent, catalog);
	}
	// A gain may happen at reveal, during a trade, at a reward claim, or even
	// during cleanup. Resolve the first queued offer before other player actions
	// (including further dice spending), regardless of the current phase.
	const actorPlayer = actor.seatColor ? state.players[actor.seatColor] : null;
	const replacement = pendingDiceReplacement(actorPlayer);
	if (state.status === 'active' && actor.seatColor && actorPlayer &&
		replacement?.incomingDice && command.type !== 'forceAdvancePhase') {
		if (command.type !== 'resolveDecision' || command.decisionId !== replacement.id) {
			return failure('dice_pending', 'Choose which attack dice to replace or keep your current dice first.');
		}
		const error = diceReplacementError(replacement, actorPlayer, command.optionId, command.selectedInstanceIds);
		if (error) return failure(error, 'Choose eligible dice from your current pool or keep them all.');
		const ids = command.selectedInstanceIds ?? [];
		const { tier } = replacement.incomingDice;
		if (command.optionId === 'replace') replaceAttackDice(state, actorPlayer, tier, ids);
		actorPlayer.pendingDecisions = actorPlayer.pendingDecisions.filter((d) => d.id !== replacement.id);
		actorPlayer.lastAction = {
			key: 'decision',
			label: 'Attack dice',
			log: [ids.length ? `Replaced ${ids.length} with ${tier} attack dice.` : 'Kept current attack dice.']
		};
		refreshDiceReplacements(actorPlayer);
		if (state.phase === 'awakening' && ids.length) recomputeAwakenEligibility(state, catalog);
		if (state.phase === 'encounter' && !pendingDiceReplacement(actorPlayer) && !embersCard(actorPlayer)) {
			actorPlayer.phaseReady = !!actorPlayer.encounterVote || !encounterAggressors(state, catalog).has(actor.seatColor);
			resolveEncounterLocationIfReady(state, catalog, actorPlayer.navigationDestination);
			tryAdvanceFromEncounter(state, catalog);
		}
		return success(state);
	}
	const powerBlockers = navigationPowerBlockers(state, actor.seatColor);
	if (
		powerBlockers.length &&
		![
			'resolveNavigationPower',
			'chooseNavigationPower',
			'forceAdvancePhase',
			'debugGrant'
		].includes(command.type)
	) {
		// Say whose choice it is: "resolve first" read as the actor's own Power even when the
		// table was waiting on another seat.
		const others = powerBlockers.filter((s) => s !== actor.seatColor);
		return failure(
			'power_pending',
			others.length === powerBlockers.length
				? `Waiting for ${others.join(' and ')} to resolve a Navigation Power choice.`
				: 'Resolve your Navigation Power choice first.'
		);
	}
	const mandatory = actorPlayer?.navigationPowerOffers?.filter((o) => o.mandatory) ?? [];
	if (
		mandatory.length &&
		command.type !== 'forceAdvancePhase' &&
		!(command.type === 'resolveNavigationPower' && mandatory.some((o) => o.id === command.offerId))
	)
		return failure('power_pending', 'Choose which Rune to give first.');
	if (
		actorPlayer &&
		['endLocationActions', 'commitBenefits', 'commitAwakening', 'commitCleanup'].includes(
			command.type
		) &&
		((actorPlayer.pendingPowerDrafts?.length &&
			actorPlayer.actionsUsedThisRound.includes('gain-power')) ||
			actorPlayer.pendingNavigationTrade)
	)
		return failure('power_pending', 'Finish your power choice or trade first.');
	switch (command.type) {
		case 'chooseNavigationPower': {
			const a = activePlayerForActor(state, actor);
			if (state.status !== 'active' || !a)
				return failure('seat_required', 'Only active players may choose a power.');
			const choices = a.player.pendingPowerDrafts?.[0];
			if (!choices?.includes(command.powerId))
				return failure('power_not_offered', 'Choose one of the revealed powers.');
			if (a.player.pendingPowerReplacement) {
				const oldIndex = a.player.powerInventory?.indexOf(command.replacePowerId!) ?? -1;
				if (oldIndex < 0 || command.replacePowerId === command.powerId)
					return failure('power_replacement_required', 'Choose a held Power to replace.');
				a.player.powerInventory!.splice(oldIndex, 1);
				a.player.pendingPowerReplacement = false;
			}
			(a.player.powerInventory ??= []).push(command.powerId);
			a.player.pendingPowerDrafts!.shift();
			a.player.phaseReady = false;
			return success(state);
		}
		case 'acquireNavigationPower':
			// A stale client must not revive the retired shortcut or spend a rune.
			return failure('no_interaction', 'Power trades have been removed.');
		case 'resolveNavigationPower': {
			const a = activePlayerForActor(state, actor);
			if (state.status !== 'active' || !a)
				return failure('seat_required', 'Only active players may resolve powers.');
			const resolved = resolveNavigationPowerChoice(
				state,
				a.seatColor,
				command,
				catalog,
				navigationPowerHooks
			);
			if (!resolved.ok)
				return failure('power_invalid', resolved.error ?? 'That power effect is unavailable.');
			if (
				!state.activeSeats.some(
					(s) => (state.players[s]?.navigationPowerOffers?.length ?? 0) > 0
				) &&
				state.phase === 'encounter'
			)
				tryAdvanceFromEncounter(state, catalog);
			return success(state);
		}
		case 'tradeNavigationPower': {
			const a = activePlayerForActor(state, actor);
			if (state.status !== 'active' || !a)
				return failure('seat_required', 'Only active players may trade.');
			const trade = proposePowerTrade(state, a.seatColor, command);
			return trade.ok ? success(state) : failure('trade_invalid', trade.error!);
		}
		case 'respondNavigationPowerTrade': {
			const a = activePlayerForActor(state, actor);
			if (state.status !== 'active' || !a)
				return failure('seat_required', 'Only active players may trade.');
			const trade = respondPowerTrade(state, a.seatColor, command.tradeId, command.accept);
			return trade.ok ? success(state) : failure('trade_invalid', trade.error!);
		}
		case 'claimSeat': {
			if (state.status !== 'lobby') {
				return failure('seat_locked', 'Seats can only be claimed before the game starts.');
			}

			const seat = state.seats[command.seatColor];
			if (seat.memberId && seat.memberId !== actor.memberId) {
				return failure('seat_taken', `${command.seatColor} is already claimed.`);
			}

			const previousSeat = occupiedSeatForMember(state, actor.memberId);
			if (previousSeat && previousSeat !== command.seatColor) {
				state.seats[previousSeat] = {
					...state.seats[previousSeat],
					memberId: null,
					displayName: null,
					selectedGuardian: null
				};
			}

			state.seats[command.seatColor] = {
				...seat,
				memberId: actor.memberId,
				displayName: actor.displayName
			};

			return success(state);
		}

		case 'releaseSeat': {
			if (state.status !== 'lobby') {
				return failure('seat_locked', 'Seats can only be released before the game starts.');
			}

			const currentSeat = command.seatColor ?? occupiedSeatForMember(state, actor.memberId);
			if (!currentSeat || state.seats[currentSeat].memberId !== actor.memberId) {
				return failure('seat_missing', SEAT_MISSING_MESSAGE);
			}

			state.seats[currentSeat] = {
				...state.seats[currentSeat],
				memberId: null,
				displayName: null,
				selectedGuardian: null
			};
			return success(state);
		}

		case 'selectGuardian': {
			if (state.status !== 'lobby') {
				return failure('guardian_locked', 'Guardians can only be selected before the game starts.');
			}

			if (!state.guardianPool.includes(command.guardianName)) {
				return failure('guardian_unknown', `Guardian ${command.guardianName} is not available.`);
			}

			const seatColor = actor.seatColor ?? occupiedSeatForMember(state, actor.memberId);
			if (!seatColor) {
				return failure('seat_required', 'Claim a seat before selecting a guardian.');
			}

			const seat = state.seats[seatColor];
			if (seat.memberId !== actor.memberId) {
				return failure('seat_required', 'Only the seated player can change this guardian.');
			}

			if (selectedGuardianTaken(state, command.guardianName, seatColor)) {
				return failure('guardian_taken', `${command.guardianName} is already selected.`);
			}

			state.seats[seatColor] = {
				...seat,
				selectedGuardian: command.guardianName
			};
			return success(state);
		}

		case 'setNavigationTimer': {
			if (state.status !== 'lobby') {
				return failure(
					'settings_locked',
					'The navigation timer can only be changed before the game starts.'
				);
			}
			if (actor.role !== 'host') {
				return failure('host_required', 'Only the host can change the navigation timer.');
			}
			const ms = command.durationMs;
			if (ms !== null && (!Number.isFinite(ms) || ms <= 0)) {
				return failure(
					'invalid_timer',
					'Navigation timer must be a positive duration, or null for no limit.'
				);
			}
			state.navigationDurationMs = ms;
			return success(state);
		}

		case 'startGame': {
			// Shared start-gate (also drives the host's lobby `canStart`). Preserve the
			// original error precedence: already-started, then host, then seat/guardian rules.
			const startGate = canStartGame(state);
			if (!startGate.ok && startGate.code === 'already_started') {
				return failure('already_started', startGate.reason!);
			}
			if (actor.role !== 'host') {
				return failure('host_required', 'Only the host can start the game.');
			}
			if (!startGate.ok) {
				return failure(startGate.code!, startGate.reason!);
			}

			const occupiedSeats = SEAT_COLORS.filter((seatColor) => state.seats[seatColor].memberId);

			// Seed the deterministic RNG once, here, so the whole game replays
			// identically. Tests may inject a fixed seed via the command.
			state.rng = createRng(command.seed ?? hashString(state.roomCode));
			state.status = 'active';
			state.gameId = makeGameId(state.rng);
			state.activeSeats = occupiedSeats;

			for (const seatColor of occupiedSeats) {
				state.players[seatColor] = buildPlayerState(seatColor, state.seats[seatColor]);
				giveStartingRune(state, state.players[seatColor]!, catalog);
				applyGuardianStart(state, state.players[seatColor]!);
			}

			state.bags.hexSpirits = {
				count: 0,
				contents: []
			};
			state.bags.abyssFallen = {
				count: 0,
				contents: []
			};
			// The permanent monster is never dealt into a deck (a catalog without one deals as before).
			const monsterCards = (catalog.monsters ?? []).filter((monster) => !monster.permanent).map((monster) => ({
				guid: `monster-card-${monster.id}`,
				id: monster.id,
				name: monster.name,
				barrier: monster.barrier,
				damage: monster.damage,
				difficulty: monsterDifficulty(monster, catalog)
			}));
			// The Difficulty 3 deck holds 2 cards for each player (Michael, 7 December 2026: "2 * number
			// of players"). When that is more than the different Difficulty 3 cards, each one is in the
			// game twice (the second copy is the same card).
			const calamity = monsterCards.filter((card) => card.difficulty === 3);
			if ((monsterPoolSize(catalog.monsterPools, occupiedSeats.length, 3) ?? 0) > calamity.length)
				monsterCards.push(...calamity.map((card) => ({ ...card, guid: `${card.guid}-2` })));
			const monsterDeck = shuffleBag(monsterCards, state.rng);
			// Limited pools (catalog.monsterPools): keep the first N cards of each difficulty in the
			// shuffled order — a seeded random subset that draws no extra RNG, so a catalog without
			// pools deals exactly as before. Cards marked alwaysInPool take their places first.
			const dealt = limitMonsterPools(
				monsterDeck,
				catalog.monsterPools,
				occupiedSeats.length,
				new Set((catalog.monsters ?? []).filter((monster) => monster.alwaysInPool).map((monster) => monster.id))
			);
			state.bags.monsters = { count: dealt.length, contents: dealt };
			state.monsterDecks = buildMonsterDecks(catalog, dealt);
			const permanent = permanentMonsterOf(catalog);
			if (permanent) state.permanentMonster = monsterCardFromCatalog(permanent, catalog);
			// No reward hexes since 2026-12-24: a Spirit World Summon draws spirits only.
			state.bags.rewardHexes = { count: 0, contents: [] };
			// Both TTS bags carry `shuffle = true`, so the opening hands, the market,
			// and every subsequent draw are randomized — not dealt in alphabetical
			// (catalog) order. Shuffle in place via the seeded RNG BEFORE dealing
			// opening hands / stocking the market so the whole game stays replayable.
			const spiritWorldBagContents = shuffleBag(
				buildInitialSpiritBag(catalog, SPIRIT_WORLD_BAG),
				state.rng
			);
			const arcaneAbyssBagContents = shuffleBag(
				buildInitialSpiritBag(catalog, ARCANE_ABYSS_BAG),
				state.rng
			);
			state.bags.hexSpirits = {
				count: spiritWorldBagContents.length,
				contents: spiritWorldBagContents
			};
			state.bags.abyssFallen = {
				count: arcaneAbyssBagContents.length,
				contents: arcaneAbyssBagContents
			};
			state.bags.history = buildHistoryBags(state.bags);

			// Deal each player their opening four Spirit World spirits before the
			// market is stocked from the remaining bag.
			for (const seatColor of occupiedSeats) {
				const player = state.players[seatColor];
				if (player) drawStartingSpirits(state, catalog, player);
			}
			// Tests only: after the normal deal, put the named spirits into a seat's opening four.
			for (const seatColor of occupiedSeats) {
				const player = state.players[seatColor];
				const wanted = command.openingSpirits?.[seatColor];
				if (player && wanted?.length) seedOpeningSpirits(state, catalog, player, wanted);
			}
			state.bags.history = buildHistoryBags(state.bags);

			refillEmptyMarketSlots(state);
			// Initialize the simultaneous round loop (round 1, navigation phase).
			initRoundLoop(state);
			// No starting Power: Powers are out of the game since 2026-12-05 (Michael: "completely get
			// rid of power cards"). The Power code stays so that older saved games load and finish.
			return success(state);
		}

		case 'spawnHandSpirit': {
			if (state.status !== 'active') {
				return failure('inactive', 'The game has not started yet.');
			}

			const activePlayer = activePlayerForActor(state, actor);
			if (!activePlayer) {
				return failure('seat_required', 'Only seated players can summon drawn spirits.');
			}

			const pendingDraw = activePlayer.player.pendingDraw;
			if (!pendingDraw || activePlayer.player.handDraws.length === 0) {
				return failure('draw_missing', 'No drawn spirits are waiting to be summoned.');
			}

			const draw = activePlayer.player.handDraws.find((entry) => entry.guid === command.guid);
			if (draw?.rewardId && command.replaceSlotIndex !== undefined) {
				return failure('slot_mismatch', 'A reward hex does not take a spirit slot.');
			}
			if (draw?.rewardId) {
				applySpiritWorldReward(state, activePlayer.player, draw.rewardId as SpiritWorldRewardId, (s, exclude) => drawPowerChoices(s, exclude, catalog));
				// Reward hexes are reusable one-shot tokens: resolve the effect, then
				// immediately return this token to its own bag for a later draw.
				state.bags.rewardHexes ??= { count: 0, contents: [] };
				state.bags.rewardHexes.contents.push({
					guid: draw.guid,
					name: draw.name ?? 'Reward Hex',
					rewardId: draw.rewardId,
					rewardLabel: draw.rewardLabel
				});
				shuffleBag(state.bags.rewardHexes.contents, state.rng);
				state.bags.rewardHexes.count = state.bags.rewardHexes.contents.length;
				activePlayer.player.handDraws = activePlayer.player.handDraws.filter((entry) => entry.guid !== command.guid);
				activePlayer.player.pendingDraw = {
					...pendingDraw,
					summonedCount: pendingDraw.summonedCount + 1
				};
				activePlayer.player.redrawAvailable = false;
				if (
					activePlayer.player.pendingDraw.summonedCount >= pendingDraw.summonLimit ||
					activePlayer.player.handDraws.length === 0
				) {
					returnHandDrawsToBags(state, activePlayer.player);
					advanceDrawQueue(state, activePlayer.player);
				}
				return success(state);
			}
			if (!draw?.id) {
				return failure('draw_missing', 'That drawn spirit is no longer available.');
			}

			const spirit = catalog.spirits.find((entry) => entry.id === draw.id);
			if (!spirit) {
				return failure('spirit_missing', 'That spirit could not be found in the catalog.');
			}

			// With all 7 slots full, the summon may
			// name a spirit to replace. That spirit is discarded first (exactly as `discardSpirit`, but
			// not a corruption sacrifice) and the new spirit takes its slot.
			let replaceLog: string[] = [];
			let replacedName: string | null = null;
			if (command.replaceSlotIndex !== undefined) {
				if (firstOpenSpiritSlot(activePlayer.player)) {
					return failure('slot_open', 'You have an open spirit slot: summon into it instead.');
				}
				if (command.slotIndex !== undefined && command.slotIndex !== command.replaceSlotIndex) {
					return failure('slot_mismatch', 'The summon slot must be the replaced slot.');
				}
				const replaced = activePlayer.player.spirits.find(
					(entry) => entry.slotIndex === command.replaceSlotIndex
				);
				if (!replaced) {
					return failure('spirit_missing', 'No spirit exists in that slot.');
				}
				replacedName = replaced.name;
				replaceLog = discardBoardSpirit(state, activePlayer.seatColor, replaced, catalog);
			}
			const slotIndex =
				command.replaceSlotIndex ?? command.slotIndex ?? firstOpenSpiritSlot(activePlayer.player);
			if (!slotIndex || slotIndex < 1 || slotIndex > 7) {
				return failure('slot_missing', 'No open spirit slot is available.');
			}
			// F8: an explicit slotIndex that is already occupied is REJECTED, not silently
			// overwritten (which destroyed the resident spirit + its augments). The default path
			// resolves to firstOpenSpiritSlot (always empty), so bots that never send an explicit
			// slotIndex are unaffected.
			if (activePlayer.player.spirits.some((s) => s.slotIndex === slotIndex)) {
				return failure('slot_occupied', 'That spirit slot is already occupied.');
			}

			activePlayer.player.spirits = activePlayer.player.spirits.filter(
				(candidate) => candidate.slotIndex !== slotIndex
			);
			// Overwriting a slot drops any augment bound to the spirit that was there —
			// the augment dies with it rather than migrating to the new spirit.
			activePlayer.player.spiritAugmentAttachments = (
				activePlayer.player.spiritAugmentAttachments ?? []
			).filter((attachment) => attachment.spiritSlotIndex !== slotIndex);
			activePlayer.player.spirits.push({
				slotIndex,
				id: spirit.id,
				name: spirit.name,
				cost: spirit.cost,
				classes: spirit.classes,
				origins: spirit.origins,
				isFaceDown: pendingDraw.sourceBag === ARCANE_ABYSS_BAG
			});
			activePlayer.player.spirits.sort((a, b) => a.slotIndex - b.slotIndex);
			activePlayer.player.handDraws = activePlayer.player.handDraws.filter(
				(entry) => entry.guid !== command.guid
			);
			activePlayer.player.pendingDraw = {
				...pendingDraw,
				summonedCount: pendingDraw.summonedCount + 1
			};
			// Mystic: a redraw is only available BEFORE the first pick — committing to
			// a summon spends it for this draw (you can't redraw after picking a spirit).
			activePlayer.player.redrawAvailable = false;

			// Summoner / Florality: a draw flagged `autoAwaken` flips the spirit it
			// just summoned face-up immediately and fires its awakening effects (rather
			// than leaving the abyss spirit face-down for the Cleanup awaken flow).
			const summonLog: string[] = [];
			if (pendingDraw.autoAwaken && pendingDraw.sourceBag === ARCANE_ABYSS_BAG) {
				const summoned = activePlayer.player.spirits.find((s) => s.slotIndex === slotIndex);
				if (summoned?.isFaceDown) {
					summoned.isFaceDown = false;
					applyTrigger(state, activePlayer.seatColor, 'awakening', summonLog, {
						catalog,
						command: { type: 'awakenSpirit', slotIndex }
					});
					summonLog.unshift(`Summoned and awakened ${summoned.name} from the Abyss.`);
				}
			}

			if (
				activePlayer.player.pendingDraw.summonedCount >=
					activePlayer.player.pendingDraw.summonLimit ||
				activePlayer.player.handDraws.length === 0
			) {
				returnHandDrawsToBags(state, activePlayer.player);
				// A reward row that granted multiple summons queues the next draw.
				advanceDrawQueue(state, activePlayer.player);
			}

			// onSpiritSummon: fire scoped to the JUST-SUMMONED spirit's own classes, so an
			// on-summon grant (Sharpshooter +Enchanted/stun-immune, Healer restore 2 barrier)
			// fires once when THAT spirit is summoned — not on every summon while the class is
			// merely in play. Effects apply silently — the new die/barrier shows directly.
			applyTrigger(state, activePlayer.seatColor, 'onSpiritSummon', [], {
				catalog,
				command,
				counts: spirit.classes
			});

			// Keep cleanup awaken offers/eligibility consistent if an abyss spirit
			// auto-awakened mid-summon, and surface that awaken result.
			if (summonLog.length > 0) {
				recomputeAwakenEligibility(state, catalog);
				activePlayer.player.lastAction = { key: 'awaken', label: 'Abyss Summon', log: summonLog };
			}
			if (replacedName !== null) {
				activePlayer.player.lastAction = {
					key: 'discard',
					label: `Summoned ${spirit.name}, replacing ${replacedName}`,
					log: [`Discarded ${replacedName} to make room.`, ...replaceLog, ...summonLog]
				};
			}

			return success(state);
		}

		case 'discardHandDraws': {
			if (state.status !== 'active') {
				return failure('inactive', 'The game has not started yet.');
			}

			const activePlayer = activePlayerForActor(state, actor);
			if (!activePlayer) {
				return failure('seat_required', 'Only seated players can discard drawn spirits.');
			}

			if (activePlayer.player.handDraws.length === 0) {
				return failure('draw_missing', 'No drawn spirits are waiting to be discarded.');
			}

			illuminaDrawEnds(activePlayer.player);
			returnHandDrawsToBags(state, activePlayer.player);
			// Discarding the current draw lets any queued reward draw start.
			advanceDrawQueue(state, activePlayer.player);
			return success(state);
		}

		case 'redrawHandDraws': {
			if (state.status !== 'active') {
				return failure('inactive', 'The game has not started yet.');
			}

			const activePlayer = activePlayerForActor(state, actor);
			if (!activePlayer) {
				return failure('seat_required', 'Only seated players can redraw drawn spirits.');
			}

			const player = activePlayer.player;
			if (!player.redrawAvailable) {
				return failure('redraw_unavailable', 'No Mystic redraw is available right now.');
			}

			const pendingDraw = player.pendingDraw;
			if (!pendingDraw || player.handDraws.length === 0) {
				return failure('draw_missing', 'No drawn spirits are waiting to be redrawn.');
			}

			// Preserve the picks already made — the redraw refreshes the cards on offer,
			// it does not refund summons. Cap the kept summon limit at the new draw size.
			const { sourceBag, summonLimit, summonedCount, autoAwaken } = pendingDraw;
			returnHandDrawsToBags(state, player);
			if (!startDraw(state, player, sourceBag, autoAwaken, summonDrawSizes(sourceBag, catalog, player))) {
				// Bag emptied out (the returned spirits should still be there, so this is
				// only reachable if the bag is otherwise empty) — leave the player draw-less.
				player.redrawAvailable = false;
				advanceDrawQueue(state, player);
				return success(state);
			}
			if (player.pendingDraw) {
				player.pendingDraw.summonLimit = Math.min(summonLimit, player.handDraws.length);
				player.pendingDraw.summonedCount = summonedCount;
			}
			// One-shot: consumed until the next summon re-arms it.
			player.redrawAvailable = false;
			player.lastAction = {
				key: 'redraw',
				label: 'Mystic Redraw',
				log: ['Returned the draw and drew again.']
			};
			return success(state);
		}

		// ── Market commands: removed from the player surface (rules v1.1) ──────
		// The specialized-location model has no market action: spirits enter play
		// only through Summon draws (location reward rows / monster-reward tokens)
		// or the opening hands, all inside the one-location-per-round commitment.
		// These three commands had no UI dispatch path, no cost, no phase or
		// destination gate and no per-round limit, so bots could build entire
		// boards from free market takes while locked to the Abyss (replaceSpirit
		// also destroyed the replaced spirit instead of returning it to its bag).
		// The market array stays in state for snapshot compatibility but is inert;
		// startGame still stocks it via refillEmptyMarketSlots (display only).
		case 'takeSpirit':
		case 'replaceSpirit':
		case 'refillMarket':
			return failure('unsupported_command', 'The spirit market is not a player action.');

		case 'selectNavigationDestination': {
			if (state.status !== 'active') {
				return failure('inactive', 'The game has not started yet.');
			}
			// Same commitment gate as lockNavigation: a destination may only be set
			// during the pre-reveal Navigation phase. Without this, the (legacy,
			// UI-less) command could rewrite navigationDestination mid-round and
			// break the one-location-per-round rule for any future caller.
			if (state.phase !== 'navigation' || state.revealedDestinations) {
				return failure('wrong_phase', 'Navigation is closed for this round.');
			}

			const activePlayer = activePlayerForActor(state, actor);
			if (!activePlayer) {
				return failure('seat_required', 'Only seated players can select a destination.');
			}
			if (navigatesWithAPlayer(state, activePlayer.seatColor)) {
				return failure('no_navigator', 'Pixia has no Realm Navigator: choose a player to navigate with.');
			}
			if (
				!SPIRIT_WORLD_LOCATIONS.includes(
					command.destination as (typeof SPIRIT_WORLD_LOCATIONS)[number]
				)
			) {
				return failure(
					'destination_invalid',
					`${command.destination} is not a valid Spirit World location.`
				);
			}

			activePlayer.player.navigationDestination = command.destination;
			return success(state);
		}

		case 'spawnDiceBatch': {
			if (state.status !== 'active') {
				return failure('inactive', 'The game has not started yet.');
			}

			const activePlayer = activePlayerForActor(state, actor);
			if (!activePlayer) return failure('seat_required', 'Only seated players can spawn dice.');

			const die = findCatalogDie(catalog, command.diceId);
			if (!die) {
				return failure('dice_missing', `Dice ${command.diceId} was not found.`);
			}

			const count = Math.max(0, Math.min(12, Math.floor(command.count)));
			if (count <= 0) {
				return failure('dice_count_invalid', 'Spawn at least one die.');
			}

			for (let index = 0; index < count; index += 1) {
				const position = nextDicePosition(activePlayer.player.spawnedDice.length);
				activePlayer.player.spawnedDice.push({
					instanceId: createInstanceId(state.rng, 'die'),
					diceId: die.id,
					name: die.name,
					diceType: die.diceType,
					localX: position.x,
					localZ: position.z,
					...createDieRoll(state.rng, die.diceType)
				});
			}

			return success(state);
		}

		case 'rollSpawnedDice': {
			if (state.status !== 'active') {
				return failure('inactive', 'The game has not started yet.');
			}

			const activePlayer = activePlayerForActor(state, actor);
			if (!activePlayer) return failure('seat_required', 'Only seated players can roll dice.');

			for (const die of activePlayer.player.spawnedDice) {
				Object.assign(die, createDieRoll(state.rng, die.diceType));
			}

			return success(state);
		}

		case 'clearSpawnedDice': {
			const activePlayer = activePlayerForActor(state, actor);
			if (!activePlayer) return failure('seat_required', 'Only seated players can clear dice.');
			activePlayer.player.spawnedDice = [];
			return success(state);
		}

		case 'spawnMatItem': {
			if (state.status !== 'active') {
				return failure('inactive', 'The game has not started yet.');
			}

			const activePlayer = activePlayerForActor(state, actor);
			if (!activePlayer) return failure('seat_required', 'Only seated players can spawn items.');

			const rune = findCatalogRune(catalog, command.runeId);
			if (!rune) {
				return failure('item_missing', `Item ${command.runeId} was not found.`);
			}

			const position = nextMatItemPosition(activePlayer.player.spawnedItems.length);
			activePlayer.player.spawnedItems.push({
				instanceId: createInstanceId(state.rng, 'item'),
				runeId: rune.id,
				name: rune.name,
				kind: rune.kind,
				localX: position.x,
				localZ: position.z
			});
			return success(state);
		}

		case 'clearSpawnedItems': {
			const activePlayer = activePlayerForActor(state, actor);
			if (!activePlayer) return failure('seat_required', 'Only seated players can clear items.');
			activePlayer.player.spawnedItems = [];
			return success(state);
		}

		case 'moveMatObject': {
			if (state.status !== 'active') {
				return failure('inactive', 'The game has not started yet.');
			}

			const activePlayer = activePlayerForActor(state, actor);
			if (!activePlayer)
				return failure('seat_required', 'Only seated players can move mat objects.');

			if (command.objectType === 'die') {
				const target = activePlayer.player.spawnedDice.find(
					(entry) => entry.instanceId === command.instanceId
				);
				if (!target) return failure('object_missing', 'That die no longer exists.');
				target.localX = command.localX;
				target.localZ = command.localZ;
				return success(state);
			}

			const target = activePlayer.player.spawnedItems.find(
				(entry) => entry.instanceId === command.instanceId
			);
			if (!target) return failure('object_missing', 'That item no longer exists.');
			target.localX = command.localX;
			target.localZ = command.localZ;
			return success(state);
		}

		case 'adjustBarrier': {
			const activePlayer = activePlayerForActor(state, actor);
			if (!activePlayer) return failure('seat_required', 'Only seated players can adjust barrier.');
			activePlayer.player.barrier = Math.max(0, activePlayer.player.barrier + command.amount);
			// Barrier (intact side) is authoritative: grow capacity if it now exceeds, then
			// derive broken barrier so brokenBarrier === maxBarrier − barrier always holds.
			activePlayer.player.maxBarrier = Math.max(
				activePlayer.player.maxBarrier,
				activePlayer.player.barrier
			);
			activePlayer.player.brokenBarrier =
				activePlayer.player.maxBarrier - activePlayer.player.barrier;
			return success(state);
		}

		case 'adjustBrokenBarrier': {
			const activePlayer = activePlayerForActor(state, actor);
			if (!activePlayer)
				return failure('seat_required', 'Only seated players can adjust broken barrier.');
			// Broken barrier is a side of the existing pool: bump it (clamped to capacity) and
			// re-derive the intact side, keeping brokenBarrier === maxBarrier − barrier.
			activePlayer.player.brokenBarrier = Math.max(
				0,
				activePlayer.player.brokenBarrier + command.amount
			);
			syncBarrierFromBrokenBarrier(activePlayer.player);
			return success(state);
		}

		case 'adjustMaxBarrier': {
			const activePlayer = activePlayerForActor(state, actor);
			if (!activePlayer)
				return failure('seat_required', 'Only seated players can adjust max barrier.');
			activePlayer.player.maxBarrier = Math.max(
				0,
				Math.min(10, activePlayer.player.maxBarrier + command.amount)
			);
			syncBarrierFromBrokenBarrier(activePlayer.player);
			return success(state);
		}

		case 'adjustStatus': {
			const activePlayer = activePlayerForActor(state, actor);
			if (!activePlayer) return failure('seat_required', 'Only seated players can adjust status.');
			const oldStatus = activePlayer.player.statusLevel;
			activePlayer.player.statusLevel = Math.max(
				0,
				Math.min(STATUS_LADDER.length - 1, activePlayer.player.statusLevel + command.amount)
			);
			activePlayer.player.statusToken = STATUS_LADDER[activePlayer.player.statusLevel];
			// onStatusChange: record crossed thresholds + fire the trigger when the
			// level actually moved (manual adjustments can also corrupt a player).
			if (activePlayer.player.statusLevel !== oldStatus) {
				// An UPWARD status move is a corruption: instant full barrier restore + the escalating
				// spirit sacrifice, exactly like the damage paths. A
				// DOWNWARD move (purification) owes nothing.
				if (activePlayer.player.statusLevel > oldStatus) {
					activePlayer.player.barrier = activePlayer.player.maxBarrier;
					activePlayer.player.brokenBarrier = 0;
					activePlayer.player.corruptionCount = (activePlayer.player.corruptionCount ?? 0) + 1;
					// (An upward step can never start from Fallen, so Night Witch's flag never fires here.)
					applyCorruptionEffects(activePlayer.player, undefined, {
						wasFallen: oldStatus === STATUS_LADDER.length - 1,
						catalog
					});
					// wasFallen is structurally false here (an upward move FROM Fallen is
					// impossible — the ladder clamps), but pass the real check for parity
					// with the combat site.
					setCorruptionDiscardObligation(activePlayer.player, undefined, {
						wasFallen: oldStatus === STATUS_LADDER.length - 1,
						maxCount: SACRIFICE_MAX
					});
				}
				applyStatusChange(
					state,
					activePlayer.seatColor,
					oldStatus,
					activePlayer.player.statusLevel,
					catalog,
					[]
				);
			}
			return success(state);
		}

		case 'adjustVictoryPoints': {
			const activePlayer = activePlayerForActor(state, actor);
			if (!activePlayer)
				return failure('seat_required', 'Only seated players can adjust victory points.');
			// VP may be negative, so a manual adjustment never lifts a
			// negative total to 0 (the floor is the lower of 0 and the current VP).
			activePlayer.player.victoryPoints = Math.max(
				Math.min(0, activePlayer.player.victoryPoints),
				activePlayer.player.victoryPoints + command.amount
			);
			return success(state);
		}

		case 'flipSpirit': {
			if (state.status !== 'active') {
				return failure('inactive', 'The game has not started yet.');
			}

			const activePlayer = activePlayerForActor(state, actor);
			if (!activePlayer) {
				return failure('seat_required', 'Only seated players can flip spirits.');
			}

			const spirit = activePlayer.player.spirits.find(
				(entry) => entry.slotIndex === command.slotIndex
			);
			if (!spirit) {
				return failure('spirit_missing', 'No spirit exists in that slot.');
			}

			spirit.isFaceDown = !spirit.isFaceDown;
			return success(state);
		}

		case 'discardSpirit': {
			if (state.status !== 'active') {
				return failure('inactive', 'The game has not started yet.');
			}
			const activePlayer = activePlayerForActor(state, actor);
			if (!activePlayer) {
				return failure('seat_required', 'Only seated players can discard spirits.');
			}
			const player = activePlayer.player;
			const spirit = player.spirits.find((entry) => entry.slotIndex === command.slotIndex);
			if (!spirit) {
				return failure('spirit_missing', 'No spirit exists in that slot.');
			}
			const discardLog = discardBoardSpirit(state, activePlayer.seatColor, spirit, catalog);

			// If the player owes a forced corruption discard, this discard pays it down; once
			// the owed count reaches 0 the obligation clears so the round can advance again.
			// (Voluntary discards with no obligation are a no-op.)
			const obligation = player.pendingCorruptionDiscard;
			if (obligation && obligation.count > 0) {
				obligation.count -= 1;
				if (obligation.count <= 0) player.pendingCorruptionDiscard = null;
				// Out of spirits with debt remaining: the unpayable part converts to VP
				// loss (1 VP each) instead of being forgiven, and the debt clears so the
				// round can advance.
				else
					settleUnpayableCorruptionDebt(player, {
						vpBelowZero: true
					});
			}
			if (discardLog.length > 0) {
				player.lastAction = { key: 'discard', label: `Discarded ${spirit.name}`, log: discardLog };
			}
			return success(state);
		}

		case 'discardAttackDie': {
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			const activePlayer = activePlayerForActor(state, actor);
			if (!activePlayer) return failure('seat_required', 'Only seated players can discard attack dice.');
			const dice = activePlayer.player.attackDice ?? [];
			const index = dice.findIndex((die) => die.instanceId === command.instanceId);
			if (index < 0) return failure('die_missing', 'You do not have that attack die.');
			// A voluntary discard: the die is removed and nothing else happens (no class effect
			// reacts to it, and it does not become the "last action" on the stage).
			dice.splice(index, 1);
			return success(state);
		}

		case 'placeAugmentOnSpirit': {
			// Deliberately phase-agnostic: a player may attach a gained augment to one of
			// their own spirits at any point during an active game (it only affects their
			// own tableau). The only gates are an active game + a real target spirit.
			if (state.status !== 'active') {
				return failure('inactive', 'The game has not started yet.');
			}
			const activePlayer = activePlayerForActor(state, actor);
			if (!activePlayer) {
				return failure('seat_required', 'Only seated players can place augments.');
			}
			const player = activePlayer.player;
			player.unplacedAugments ??= [];
			// Resolve by index, but verify it's the rune the client dragged; if the pouch
			// reordered between drag-start and drop (e.g. a new augment arrived), fall back
			// to the first match by runeId so we never attach a different augment.
			let idx = command.augmentIndex;
			if (player.unplacedAugments[idx]?.runeId !== command.augmentRuneId) {
				idx = player.unplacedAugments.findIndex((a) => a.runeId === command.augmentRuneId);
			}
			const augment = idx >= 0 ? player.unplacedAugments[idx] : undefined;
			if (!augment) {
				return failure('augment_missing', 'No augment to place.');
			}
			const spirit = player.spirits.find((entry) => entry.slotIndex === command.spiritSlotIndex);
			if (!spirit) {
				return failure('spirit_missing', 'No spirit exists in that slot.');
			}

			// Designated-target binding: some augments (e.g. Herder's "gain 2 augments
			// for THIS spirit") may only be placed on a specific spirit, not just anyone.
			if (augment.boundSlotIndex != null && augment.boundSlotIndex !== spirit.slotIndex) {
				return failure(
					'augment_wrong_target',
					`That Spirit Augment must go on ${augment.boundLabel ?? 'its designated spirit'}.`
				);
			}
			// Host-class binding: a restricted augment may only be placed on a
			// spirit that HAS a given class — restricting to a category of host, not one slot.
			if (augment.hostClass != null && (spirit.classes?.[augment.hostClass] ?? 0) <= 0) {
				return failure(
					'augment_wrong_target',
					`That Spirit Augment must go on ${augment.boundLabel ?? `a ${augment.hostClass}`}.`
				);
			}

			// A Spirit Augment is one of the six SPIRIT_AUGMENT_CLASSES, chosen by the owner
			// at placement (command.className); fall back to a pre-bound classId for older
			// flows. The placed augment adds that class toward the owner's trait totals.
			let augmentClassName = command.className;
			if (augmentClassName && !isSpiritAugmentClass(augmentClassName)) {
				return failure('augment_class_invalid', `${augmentClassName} is not a Spirit Augment.`);
			}
			if (!augmentClassName && augment.classId) {
				augmentClassName = catalog.classes.find((c) => c.id === augment.classId)?.name;
			}
			if (!augmentClassName) {
				return failure('augment_class_required', 'Choose which Spirit Augment to place.');
			}
			const augmentClassId = catalog.classes.find((c) => c.name === augmentClassName)?.id;

			// Capacity: a spirit holds ONE augment by default; some abilities raise it, and
			// some augments carry their own host cap. Count every placed augment.
			const capacity = Math.max(ownerAugmentCapacity(player, spirit, catalog), augment.hostCapacity ?? 0);
			const placedOnSpirit = (player.spiritAugmentAttachments ?? []).filter(
				(a) =>
					a.spiritSlotIndex === spirit.slotIndex &&
					(typeof a.className === 'string' || a.runeId === GENERIC_AUGMENT_RUNE_ID)
			).length;
			if (placedOnSpirit >= capacity) {
				return failure('augment_full', 'That spirit already holds its maximum augments.');
			}

			// Permanently attach: pull it from the to-place pouch and bind it to the spirit.
			// It rides along if the spirit is ever discarded (see discardSpirit).
			player.unplacedAugments = player.unplacedAugments.filter((_, i) => i !== idx);
			(player.spiritAugmentAttachments ??= []).push({
				runeId: augment.runeId,
				spiritId: spirit.id,
				spiritSlotIndex: spirit.slotIndex,
				name: `${augmentClassName} Augment`,
				classId: augmentClassId,
				className: augmentClassName
			});
			return success(state);
		}

		case 'discardUnplacedAugments': {
			// Forfeit any augments the player can't (or doesn't want to) place — the escape
			// hatch that keeps the optional placement step from ever blocking the turn.
			if (state.status !== 'active') {
				return failure('inactive', 'The game has not started yet.');
			}
			const ap = activePlayerForActor(state, actor);
			if (!ap) {
				return failure('seat_required', 'Only seated players can manage augments.');
			}
			ap.player.unplacedAugments = [];
			return success(state);
		}

		case 'commitRound': {
			if (state.status !== 'active') {
				return failure('inactive', 'The game has not started yet.');
			}
			for (const seatColor of state.activeSeats) {
				if (!state.players[seatColor]?.navigationDestination) {
					return failure(
						'destination_missing',
						`Seat ${seatColor} has not selected a destination.`
					);
				}
			}
			for (const seatColor of state.activeSeats) {
				const player = state.players[seatColor];
				if (player) player.navigationDestination = null;
			}
			state.round += 1;
			return success(state);
		}

		// ── Phase machine (2D play mode) ──────────────────────────────────
		case 'lockNavigation': {
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			if (state.phase !== 'navigation' || state.revealedDestinations) {
				return failure('wrong_phase', 'Navigation is closed for this round.');
			}
			const active = activePlayerForActor(state, actor);
			if (!active) return failure('seat_required', 'Only seated players can choose a destination.');
			if (navigatesWithAPlayer(state, active.seatColor)) {
				return failure('no_navigator', 'Pixia has no Realm Navigator: choose a player to navigate with.');
			}
			if (!(ALL_DESTINATIONS as readonly string[]).includes(command.destination)) {
				return failure('destination_invalid', `${command.destination} is not a valid destination.`);
			}
			if (command.navigationPowerId != null && !isNavigationPowerId(command.navigationPowerId)) {
				return failure('navigation_power_invalid', 'That Navigation Power is not available.');
			}
			if (
				command.navigationPowerId &&
				!(active.player.powerInventory ?? []).includes(command.navigationPowerId)
			) {
				return failure('power_not_owned', 'You do not hold that Navigation Power.');
			}
			active.player.pendingDestination = command.destination;
			active.player.pendingNavigationPower = command.navigationPowerId ?? null;
			state.navigation[active.seatColor] = { locked: true };
			// NOTE: locking no longer reveals immediately, even when all seats are locked.
			// The reveal now happens when the navigation deadline expires (forceAdvance /
			// server enforcement). When all seats lock early the server collapses the
			// deadline to a short grace, leaving a window to back out (unlockNavigation).
			return success(state);
		}

		case 'unlockNavigation': {
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			if (state.phase !== 'navigation' || state.revealedDestinations) {
				return failure('wrong_phase', 'Destinations are already locked in.');
			}
			const active = activePlayerForActor(state, actor);
			if (!active) return failure('seat_required', 'Only seated players can change a destination.');
			// A repeated unlock must not replace a still-open partner card (and invalidate
			// a concurrent choice) or spend more of the game's random stream.
			if (navigatesWithAPlayer(state, active.seatColor) && !state.navigation[active.seatColor]?.locked) {
				return failure('navigation_unlocked', 'Choose a player to navigate with first.');
			}
			active.player.pendingDestination = null;
			active.player.pendingNavigationPower = null;
			state.navigation[active.seatColor] = { locked: false };
			// Pixia takes her choice of a player back: the card comes again.
			offerPixiaNavigate(state, active.seatColor);
			return success(state);
		}

		case 'endLocationActions': {
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			if (state.phase !== 'location') {
				return failure('wrong_phase', 'You can only end actions during the Location phase.');
			}
			const active = activePlayerForActor(state, actor);
			if (!active) return failure('seat_required', 'Only seated players can end their actions.');
			// A reward summon opens a draw (and may queue a second). Block ending the
			// phase until it's resolved, so the drawn spirits are never abandoned —
			// otherwise they'd leak out of their bag (spliced out, never returned).
			if (
				active.player.pendingDraw ||
				active.player.handDraws.length > 0 ||
				active.player.pendingDrawQueue.length > 0
			) {
				return failure('draw_pending', 'Resolve your drawn spirits before ending your turn.');
			}
			if (active.player.pendingMonsterDraw?.cards.length) {
				return failure('monster_draw_pending', 'Keep the revealed monster card or put it back before ending your turn.');
			}
			// A corruption this turn forces its escalating spirit sacrifice IMMEDIATELY: you
			// can't end your location actions until you've shed the owed spirit(s). (Corruption
			// already restored your barrier instantly — this is the cost.) With zero spirits
			// left the debt is unpayable — settle it as VP loss (1 VP each) so the seat can
			// never be frozen; while spirits remain the player must keep discarding.
			if (active.player.pendingCorruptionDiscard) {
				settleUnpayableCorruptionDebt(active.player, {
					vpBelowZero: true
				});
				if (active.player.pendingCorruptionDiscard) {
					return failure(
						'corruption_pending',
						'Discard your corrupted spirit(s) before ending your turn.'
					);
				}
			}
			// Defeating the Abyss monster opens a reward pick — claim it before passing.
			if (active.player.pendingReward) {
				return failure('reward_pending', 'Claim your monster rewards before ending your turn.');
			}
			// onLocationInteraction fires once per player as they finish their location
			// interactions (Mage's rune-trade prompt → manual, since the
			// engine has no first-class trade command to hook each individual trade).
			if (!active.player.phaseReady) {
				applyTrigger(state, active.seatColor, 'onLocationInteraction', [], { catalog });
			}
			// The Moon spirits' awaken: a Location step with no location action (the four Fallen
			// cards at any location; The Corruptor and Exiled Princess at the Arcane Abyss).
			recordNoLocationActionAwakenProgress(active.player, state.round);
			active.player.phaseReady = true;
			tryAdvanceFromLocation(state, catalog);
			return success(state);
		}

		case 'commitBenefits': {
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			if (state.phase !== 'benefits') {
				return failure('wrong_phase', 'There are no benefits to resolve right now.');
			}
			const active = activePlayerForActor(state, actor);
			if (!active) return failure('seat_required', 'Only seated players can confirm benefits.');
			// Awakening-Phase class grants (Cursed Spirit, Dawn Sovereign, …) must be claimed
			// before the Benefits step can advance to Awakening.
			if (active.player.pendingAwakenReward) {
				return failure('claim_pending', 'Claim your benefits first.');
			}
			active.player.phaseReady = true;
			tryAdvanceFromBenefits(state, catalog);
			return success(state);
		}

		case 'commitAwakening': {
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			if (state.phase !== 'awakening') {
				return failure('wrong_phase', 'There is nothing to awaken right now.');
			}
			const active = activePlayerForActor(state, actor);
			if (!active) return failure('seat_required', 'Only seated players can confirm awakening.');
			// Awakening is optional — face-down spirits may be left dormant for a later round
			// — so there is no hard gate here. Augment placement / ability decisions are
			// surfaced in-stage but never block (consistent with prior behavior); the Cleanup
			// step still gates rune overflow + corruption.
			active.player.phaseReady = true;
			tryAdvanceFromAwakening(state, catalog);
			return success(state);
		}

		case 'commitCleanup': {
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			if (state.phase !== 'cleanup') {
				return failure('wrong_phase', 'There is nothing to clean up right now.');
			}
			const active = activePlayerForActor(state, actor);
			if (!active) return failure('seat_required', 'Only seated players can confirm cleanup.');
			// You may hold extra runes mid-round, but only RUNE_CARRY_LIMIT carry over —
			// discard the overflow before the round can advance.
			if (heldRuneCount(active.player) > RUNE_CARRY_LIMIT) {
				return failure(
					'runes_overflow',
					`Your runes are overflowing — discard down to ${RUNE_CARRY_LIMIT} before ending cleanup.`
				);
			}
			// Corruption owes a forced spirit sacrifice (it already restored your barrier instantly): shed
			// the owed spirit(s). The round cannot advance past cleanup until the obligation
			// is fully cleared (null). With ZERO spirits left the debt is unpayable — settle
			// it as VP loss (1 VP each) right here so the seat can never be frozen; while
			// spirits remain the player must keep discarding.
			if (active.player.pendingCorruptionDiscard) {
				settleUnpayableCorruptionDebt(active.player, {
					vpBelowZero: true
				});
				if (active.player.pendingCorruptionDiscard) {
					return failure('corruption_pending', 'Resolve corruption before ending the round.');
				}
			}
			active.player.phaseReady = true;
			tryAdvanceFromCleanup(state, catalog);
			return success(state);
		}

		case 'resolveAwakenReward': {
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			if (state.phase !== 'benefits') {
				return failure('wrong_phase', 'Awakening rewards are claimed during the Benefits phase.');
			}
			const active = activePlayerForActor(state, actor);
			if (!active) return failure('seat_required', 'Only seated players can claim rewards.');
			if (!active.player.pendingAwakenReward)
				return failure('no_reward', 'You have no Awakening rewards to claim.');
			applyAwakenRewardClaim(
				state,
				active.seatColor,
				active.player,
				command.taintedMaxBarrier ?? 0,
				command.corruptMaxBarrier ?? 0,
				command.corruptRunePicks ?? [],
				command.fallenMaxBarrier ?? 0,
				catalog
			);
			return success(state);
		}

		case 'discardRune': {
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			if (state.phase !== 'cleanup') {
				return failure('wrong_phase', 'Runes are discarded during the Cleanup phase.');
			}
			const active = activePlayerForActor(state, actor);
			if (!active) return failure('seat_required', 'Only seated players can discard runes.');
			const slot = active.player.mats.find((r) => r.slotIndex === command.slotIndex && r.hasRune);
			if (!slot) return failure('rune_missing', 'No rune in that slot to discard.');
			slot.hasRune = false;
			// A discarded rune may have been a Faerie's only awaken candidate —
			// rebuild offers so a now-unpayable spirit drops its Cleanup card.
			recomputeAwakenEligibility(state, catalog);
			return success(state);
		}

		case 'infiltratorSwap': {
			return failure('ability_changed', 'Infiltrator no longer swaps attack dice.');
			/* Legacy validation retained for replay schema compatibility.
			// Infiltrator (ENCODER): "swap 1 Attack Die with all players in your Location."
			// A standalone Location-phase action — once per round, while an awakened
			// Infiltrator shares a location with the targets. One swap per co-located
			// player; each exchanges one of your dice for one of theirs.
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			if (state.phase !== 'location') {
				return failure('wrong_phase', 'Dice are swapped during the Location phase.');
			}
			const active = activePlayerForActor(state, actor);
			if (!active) return failure('seat_required', 'Only seated players can swap dice.');
			const me = active.player;
			const hasInfiltrator = me.spirits.some(
				(s) => !s.isFaceDown && (s.classes?.['Mountain Goat'] ?? 0) > 0
			);
			if (!hasInfiltrator) return failure('no_infiltrator', 'You have no awakened Infiltrator.');
			if (me.actionsUsedThisRound.includes('infiltratorSwap')) {
				return failure('already_used', 'You have already swapped dice this round.');
			}
			const dest = me.navigationDestination;
			if (!dest) return failure('no_location', 'You are not at a location.');
			const swaps = command.swaps ?? [];
			if (swaps.length === 0) return failure('no_swaps', 'Choose at least one die to swap.');
			// Validate every swap BEFORE mutating, so a bad entry rejects the whole action.
			const seenTargets = new Set<SeatColor>();
			for (const sw of swaps) {
				if (sw.targetSeat === active.seatColor)
					return failure('self_swap', 'Cannot swap with yourself.');
				if (seenTargets.has(sw.targetSeat)) {
					return failure('dup_target', 'At most one die swap per player.');
				}
				seenTargets.add(sw.targetSeat);
				const target = state.players[sw.targetSeat];
				if (!target || !state.activeSeats.includes(sw.targetSeat)) {
					return failure('bad_target', 'That player is not in the game.');
				}
				if (target.navigationDestination !== dest) {
					return failure('not_colocated', 'That player is not in your location.');
				}
				if (!me.attackDice.some((d) => d.instanceId === sw.myInstanceId)) {
					return failure('die_missing', 'One of your chosen dice is unavailable.');
				}
				if (!target.attackDice.some((d) => d.instanceId === sw.theirInstanceId)) {
					return failure('die_missing', 'A chosen opponent die is unavailable.');
				}
			}
			const log: string[] = [];
			for (const sw of swaps) {
				const target = state.players[sw.targetSeat]!;
				const myIdx = me.attackDice.findIndex((d) => d.instanceId === sw.myInstanceId);
				const theirIdx = target.attackDice.findIndex((d) => d.instanceId === sw.theirInstanceId);
				if (myIdx < 0 || theirIdx < 0) continue;
				const myDie = me.attackDice[myIdx];
				const theirDie = target.attackDice[theirIdx];
				me.attackDice[myIdx] = theirDie;
				target.attackDice[theirIdx] = myDie;
				log.push(`Swapped your ${myDie.tier} die for ${sw.targetSeat}'s ${theirDie.tier} die.`);
			}
			me.actionsUsedThisRound.push('infiltratorSwap');
			me.lastAction = { key: 'infiltrate', label: 'Infiltrator — dice swap', log };
			return success(state);
			*/
		}

		case 'forceAdvancePhase': {
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			if (actor.role !== 'host')
				return failure('host_required', 'Only the host can force the phase forward.');
			// A forced advance bypasses the per-seat pass guard, so any in-progress
			// reward draw would otherwise be abandoned mid-resolution — leaking the
			// drawn spirits out of their bag. drainPendingBeforeAdvance returns them
			// first; the server's deadline enforcement shares the same helper.
			drainPendingBeforeAdvance(state, catalog);
			forceAdvancePhaseMachine(state, catalog);
			return success(state);
		}

		case 'dismissManualPrompt': {
			const active = activePlayerForActor(state, actor);
			if (!active) return failure('seat_required', 'Only seated players can dismiss prompts.');
			active.player.manualPrompts = active.player.manualPrompts.filter(
				(entry) => entry.id !== command.id
			);
			return success(state);
		}

		case 'resolveDecision': {
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			const active = activePlayerForActor(state, actor);
			if (!active) return failure('seat_required', 'Only seated players can resolve decisions.');
			const decision = active.player.pendingDecisions.find(
				(entry) => entry.id === command.decisionId
			);
			if (!decision) return failure('decision_missing', 'No such decision is pending.');
			// F9: an optionId that isn't one of the decision's own options is REJECTED. It
			// used to be swallowed — the resolver saw an unknown option, did nothing, and the
			// decision card was consumed as a silent no-op (a malformed client discarded it).
			if (!decision.options.some((o) => o.id === command.optionId)) {
				return failure('invalid_option', 'That option is not available for this decision.');
			}
			// Picker decisions (Arcane Alchemist / Strategist attack-die trades): when the client SENDS a
			// non-empty selection it must be exactly the required count of eligible instances —
			// a wrong-count / non-owned pick is rejected instead of silently auto-picking the 4
			// lowest dice. An omitted or empty selection keeps the resolver's auto-pick (bots
			// never send selectedInstanceIds; the decline option carries none), so those paths
			// are unchanged.
			const picker = decisionPickerSpec(decision, active.player);
			if (picker && (command.selectedInstanceIds?.length ?? 0) > 0) {
				const selectionError = validateDecisionSelection(picker, command.selectedInstanceIds!);
				if (selectionError) {
					return failure(
						selectionError,
						picker.minCount != null
							? `Choose ${picker.minCount} to ${picker.count} of your attack dice.`
							: `Choose exactly ${picker.count} of your attack dice.`
					);
				}
			}

			const log: string[] = [];
			const resolver = DECISION_RESOLVERS[decision.kind];
			if (resolver) {
				const ctx = buildEffectContext({
					state,
					seat: active.seatColor,
					player: active.player,
					trigger: 'awakeningPhase',
					log,
					traitCount: 0,
					catalog
				});
				resolver(ctx, command.optionId, command.selectedInstanceIds);
			}
			// Spirits an answer pays with (Hero Nyra: 3 spirits) leave through the normal discard:
			// their augments go with them, their discard effects fire.
			if (active.player.queuedSpiritDiscards?.length) {
				const slots = active.player.queuedSpiritDiscards;
				active.player.queuedSpiritDiscards = [];
				for (const slot of slots) {
					const gone = active.player.spirits.find((entry) => entry.slotIndex === slot);
					if (gone) log.push(...discardBoardSpirit(state, active.seatColor, gone, catalog));
				}
			}
			// Remove the resolved decision regardless of the option taken.
			active.player.pendingDecisions = active.player.pendingDecisions.filter(
				(entry) => entry.id !== command.decisionId
			);
			active.player.lastAction = { key: 'decision', label: decision.prompt, log };
			// Petra took an augment: the card comes again while there is room and one to take.
			if (active.player.petraTakeAgain) {
				active.player.petraTakeAgain = false;
				if (state.phase === 'location') offerPetraTake(state, active.seatColor);
			}
			// Embers answered in the Encounter step: a Good Embers player was only waiting for
			// this card, and the attack at its location may now be resolved.
			if (decision.kind === EMBERS_KIND && state.phase === 'encounter') {
				if (!encounterAggressors(state, catalog).has(active.seatColor)) active.player.phaseReady = true;
				resolveEncounterLocationIfReady(state, catalog, active.player.navigationDestination);
				tryAdvanceFromEncounter(state, catalog);
			}
			return success(state);
		}

		case 'awakenSpirit': {
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			if (state.phase !== 'awakening') {
				return failure('wrong_phase', 'Spirits are awakened during the Awakening phase.');
			}
			const active = activePlayerForActor(state, actor);
			if (!active) return failure('seat_required', 'Only seated players can awaken spirits.');
			const spirit = active.player.spirits.find((entry) => entry.slotIndex === command.slotIndex);
			if (!spirit) return failure('spirit_missing', 'No spirit exists in that slot.');
			if (!spirit.isFaceDown) return failure('already_awake', 'That spirit is already awakened.');

			const log: string[] = [];
			const ctx = buildEffectContext({
				state,
				seat: active.seatColor,
				player: active.player,
				trigger: 'awakening',
				log,
				traitCount: 0,
				catalog,
				command
			});
			const check = checkAwakenCondition(ctx, { spirit });
			if (!check.ok) {
				// An UNSCRIPTED `text` condition can't be auto-resolved: surface a manual
				// prompt (so the player can resolve it by hand and confirm via
				// manualAwaken) and leave the spirit face-down. The command "succeeds"
				// only in that it records the prompt — the flip is blocked.
				//
				// A SCRIPTED text condition that simply isn't satisfiable right now
				// (wrong location, too few runes, event not fired) is a hard block, like
				// an unpayable rune cost — no manual prompt, since it WILL be auto-payable
				// once the player meets the condition.
				if (check.kind === 'text' && check.scripted !== true && check.text) {
					active.player.manualPrompts.push({
						id: nextId(state.rng, 'mp'),
						source: 'awaken',
						text: `Awaken ${spirit.name}: ${check.text} — resolve by hand, then confirm.`,
						// The slot lets clients answer with manualAwaken (flip + clear);
						// a generic dismissManualPrompt would leave the spirit face-down.
						slotIndex: spirit.slotIndex
					});
					active.player.lastAction = {
						key: 'awaken_manual',
						label: `Awaken ${spirit.name}`,
						log: [`${spirit.name} needs a manual awakening: ${check.text}`]
					};
					return success(state);
				}
				return failure('awaken_unmet', `${spirit.name} cannot be awakened yet.`);
			}

			// A rune_cost offer lets the owner pick WHICH held runes to spend; the picker
			// sends them as `discardRefs` (kind 'rune', by slot). Bind the selection on the
			// mats' SLOT INDEXES — the one identity a production snapshot always carries
			// (server-side mats have no `guid`, so keying on guid silently dropped the
			// selection and let auto-pick override a wrong choice). A caller may still send
			// `runeInstanceIds` (guids), which resolve by instance id when present.
			// (Scripted text handlers read discardRefs directly and ignore this arg.)
			let runeSelection = command.runeInstanceIds;
			let explicitRuneSelection = !!command.runeInstanceIds?.length;
			if (!runeSelection && command.discardRefs?.length) {
				const runeRefs = command.discardRefs.filter((r) => r.kind === 'rune');
				if (runeRefs.length) {
					explicitRuneSelection = true;
					runeSelection = runeRefs.map((r) => String(r.slotIndex));
				}
			}
			// A rune_cost awaken with an EXPLICIT rune selection binds it strictly (F1):
			// the picks must exactly pay the cost or the flip is rejected — no silent
			// override. Omitted/partial selections keep auto-pick (bots, old clients).
			const strictAwakenPay = check.kind === 'rune_cost' && explicitRuneSelection;
			const payment = payAwakenCondition(ctx, { spirit }, runeSelection, strictAwakenPay);
			if (!payment.ok) {
				if (payment.reason === 'invalid_discard_selection') {
					return failure(
						'invalid_discard_selection',
						`Those items do not pay ${spirit.name}'s awaken cost.`
					);
				}
				return failure('awaken_unmet', `${spirit.name} cannot be awakened yet.`);
			}
			if (payment.discarded.length > 0) {
				log.push(`Discarded ${payment.discarded.join(', ')} to awaken ${spirit.name}.`);
			}
			// A spirit an awakening is paid with (Moon Cultist: another Moon spirit) leaves through the
			// normal discard: its augments go with it, its discard effects fire, the card goes to its bag.
			if (active.player.queuedSpiritDiscards?.length) {
				const slots = active.player.queuedSpiritDiscards;
				active.player.queuedSpiritDiscards = [];
				for (const slot of slots) {
					const gone = active.player.spirits.find((entry) => entry.slotIndex === slot);
					if (gone) log.push(...discardBoardSpirit(state, active.seatColor, gone, catalog));
				}
			}

			spirit.isFaceDown = false;
			// onAwaken class effects resolve now that the spirit's classes are active.
			applyTrigger(state, active.seatColor, 'awakening', log, { catalog, command });
			// Rebuild eligibility + offers: the flipped spirit drops off and any cost
			// just paid (discarded runes/traits) reshapes the remaining offers.
			recomputeAwakenEligibility(state, catalog);
			active.player.lastAction = { key: 'awaken', label: `Awaken ${spirit.name}`, log };
			return success(state);
		}

		case 'manualAwaken': {
			// Owner (or host) confirms a NON-scripted `text` condition was resolved by
			// hand, flipping the spirit face-up. Mirrors dismissManualPrompt: it clears
			// the matching pending awaken prompt. Scripted text spirits + rune costs
			// must use `awakenSpirit` instead (rejected here).
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			const active = activePlayerForActor(state, actor);
			if (!active) return failure('seat_required', 'Only seated players can awaken spirits.');
			if (actor.role !== 'host' && actor.seatColor !== active.seatColor) {
				return failure('owner_required', 'Only the spirit owner or the host can confirm this.');
			}
			const spirit = active.player.spirits.find((entry) => entry.slotIndex === command.slotIndex);
			if (!spirit) return failure('spirit_missing', 'No spirit exists in that slot.');
			if (!spirit.isFaceDown) return failure('already_awake', 'That spirit is already awakened.');

			const log: string[] = [];
			const ctx = buildEffectContext({
				state,
				seat: active.seatColor,
				player: active.player,
				trigger: 'awakening',
				log,
				traitCount: 0,
				catalog,
				command
			});
			// Only an UNSCRIPTED text condition is confirmable by hand. Free/rune-cost/
			// scripted-text spirits resolve deterministically via awakenSpirit.
			if (!needsManualAwaken(ctx, { spirit })) {
				return failure(
					'not_manual_awaken',
					`${spirit.name} is resolved automatically — use awakenSpirit.`
				);
			}

			spirit.isFaceDown = false;
			// Clear any pending awaken prompt the auto-path raised for this spirit —
			// by slot when the prompt carries one, with the historical text match as
			// the fallback for prompts minted before slotIndex existed.
			active.player.manualPrompts = active.player.manualPrompts.filter(
				(entry) =>
					!(
						entry.source === 'awaken' &&
						(entry.slotIndex != null
							? entry.slotIndex === spirit.slotIndex
							: entry.text.includes(spirit.name))
					)
			);
			// onAwaken class effects resolve now that the spirit's classes are active.
			applyTrigger(state, active.seatColor, 'awakening', log, { catalog, command });
			recomputeAwakenEligibility(state, catalog);
			active.player.lastAction = {
				key: 'awaken_confirmed',
				label: `Awaken ${spirit.name}`,
				log: [`${spirit.name} awakened by manual confirmation.`, ...log]
			};
			return success(state);
		}

		case 'debugGrant': {
			// DEV-ONLY god-mode grant (the commands endpoint blocks this outside dev).
			// Hands the active player any resource so ability UX can be tested without
			// grinding a whole game. Reuses runAction for quantity grants; resolves
			// spirit/rune ids against the catalog.
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			const sender = activePlayerForActor(state, actor);
			if (!sender) return failure('seat_required', 'Only seated players can use debug grants.');
			// Target another seat when asked (set someone's status from the roster), else self.
			const targetSeat = command.seatColor ?? sender.seatColor;
			if (!state.activeSeats.includes(targetSeat)) {
				return failure('seat_required', 'That seat is not in play.');
			}
			const player = state.players[targetSeat];
			if (!player) return failure('seat_required', 'That seat is not in play.');
			const grant = command.grant;
			const log: string[] = [];
			const ctx = buildEffectContext({
				state,
				seat: targetSeat,
				player,
				trigger: 'awakeningPhase',
				log,
				traitCount: 0,
				catalog
			});

			switch (grant.kind) {
				case 'navigationPower':
					if (!isNavigationPowerId(grant.powerId))
						return failure('navigation_power_invalid', 'Unknown power.');
					(player.powerInventory ??= []).push(grant.powerId);
					break;
				case 'attackDice':
					runAction(ctx, { kind: 'gainAttackDice', tier: grant.tier, amount: grant.amount });
					break;
				case 'maxBarrier':
					runAction(ctx, { kind: 'gainMaxBarrier', amount: grant.amount });
					break;
				case 'vp':
					runAction(ctx, { kind: 'gainVP', amount: grant.amount });
					break;
				case 'augment': {
					player.unplacedAugments ??= [];
					const cls = grant.classId
						? catalog.classes.find((c) => c.id === grant.classId)
						: undefined;
					for (let i = 0; i < grant.amount; i += 1) {
						player.unplacedAugments.push({
							runeId: nextId(state.rng, 'aug'),
							name: cls ? `${cls.name} Augment` : 'Spirit Augment',
							...(grant.classId ? { classId: grant.classId } : {})
						});
					}
					log.push(`Debug: +${grant.amount} ${cls ? cls.name : 'generic'} augment(s).`);
					break;
				}
				case 'spirit': {
					const sp = catalog.spirits.find((s) => s.id === grant.spiritId);
					if (!sp) return failure('spirit_missing', 'That spirit is not in the catalog.');
					const slot = firstOpenSpiritSlot(player);
					if (!slot) return failure('slot_missing', 'No open spirit slot is available.');
					player.spirits.push({
						slotIndex: slot,
						id: sp.id,
						name: sp.name,
						cost: sp.cost,
						classes: sp.classes,
						origins: sp.origins,
						isFaceDown: grant.faceDown
					});
					player.spirits.sort((a, b) => a.slotIndex - b.slotIndex);
					log.push(`Debug: added ${sp.name}${grant.faceDown ? ' (face-down)' : ''}.`);
					break;
				}
				case 'rune': {
					const r = catalog.mats.find((x) => x.id === grant.runeId);
					if (!r) return failure('rune_missing', 'That rune is not in the catalog.');
					const slot = (player.mats.at(-1)?.slotIndex ?? 0) + 1;
					player.mats.push({
						slotIndex: slot,
						hasRune: true,
						id: r.id,
						name: r.name,
						type: r.kind,
						originId: r.originId ?? undefined
					});
					log.push(`Debug: added ${r.name}.`);
					break;
				}
				case 'status': {
					const level = Math.max(0, Math.min(STATUS_LADDER.length - 1, grant.level));
					player.statusLevel = level;
					player.statusToken = STATUS_LADDER[level];
					log.push(`Debug: set status to ${STATUS_LADDER[level]}.`);
					break;
				}
				case 'fullHeal': {
					player.brokenBarrier = 0;
					syncBarrierFromBrokenBarrier(player);
					log.push('Debug: barrier restored to full.');
					break;
				}
			}

			// A granted rune may make a face-down spirit awakenable; a granted face-down
			// spirit adds an offer. Keep the cleanup offers consistent either way.
			recomputeAwakenEligibility(state, catalog);
			player.lastAction = { key: 'debug', label: 'Debug grant', log };
			return success(state);
		}

		// ── Location actions (P1) ─────────────────────────────────────────
		case 'resolveLocationInteraction': {
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			if (state.phase !== 'location') {
				return failure('wrong_phase', 'Location actions happen during the Location phase.');
			}
			const active = activePlayerForActor(state, actor);
			if (!active) return failure('seat_required', 'Only seated players can act at a location.');
			const player = active.player;
			if (player.phaseReady || player.pendingPowerDrafts?.length) return failure('power_pending', 'Finish your Power choice first.');
			if (player.pendingDraw || player.handDraws.length > 0) {
				return failure('draw_pending', 'Resolve your drawn spirits first.');
			}
			const destination = player.navigationDestination;
			if (!destination) return failure('no_location', 'You are not at a location yet.');
			if (petraRearranging(state, player)) return failure('petra_rearranging', `Petra: you took augments off at the ${PETRA_PLACE_NAME} this round, so you do no location action here.`);
			// The Arcane Abyss carries no location rows anymore (its free Abyss Summon was
			// removed 2026-07-25) — Abyss Summons come only from monster-kill reward drops.
			// Any rows the data DOES assign to a location resolve here like any other.

			const locEntry = (catalog.locations ?? []).find((l) => l.name === destination);
			const interactions = buildLocationInteractions(locEntry?.rewardRows, destination);
			const interaction = interactions.find((i) => i.rowIndex === command.rowIndex);
			if (!interaction) {
				return failure('no_interaction', 'That location has no such action.');
			}

			if (interaction.gains.some(g => g.type === 'navigationPower' && g.replace) && !player.powerInventory?.length) {
				return failure('power_missing', 'You need a held Power to replace.');
			}
			// The Monster Fight trade needs the card to fight: it is resolved by startCombat.
			if (isMonsterFightRow(interaction)) {
				return failure('fight_card_required', 'Choose the monster card to fight: the Monster Fight is a fight (startCombat with the card from your hand).');
			}
			// A round at the Arcane Abyss is a fight OR the Arcane Abyss Summon action (one battle action).
			const abyssChoice = destination === 'Arcane Abyss' && isAbyssSummonRow(interaction);
			if (abyssChoice && monsterFightsLeft(player, true, state.round) <= 0) {
				return failure('action_used', 'You have no battle action left this round: the Arcane Abyss Summon action uses a battle action.');
			}

			// Gain rows are normally once per round. Star Traveler ("each location interaction up to
			// two times, except at the Arcane Abyss") and an active Tidal Tempo raise the per-row
			// allowance (`locationRowAllowance`) — count how many times THIS row has
			// already run and reject only once the allowance is spent. TRADE rows are REPEATABLE:
			// the cost is the limiter (each use consumes the paid runes), so they never spend the
			// per-round allowance.
			const usedKey = `row:${command.rowIndex}`;
			if (interaction.kind !== 'trade') {
				const rowAllowance = locationRowAllowance(player, destination);
				const rowUsed = player.actionsUsedThisRound.filter((a) => a === usedKey).length;
				if (rowUsed >= rowAllowance) {
					return failure(
						'action_used',
						'You already did that location action the maximum times this round.'
					);
				}
			}

			const log: string[] = [];
			let tradedRunes = 0;

			// Pay the cost first for every trade row. Class abilities may change what is
			// gained, but they do not waive the database-authored cost.
			if (interaction.cost.length > 0) {
				const matched = matchRewardCost(interaction.cost, player.mats, command.costChoices, {
					runesWild: runesAreWild(player)
				});
				if (!matched.ok) {
					return failure('cannot_afford', 'You cannot pay the cost for that location action.');
				}
				const paid: string[] = [];
				for (const arrayIndex of matched.consumedArrayIndexes) {
					const slot = player.mats[arrayIndex];
					if (slot) {
						slot.hasRune = false;
						paid.push(slot.name ?? 'rune');
						tradedRunes += 1;
					}
				}
				if (paid.length) log.push(`Paid ${paid.join(', ')}.`);
			}

			// Apply the gains in order. "or" gains consume the next `choices` entry.
			// Repeated Cultivate/Rest tokens in one row collapse so each action fires
			// ONCE: Cultivate resolves its pair-based rule plus onCultivate hooks; Rest
			// restores Barrier by status and fires onRest once. Summons stay per-token
			// (each draws separately, possibly queued).
			let choiceCursor = 0;
			let cultivateTokens = 0;
			let restTokens = 0;
			for (const gain of interaction.gains) {
				switch (gain.type) {
					case 'navigationPower': {
						if (gain.replace) {
							player.pendingPowerDrafts = [drawPowerChoices(state, player.powerInventory, catalog)];
							player.pendingPowerReplacement = true;
							log.push('Choose a held Power to replace, then choose its replacement.');
						} else {
							const powers = navigationPowerPool(catalog);
							const power = powers[nextInt(state.rng, powers.length)];
							(player.powerInventory ??= []).push(power.id);
							log.push(`Gained 1 random Power: ${power.name}.`);
						}
						player.actionsUsedThisRound.push('gain-power');
						break;
					}
					case 'action': {
						if (gain.action === 'spiritWorldSummon') {
							queueOrBeginDraw(state, player, SPIRIT_WORLD_BAG, false, catalog);
							log.push('Summon from the Spirit World — draw 4, summon up to 2.');
							illuminaSummonRune(player, log); // Illumina (guardian): 1 Sun Rune for a Spirit World Summon
						} else if (gain.action === 'abyssSummon') {
							queueOrBeginDraw(state, player, ARCANE_ABYSS_BAG, false, catalog);
							log.push(abyssSummonLogLine(catalog));
							illuminaAbyssSummonRune(player, log); // Illumina A (test-only guardian)
						} else if (gain.action === 'cultivate') {
							cultivateTokens += 1;
						} else {
							restTokens += 1;
						}
						break;
					}
					case 'restoreBarrier': {
						// Restore barrier: flip broken-barrier tokens back to the intact side
						// (capacity is unchanged — max barrier requires a separate effect).
						const before = player.barrier;
						player.barrier = Math.min(player.maxBarrier, player.barrier + gain.amount);
						player.brokenBarrier = Math.max(0, player.maxBarrier - player.barrier);
						log.push(`Restored ${player.barrier - before} barrier.`);
						break;
					}
					case 'gainMaxBarrier': {
						const ctx = buildEffectContext({
							state,
							seat: active.seatColor,
							player,
							trigger: 'onLocationInteraction',
							log,
							traitCount: 0,
							catalog
						});
						runAction(ctx, { kind: 'gainMaxBarrier', amount: gain.amount });
						break;
					}
					case 'attackDice': {
						// Locations have no attack-dice rewards today (monster tokens only); same
						// engine gain as everywhere else, so the union stays exhaustive.
						const ctx = buildEffectContext({
							state,
							seat: active.seatColor,
							player,
							trigger: 'onLocationInteraction',
							log,
							traitCount: 0,
							catalog
						});
						runAction(ctx, { kind: 'gainAttackDice', tier: gain.tier, amount: gain.amount });
						break;
					}
					case 'vp': {
						// Locations have no VP rewards today, but the shared GainEffect can
						// carry one — grant it directly so the union stays exhaustive.
						player.victoryPoints += gain.amount;
						log.push(`Gained ${gain.amount} Victory Point${gain.amount === 1 ? '' : 's'}.`);
						break;
					}
					case 'rune': {
						log.push(`Gained ${gain.rune.name}.`);
						addGainedRune(player, gain.rune, log);
						break;
					}
					case 'chooseRune': {
						const choiceIndex = command.choices?.[choiceCursor] ?? 0;
						choiceCursor += 1;
						const chosen = gain.options[choiceIndex] ?? gain.options[0];
						if (chosen) {
							log.push(`Gained ${chosen.name}.`);
							addGainedRune(player, chosen, log);
						}
						break;
					}
				}
			}

			// Collapse repeated Cultivate and Rest into one action fire each. Cultivate's
			// pair-based rune/restore rule resolves once; Rest restores Barrier by status, then
			// fires onRest (Fighter, Hero Mintyheart, Wolf Rider).
			if (cultivateTokens > 0) {
				applyCultivate(state, active.seatColor, log, { catalog });
				awakenQueuedSpirits(state, active.seatColor, log, catalog);
			}
			if (restTokens > 0) {
				applyRest(state, active.seatColor, log, { catalog });
			}

			// A trade just happened — fire the location-interaction hook carrying what
			// was given up (Mage: +1 Enchanted per rune traded).
			if (tradedRunes > 0) {
				applyTrigger(state, active.seatColor, 'onLocationInteraction', log, {
					catalog,
					trade: { runes: tradedRunes }
				});
			}

			player.actionsUsedThisRound.push(usedKey);
			if (abyssChoice) player.actionsUsedThisRound.push(ABYSS_SUMMON_USED);
			player.lastAction = {
				key: 'reward',
				label: interaction.kind === 'trade' ? 'Trade' : 'Gain',
				log: log.length ? log : ['Resolved a location reward.']
			};
			return success(state);
		}

		case 'drawMonsterCards': {
			if (state.status !== 'active' || state.phase !== 'location') return failure('wrong_phase', 'Monster cards can only be drawn at the Abyss.');
			const active = activePlayerForActor(state, actor);
			// At the Great Plains the Monster Fight trade (2 basic runes) gives a draw from any deck and a fight.
			const plainsTrade =
				!active || active.player.navigationDestination === 'Arcane Abyss'
					? null
					: monsterFightTradeAt(catalog.locations, active.player.navigationDestination);
			if (!active || (active.player.navigationDestination !== 'Arcane Abyss' && !plainsTrade)) return failure('not_in_abyss', 'You must be at the Arcane Abyss to draw monster cards (or pay at the Great Plains).');
			if (active.player.pendingMonsterDraw?.cards.length) return failure('monster_draw_pending', 'Keep one of the revealed monster cards first.');
			if (plainsTrade) {
				if (active.player.phaseReady || active.player.pendingPowerDrafts?.length) return failure('power_pending', 'Finish your Power choice first.');
				if (active.player.pendingDraw || active.player.handDraws.length > 0) return failure('draw_pending', 'Resolve your drawn spirits first.');
				// Any monster may be taken here: a card of a deck, or the permanent monster (Michael, 2026-12-15).
				const plainsPermanent = command.permanent ? permanentMonsterOf(catalog) : null;
				if (command.permanent) {
					if (!plainsPermanent) return failure('no_permanent_monster', 'This game has no permanent monster.');
					if (permanentMonsterHolder(state)) return failure('permanent_monster_taken', `${plainsPermanent.name} is in a hand. It comes back when its holder defeats it.`);
					if ((active.player.monsterHand?.length ?? 0) >= MONSTER_HAND_LIMIT) return failure('monster_hand_full', `Your hand is full (${active.player.monsterHand?.length ?? 0}/${MONSTER_HAND_LIMIT}). Defeat your monster card first.`);
				} else if (!state.bags.monsters.contents.some((entry) => entry.difficulty === command.difficulty)) return failure('monster_deck_empty', `The Difficulty ${command.difficulty} deck is empty.`);
				if (plainsFightCredit(active.player, state.round).draws <= 0) {
					const payment = payPlainsFight(state, active.player, plainsTrade, command.costChoices);
					if (!payment) return failure('cannot_afford', `You cannot pay the cost of the Monster Fight (${plainsTrade.cost.length} basic runes).`);
					if (payment === 'petra') return failure('petra_rearranging', `Petra: you took augments off at the ${PETRA_PLACE_NAME} this round, so you do no location action here.`);
					applyTrigger(state, active.seatColor, 'onLocationInteraction', [], { catalog, trade: { runes: payment.runes } });
				}
				if (plainsPermanent) {
					active.player.monsterHand ??= [];
					active.player.monsterHand.push(monsterCardFromCatalog(plainsPermanent, catalog));
					state.permanentMonster ??= monsterCardFromCatalog(plainsPermanent, catalog);
				} else if (!drawMonsterCardsForPlayer(state, active.player, command.difficulty, catalog)) return failure('monster_deck_empty', `The Difficulty ${command.difficulty} deck is empty.`);
				active.player.plainsFight!.draws -= 1;
				return success(state);
			}
			// A full hand may still draw from a deck (the card can replace a held one).
			const swapDraw = !command.permanent;
			if ((active.player.monsterHand?.length ?? 0) >= MONSTER_HAND_LIMIT && !swapDraw) return failure('monster_hand_full', `Your hand is full (${active.player.monsterHand?.length ?? 0}/${MONSTER_HAND_LIMIT}). Defeat your monster card first.`);
			if (monsterDrawsLeft(active.player, state.round) <= 0) return failure('monster_draw_used', monsterDrawsAllowed(active.player) > 1 ? 'You have no monster draw left this visit.' : 'You already drew monster cards this visit.');
			if (command.permanent) {
				// The permanent monster is ONE card: it goes straight into the hand (no reveal, nothing
				// leaves a deck) and nobody else can take it until it leaves that hand (rules.ts
				// permanentMonsterHolder). It is the draw of this visit.
				const permanent = permanentMonsterOf(catalog);
				if (!permanent) return failure('no_permanent_monster', 'This game has no permanent monster.');
				const holder = permanentMonsterHolder(state);
				if (holder) {
					const all = permanentMonsterHolders(state);
					return failure('permanent_monster_taken', all.length > 1
						? `Every ${permanent.name} is in a hand (${all.join(', ')}). One comes back when its holder defeats it.`
						: `${permanent.name} is in ${holder}'s hand. It comes back when ${holder} defeats it.`);
				}
				active.player.monsterHand ??= [];
				active.player.monsterHand.push(monsterCardFromCatalog(permanent, catalog));
				state.permanentMonster ??= monsterCardFromCatalog(permanent, catalog);
				countMonsterDraw(active.player, state.round);
				return success(state);
			}
			// The players at the Abyss draw from the decks fewest points first.
			const ahead = abyssDrawBlockedBy(catalog, state, active.seatColor);
			if (ahead) return failure('abyss_draw_wait', `${ahead} had fewer points when the round began and draws before you.`);
			if (!drawMonsterCardsForPlayer(state, active.player, command.difficulty, catalog)) return failure('monster_deck_empty', `The Difficulty ${command.difficulty} deck is empty.`);
			countMonsterDraw(active.player, state.round);
			return success(state);
		}

		case 'keepMonsterCard': {
			const active = activePlayerForActor(state, actor);
			const pending = active?.player.pendingMonsterDraw;
			if (!active || state.phase !== 'location' || !pending?.cards.length) return failure('monster_draw_missing', 'Draw monster cards first.');
			// The draw already checked the location and paid any rune cost. A subsequent
			// Ocean King move (including a Pixia follower) must not strand that reveal.
			if (!Number.isInteger(command.index) || command.index < 0 || command.index >= pending.cards.length) return failure('monster_card_invalid', 'Choose one of the revealed monster cards.');
			active.player.monsterHand ??= [];
			const revealed = pending.cards[command.index];
			if (command.returnToDeck) {
				// Not wanted: back on top of its deck. It was this visit's draw.
				for (const card of pending.cards) returnMonsterCardToTop(state, card);
				active.player.pendingMonsterDraw = null;
				return success(state);
			}
			if (command.replaceHandIndex !== undefined) {
				const old = active.player.monsterHand[command.replaceHandIndex];
				if (!Number.isInteger(command.replaceHandIndex) || !old) return failure('monster_card_invalid', 'Choose one of the monster cards you hold to put back.');
				active.player.monsterHand = active.player.monsterHand.filter((card) => card !== old);
				// The held card goes back on top of its own deck with all damage gone; the permanent monster goes back to the pool.
				if (!old.permanent) returnMonsterCardToTop(state, old);
			} else if (active.player.monsterHand.length >= MONSTER_HAND_LIMIT) return failure('monster_hand_full', 'Your monster hand is full: put one of your cards back, or put the revealed card back.');
			active.player.monsterHand.push(revealed);
			for (const [index, card] of pending.cards.entries()) if (index !== command.index) returnMonsterCardToTop(state, card);
			active.player.pendingMonsterDraw = null;
			return success(state);
		}

		case 'startCombat': {
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			if (state.phase !== 'location')
				return failure('wrong_phase', 'Combat happens during the Location phase.');
			const active = activePlayerForActor(state, actor);
			if (!active) return failure('seat_required', 'Only seated players can fight.');
			// A fight is at the Arcane Abyss, or at the Great Plains through its Monster Fight trade
			// (Michael, 2026-12-05: "monster fight should be two runes actually"): the same fight,
			// paid with 2 basic runes, using the same battle action.
			const fightTrade =
				active.player.navigationDestination === 'Arcane Abyss'
					? null
					: monsterFightTradeAt(catalog.locations, active.player.navigationDestination);
			if (active.player.navigationDestination !== 'Arcane Abyss' && !fightTrade) {
				return failure('not_in_abyss', 'You must be at the Arcane Abyss to fight the monster (or pay at the Great Plains).');
			}
			if (fightTrade && (active.player.phaseReady || active.player.pendingPowerDrafts?.length))
				return failure('power_pending', 'Finish your Power choice first.');
			if (fightTrade && (active.player.pendingDraw || active.player.handDraws.length > 0))
				return failure('draw_pending', 'Resolve your drawn spirits first.');
			const hand = active.player.monsterHand ?? [];
			if (hand.length === 0) return failure('no_monster', 'You have no monster card to fight. Draw one first.');
			if (!Number.isInteger(command.handIndex) || command.handIndex < 0 || command.handIndex >= hand.length)
				return failure('monster_card_invalid', 'Choose a monster card from your hand.');
			if (hand[command.handIndex].hp <= 0) return failure('monster_defeated', 'This monster card is already defeated.');
			// One battle action a round (Monster Hunter: one more); the Arcane Abyss Summon action,
			// once taken, holds the place of one fight.
			if (monsterFightsLeft(active.player, true, state.round) <= 0) {
				return failure(
					'action_used',
					active.player.actionsUsedThisRound.includes(ABYSS_SUMMON_USED)
						? 'You have no battle action left this round: the Arcane Abyss Summon action used one.'
						: 'You have no monster-combat actions left this round.'
				);
			}
			// The Monster Fight trade: a payment of this round that still holds a fight covers it;
			// otherwise pay its cost first (that payment also gives a monster draw).
			let tradedRunes = 0;
			let paid: string[] = [];
			if (fightTrade && petraRearranging(state, active.player)) return failure('petra_rearranging', `Petra: you took augments off at the ${PETRA_PLACE_NAME} this round, so you do no location action here.`);
			if (fightTrade && plainsFightCredit(active.player, state.round).fights <= 0) {
				const payment = payPlainsFight(state, active.player, fightTrade, command.costChoices);
				if (!payment || payment === 'petra') return failure('cannot_afford', `You cannot pay the cost of the Monster Fight (${fightTrade.cost.length} basic runes).`);
				tradedRunes = payment.runes;
				paid = payment.paid;
			}
			if (fightTrade) active.player.plainsFight!.fights -= 1;
			const result = fightMonster(state, active.seatColor, catalog, command.handIndex);
			if (!result) return failure('combat_failed', 'Combat could not be resolved.');
			if (fightTrade && tradedRunes > 0) {
				result.log.unshift(`${locationLabel(active.player.navigationDestination ?? '')} Monster Fight: paid ${paid.join(', ')}.`);
				// A trade happened: the location-interaction hook carries what was given up.
				applyTrigger(state, active.seatColor, 'onLocationInteraction', result.log, {
					catalog,
					trade: { runes: tradedRunes }
				});
			}
			// Prince (Fire Assassin): discarded after a combat in which its owner defeats the enemy.
			if (result.killed) result.log.push(...discardSpentPrinces(state, active.seatColor, catalog));
			active.player.actionsUsedThisRound.push('combat');
			// A group encounter still belongs to its other participants, even when
			// the first attacker goes on to fight a monster at this location.
			state.combats = state.combats.filter(
				(entry) => entry.kind !== 'monster' || entry.sides[0]?.seat !== active.seatColor
			);
			state.combats.push({
				id: nextId(state.rng, 'combat'),
				kind: 'monster',
				step: 'resolved',
				killed: result.killed,
				sides: [
					{
						seat: active.seatColor,
						initiative: result.initiative,
						opponentInitiative: result.monsterInitiative,
						...(result.attackedFirst ? { attackedFirst: true } : {}),
						rolled: result.attacked,
						damageDealt: result.playerDamage,
						// The fight screen reads this, not the log text (the status name "Corrupt" is in the
						// initiative line of every fight by a Corrupt player).
						corrupted: result.corrupted
					}
				],
				// The card as fought (a kill has already removed it from the hand).
				monster: result.fought ?? null,
				monsterOutcome: result.monsterOutcome,
				log: result.log
			});
			// Defeating the monster opens the reward claim: the player gets EVERY reward on
			// the DEFEATED card (and picks a rune where a token asks for one). This blocks
			// ending the Location phase until claimed.
			if (result.killed && result.fought) {
				const claim = rewardClaimCount(result.fought.rewardTrack);
				if (claim > 0) {
					active.player.pendingReward = {
						monsterId: result.fought.id,
						monsterName: result.fought.name,
						rewardTrack: [...result.fought.rewardTrack],
						chooseAmount: rewardChoiceOf(result.fought, catalog) ? 1 : claim,
						...(rewardChoiceOf(result.fought, catalog) ? { chooseOne: true } : {})
					};
				}
			}
			return success(state);
		}

		case 'resolveMonsterReward': {
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			if (state.phase !== 'location') {
				return failure('wrong_phase', 'Monster rewards are claimed during the Location phase.');
			}
			const active = activePlayerForActor(state, actor);
			if (!active) return failure('seat_required', 'Only seated players can claim rewards.');
			const player = active.player;
			const pending = player.pendingReward;
			if (!pending) return failure('no_reward', 'You have no monster rewards to claim.');

			// A kill grants EVERY reward on the card; `picks` is ignored. `choices` aligns
			// to the card's "choose a rune" rewards, in card order.
			const log: string[] = [];
			// No kill offers Arcane Blood.
			if (command.arcaneBlood) return failure('no_arcane_blood', 'This kill offers no Arcane Blood.');
			if (pending.chooseOne) {
				// One reward of the card, the player's choice (`picks[0]`).
				const options = buildMonsterRewards(pending.rewardTrack);
				const opt = options.find((o) => o.index === command.picks?.[0]) ?? options[0];
				if (!opt) return failure('no_reward', 'This card has no reward to claim.');
				applyRewardGain(state, active.seatColor, player, opt.effect, command.choices?.[0] ?? 0, log, catalog);
			} else {
				let choiceCursor = 0;
				for (const opt of buildMonsterRewards(pending.rewardTrack)) {
					const choice =
						opt.effect.type === 'chooseRune' ? (command.choices?.[choiceCursor++] ?? 0) : 0;
					applyRewardGain(state, active.seatColor, player, opt.effect, choice, log, catalog);
				}
			}

			player.pendingReward = null;
			player.lastAction = {
				key: 'reward',
				label: `${pending.monsterName} rewards`,
				log: log.length ? log : ['Claimed monster rewards.']
			};
			return success(state);
		}

		// ── Encounter / PvP (P2) ──────────────────────────────────────────
		case 'passEncounter': {
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			if (state.phase !== 'encounter')
				return failure('wrong_phase', 'There is no encounter to resolve.');
			const active = activePlayerForActor(state, actor);
			if (!active) return failure('seat_required', 'Only seated players can act.');
			lapseEmbersCard(active.player); // voting or passing first: no rune discarded
			active.player.phaseReady = true;
			// An Evil aggressor passing is a DECLINE vote — the group attack needs every
			// co-located Evil player to agree, so one decline cancels it for that location.
			if (
				(isEncounterAttacker(state, active.seatColor) &&
					encounterGoodTargets(state, active.seatColor, catalog).length > 0) ||
				eclipseDuelTarget(state, active.seatColor)
			) {
				active.player.encounterVote = 'decline';
			}
			resolveEncounterLocationIfReady(state, catalog, active.player.navigationDestination);
			tryAdvanceFromEncounter(state, catalog);
			return success(state);
		}

		case 'initiatePvp': {
			if (state.status !== 'active') return failure('inactive', 'The game has not started yet.');
			if (state.phase !== 'encounter')
				return failure('wrong_phase', 'PvP only happens in the Encounter phase.');
			const active = activePlayerForActor(state, actor);
			if (!active) return failure('seat_required', 'Only seated players can initiate combat.');
			// Eclipse (guardian) may start a combat with the more corrupt player she is alone with.
			const duel = eclipseDuelTarget(state, active.seatColor);
			if (!isEncounterAttacker(state, active.seatColor) && !duel) {
				return failure(
					'not_evil',
					isEvilAlignment(active.player.statusLevel)
						? 'While every player is Evil, only Fallen players may initiate combat.'
						: 'Only Evil-aligned players may initiate combat.'
				);
			}
			if (encounterGoodTargets(state, active.seatColor, catalog).length === 0 && !duel) {
				return failure('no_targets', 'There are no players at your location that you may attack.');
			}
			// Cast this aggressor's ATTACK vote. The group strike fires only once EVERY
			// co-located Evil player has voted to attack (unanimous); a single decline
			// (passEncounter) cancels it. resolveEncounterLocationIfReady runs the combat
			// when the location's vote is complete and unanimous.
			lapseEmbersCard(active.player); // voting first: no rune discarded
			active.player.encounterVote = 'attack';
			active.player.phaseReady = true;
			resolveEncounterLocationIfReady(state, catalog, active.player.navigationDestination);
			tryAdvanceFromEncounter(state, catalog);
			return success(state);
		}

		default:
			return failure('unsupported_command', `${command.type} is not implemented yet.`);
	}
}

/**
 * Apothecary Fairy — "When you Cultivate, awaken all your spirits." The class effect names the slots
 * (`queuedFreeAwakens`); here each of those spirits turns face-up at no cost and its awakening
 * fires, as in the Awakening step. Called right after every Cultivate.
 */
function awakenQueuedSpirits(state: PublicGameState, seat: SeatColor, log: string[], catalog?: PlayCatalog): void {
	const player = state.players[seat];
	if (!player?.queuedFreeAwakens?.length) return;
	const slots = player.queuedFreeAwakens;
	player.queuedFreeAwakens = [];
	for (const slot of slots) {
		const woken = player.spirits.find((entry) => entry.slotIndex === slot && entry.isFaceDown);
		if (!woken) continue;
		woken.isFaceDown = false;
		applyTrigger(state, seat, 'awakening', log, { catalog, command: { type: 'awakenSpirit', slotIndex: slot } });
	}
	recomputeAwakenEligibility(state, catalog);
}

/** Good (non-Evil) seats sharing `seat`'s non-Abyss destination — its PvP targets.
 *  Exported so the view layer (viewV2 encounter affordance) reads the SAME target set
 *  the `initiatePvp` reducer gates on, never re-deriving co-location + alignment. */
export function encounterGoodTargets(
	state: PublicGameState,
	seat: SeatColor,
	catalog?: unknown
): SeatColor[] {
	const dest = state.players[seat]?.navigationDestination ?? null;
	if (!pvpAllowedAt(dest)) return [];
	return state.activeSeats.filter(
		(s) =>
			s !== seat &&
			state.players[s]?.navigationDestination === dest &&
			isEncounterDefender(state, s)
	);
}

/** Evil aggressors at `dest`: Fallen players sharing the (non-Abyss) location with ≥1 Good.
 *  Exported so the view layer computes `votesPending` from the same aggressor set the
 *  group-attack resolver waits on. */
export function encounterEvilAggressorsAt(
	state: PublicGameState,
	dest: string | null,
	catalog?: unknown
): SeatColor[] {
	if (!pvpAllowedAt(dest)) return [];
	const hasGood = state.activeSeats.some(
		(s) =>
			state.players[s]?.navigationDestination === dest &&
			isEncounterDefender(state, s)
	);
	if (!hasGood) return [];
	return state.activeSeats.filter(
		(s) =>
			state.players[s]?.navigationDestination === dest &&
			isEncounterAttacker(state, s)
	);
}

/**
 * Resolve the group Encounter at `dest` once every Evil aggressor there has voted.
 * Unanimous `'attack'` → run the group combat (each Evil attacker scores 2 VP and steals 1 VP from each Good
 * player corrupted — see pvpVpForAttack — plus awaken progress); any `'decline'`
 * → no combat. Idempotent: a PvP combat already recorded for these seats this round
 * short-circuits, so it never resolves twice.
 */
function resolveEncounterLocationIfReady(
	state: PublicGameState,
	catalog: PlayCatalog | undefined,
	dest: string | null
): void {
	const evilSeats = encounterEvilAggressorsAt(state, dest, catalog);
	// Eclipse (guardian), alone here with a more corrupt player, may start the combat herself.
	const eclipse =
		state.activeSeats.find((s) => state.players[s]?.navigationDestination === dest && eclipseDuelTarget(state, s)) ?? null;
	const voters = eclipse ? [...evilSeats, eclipse] : evilSeats;
	if (voters.length === 0) return;
	// Wait until every aggressor has cast a vote.
	if (voters.some((s) => (state.players[s]?.encounterVote ?? null) === null)) return;
	// Everyone at this location chooses their reveal bonuses before combat rolls.
	if (state.activeSeats.some((s) => {
		const p = state.players[s];
		return p?.navigationDestination === dest && (embersCard(p) || pendingDiceReplacement(p));
	})) return;
	// Idempotency: don't re-resolve a group that already fought this round.
	const already = state.combats.some(
		(c) => c.kind === 'pvp' && c.sides.some((side) => voters.includes(side.seat))
	);
	if (already) return;
	// Unanimous attack required; a single decline cancels the strike.
	const evilAttack = evilSeats.length > 0 && evilSeats.every((s) => state.players[s]?.encounterVote === 'attack');
	const eclipseAttack = !!eclipse && state.players[eclipse]?.encounterVote === 'attack';
	if (!evilAttack && !eclipseAttack) return;
	const goodSeats = state.activeSeats.filter(
		(s) =>
			state.players[s]?.navigationDestination === dest &&
			isEncounterDefender(state, s)
	);
	// Eclipse and the player she attacks: Eclipse is the attacking side.
	const eclipseTarget = eclipse ? eclipseDuelTarget(state, eclipse) : null;
	const attackers = evilSeats.length > 0 ? evilSeats : eclipse ? [eclipse] : [];
	const defenders = evilSeats.length > 0 ? goodSeats : eclipseTarget ? [eclipseTarget] : [];
	if (attackers.length === 0 || defenders.length === 0) return;

	// The status of each Evil attacker when the attack begins: it sets the VP stolen for each player corrupted
	// (Corrupt 1, Fallen 2), also when the attacker is corrupted in its own attack.
	const attackStatus = new Map(evilSeats.map((s) => [s, state.players[s]?.statusLevel ?? 0] as const));
	const combat = resolveEncounterCombat(state, catalog, attackers, defenders);
	// Prince (Fire Assassin): discarded after a combat in which its owner attacked and a player of
	// the other side was corrupted.
	for (const side of combat.sides) {
		if (!side.rolled) continue;
		if (!combat.sides.some((other) => other.side !== side.side && other.corrupted)) continue;
		combat.log.push(...discardSpentPrinces(state, side.seat, catalog));
	}
	state.combats.push(combat);
	const corruptedGood = combat.sides.filter((s) => s.side === 'good' && s.corrupted).length;
	// Eclipse: VP when the player she started the combat with is corrupted in it.
	if (eclipseAttack && eclipse && eclipseTarget && combat.sides.some((s) => s.seat === eclipseTarget && s.corrupted)) {
		state.players[eclipse]!.victoryPoints += ECLIPSE_CORRUPT_VP;
		combat.log.push(`Eclipse (${eclipse}): ${eclipseTarget} is corrupted — ${ECLIPSE_CORRUPT_VP} VP.`);
	}
	// The Evil players' VP for the attack: only when they chose to attack.
	for (const s of evilAttack ? evilSeats : []) {
		const p = state.players[s];
		if (!p) continue;
		// Nox ignores the VP an Evil status gives for an attack: 1 VP for the attack and 1 VP stolen from each player corrupted instead.
		if (isGuardian(p, NOX)) {
			p.victoryPoints += NOX_ATTACK_VP + NOX_CORRUPT_VP * corruptedGood;
			combat.log.push(`Nox (${s}): ${NOX_ATTACK_VP} VP for the attack and ${NOX_CORRUPT_VP * corruptedGood} VP for ${corruptedGood} player${corruptedGood === 1 ? '' : 's'} corrupted (in place of the usual VP for an attack).`);
		} else p.victoryPoints += pvpVpForAttack(corruptedGood, attackStatus.get(s));
	}
	// The VP for a corrupted player is STOLEN from that player (Michael, 20 December 2026: "the point gained by
	// corrupting the player should be stealing one from that player instead of gaining 1"): each corrupted
	// defender loses it to every Evil attacker. Not stopped at 0 VP (VP may be negative).
	if (corruptedGood > 0 && evilAttack) {
		let stolenEach = 0;
		for (const s of evilSeats) {
			const p = state.players[s];
			if (p) stolenEach += isGuardian(p, NOX) ? NOX_CORRUPT_VP : pvpVpPerCorrupted(catalog);
		}
		for (const side of combat.sides) {
			if (side.side !== 'good' || !side.corrupted) continue;
			const victim = state.players[side.seat];
			if (!victim) continue;
			victim.victoryPoints -= stolenEach;
			combat.log.push(`${side.seat} was corrupted: ${stolenEach} VP stolen by the attacking side.`);
		}
	}
	// World Ender: "When you corrupt another player in [Combat], gain 2 more VP." Each owner who attacked in this
	// combat gains 2 VP for each player of the other side corrupted in it (that player loses nothing more).
	for (const side of combat.sides) {
		const owner = state.players[side.seat];
		const more = owner && side.rolled ? worldEnderVp(owner) : 0;
		if (!owner || more <= 0) continue;
		for (const other of combat.sides) {
			if (other.side === side.side || !other.corrupted) continue;
			if (!state.players[other.seat]) continue;
			owner.victoryPoints += more;
			combat.log.push(`World Ender (${side.seat}): ${other.seat} was corrupted — ${more} more VP.`);
		}
	}
	for (const side of combat.sides) {
		if (!side.corrupted) continue;
		const p = state.players[side.seat];
		if (!p) continue;
		p.awakenProgress ??= {};
		p.awakenProgress[AWAKEN_PROGRESS_KEYS.cosmicGuardian] = true;
		p.awakenProgress[AWAKEN_PROGRESS_KEYS.hollowEyes] = true;
	}
}

/** Group a bag's contents by spirit (hiding draw order) for the bag viewer. */
function summarizeBagSpirits(contents: RuntimeBagEntry[]): BagSpiritSummary[] {
	const byId = new Map<string, BagSpiritSummary>();
	for (const entry of contents) {
		if (!entry.id) continue;
		const existing = byId.get(entry.id);
		if (existing) existing.count += 1;
		else byId.set(entry.id, { id: entry.id, name: entry.name, cost: entry.cost ?? 0, count: 1 });
	}
	return [...byId.values()].sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name));
}

/**
 * Whether a lobby may transition to an active game — the reducer error CODE and a
 * human REASON when not. Single source of truth for start-gating: both the
 * `startGame` reducer and the host lobby projection (`canStart`) call this, so the
 * enable-state the host sees can never disagree with what the command actually does
 * (fixes S4 — start enablement was client-derived and ignored guardians).
 *
 * State-only (host-independent): the host check is actor-dependent, so callers apply
 * it separately — the reducer rejects a non-host, and the projection exposes this
 * ONLY to the host.
 */
export function canStartGame(state: PublicGameState): {
	ok: boolean;
	code?: string;
	reason?: string;
} {
	if (state.status !== 'lobby') {
		return { ok: false, code: 'already_started', reason: 'The game has already started.' };
	}
	const occupied = SEAT_COLORS.filter((seatColor) => state.seats[seatColor].memberId);
	if (occupied.length === 0) {
		return { ok: false, code: 'no_players', reason: 'At least one player must claim a seat.' };
	}
	for (const seatColor of occupied) {
		if (!state.seats[seatColor].selectedGuardian) {
			return {
				ok: false,
				code: 'guardian_required',
				reason: `Seat ${seatColor} must choose a guardian.`
			};
		}
	}
	return { ok: true };
}

export function buildSessionProjection(
	rawState: PublicGameState,
	viewer: SpectatorProjection['viewer']
): SpectatorProjection {
	const state = ensureStateShape(rawState);
	const players: Partial<Record<SeatColor, PlayerProjection>> = {};

	// Host-only lobby start-gate (fixes S4). Absent for players/spectators + started games.
	const startGate = viewer.role === 'host' && state.status === 'lobby' ? canStartGame(state) : null;
	// Public: who reads which bot's reasoning (the log itself is served by its own route).
	const readers = activeReaders(state);

	for (const seatColor of state.activeSeats) {
		const player = state.players[seatColor];
		if (!player) continue;
		ensurePlayerCollections(player);
		const isOwner = viewer.seatColor === seatColor;

		players[seatColor] = {
			...player,
			handDraws: isOwner ? player.handDraws : [],
			pendingDraw: isOwner ? player.pendingDraw : null,
			// The monster card a player holds is public (Michael, 2026-11-28: "other players, monster
			// cards should be visible"). A revealed card that is not kept yet stays with its owner.
			monsterHand: player.monsterHand ?? [],
			pendingMonsterDraw: isOwner ? (player.pendingMonsterDraw ?? null) : null,
			pendingReward: isOwner ? player.pendingReward : null,
			pendingAwakenReward: isOwner ? player.pendingAwakenReward : null,
			// The corruption-discard obligation is the owner's private business; other
			// seats only see the resulting (already-trimmed) tableau, never the debt.
			pendingCorruptionDiscard: isOwner ? (player.pendingCorruptionDiscard ?? null) : null,
			// A player's secret destination + personal prompts are theirs alone.
			pendingDestination: isOwner ? player.pendingDestination : null,
			// Pixia's choice of a player is secret until the reveal, like a destination.
			navigateWith: isOwner || state.revealedDestinations ? (player.navigateWith ?? null) : null,
			pendingNavigationPower: isOwner ? player.pendingNavigationPower : null,
			powerInventory: isOwner ? player.powerInventory : [],
			pendingPowerDrafts: isOwner ? player.pendingPowerDrafts : [],
			pendingPowerReplacement: isOwner ? player.pendingPowerReplacement : false,
			navigationPowerOffers: isOwner ? player.navigationPowerOffers : [],
			pendingNavigationTrade: isOwner ? player.pendingNavigationTrade : null,
			manualPrompts: isOwner ? player.manualPrompts : [],
			pendingDecisions: isOwner ? player.pendingDecisions : [],
			lastAction: isOwner ? player.lastAction : null,
			// Augments-to-place are the owner's private staging pouch; placed augments
			// live in spiritAugmentAttachments and stay visible to everyone.
			unplacedAugments: isOwner ? (player.unplacedAugments ?? []) : []
		};
	}

	return {
		roomCode: state.roomCode,
		revision: state.revision,
		stateHash: hashGameState(state),
		status: state.status,
		gameId: state.gameId,
		round: state.round,
		guardianPool: [...state.guardianPool],
		viewer,
		seats: structuredClone(state.seats),
		activeSeats: [...state.activeSeats],
		market: state.market.map((slot) => ({ ...slot })),
		players,
		bagCounts: {
			hexSpirits: state.bags.hexSpirits.count,
			monsters: state.bags.monsters.count,
			abyssFallen: state.bags.abyssFallen.count,
			stageDeck: state.bags.stageDeck.count
		},
		bagSpirits: {
			spiritWorld: summarizeBagSpirits(state.bags.hexSpirits.contents),
			arcaneAbyss: summarizeBagSpirits(state.bags.abyssFallen.contents)
		},
		phase: state.phase,
		navigation: { ...state.navigation },
		revealedDestinations: state.revealedDestinations,
		navigationDurationMs: state.navigationDurationMs,
		navigationDeadline: state.navigationDeadline,
		navigationFullDeadline: state.navigationFullDeadline,
		phaseDeadline: state.phaseDeadline,
		locationOccupancy: structuredClone(state.locationOccupancy),
		monsterDecks: (state.monsterDecks ?? []).map((deck) => ({
			...deck,
			count: state.bags.monsters.contents.filter((entry) => entry.difficulty === deck.difficulty).length
		})),
		...(state.permanentMonster ? { permanentMonster: structuredClone(state.permanentMonster) } : {}),
		...(permanentMonsterHolder(state) ? { permanentMonsterHeldBy: permanentMonsterHolder(state)! } : {}),
		...(permanentMonsterHolders(state).length ? { permanentMonsterHolders: permanentMonsterHolders(state) } : {}),
		combats: structuredClone(state.combats),
		winnerSeat: state.winnerSeat,
		...(startGate
			? { canStart: startGate.ok ? { ok: true } : { ok: false, reason: startGate.reason } }
			: {}),
		...(Object.keys(readers).length ? { reasoningReaders: readers } : {})
	};
}

export function buildHistorySnapshotRows(
	state: PublicGameState,
	timestamp: string
): HistorySnapshotRow[] {
	if (!state.gameId) {
		return [];
	}

	return [...state.activeSeats]
		.sort((a, b) => a.localeCompare(b))
		.map((seatColor) => {
			const player = state.players[seatColor];
			if (!player) {
				throw new Error(`Missing player state for seat ${seatColor}`);
			}

			return {
				game_id: state.gameId!,
				navigation_count: state.round,
				game_timestamp: timestamp,
				player_color: seatColor,
				tts_username: player.displayName,
				navigation_destination: player.navigationDestination,
				selected_character: player.selectedGuardian,
				blood: player.brokenBarrier,
				victory_points: player.victoryPoints,
				barrier: player.barrier,
				max_tokens: player.maxBarrier,
				status_level: player.statusLevel,
				status_token: player.statusToken,
				spirits: player.spirits,
				mats: player.mats,
				spirit_augment_attachments: player.spiritAugmentAttachments,
				hand_draws: player.handDraws,
				bags: state.bags.history,
				scenario: state.scenario
			};
		});
}

/** Three distinct seeded offers; neither the deck nor another player's hand is public. */
function drawPowerChoices(
	state: PublicGameState,
	exclude: NavigationPowerId[] = [],
	catalog?: unknown
): NavigationPowerId[] {
	const all = navigationPowerPool(catalog).map((p) => p.id);
	const remaining = all.filter(id => !exclude.includes(id));
	const pool = remaining.length >= 3 ? remaining : [...all];
	const choices: NavigationPowerId[] = [];
	for (let n = 0; n < 3; n++) choices.push(pool.splice(nextInt(state.rng, pool.length), 1)[0]);
	return choices;
}

const navigationPowerHooks = {
	damage(state: PublicGameState, seat: SeatColor, amount: number, log: string[], catalog?: PlayCatalog) {
		const p = state.players[seat];
		if (!p) return 0;
		resetCombatFlags(p);
		return takeDamage(p, amount, { state, seat }, log, catalog).barrierLost;
	},
	// Dormant Powers that say "Train" (Twin Rhythm, the Fire Region Train twice): Train merged
	// into Rest on 2026-12-05, so their Train is a Rest.
	train(state: PublicGameState, seat: SeatColor, catalog: PlayCatalog) {
		applyRest(state, seat, [], { catalog });
	},
	cultivate(state: PublicGameState, seat: SeatColor, catalog: PlayCatalog) {
		const log: string[] = [];
		applyCultivate(state, seat, log, { catalog });
		awakenQueuedSpirits(state, seat, log, catalog);
	},
	awaken(state: PublicGameState, seat: SeatColor, slot: number, catalog: PlayCatalog) {
		const player = state.players[seat];
		const spirit = player?.spirits.find((s) => s.slotIndex === slot);
		if (!player || !spirit?.isFaceDown) return;
		spirit.isFaceDown = false;
		applyTrigger(state, seat, 'awakening', [], {
			catalog,
			command: { type: 'awakenSpirit', slotIndex: slot }
		});
	},
	defeatMonster(state: PublicGameState, seat: SeatColor, catalog: PlayCatalog, handIndex?: number) {
		const player = state.players[seat];
		const hand = player?.monsterHand ?? [];
		// Execute the chosen card (reworked Abyssal Execution) or, without one, the toughest card in
		// hand: the one the player would least like to fight.
		const index =
			handIndex ?? hand.reduce((best, card, i) => (card.hp > (hand[best]?.hp ?? -1) ? i : best), -1);
		const monster = hand[index];
		if (!player || !monster || monster.hp <= 0) return;
		const fought = { ...monster, hp: 0 };
		player.monsterHand = hand.filter((_, i) => i !== index);
		player.actionsUsedThisRound.push('combat');
		applyTrigger(state, seat, 'onMonsterKill', [], {
			catalog,
			combat: { dealt: monster.maxHp, overkill: 0, killed: true, monsterDifficulty: monster.difficulty, monsterPermanent: monster.permanent === true }
		});
		const claim = rewardClaimCount(fought.rewardTrack);
		if (claim > 0) {
			player.pendingReward = {
				monsterId: fought.id,
				monsterName: fought.name,
				rewardTrack: [...fought.rewardTrack],
				chooseAmount: rewardChoiceOf(fought, catalog) ? 1 : claim,
				...(rewardChoiceOf(fought, catalog) ? { chooseOne: true } : {})
			};
		}
		const killLog = ['Abyssal Execution: defeated the monster without battle.'];
		state.combats.push({
			id: nextId(state.rng, 'power-kill'),
			kind: 'monster',
			step: 'resolved',
			killed: true,
			sides: [{ seat, initiative: 0, rolled: false, damageDealt: 0 }],
			monster: fought,
			log: killLog
		});
	}
};
