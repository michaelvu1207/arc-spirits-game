import { pixiaDecisionInPhase, eclipseDuelTarget } from './guardians';
import { upgradeRelicRuneSlots } from './baseRunes';
import { recomputeAwakenEligibility } from './phases';
/**
 * RoomView v2 — the existing per-viewer SpectatorProjection PLUS an engine-computed
 * per-seat "affordances" block, so a client (Godot, web) never re-derives the rules to
 * know what a seat may legally do, what still blocks it, and when its clock runs out.
 *
 * ADDITIVE ONLY: this file introduces new exports and does not change any existing
 * exported type. A v1 consumer that reads `.projection` / `.member` off a RoomViewV2 is
 * unaffected; the new fields (`version`, `affordances`) are pure additions.
 *
 * Affordances generalize the commit-4fd36fd pattern (seatHasResolutionWork /
 * autoAdvanceResolution in phases.ts) from "does this seat still hold up the phase?" to a
 * full per-seat action surface.
 *
 * IMPLEMENTATION STATUS: the TYPES and function SIGNATURES here are the committed contract.
 * The function bodies are stubbed (TODO throws) — the M0c-impl task fills them in against
 * the design notes inlined on each stub. `computeAffordances` is the entry point.
 */

import type {
	DiceTier,
	GameActor,
	GameCommand,
	GamePhase,
	MemberRole,
	PlayCatalog,
	PrivatePlayerState,
	PublicGameState,
	SeatColor,
	SpectatorProjection
} from './types';
import { ALL_DESTINATIONS, isEncounterAttacker, isEvilAlignment, RUNE_CARRY_LIMIT } from './types';
import { abyssAffordance, type AbyssAffordance } from './abyssAffordance';
import { canApply } from './legality';
import { seatHasResolutionWork } from './phases';
import { buildSessionProjection, encounterEvilAggressorsAt, encounterGoodTargets } from './runtime';
import { buildMonsterRewards } from './monsterRewards';
import {
	augmentClassChoices,
	augmentPlacementEligibility,
	type AugmentPlacementEligibility
} from './augments';
import { decisionPickerSpec, type DecisionPickerSpec } from './decisionPicker';
import { pendingDiceReplacement } from './diceReplacement';
import { runesAreWild } from './effects/matMatch';
import {
	autoPickCostSlots,
	buildLocationInteractions,
	canAfford,
	eligibleCostSlots,
	isAbyssSummonRow,
	isWildcardCost,
	monsterFightsLeft,
	locationRowAllowance,
	isMonsterFightRow,
	type GainEffect,
	type LocationInteraction
} from './locationInteractions';

export type { AbyssAffordance } from './abyssAffordance';

/** The command discriminant, narrowed to the real GameCommand union — never a bare string. */
export type GameCommandType = GameCommand['type'];

/** Member identity block — structurally identical to RoomView['member'] in server/service.ts.
 *  Declared here (not imported from server code) so this engine module stays free of any
 *  server-only dependency. */
export interface RoomViewMember {
	id: string | null;
	role: MemberRole;
	seatColor: SeatColor | null;
	displayName: string | null;
}

/** One outstanding obligation on a seat, described richly enough for a client to route the
 *  UI to it (deep-link a slot / a card) without re-deriving why it exists. Mirrors the exact
 *  conditions seatHasResolutionWork checks (phases.ts:49). */
export interface PendingWorkDescriptor {
	kind:
		| 'power'
		| 'draw' // pendingDraw / pendingDrawQueue / handDraws — a summon in flight
		| 'reward' // pendingReward — an unclaimed monster/location reward
		| 'claim' // pendingAwakenReward — Benefits class grants to claim
		| 'awaken' // awakenOffers / still-eligible face-down flips (Awakening)
		| 'decision' // pendingDecisions — a class decision card to resolve
		| 'manualPrompt' // manualPrompts — a hand-resolved text awaken to confirm/dismiss
		| 'augment' // unplacedAugments — a Spirit Augment staged but not placed
		| 'overflow' // held runes over RUNE_CARRY_LIMIT (Cleanup must trim)
		| 'corruptionDiscard'; // pendingCorruptionDiscard — payable corruption debt
	/** Short human label for the obligation ("Claim class rewards", "Trim 2 runes"). */
	label: string;
	/** How many items the obligation involves, when countable (runes to trim, cards pending). */
	count?: number;
	/** Spirit slot indexes the client can deep-link to (e.g. flippable face-down spirits). */
	slotIndexes?: number[];
	/** Opaque ids the client can deep-link to (decisionId, promptId). */
	ids?: string[];

	// ── §5.4 per-kind detail (all additive/optional; present only on the matching kind) ──
	/** `corruptionDiscard`: human cause of the debt (e.g. the corruption source), for copy. */
	reason?: string;
	/** `corruptionDiscard`: spirit slot indexes the owner may shed to pay the debt. */
	eligibleSpiritSlots?: number[];
	/** `overflow`: `player.mats` slotIndexes of the held runes the owner may trim. */
	heldRuneSlotIndexes?: number[];
	/** `augment`: one entry per unplaced augment, with WHERE it may be placed and which
	 *  Spirit Augment classes it may take — so the client never re-derives placement
	 *  legality (replaces the client `isAugmentEligible`, S5). Order matches
	 *  `player.unplacedAugments`. */
	augments?: PendingAugmentPlacement[];
	/** `decision`: the picker requirement for each pending decision that HAS one (Arc
	 *  Mage's "convert 4 attack dice"). Plain Yes/No decisions contribute nothing. Keyed
	 *  by `decisionId` inside each spec. */
	pickerSpecs?: DecisionPickerSpec[];
}

/** One unplaced augment's placement surface: which of the owner's spirits it may go on,
 *  why the rest can't, and which augment classes the token may take. */
export interface PendingAugmentPlacement extends AugmentPlacementEligibility {
	/** The augment's rune id (matches `placeAugmentOnSpirit.augmentRuneId`). */
	runeId: string;
	/** Spirit Augment classes the owner may choose for this token (all six, or the one
	 *  a pre-bound augment is fixed to). */
	classChoices: string[];
}

/**
 * The precise, per-seat "what can I pay / claim at this location row" surface (§5.2),
 * so the client's trade-arming takeover (W1b) never re-derives cost legality. One entry
 * per resolvable reward row of the seat's current location. Owner-derived (reads private
 * mats), so it ships only to the seat that owns it.
 */
export interface LocationInteractionAffordance {
	/** Index into the location's reward rows (the `rowIndex` on `resolveLocationInteraction`). */
	rowIndex: number;
	/** Times this row may still be resolved this round (allowance − used, floored at 0).
	 *  Repeatable (trade) rows never deplete: this stays ≥1 as long as the cost is payable. */
	usesRemaining: number;
	/** True for trade rows — repeatable any number of times per round; the cost is the limiter. */
	repeatable?: boolean;
	/** True when the seat can resolve the row right now — cost payable OR a waiver applies. */
	affordable: boolean;
	/** The two independently selectable parts of one Great Plains payment. Each includes
	 *  current-round credit, so a paid part stays available even with an empty rune mat. */
	plains?: { draw: boolean; fight: boolean };
	/** A cost-waiver in effect for this trade, and which class grants it. Absent = pay normally. */
	freeTrade?: 'modInjector' | 'undercover';
	/** One entry per cost requirement, in cost order. Empty for a free (gain) row. */
	costSlots: {
		/** Requirement label ("Mountain Region rune", "Any basic rune"). */
		need: string;
		/** True for a wildcard cost ("any basic rune") — the only kind with a real
		 *  choice of WHICH held copy to spend. */
		wildcard: boolean;
		/** ARRAY indices into `player.mats` of every held slot that could pay this requirement —
		 *  the values the client passes back as `costChoices`. */
		eligibleMatSlotIndexes: number[];
		/** The mats array index auto-match would spend for this slot (pre-fill), or null if the
		 *  cost cannot currently be paid. */
		autoPick: number | null;
	}[];
	/** "Or" gains (one group per `chooseRune` gain, in gain order) — no default is pre-selected,
	 *  so the client must force a choice (fixes S6). */
	choiceGroups: { options: { runeId: string; name: string }[] }[];
	/** True when resolving the row would currently do nothing useful (e.g. restore-barrier at
	 *  full barrier) — the client shows a "no effect now" warning instead of a bright CTA. */
	noEffectNow?: boolean;
}

/**
 * A monster-kill reward RESOLVED server-side (§5.3). The raw `player.pendingReward`
 * (icon `rewardTrack`) stays on the projection unchanged; this is the claimable, labelled
 * option set the client renders, so it never re-runs `buildMonsterRewards` on raw icon ids.
 * The `index` is the value the client passes back in `resolveMonsterReward.picks`.
 */
export interface ResolvedRewardOption {
	/** Position in the monster's `rewardTrack` — the id the client picks by. */
	index: number;
	/** Human label ("3 Victory Points", "Arcane Abyss Summon"). */
	label: string;
	/** icon_pool id, for rendering the reward glyph. */
	iconToken: string;
	/** The claimable effect's discriminant. */
	effect:
		| 'navigationPower'
		| 'vp'
		| 'rune'
		| 'chooseRune'
		| 'action'
		| 'gainMaxBarrier'
		| 'restoreBarrier'
		| 'attackDice';
	/** For a `chooseRune` reward: the runes the player picks among (the `choices` payload of
	 *  `resolveMonsterReward` indexes into this, in pick order). Absent otherwise. */
	chooseOptions?: { runeId: string; name: string }[];
}

/** The resolved monster reward awaiting a seat (§5.3). Present only while
 *  `player.pendingReward` is set (Location phase). */
export interface ResolvedPendingReward {
	monsterName: string;
	/** How many options the seat may claim (already capped at the resolvable count). */
	chooseAmount: number;
	options: ResolvedRewardOption[];
	/**
	 * A kill of the permanent monster: ONE of the options, the seat's choice
	 * (`resolveMonsterReward.picks[0]`), not every one. Absent: every option is granted.
	 */
	chooseOne?: boolean;
}

/**
 * The seat holds a summon draw and all its spirit slots are full, so a
 * summon names a spirit to replace (`spawnHandSpirit.replaceSlotIndex`). Reward hexes never replace.
 */
export interface SummonReplaceAffordance {
	/** Slot indexes of the spirits the summon may replace. */
	slots: number[];
}

/** The seat's Encounter-phase PvP opportunity (§5.4 `encounter`). Present only for an
 *  Evil-aligned seat that shares its location with ≥1 Good target. NOT a mandatory
 *  obligation (the seat may pass), so it rides here — NOT in `pendingWork`, which is
 *  contractually the set of seatHasResolutionWork obligations. */
export interface EncounterAffordance {
	/** Good seats at this location the aggressor may attack (initiatePvp targets). */
	eligibleTargets: SeatColor[];
	/** Co-located Evil aggressors who have not yet voted — the group strike waits on
	 *  every one of them (unanimous attack; any pass cancels it). */
	votesPending: SeatColor[];
	/** Eclipse (guardian), alone with a more corrupt player: the target is that player, the
	 *  choice is Eclipse's alone, and she gains VP only if the target is corrupted. */
	eclipseDuel?: boolean;
}

/** The seat's Location-phase Infiltrator dice-swap opportunity (§5.4 `infiltratorSwap`).
 *  Present only when the seat has an awakened Infiltrator, has not swapped this round, and
 *  shares its location with ≥1 other player. Voluntary, so it rides here, not in
 *  `pendingWork` (same rationale as {@link EncounterAffordance}). */
export interface InfiltratorSwapAffordance {
	/** Co-located players and their swappable attack dice. */
	targets: { seat: SeatColor; dice: { instanceId: string; tier: DiceTier }[] }[];
	/** The seat's own attack dice (the pool it swaps FROM). */
	myDice: { instanceId: string; tier: DiceTier }[];
}

/** Everything a single seat needs to render its own controls, computed server-side. All
 *  fields are derived from state the OWNER may see — see the secrecy note below; the server
 *  must only ever hand a seat its OWN SeatAffordances. */
export interface SeatAffordances {
	seat: SeatColor;
	/** The live phase this affordance set was computed against. */
	phase: GamePhase;
	/** Display label for `phase` ("Navigation", "Awakening", …). */
	phaseLabel: string;
	/**
	 * The set of command TYPES this seat may legally submit right now, narrowed to the
	 * GameCommand union. OPTIMISTIC / SUPERSET-SAFE: a type is included when canApply
	 * returns `true` OR `undefined` (not-cheaply-decidable). It is excluded only when
	 * canApply provably rejects (`false`). So this is a safe hint for enabling buttons —
	 * the server still authoritatively validates the actual parameterized command on
	 * submit (a `undefined`-included type may still be rejected then). It is NOT a promise
	 * that every command of that type succeeds.
	 */
	legalCommandTypes: GameCommandType[];
	/** True when this seat still holds up a resolution phase (delegates to
	 *  seatHasResolutionWork). Drives the "waiting on you" indicator. */
	hasResolutionWork: boolean;
	/** True when the phase's advance/pass command (commitBenefits / commitAwakening /
	 *  commitCleanup / endLocationActions / passEncounter) is currently legal for this
	 *  seat. `false` in navigation, which advances by locking, not passing. */
	canPass: boolean;
	/** Every outstanding obligation on the seat, richest-first. Empty when the seat is
	 *  clear to pass. */
	pendingWork: PendingWorkDescriptor[];
	/** Why `canPass` is false while a pass command exists for the phase (drives the
	 *  disabled Pass-Turn tooltip, F3). Absent when the seat can pass, or when the phase
	 *  has no pass command (navigation). Engine-owned label. */
	passBlockedReason?: string;
	/** The seat's location reward rows with precise cost/eligibility (§5.2). Present only in
	 *  the Location phase when the seat is at a location; absent otherwise. */
	locationInteractions?: LocationInteractionAffordance[];
	/** The seat's RESOLVED monster reward (§5.3) — claimable, labelled options. Present only
	 *  in the Location phase while `player.pendingReward` is set; absent otherwise. */
	pendingReward?: ResolvedPendingReward;
	/** The seat's Encounter PvP opportunity (§5.4). Present only for an Evil-aligned seat with
	 *  ≥1 co-located Good target in the Encounter phase. Voluntary — not a `pendingWork` item. */
	encounter?: EncounterAffordance;
	/** The seat's Infiltrator dice-swap opportunity (§5.4). Present only for an awakened,
	 *  unused Infiltrator with a co-located player in the Location phase. Voluntary. */
	infiltratorSwap?: InfiltratorSwapAffordance;
	/** The seat's Arcane Abyss surface: battle actions left, how a monster draw works, and whom it
	 *  waits for before drawing. Present only in the Location phase at the Arcane Abyss. */
	abyss?: AbyssAffordance;
	/** Present while the seat holds a summon draw and has no open spirit slot: a summon may then
	 *  replace a spirit. */
	summonReplace?: SummonReplaceAffordance;
	/** Server-clock wall-time (ms epoch) this seat's current phase auto-advances, or null
	 *  when untimed. Mirrors projection.phaseDeadline. */
	deadline: number | null;
}

/**
 * RoomView v2 wire object. `projection` and `member` are the UNCHANGED v1 payload
 * (SpectatorProjection is already viewer-filtered). `version` lets a client branch, and
 * `affordances` carries the per-seat action surface.
 *
 * SECRECY: the server populates `affordances` ONLY for the seat the receiving connection
 * is authenticated as (plus none for a spectator). Affordances are derived from
 * owner-private fields (hand draws, decisions, secret destination legality), so shipping
 * another seat's affordances would leak hidden information. Modeled as a Partial map (not a
 * single block) so a future "show me a bot's affordances for debugging" mode is expressible
 * without a type change, but in normal play at most one entry is present.
 */
export interface RoomViewV2 {
	version: 2;
	projection: SpectatorProjection;
	member: RoomViewMember;
	affordances: Partial<Record<SeatColor, SeatAffordances>>;
}

// ── Phase metadata (data the impl consumes; exported so it is shared, not duplicated) ──

export const PHASE_LABELS: Record<GamePhase, string> = {
	navigation: 'Navigation',
	encounter: 'Encounter',
	location: 'Location',
	benefits: 'Benefits',
	awakening: 'Awakening',
	cleanup: 'Cleanup'
};

/** The single "advance this phase" command per phase (navigation has none — it advances
 *  when all seats lock). Used to compute `canPass`. */
export const PASS_COMMAND_BY_PHASE: Partial<Record<GamePhase, GameCommandType>> = {
	encounter: 'passEncounter',
	location: 'endLocationActions',
	benefits: 'commitBenefits',
	awakening: 'commitAwakening',
	cleanup: 'commitCleanup'
};

// ── Entry points (SIGNATURES are the contract; bodies are for the M0c-impl task) ──────

/**
 * The legal command TYPES for a seat right now (superset-safe — see SeatAffordances).
 *
 * TODO(M0c-impl): implement by probing ONE representative GameCommand per candidate type
 * for `state.phase` (parameterized from live seat state) through
 * `canApply(state, actor, cmd, catalog)` from './legality'. Include the type when canApply
 * returns `true` OR `undefined`; exclude only on `false`. Build the actor locally from
 * `{ memberId: state.seats[seat]?.memberId, displayName: state.players[seat]?.displayName,
 * role: 'player', seatColor: seat }`. Do NOT call ml/actions.ts::legalActions — it fans out
 * over ALL_DESTINATIONS × spirit slots × location rows and CLONES the ~38 KB state on every
 * `undefined` verdict (the sim hot path, not a per-view path). Return `[]` when the player
 * is missing or `state.status !== 'active'`.
 */
export function computeLegalCommandTypes(
	state: PublicGameState,
	seat: SeatColor,
	catalog: PlayCatalog
): GameCommandType[] {
	if (state.status !== 'active') return [];
	const player = state.players[seat];
	if (!player) return [];
	if (pendingDiceReplacement(player)) return ['resolveDecision'];

	// Actor exactly as the reducer would see this seat. canApply only reads `seatColor`
	// (via seatPlayer), so the id/name coercions here never affect a verdict — they just
	// satisfy GameActor's non-null string fields.
	const actor: GameActor = {
		memberId: state.seats[seat]?.memberId ?? '',
		displayName: state.players[seat]?.displayName ?? '',
		role: 'player',
		seatColor: seat
	};

	const out: GameCommandType[] = [];
	for (const type of CANDIDATE_TYPES_BY_PHASE[state.phase] ?? []) {
		if (type === 'drawMonsterCards') {
			// One nonempty deck represents all three. The permanent monster is a separate
			// target: it needs hand space but may be taken even when deck draws must wait.
			const difficulty = state.bags.monsters.contents.find((card) => card.difficulty)?.difficulty;
			if (
				(difficulty && canApply(state, actor, { type, difficulty }, catalog) !== false) ||
				(catalog.monsters?.some((m) => m.permanent) &&
					canApply(state, actor, { type, difficulty: 1, permanent: true }, catalog) !== false)
			) out.push(type);
			continue;
		}
		const command = representativeCommand(type, player);
		if (!command) continue;
		// Superset-safe: keep on `true` OR `undefined` (not cheaply decidable), drop only on a
		// provable `false`. The server still authoritatively validates the real command on submit.
		if (canApply(state, actor, command, catalog) !== false) out.push(type);
	}
	return out;
}

/**
 * The command types plausibly available in each phase — the probe set computeLegalCommandTypes
 * runs through canApply. Kept phase-scoped and small so the per-view probe stays cheap: a type is
 * only listed under a phase where it could realistically be legal (the reducer's own phase guards
 * reject the rest anyway, but not listing them avoids pointless probes). `dismissManualPrompt` is
 * unconditionally legal for any seated player per canApply, so it always appears in awakening — the
 * client uses `pendingWork` (not this list) to decide whether a prompt actually needs surfacing.
 */
const CANDIDATE_TYPES_BY_PHASE: Record<GamePhase, GameCommandType[]> = {
	navigation: ['lockNavigation', 'unlockNavigation', 'chooseNavigationPower', 'resolveDecision'],
	encounter: ['passEncounter', 'initiatePvp', 'resolveNavigationPower', 'resolveDecision'],
	location: [
		'resolveDecision',
		'tradeNavigationPower',
		'chooseNavigationPower',
		'resolveNavigationPower',
		'respondNavigationPowerTrade',
		'spawnHandSpirit',
		'discardHandDraws',
		'redrawHandDraws',
		'drawMonsterCards',
		'keepMonsterCard',
		'startCombat',
		'resolveMonsterReward',
		'resolveLocationInteraction',
		'endLocationActions'
	],
	benefits: [
		'chooseNavigationPower',
		'resolveNavigationPower',
		'respondNavigationPowerTrade',
		'resolveAwakenReward',
		'placeAugmentOnSpirit',
		'commitBenefits'
	],
	awakening: [
		'chooseNavigationPower',
		'resolveNavigationPower',
		'respondNavigationPowerTrade',
		'awakenSpirit',
		'manualAwaken',
		'resolveDecision',
		'placeAugmentOnSpirit',
		'dismissManualPrompt',
		'commitAwakening'
	],
	cleanup: [
		'chooseNavigationPower',
		'resolveNavigationPower',
		'respondNavigationPowerTrade',
		'discardSpirit',
		'discardRune',
		'commitCleanup'
	]
};

/** First face-down spirit's slot (the one that could actually awaken), else the first spirit's,
 *  else 1 — so awaken probes point at a flippable target when one exists. */
function firstFaceDownSlot(player: PrivatePlayerState): number {
	return player.spirits.find((s) => s.isFaceDown)?.slotIndex ?? player.spirits[0]?.slotIndex ?? 1;
}

/**
 * ONE representative GameCommand for a candidate type, parameterized from live seat state so the
 * canApply probe points at the seat's most-likely-legal instance (a real hand-draw guid, a
 * face-down spirit slot, a held rune slot). Returns null for a type we can't represent.
 */
function representativeCommand(
	type: GameCommandType,
	player: PrivatePlayerState
): GameCommand | null {
	switch (type) {
		case 'chooseNavigationPower':
			return player.pendingPowerDrafts?.[0]?.[0]
				? { type, powerId: player.pendingPowerDrafts[0][0], ...(player.pendingPowerReplacement ? { replacePowerId: player.powerInventory?.find(id => id !== player.pendingPowerDrafts?.[0]?.[0]) } : {}) }
				: null;
		case 'resolveNavigationPower': {
			const offer = player.navigationPowerOffers?.[0];
			return offer?.options[0] ? { type, offerId: offer.id, optionId: offer.options[0].id } : null;
		}
		case 'respondNavigationPowerTrade':
			return player.pendingNavigationTrade
				? { type, tradeId: player.pendingNavigationTrade.id, accept: false }
				: null;
		case 'tradeNavigationPower':
			return player.navigationPowerTradeEnabled ? { type, targetSeat: 'Red' } : null;
		case 'lockNavigation':
			return { type, destination: ALL_DESTINATIONS[0] };
		case 'unlockNavigation':
		case 'passEncounter':
		case 'initiatePvp':
		case 'discardHandDraws':
		case 'redrawHandDraws':
		case 'endLocationActions':
		case 'resolveAwakenReward':
		case 'commitBenefits':
		case 'commitAwakening':
		case 'commitCleanup':
			return { type };
		case 'spawnHandSpirit':
			return { type, guid: player.handDraws?.[0]?.guid ?? '' };
		case 'keepMonsterCard':
			// A full hand can still put the revealed card back or swap a held card.
			return { type, index: 0, returnToDeck: true };
		case 'startCombat': {
			// Probe a live card of the hand.
			const handIndex = (player.monsterHand ?? []).findIndex((card) => card.hp > 0);
			return { type, handIndex: Math.max(0, handIndex) };
		}
		case 'resolveMonsterReward':
			return { type, picks: [] };
		case 'resolveLocationInteraction':
			return { type, rowIndex: 0 };
		case 'placeAugmentOnSpirit':
			return {
				type,
				augmentIndex: 0,
				augmentRuneId: player.unplacedAugments?.[0]?.runeId ?? '',
				spiritSlotIndex: player.spirits[0]?.slotIndex ?? 1
			};
		case 'awakenSpirit':
		case 'manualAwaken':
			return { type, slotIndex: firstFaceDownSlot(player) };
		case 'resolveDecision':
			return {
				type,
				decisionId: player.pendingDecisions?.[0]?.id ?? '',
				optionId: player.pendingDecisions?.[0]?.options?.[0]?.id ?? ''
			};
		case 'dismissManualPrompt':
			return { type, id: player.manualPrompts?.[0]?.id ?? '' };
		case 'discardSpirit':
			return { type, slotIndex: player.spirits[0]?.slotIndex ?? 1 };
		case 'discardRune':
			return { type, slotIndex: player.mats.find((r) => r.hasRune)?.slotIndex ?? 1 };
		default:
			return null;
	}
}

/**
 * Enumerate a seat's outstanding obligations — the same conditions seatHasResolutionWork
 * (phases.ts:49) tests, surfaced as routable descriptors.
 *
 * TODO(M0c-impl): mirror seatHasResolutionWork's field checks as PendingWorkDescriptors:
 * pendingDraw/pendingDrawQueue → 'draw'; pendingReward → 'reward'; unplacedAugments →
 * 'augment'; and per phase — benefits: pendingAwakenReward → 'claim'; awakening:
 * awakenOffers → 'awaken', manualPrompts → 'manualPrompt' (ids), pendingDecisions →
 * 'decision' (ids), still-eligible face-down flips (awakenEligible ∩ isFaceDown) → 'awaken'
 * (slotIndexes); cleanup: held runes > RUNE_CARRY_LIMIT → 'overflow' (count = overflow),
 * pendingCorruptionDiscard when spirits.length > 0 → 'corruptionDiscard' (count).
 */
export function describePendingWork(
	state: PublicGameState,
	player: PrivatePlayerState,
	catalog?: PlayCatalog
): PendingWorkDescriptor[] {
	const work: PendingWorkDescriptor[] = [];
	if (!player) return work;
	const replacement = pendingDiceReplacement(player);
	if (replacement) {
		const picker = decisionPickerSpec(replacement, player);
		return [{
			kind: 'decision',
			label: 'Replace attack dice or keep your pool',
			count: 1,
			ids: [replacement.id],
			pickerSpecs: picker ? [picker] : []
		}];
	}
	if (player.navigationPowerOffers?.length)
		work.push({
			kind: 'power',
			label: 'Resolve Navigation Power',
			count: player.navigationPowerOffers.length
		});
	if (player.pendingNavigationTrade) work.push({ kind: 'power', label: 'Resolve the trade offer' });
	if (player.pendingPowerDrafts?.length && player.actionsUsedThisRound.includes('gain-power'))
		work.push({ kind: 'power', label: 'Choose a Power', count: player.pendingPowerDrafts.length });

	const pixia = pixiaDecisionInPhase(state.phase, player);
	if (pixia) {
		work.push({
			kind: 'decision',
			label: state.phase === 'navigation' ? 'Choose a player to navigate with' : 'Choose Pixia’s gain',
			count: 1,
			ids: [pixia.id]
		});
	}

	// Phase-independent obligations — mirror seatHasResolutionWork's pre-switch checks
	// (an in-flight draw/reward or an unplaced augment holds the seat in ANY resolution step).
	if (player.pendingDraw) work.push({ kind: 'draw', label: 'Resolve summon' });
	if (player.pendingReward) work.push({ kind: 'reward', label: 'Claim monster reward' });
	const queued = player.pendingDrawQueue?.length ?? 0;
	if (queued > 0) {
		work.push({
			kind: 'draw',
			label: queued === 1 ? 'Resolve queued summon' : `Resolve ${queued} queued summons`,
			count: queued
		});
	}
	const unplaced = player.unplacedAugments ?? [];
	if (unplaced.length > 0) {
		work.push({
			kind: 'augment',
			label:
				unplaced.length === 1 ? 'Place Spirit Augment' : `Place ${unplaced.length} Spirit Augments`,
			count: unplaced.length,
			// Per-token placement eligibility (§5.4) — the reducer's own gates via a shared
			// helper, so the client never re-derives which spirit a token may go on (S5).
			augments: unplaced.map((augment) => ({
				runeId: augment.runeId,
				...augmentPlacementEligibility(player, augment, catalog),
				classChoices: augmentClassChoices(augment, catalog)
			}))
		});
	}

	// Phase-specific obligations — mirror seatHasResolutionWork's switch exactly, so
	// (work.length > 0) === seatHasResolutionWork(state, seat) for the same player.
	switch (state.phase) {
		case 'benefits':
			if (player.pendingAwakenReward) work.push({ kind: 'claim', label: 'Claim class rewards' });
			break;
		case 'awakening': {
			const offers = player.awakenOffers ?? [];
			if (offers.length > 0) {
				work.push({
					kind: 'awaken',
					label: offers.length === 1 ? 'Awaken a spirit' : `Awaken ${offers.length} spirits`,
					count: offers.length,
					slotIndexes: offers.map((o) => o.slotIndex)
				});
			}
			const prompts = player.manualPrompts ?? [];
			if (prompts.length > 0) {
				work.push({
					kind: 'manualPrompt',
					label:
						prompts.length === 1
							? 'Confirm a hand-resolved effect'
							: `Confirm ${prompts.length} hand-resolved effects`,
					count: prompts.length,
					ids: prompts.map((p) => p.id)
				});
			}
			const decisions = player.pendingDecisions ?? [];
			if (decisions.length > 0) {
				// Picker specs for the decisions that need one (Arcane Alchemist). The reducer validates
				// selections against the SAME helper, so UI-offer and reducer-accept can't drift.
				const pickerSpecs = decisions
					.map((d) => decisionPickerSpec(d, player))
					.filter((s): s is DecisionPickerSpec => s !== null);
				work.push({
					kind: 'decision',
					label:
						decisions.length === 1 ? 'Resolve a decision' : `Resolve ${decisions.length} decisions`,
					count: decisions.length,
					ids: decisions.map((d) => d.id),
					...(pickerSpecs.length > 0 ? { pickerSpecs } : {})
				});
			}
			// Still-eligible face-down flips: awakenEligible ∩ isFaceDown (mirrors the `.some` check).
			const flippable = (player.awakenEligible ?? []).filter(
				(slot) => player.spirits.find((s) => s.slotIndex === slot)?.isFaceDown
			);
			if (flippable.length > 0) {
				work.push({
					kind: 'awaken',
					label:
						flippable.length === 1
							? 'Flip a face-down spirit'
							: `Flip ${flippable.length} face-down spirits`,
					count: flippable.length,
					slotIndexes: flippable
				});
			}
			break;
		}
		case 'cleanup': {
			const heldRuneSlots = (player.mats ?? []).filter((r) => r.hasRune);
			if (heldRuneSlots.length > RUNE_CARRY_LIMIT) {
				const overflow = heldRuneSlots.length - RUNE_CARRY_LIMIT;
				work.push({
					kind: 'overflow',
					label: overflow === 1 ? 'Trim 1 rune' : `Trim ${overflow} runes`,
					count: overflow,
					// `player.mats` slotIndexes holding a trimmable rune (§5.4) — the values the
					// client stages for `discardRune`.
					heldRuneSlotIndexes: heldRuneSlots.map((r) => r.slotIndex)
				});
			}
			if (player.pendingCorruptionDiscard && player.spirits.length > 0) {
				const debt = player.pendingCorruptionDiscard;
				work.push({
					kind: 'corruptionDiscard',
					label:
						debt.count === 1
							? 'Discard 1 corrupted spirit'
							: `Discard ${debt.count} corrupted spirits`,
					count: debt.count,
					// Any current spirit may be shed to pay the debt (§5.4); reason drives copy.
					eligibleSpiritSlots: player.spirits.map((s) => s.slotIndex),
					...(debt.reason ? { reason: debt.reason } : {})
				});
			}
			break;
		}
		default:
			break;
	}
	return work;
}

/** Which item kinds a trade row grants (drives the free-trade waivers). Considers every
 *  option of an "or" gain, since any of them could be the chosen grant — an OPTIMISTIC
 *  read (like legalCommandTypes): the reducer re-checks against the actual choice. */
/** A row does nothing useful right now iff every gain is a barrier effect that is
 * already capped: restore at full current barrier, or max-barrier gain at the cap. */
function interactionHasNoEffect(
	interaction: LocationInteraction,
	player: PrivatePlayerState
): boolean {
	if (interaction.gains.length === 0) return false;
	return interaction.gains.every(
		(g) =>
			(g.type === 'restoreBarrier' && (player.brokenBarrier ?? 0) === 0) ||
			(g.type === 'gainMaxBarrier' && player.maxBarrier >= 10 && (player.brokenBarrier ?? 0) === 0)
	);
}

/**
 * The seat's location reward rows as precise affordances (§5.2), reusing the same
 * locationInteractions helpers the reducer + menu use so cost legality never diverges.
 * Empty unless the seat is in the Location phase AND parked at a location with rows.
 */
export function computeLocationInteractions(
	state: PublicGameState,
	player: PrivatePlayerState,
	catalog: PlayCatalog,
	legalCommandTypes?: readonly GameCommandType[]
): LocationInteractionAffordance[] {
	if (state.phase !== 'location') return [];
	const destination = player.navigationDestination;
	if (!destination) return [];
	const locEntry = (catalog.locations ?? []).find((l) => l.name === destination);
	const interactions = buildLocationInteractions(locEntry?.rewardRows, destination);
	if (interactions.length === 0) return [];

	const mats = player.mats ?? [];
	// Trader: every held basic rune also pays a rune-of-an-origin cost.
	const costOpts = { runesWild: runesAreWild(player) };
	const rowAllowance = locationRowAllowance(player, destination);
	// The Arcane Abyss Summon action uses a battle action, so it needs one left
	// (the same gate as `resolveLocationInteraction` in legality.ts).
	const summonNeedsBattleAction =
		destination === 'Arcane Abyss' &&
		monsterFightsLeft(player, true, state.round) <= 0;

	return interactions.map((interaction) => {
		const usedKey = `row:${interaction.rowIndex}`;
		const rowUsed = (player.actionsUsedThisRound ?? []).filter((a) => a === usedKey).length;
		const auto = autoPickCostSlots(interaction.cost, mats, costOpts);
		const costSlots = interaction.cost.map((req, ci) => ({
			need: req.label,
			wildcard: isWildcardCost(req),
			eligibleMatSlotIndexes: eligibleCostSlots(req, mats, costOpts),
			autoPick: auto[ci] ?? null
		}));
		const choiceGroups = interaction.gains
			.filter((g): g is Extract<GainEffect, { type: 'chooseRune' }> => g.type === 'chooseRune')
			.map((g) => ({ options: g.options.map((o) => ({ runeId: o.runeId, name: o.name })) }));
		const noBattleAction = summonNeedsBattleAction && isAbyssSummonRow(interaction);
		// Draw and fight use different commands and share one payment. Reuse their
		// authoritative guards: a draw needs neither a held card nor a battle action.
		let plains: LocationInteractionAffordance['plains'];
		if (isMonsterFightRow(interaction)) {
			const legal = legalCommandTypes ?? computeLegalCommandTypes(state, player.playerColor, catalog);
			plains = { draw: legal.includes('drawMonsterCards'), fight: legal.includes('startCombat') };
		}
		const affordable = plains
			? plains.draw || plains.fight
			: !noBattleAction && !player.phaseReady && !player.pendingPowerDrafts?.length &&
				canAfford(interaction, mats, costOpts) &&
				(!interaction.gains.some(g => g.type === 'navigationPower' && g.replace) || !!player.powerInventory?.length);
		const noEffectNow = interactionHasNoEffect(interaction, player);

		const repeatable = interaction.kind === 'trade';
		return {
			rowIndex: interaction.rowIndex,
			// Trades are repeatable (the runtime skips their per-round allowance), so their
			// remaining-uses never floor to 0 — the cost is the real limiter.
			usesRemaining: repeatable
				? Math.max(1, rowAllowance - rowUsed)
				: Math.max(0, rowAllowance - rowUsed),
			...(repeatable ? { repeatable: true } : {}),
			affordable,
			...(plains ? { plains } : {}),
			costSlots,
			choiceGroups,
			...(noEffectNow ? { noEffectNow: true } : {})
		};
	});
}

/**
 * The seat's monster reward RESOLVED for the client (§5.3), or undefined when none is
 * pending. Reuses `buildMonsterRewards` (the SAME resolver the `resolveMonsterReward`
 * reducer uses) so the icon→effect mapping never diverges from what actually gets claimed.
 */
export function computePendingReward(
	player: PrivatePlayerState
): ResolvedPendingReward | undefined {
	const pending = player.pendingReward;
	if (!pending) return undefined;
	const options: ResolvedRewardOption[] = buildMonsterRewards(pending.rewardTrack).map((o) => ({
		index: o.index,
		label: o.label,
		iconToken: o.token,
		effect: o.effect.type,
		...(o.effect.type === 'chooseRune'
			? { chooseOptions: o.effect.options.map((r) => ({ runeId: r.runeId, name: r.name })) }
			: {})
	}));
	return {
		monsterName: pending.monsterName,
		chooseAmount: pending.chooseAmount,
		options,
		...(pending.chooseOne ? { chooseOne: true } : {})
	};
}

/**
 * The seat's replace-on-summon surface, or undefined: a spirit draw in
 * hand and no open spirit slot (the gates of `spawnHandSpirit.replaceSlotIndex`).
 */
export function computeSummonReplace(
	player: PrivatePlayerState,
	catalog: unknown
): SummonReplaceAffordance | undefined {
	if (!(player.handDraws ?? []).some((draw) => !draw.rewardId)) return undefined;
	const taken = new Set((player.spirits ?? []).map((spirit) => spirit.slotIndex));
	// The 7 spirit slots (1 to 7), as `firstOpenSpiritSlot` in runtime.ts counts them.
	for (let slot = 1; slot <= 7; slot++) if (!taken.has(slot)) return undefined;
	return { slots: [...taken].sort((a, b) => a - b) };
}

/**
 * The seat's Encounter PvP opportunity (§5.4), or undefined when the seat can't initiate.
 * Present only for an Evil-aligned seat in the Encounter phase with ≥1 co-located Good
 * target — the exact gate `initiatePvp` enforces (via the shared `encounter*` helpers).
 */
export function computeEncounter(
	state: PublicGameState,
	player: PrivatePlayerState,
	seat: SeatColor,
	catalog?: unknown
): EncounterAffordance | undefined {
	if (state.phase !== 'encounter') return undefined;
	const duel = eclipseDuelTarget(state, seat);
	if (duel)
		return { eligibleTargets: [duel], votesPending: (player.encounterVote ?? null) === null ? [seat] : [], eclipseDuel: true };
	if (!isEncounterAttacker(state, seat)) return undefined;
	const eligibleTargets = encounterGoodTargets(state, seat, catalog);
	if (eligibleTargets.length === 0) return undefined;
	const aggressors = encounterEvilAggressorsAt(state, player.navigationDestination ?? null, catalog);
	const votesPending = aggressors.filter((s) => (state.players[s]?.encounterVote ?? null) === null);
	return { eligibleTargets, votesPending };
}

/**
 * The seat's Infiltrator dice-swap opportunity (§5.4), or undefined when unavailable —
 * mirrors the `infiltratorSwap` reducer's gates (awakened Infiltrator, not used this
 * round, at a location with ≥1 co-located player). Any co-located player is a legal swap
 * target, exactly as the reducer allows (it does not restrict by alignment).
 */
export function computeInfiltratorSwap(
	state: PublicGameState,
	player: PrivatePlayerState,
	seat: SeatColor
): InfiltratorSwapAffordance | undefined {
	// Kept as a replay-compatible API surface; the live Infiltrator ability is now
	// a combat-damage passive and has no location dice-swap action.
	void state;
	void player;
	void seat;
	return undefined;
	/*
	if (state.phase !== 'location') return undefined;
	const hasInfiltrator = (player.spirits ?? []).some(
		(s) => !s.isFaceDown && (s.classes?.['Mountain Goat'] ?? 0) > 0
	);
	if (!hasInfiltrator) return undefined;
	if ((player.actionsUsedThisRound ?? []).includes('infiltratorSwap')) return undefined;
	const dest = player.navigationDestination;
	if (!dest) return undefined;
	const targets = state.activeSeats
		.filter((s) => s !== seat && state.players[s]?.navigationDestination === dest)
		.map((s) => ({
			seat: s,
			dice: (state.players[s]?.attackDice ?? []).map((d) => ({
				instanceId: d.instanceId,
				tier: d.tier
			}))
		}));
	if (targets.length === 0) return undefined;
	return {
		targets,
		myDice: (player.attackDice ?? []).map((d) => ({ instanceId: d.instanceId, tier: d.tier }))
	};
	*/
}

/**
 * Why a seat can't pass while a pass command exists (F3 tooltip). Reuses the
 * describePendingWork labels for the obligations it already enumerates, plus a revealed
 * monster or payable corruption debt that blocks endLocationActions. Only called when
 * a pass command exists and canPass is false.
 */
// Voluntary work never blocks a pass by itself, so it must never be NAMED as the
// blocker: with a mandatory corruption discard and an optional augment placement both
// pending, the reason must be the discard (audit: pendingWork[0] said "Place Spirit
// Augment" while the discard was the binding obligation).
const VOLUNTARY_WORK_KINDS: ReadonlySet<string> = new Set(['augment', 'awaken']);

function passBlockedReasonFor(
	phase: GamePhase,
	player: PrivatePlayerState,
	pendingWork: PendingWorkDescriptor[]
): string {
	// Pixia's gain is optional. Never name it instead of an actual pending payment.
	const optionalGain = phase === 'location' ? pixiaDecisionInPhase(phase, player) : null;
	const binding = pendingWork.find((w) =>
		!VOLUNTARY_WORK_KINDS.has(w.kind) && !(optionalGain && w.ids?.includes(optionalGain.id))
	);
	if (binding) return binding.label;
	if (phase === 'location' && player.pendingMonsterDraw?.cards.length) {
		return 'Keep the revealed monster card or put it back before ending your turn.';
	}
	if (phase === 'location' && player.pendingCorruptionDiscard && player.spirits.length > 0) {
		return 'Discard your corrupted spirits first.';
	}
	if (pendingWork.length > 0) return pendingWork[0].label;
	return 'Resolve your pending actions first.';
}

/**
 * The pure affordances projection for ONE seat. Reads owner-private state, so the caller
 * MUST only build this for the seat a connection is authenticated as.
 *
 * TODO(M0c-impl): compose from the helpers above:
 *   seat, phase = state.phase, phaseLabel = PHASE_LABELS[phase],
 *   legalCommandTypes = computeLegalCommandTypes(state, seat, catalog),
 *   hasResolutionWork = state.status === 'active' && seatHasResolutionWork(state, seat)
 *     (import seatHasResolutionWork from './phases'),
 *   canPass = a phase pass command exists (PASS_COMMAND_BY_PHASE[phase]) AND is in
 *     legalCommandTypes,
 *   pendingWork = the seat's player ? describePendingWork(state, player) : [],
 *   deadline = state.phaseDeadline.
 */
export function computeAffordances(
	state: PublicGameState,
	seat: SeatColor,
	catalog: PlayCatalog
): SeatAffordances {
	const phase = state.phase;
	const legalCommandTypes = computeLegalCommandTypes(state, seat, catalog);
	const passCommand = PASS_COMMAND_BY_PHASE[phase];
	const player = state.players[seat];
	const canPass = !!passCommand && legalCommandTypes.includes(passCommand);
	const active = player && state.status === 'active' ? player : null;
	const pendingWork = player ? describePendingWork(state, player, catalog) : [];
	const locationInteractions = active ? computeLocationInteractions(state, active, catalog, legalCommandTypes) : [];
	const pendingReward = active ? computePendingReward(active) : undefined;
	const encounter = active ? computeEncounter(state, active, seat, catalog) : undefined;
	const abyss = active ? abyssAffordance(state, seat, catalog) : undefined;
	const summonReplace = active ? computeSummonReplace(active, catalog) : undefined;
	return {
		seat,
		phase,
		phaseLabel: PHASE_LABELS[phase],
		legalCommandTypes,
		hasResolutionWork: state.status === 'active' && seatHasResolutionWork(state, seat),
		canPass,
		pendingWork,
		...(passCommand && !canPass && player
			? { passBlockedReason: passBlockedReasonFor(phase, player, pendingWork) }
			: {}),
		...(locationInteractions.length > 0 ? { locationInteractions } : {}),
		...(pendingReward ? { pendingReward } : {}),
		...(encounter ? { encounter } : {}),
		...(abyss ? { abyss } : {}),
		...(summonReplace ? { summonReplace } : {}),
		deadline: state.phaseDeadline
	};
}

/**
 * Compose a full RoomViewV2 from authoritative state for a given viewer. Pure convenience:
 * the WS room server calls buildSessionProjection + computeAffordances itself when it also
 * needs to attach async bot-seat flags (attachBotSeatFlags in service.ts). Only the
 * viewer's own seat gets affordances (secrecy).
 *
 * TODO(M0c-impl): projection = buildSessionProjection(state, viewer) (import from
 * './runtime'); affordances = viewer.seatColor
 *   ? { [viewer.seatColor]: computeAffordances(state, viewer.seatColor, catalog) }
 *   : {}; return { version: 2, projection, member, affordances }.
 */
export function buildRoomViewV2(
	state: PublicGameState,
	viewer: SpectatorProjection['viewer'],
	member: RoomViewMember,
	catalog: PlayCatalog
): RoomViewV2 {
	upgradeRelicRuneSlots(state);
	if (state.phase === 'awakening' || state.phase === 'cleanup') recomputeAwakenEligibility(state, catalog);
	const projection = buildSessionProjection(state, viewer);
	const affordances: Partial<Record<SeatColor, SeatAffordances>> = viewer.seatColor
		? { [viewer.seatColor]: computeAffordances(state, viewer.seatColor, catalog) }
		: {};
	return { version: 2, projection, member, affordances };
}
