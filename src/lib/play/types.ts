import type {
	BagsData,
	ClassBreakpoint,
	GameLocationRewardRow,
	HandDrawSnapshot,
	MatSlotSnapshot,
	SpiritAugmentAttachment
} from '$lib/types';
import type { RngState } from './rng';
import type { NavigationPowerOffer } from './navigationPowerEffects';

export const SEAT_COLORS = ['Red', 'Blue', 'Orange', 'Green', 'Purple', 'Yellow'] as const;
// The three Spirit World locations plus the Arcane Abyss. NOTE: historically this
// list mixed the SW locations and the Abyss together; keep that for backward
// compatibility, but prefer SPIRIT_WORLD_ONLY / ALL_DESTINATIONS below.
// The Mountain Region left the map on 2026-12-05 (its Rest merged into the Forest's); the
// Mountain ORIGIN (spirits, Mountain Rune) is unchanged.
export const SPIRIT_WORLD_LOCATIONS = [
	'Forest Region',
	'Water Region',
	'Fire Region',
	'Arcane Abyss'
] as const;

/** The three navigable Spirit World locations (no Abyss). */
export const SPIRIT_WORLD_ONLY = ['Forest Region', 'Water Region', 'Fire Region'] as const;

/** Every destination a player can navigate to, including the Abyss. */
export const ALL_DESTINATIONS = [...SPIRIT_WORLD_ONLY, 'Arcane Abyss'] as const;

/**
 * The five destination slots of the fixed-size ML encodings (feature one-hots, action
 * indices), frozen from before the Mountain Region left the map. Trained weights depend on
 * these positions: the 'Mountain Region' slot stays in place, always zero / never legal.
 * Never use this list for rules, legality or UI.
 */
export const ML_DESTINATION_SLOTS = [
	'Forest Region',
	'Mountain Region',
	'Water Region',
	'Fire Region',
	'Arcane Abyss'
] as const;

/** Destinations that left the map, and the location an old save's player stands at instead. */
export const RETIRED_DESTINATIONS: Readonly<Record<string, NavigationDestination>> = {
	'Mountain Region': 'Forest Region'
};

/** First player to reach this Victory Point total wins. */
export const VP_TO_WIN = 30;

/**
 * Hard round cap — round 40 is the last round (Michael, 2026-11-12; was 30) (≈99% of real games end before then). If cleanup
 * closes on round {@link MAX_ROUNDS} with no VP-target winner, the game ends and the player with
 * the most Victory Points wins (ties → seat order). This bounds episode length for ML training and
 * makes the economy / VP-accumulation line viable: you win by LEADING on VP at the cap, not only by
 * racing to {@link VP_TO_WIN}. (Distinct from the analytics CURVE_POINTS/ROUND_NORM=36 constants.)
 */
export const MAX_ROUNDS = 40;

/**
 * Target player count for a ranked matchmaking lobby. The matchmaker forms a group
 * of exactly this many queued players before creating a ranked game.
 *
 * NOTE: placeholder default — the canonical ranked size is the owner's call; this is
 * 4 until that decision lands. Single source of truth for the matchmaker + queue UI.
 */
export const RANKED_LOBBY_SIZE = 4;

/** Seconds each player has to secretly choose a destination during navigation. Used as
 *  the default-fallback duration only; the live value is the host-configured
 *  {@link PublicGameState.navigationDurationMs} (chosen in the lobby). */
export const NAVIGATION_SECONDS = 60;

/** Default navigation timer (ms) for a fresh lobby. */
export const DEFAULT_NAVIGATION_DURATION_MS = 120_000;

/** Host-selectable navigation-timer presets for the lobby. `ms: null` = no time limit
 *  (navigation only advances once every seat has locked in). */
export const NAVIGATION_TIMER_OPTIONS: { label: string; ms: number | null }[] = [
	{ label: '1:30', ms: 90_000 },
	{ label: '2:00', ms: 120_000 },
	{ label: '3:00', ms: 180_000 },
	{ label: '4:00', ms: 240_000 },
	{ label: '5:00', ms: 300_000 },
	{ label: 'No limit', ms: null }
];

/**
 * Per-phase soft deadlines (seconds). When a phase runs past its deadline the
 * server force-advances it past any silent/disconnected seat — see
 * `enforceRoomDeadlines` in `server/service.ts`. The clock is read ONLY at the
 * server boundary (the pure reducer never reads time); these are just durations.
 * Navigation reuses {@link NAVIGATION_SECONDS} so the existing countdown UI is
 * unchanged. Encounter/Location/Cleanup are longer because a human may be
 * mid-thought (P2 will add activity-based extension on top of these floors).
 */
export const ENCOUNTER_SECONDS = 90;
export const LOCATION_SECONDS = 120;

/**
 * Activity-based deadline extension for the honest-choice phases — Location AND the
 * three post-location resolution steps (Benefits, Awakening, Cleanup). A forced
 * advance past any of these deadlines silently resolves an open obligation FOR the
 * player: auto-claiming a monster reward (making its `chooseRune` picks) or the
 * round's Benefits grants (defaulting the Tainted split + rune picks), abandoning an
 * un-flipped Awakening spirit / decision card, or auto-sacrificing for a Cleanup
 * corruption debt / rune overflow. When a PRESENT (non-bot) seat still holds such an
 * obligation we re-stamp a short grace instead of advancing, so an active player
 * mid-choice is never yanked and nothing is silently picked for them. Bounded so a
 * disconnected/idle seat can't hold the room hostage: after
 * {@link DEADLINE_MAX_EXTENSIONS} graces the backstop advance fires (auto-resolve
 * allowed — deadlock beats hostage). The budget is per-phase-entry, so each protected
 * phase gets its own fresh grace; total extra time per phase ≤ MAX × EXTENSION (~2 min).
 */
export const DEADLINE_EXTENSION_MS = 30_000;
export const DEADLINE_MAX_EXTENSIONS = 4;
/** The post-location resolution sequence is split into three short steps. */
export const BENEFITS_SECONDS = 45;
export const AWAKENING_SECONDS = 60;
export const CLEANUP_SECONDS = 45;

/** How long (ms) the given phase may run before the server may force-advance it. */
export function phaseDurationMs(phase: GamePhase): number {
	switch (phase) {
		case 'navigation':
			return NAVIGATION_SECONDS * 1000;
		case 'encounter':
			return ENCOUNTER_SECONDS * 1000;
		case 'location':
			return LOCATION_SECONDS * 1000;
		case 'benefits':
			return BENEFITS_SECONDS * 1000;
		case 'awakening':
			return AWAKENING_SECONDS * 1000;
		case 'cleanup':
			return CLEANUP_SECONDS * 1000;
	}
}

/**
 * Max runes a player may CARRY into the next round. A player can hold
 * more than this mid-round (overflow), but must discard down to the limit during
 * the Cleanup phase before the round can advance.
 */
export const RUNE_CARRY_LIMIT = 4;

export type SeatColor = (typeof SEAT_COLORS)[number];
export type SpiritWorldLocation = (typeof SPIRIT_WORLD_LOCATIONS)[number];
export type NavigationDestination = (typeof ALL_DESTINATIONS)[number];
import type { NavigationPowerId } from './navigationPowers';
// `closed` is a terminal state for a lobby that was abandoned or aged out before
// the game ever started, or an active game everyone abandoned (see roomLifecycle.ts)
// — distinct from `finished`, which means a real game ran to completion. Closed rooms
// are never listed or joinable.
export type GameSessionStatus = 'lobby' | 'active' | 'finished' | 'closed';

/**
 * A lightweight, public summary of a live room for the server browser. Derived
 * server-side from a {@link PublicGameState} row + the host membership; carries no
 * private/per-seat detail. Only `lobby` and `active` rooms are ever listed.
 */
export interface RoomSummary {
	roomCode: string;
	status: GameSessionStatus;
	/** 'casual' | 'ranked' — the public browser only ever lists casual rooms, but the
	 *  flag is carried so clients never have to guess. */
	mode: 'casual' | 'ranked';
	/** Central admission policy: only 'public' rooms are listed/joinable by policy. */
	visibility: 'public' | 'private';
	/** True only for a real rated (ranked, verified-identity) game. */
	rated: boolean;
	/** Display name of the room's host member. */
	hostName: string;
	/** Seats currently claimed (by a human or bot). */
	occupiedSeats: number;
	/** Total seats configured for the room. */
	totalSeats: number;
	/** Round number (0 while still in the lobby). */
	round: number;
	/** Human-readable scenario/world name, when known. */
	scenarioName: string | null;
	createdAt: string;
	startedAt: string | null;
}
export type MemberRole = 'host' | 'player' | 'spectator';
export type RoomChatKind = 'user' | 'system';

export interface RoomChatMessage {
	id: string;
	roomCode: string;
	memberId: string | null;
	authorDisplayName: string;
	authorRole: MemberRole;
	seatColor: SeatColor | null;
	kind: RoomChatKind;
	body: string;
	createdAt: string;
}

export type SpiritSourceBag = 'Spirit World Bag' | 'Arcane Abyss Bag';
export type DiceType = 'attack' | 'special' | 'defense';
export type MatItemKind = 'rune' | 'augment';

// ── Rules-engine additions (2D play mode) ─────────────────────────────────────

// The post-location resolution is split into three sequential steps: `benefits`
// (claim Awakening-Phase class grants — Cursed Spirit, Dawn Sovereign, …), `awakening`
// (flip & pay for face-down spirits), then `cleanup` (trim runes to the carry limit,
// resolve corruption, pass). Each is a full phase with its own deadline + sync barrier.
export type GamePhase =
	| 'navigation'
	| 'encounter'
	| 'location'
	| 'benefits'
	| 'awakening'
	| 'cleanup';
export const GAME_PHASES: GamePhase[] = [
	'navigation',
	'encounter',
	'location',
	'benefits',
	'awakening',
	'cleanup'
];

/** Corruption ladder, indexed by `statusLevel` (0 = Pure … 3 = Fallen). */
export const STATUS_LADDER = ['Pure', 'Tainted', 'Corrupt', 'Fallen'] as const;
/**
 * @deprecated NOT a rule and not enforced: the spirit board is {@link MAX_SPIRITS} at every status
 * (Michael 2026-11-13: a status drop only costs a one-time sacrifice of N spirits on the Nth
 * corruption). Kept only so old imports compile; do not show it to players.
 */
export const SPIRIT_LIMIT_BY_STATUS = [7, 7, 7, 7] as const;

/** TEST BRANCH test-corrupt-evil (Michael, 2026-12-03: "have the corrupt status be evil instead of
 *  good"): Corrupt (2) and Fallen (3) are Evil-aligned; Pure and Tainted are Good. Drives
 *  player-vs-player combat: an Evil player may attack co-located Good players in the encounter phase. */
export function isEvilAlignment(statusLevel: number): boolean {
	return statusLevel >= 2;
}

/** True when every player in the game is Evil (Corrupt or Fallen). */
export function allPlayersEvil(state: { activeSeats: readonly string[]; players: Record<string, { statusLevel?: number } | undefined> }): boolean {
	return state.activeSeats.length > 0 && state.activeSeats.every((s) => isEvilAlignment(state.players[s]?.statusLevel ?? 0));
}

/**
 * Who may attack whom in the Encounter phase.
 *  - Normally: Evil players (Corrupt, Fallen) attack the Good players (Pure, Tainted) at their location.
 *  - While EVERY player in the game is Evil, there is no Good player left to attack: then Fallen players
 *    may attack the Corrupt players at their location (Michael, 15 December 2026: "if all players are
 *    evil, then fallen players may attack corrupt players").
 */
export function isEncounterAttacker(state: Parameters<typeof allPlayersEvil>[0], seat: string): boolean {
	const level = state.players[seat]?.statusLevel ?? 0;
	return allPlayersEvil(state) ? level >= 3 : isEvilAlignment(level);
}
export function isEncounterDefender(state: Parameters<typeof allPlayersEvil>[0], seat: string): boolean {
	const level = state.players[seat]?.statusLevel ?? 0;
	return allPlayersEvil(state) ? level === 2 : !isEvilAlignment(level);
}

/** The spirit-board cap — flat now. Corruption no longer shrinks your slots by status; instead
 *  each corruption forces an escalating sacrifice (see setCorruptionDiscardObligation). */
export const MAX_SPIRITS = 7;
export function spiritLimitFor(_statusLevel?: number): number {
	return MAX_SPIRITS;
}

/**
 * Records the forced corruption discard a player owes — the escalating SACRIFICE cost of
 * corrupting. Corruption itself heals you instantly (in takeDamage); the cost is paid in
 * spirits. Call this AFTER `player.corruptionCount` has been incremented for THIS corruption.
 * The Nth corruption owes N forced discards (1st → 1 spirit, 2nd → 2, 3rd → 3, …); when two
 * corruptions land in one exchange the owed counts ACCUMULATE so none are dropped. The owner
 * chooses which spirits to shed via `discardSpirit`; the deadline drain auto-resolves any
 * remainder. There is no status slot-cap any more.
 *
 * Rules v1.2: corrupting while ALREADY Fallen (`opts.wasFallen` — the caller passes the
 * status BEFORE this corruption, so the 2→3 crossing itself is exempt) converts the
 * unpayable part of the sacrifice into VP loss: 1 VP per owed spirit the player cannot
 * discard, clamped at 0 VP (the adjustVictoryPoints convention). Pre-Fallen corruptions
 * keep the old forgiveness — the descent stays cheap; the Fallen treadmill no longer is.
 * Returns the VP charged (0 when the rule did not fire) so combat callers can log it.
 *
 * `opts.vpBelowZero` (the game always passes true): that VP loss is not clamped at 0, so VP may go
 * negative (a seat at 0 VP pays too).
 * `opts.maxOwed`: caps what THIS corruption owes.
 * `opts.maxCount` (`SACRIFICE_MAX`, 4): the cost stops growing there, so the 5th and later
 * corruptions cost 4 like the 4th (an awakened Moon Cultist owes 2 fewer each time).
 */
/** Moon Cultist: "When you become Corrupted, discard 2 fewer spirits." */
export const MOON_CULTIST_FEWER_SACRIFICES = 2;

export function setCorruptionDiscardObligation(
	player: PrivatePlayerState,
	reason?: string,
	opts?: { wasFallen?: boolean; vpBelowZero?: boolean; maxOwed?: number; maxCount?: number }
): number {
	// Moon Cultist: "When you become Corrupted, discard 2 fewer spirits." (awakened Cultist only;
	// Michael, 2026-12-22: "it should be discard 2 less spirits when corrupted". It was no
	// sacrifice at all since 2026-11-28. Fewer owed also means fewer points lost for missing spirits.)
	const cultist = (player.spirits ?? []).some(
		(spirit) => !spirit.isFaceDown && (spirit.classes?.['Moon Cultist'] ?? 0) > 0
	);
	// Powers of the 2026-11-13 set, first corruption of the round:
	// Dark Bargain pays 3 VP; Soul Ward cancels this corruption's sacrifice (and its VP debt).
	if (!player.navigationPowerBattleTriggered) {
		if (player.navigationPower === 'dark-bargain') {
			player.navigationPowerBattleTriggered = true;
			player.victoryPoints = (player.victoryPoints ?? 0) + 3;
		} else if (player.navigationPower === 'soul-ward') {
			player.navigationPowerBattleTriggered = true;
			return 0;
		}
	}
	const counted = Math.min(player.corruptionCount ?? 0, opts?.maxCount ?? Infinity);
	let owed = Math.max(0, counted - (cultist ? MOON_CULTIST_FEWER_SACRIFICES : 0));
	// This corruption owes at most `maxOwed`.
	if (opts?.maxOwed != null) owed = Math.min(owed, opts.maxOwed);
	if (owed <= 0) return 0;
	const existing = player.pendingCorruptionDiscard;
	// You can only ever sacrifice spirits you actually have. Cap the obligation at the
	// current spirit count so corrupting with too few — or zero — spirits never strands an
	// unpayable debt that blocks Cleanup: zero spirits skips the obligation entirely, and
	// fewer spirits than owed just sheds every remaining spirit, then clears.
	const available = player.spirits?.length ?? 0;
	const desired = (existing?.count ?? 0) + owed;
	const count = Math.min(desired, available);
	let vpCharged = 0;
	if (opts?.wasFallen && desired > count) {
		vpCharged = desired - count;
		const vp = (player.victoryPoints ?? 0) - vpCharged;
		player.victoryPoints = opts.vpBelowZero ? vp : Math.max(0, vp);
	}
	if (count <= 0) {
		player.pendingCorruptionDiscard = null;
		return vpCharged;
	}
	if (existing) {
		existing.count = count;
		if (reason) existing.reason = reason;
	} else {
		player.pendingCorruptionDiscard = { count, reason };
	}
	return vpCharged;
}

/**
 * Settles a corruption discard debt the player can no longer pay: with ZERO spirits left,
 * every still-owed discard converts to VP loss instead — 1 VP per owed spirit, clamped at 0
 * (the rule Michael stated: "discard four with three spirits — the last one subtracts a
 * point instead"). The debt is payable at creation ({@link setCorruptionDiscardObligation}
 * caps it), but effects that remove spirits OUTSIDE `discardSpirit` (Dawn Sovereign's evil
 * discard, Undercover self-discards, …) can strand a remainder afterwards — before this
 * helper, that remainder hard-blocked `commitCleanup` with no legal move and froze the
 * seat. Call it after any such removal, and defensively before honoring the debt in phase
 * gates. Returns the VP charged (0 when nothing settled) so callers can log it.
 * `opts.vpBelowZero` (the game always passes true): a Fallen player's VP is not clamped at 0.
 */
export function settleUnpayableCorruptionDebt(
	player: PrivatePlayerState,
	opts?: { vpBelowZero?: boolean }
): number {
	const debt = player.pendingCorruptionDiscard;
	if (!debt) return 0;
	if (debt.count <= 0) {
		player.pendingCorruptionDiscard = null;
		return 0;
	}
	if ((player.spirits?.length ?? 0) > 0) return 0;
	const vpCharged = debt.count;
	const vp = (player.victoryPoints ?? 0) - vpCharged;
	player.victoryPoints = opts?.vpBelowZero && player.statusLevel >= STATUS_LADDER.length - 1 ? vp : Math.max(0, vp);
	player.pendingCorruptionDiscard = null;
	return vpCharged;
}

/** Attack-dice tiers, weakest → strongest. Elementalist upgrades climb this list. */
export type DiceTier = 'basic' | 'enchanted' | 'exalted' | 'arcane';
export const DICE_TIER_ORDER: DiceTier[] = ['basic', 'enchanted', 'exalted', 'arcane'];

/**
 * Flat cap on a player's attack-dice pool. Every player may hold up to this many
 * attack dice by default — it is NO LONGER tied to max barrier (`maxBarrier`).
 */
export const MAX_ATTACK_DICE = 10;

/** A single attack die in a player's combat pool. */
export interface AttackDie {
	instanceId: string;
	tier: DiceTier;
}

/** Per-seat navigation readiness (destination itself lives on the player, hidden
 * from other viewers until everyone has locked). */
export interface NavigationLockState {
	locked: boolean;
}

/** An un-encodable class/trait effect surfaced for the player to resolve by hand. */
export interface ManualPrompt {
	id: string;
	source: string; // class name that produced the prompt, or 'awaken' for a blocked flip
	text: string;
	/**
	 * For `source === 'awaken'` prompts only: the face-down spirit slot whose text
	 * condition the owner is resolving by hand. Lets clients answer with
	 * `manualAwaken` (flip + clear) instead of a generic `dismissManualPrompt`
	 * (clear only — the spirit would stay face-down).
	 */
	slotIndex?: number;
}

/**
 * A player-decision "card" surfaced for an optional ("may") or choice class
 * ability. Unlike a {@link ManualPrompt} (dead text), this is resolvable: the
 * player picks one `option`, and the engine runs the matching DECISION_RESOLVERS
 * entry keyed by `kind`. Owner-only in the projection; blocks phase advance until
 * resolved (mirrors the `manualPrompts` machinery).
 */
export interface PendingDecision {
	id: string;
	source: 'class';
	kind: string;
	prompt: string;
	options: { id: string; label: string }[];
	/** Permanent attack dice that could not fit. Owner-only; persisted with the choice. */
	incomingDice?: { tier: DiceTier; count: number };
	/** Card header text when the card does not come from a class (e.g. "Cultivate: Fire Region").
	 *  Without it, the UI derives the class name from `kind`. */
	sourceLabel?: string;
	/** A Location-Phase card that ends when the Benefits step starts. An unanswered card is
	 *  then resolved with `expiryOptionId` (if set) or removed. */
	expiresAt?: 'benefits';
	/** Option the engine applies when the card expires unanswered (bots never answer). */
	expiryOptionId?: string;
}

/** Outcome of the player's most recent resolved action — drives the result-card view. */
export interface ActionResult {
	key: string;
	label: string;
	log: string[];
}

/**
 * A monster-kill reward claim awaiting the player. Created when a player defeats
 * the Arcane Abyss monster: the player gets EVERY token on the monster's
 * `rewardTrack` (and picks a rune where a token asks for one). Mirrors the
 * `pendingDraw` lifecycle — owner-only, blocks ending the Location phase until
 * resolved, and is cleared at navigation each round.
 */
export interface PendingRewardState {
	monsterId: string;
	monsterName: string;
	/** Every reward on the defeated card (icon_pool ids). */
	rewardTrack: string[];
	/** How many rewards the claim grants (every resolvable token). */
	chooseAmount: number;
	/** A kill of the permanent monster: the claim gives ONE reward of the track (`picks[0]`), not every one. */
	chooseOne?: boolean;
}

/**
 * A forced corruption discard owed by the player — the escalating SACRIFICE cost of
 * corrupting. Created whenever corruption lowers a player's status (combat or PvP damage).
 * Corruption heals the player to full INSTANTLY (in takeDamage); this obligation is the cost,
 * paid in spirits: the owner must shed `count` spirits (the Nth corruption owes N). They
 * choose which via the existing `discardSpirit` command until `count` reaches 0. Owner-only in
 * the projection; blocks ending the round until resolved. The deadline/host-force-advance
 * drain auto-discards the highest slots so the round can never deadlock.
 */
export interface PendingCorruptionDiscard {
	/** How many more spirits the player still owes (decremented on each discard). */
	count: number;
	/** Optional human-readable cause (e.g. the corruption source) for UI copy. */
	reason?: string;
}

/** Which corruption stage a Cursed-Spirit Awakening-Phase grant is keyed to. */
/**
 * One claimable Awakening-Phase grant line, surfaced in the Cleanup phase. `amount`
 * is already scaled (e.g. ×N Cursed Spirits). Most kinds are fixed payouts;
 * `taintedChoice` (Cursed Spirit → Tainted) lets each unit be 1 Max Barrier OR 1
 * Enchanted Attack die. Corrupt splits between Max Barrier and a chosen basic rune;
 * Fallen splits between Max Barrier and a Spirit Augment.
 */
export type AwakenGrant =
	| { kind: 'vp'; amount: number; source: string; note?: string }
	| { kind: 'attackDice'; tier: DiceTier; amount: number; source: string }
	| { kind: 'augment'; amount: number; source: string }
	| { kind: 'taintedChoice'; amount: number; source: string }
	| { kind: 'corruptChoice'; amount: number; source: string }
	| { kind: 'fallenChoice'; amount: number; source: string };
/**
 * Awakening-Phase rewards awaiting this player in the Cleanup phase (Cursed Spirit,
 * Dawn Sovereign, Abyss Harbinger, Queen, Relic Sentinel). Owner-only in the
 * projection; blocks committing cleanup until claimed via `resolveAwakenReward`.
 */
export interface PendingAwakenRewardState {
	grants: AwakenGrant[];
}

/**
 * A specific item the player elects to discard to pay a spirit's awaken cost.
 *   - `rune`    → a held rune slot (`slotIndex` into `player.runes`).
 *   - `spirit`  → a class-trait spirit (`slotIndex` into `player.spirits`).
 *   - `augment` → one spirit-augment token from the player's pool.
 *   - `attackDie` → one owned attack die, by its stable instance id.
 * Sent on `awakenSpirit` so the owner picks WHICH items satisfy a discard cost
 * (e.g. a Fire Rune vs a Water Rune) instead of the engine auto-choosing.
 */
export type AwakenDiscardRef =
	| { kind: 'rune'; slotIndex: number }
	| { kind: 'spirit'; slotIndex: number }
	| { kind: 'augment' }
	| { kind: 'attackDie'; instanceId: string };

/**
 * One candidate the player may pick to satisfy a discard-style awaken cost,
 * surfaced to the Cleanup UI so the owner can choose which item to spend.
 */
export interface AwakenDiscardOption {
	ref: AwakenDiscardRef;
	/** Display label (rune/spirit name, or "Augment"). */
	label: string;
	/** Catalog rune id for icon lookup (rune options only). */
	runeId?: string;
}

/**
 * A face-down spirit the player may awaken THIS Cleanup, with its cost spelled
 * out so the UI can label the card and (when there is a real choice) prompt for
 * which item(s) to discard. Built in `enterCleanup` for every awaken-eligible
 * slot; `requiresSelection` says whether choosing changes what materially remains.
 * Owner-derived from public tableau, so it carries no hidden info.
 */
/** One way to pay an "X or Y" discard awaken (Keeper of the Twin Pyres: 2 Fire Runes, or
 *  5 attack dice). The owner picks the way, then `discardCount` items from its `options`. */
export interface AwakenPaymentAlternative {
	label: string;
	discardCount: number;
	options: AwakenDiscardOption[];
}

export interface AwakenOffer {
	/** The face-down spirit slot this offer awakens. */
	slotIndex: number;
	/** The spirit's display name (for the card title). */
	spiritName: string;
	/** Human description of the requirement (verbatim DB text, a rune-cost
	 *  summary, or "Free" when there is no cost). */
	requirement: string;
	/** How many items the player must discard (0 for free/no-item flips). */
	discardCount: number;
	/** Present only when more than one materially different legal payment can remain.
	 * Specific/fungible costs auto-pay and do not open a picker. */
	requiresSelection?: true;
	/** Candidate items to discard. Empty for free flips and event-flag conditions
	 *  that need no per-item choice; populated for scripted discard handlers
	 *  (Faeries, rune/trait discards) AND rune-cost flips (the cost-eligible mats
	 *  only — see the S2 fix in buildAwakenOffer). */
	options: AwakenDiscardOption[];
	/**
	 * Per-required-item cost slots for a `rune_cost` awaken, in payment order (one
	 * entry per unit of the cost — "Discard Flower ×2" ⇒ two entries). Each slot
	 * carries its own precise eligibility so the client's payment takeover (W1a)
	 * lights ONLY the mats that can legally fill it, never the whole rack (fixes S2).
	 * Absent for free flips and scripted-text handlers (their `options` are already
	 * precise).
	 */
	costSlots?: AwakenCostSlot[];
	/**
	 * Held mats the player owns that CANNOT fill any cost slot — surfaced so the UI
	 * can show them dimmed with a lock + reason chip ("Needs Flower") instead of
	 * hiding them. Only populated for `rune_cost` awakens.
	 */
	ineligible?: AwakenIneligibleMat[];
	/**
	 * Set when two or more different ways to pay are possible now. The offer's own
	 * `discardCount` / `options` are the first way; the UI lets the owner switch.
	 */
	alternatives?: AwakenPaymentAlternative[];
}

/** One unit of a `rune_cost` awaken cost, with the exact mats that can pay it. */
export interface AwakenCostSlot {
	/** Display label of the requirement ("Fire Rune", "Any Rune"). */
	need: string;
	/** Catalog rune id for icon lookup (named requirements only; absent for wildcards). */
	needRuneId?: string;
	/** True when any mat of the requirement's kind pays it ("Any Rune"). */
	wildcard: boolean;
	/** ONLY the refs that legally satisfy THIS slot (a Flower slot lists held Flowers;
	 *  an "Any Rune" slot lists every held rune). */
	eligibleRefs: AwakenDiscardRef[];
}

/** A held mat that pays no cost slot, with a reason for the dim + lock chip. */
export interface AwakenIneligibleMat {
	ref: AwakenDiscardRef;
	/** The mat's display name. */
	label: string;
	/** Why it can't pay (engine-owned; e.g. "Needs Flower"). */
	reason: string;
}

/**
 * A face-down spirit the player CANNOT yet awaken — its condition isn't satisfiable
 * right now (e.g. a Faerie that wants a rune the player doesn't hold, or a
 * location-gated discard they didn't travel to). Surfaced in Cleanup as a passive,
 * non-clickable hint so the owner always sees WHAT a face-down spirit needs to
 * awaken, even before they can pay it. Built alongside {@link AwakenOffer}; carries
 * no hidden info (requirement is the verbatim DB text / rune-cost summary).
 */
export interface AwakenLockedOffer {
	/** The face-down spirit slot this hint describes. */
	slotIndex: number;
	/** The spirit's display name. */
	spiritName: string;
	/** Human description of the requirement still to be met. */
	requirement: string;
}

/** The monster currently invading the Arcane Abyss. */
export interface MonsterState {
	id: string;
	name: string;
	/** The monster's Barrier left: the damage still needed to defeat it. Persists between fights. */
	hp: number;
	/** The card's printed Barrier. */
	maxHp: number;
	/** Difficulty deck (1–3) used when drawing Abyss cards. */
	difficulty?: 1 | 2 | 3;
	damage: number;
	/** Combat initiative; absent ⇒ infinite (always strikes first). See PlayCatalogMonster. */
	initiative?: number;
	/** A copy of the catalog's permanent monster (never from a deck; see PlayCatalogMonster). */
	permanent?: boolean;
	/**
	 * The card's ability: Barrier it restores after a fight it survives (never above `maxHp`).
	 * Written only on Difficulty 3 cards (not the permanent monster).
	 */
	restoreAfterCombat?: number;
	/** The card takes 2 less damage from a Corrupt player and 5 less from a Fallen player in each fight (rules.ts
	 *  `difficulty3DamageReduction`). Written only on Difficulty 3 cards (not the permanent monster); a card without it
	 *  takes full damage from everyone. */
	statusDamageReduction?: true;
	/** The ability of a Difficulty 2 deck card: against a player who has defeated this many Difficulty 2
	 *  deck cards it deals 4 more damage and takes 7 less (rules.ts difficulty2Enraged); since 12 December 2026 also on Difficulty 1 deck cards, which count Difficulty 1 defeats. */
	enragedAfterKills?: number;
	/** @deprecated The former Difficulty 3 mark (5 December 2026: a Fallen player could not fight the card). No longer
	 *  written; a card from a saved game that has it is fought at every status and takes the status reduction. */
	fallenCannotFight?: true;
	rewardTrack: string[]; // icon_pool ids
	chooseAmount: number; // rewards a kill grants (every resolvable token on the card)
	/** Kills still needed to defeat THIS monster. Starts at the active player count; each
	 *  kill resets HP to full and decrements this, floored at 0 so excess kills (overkill)
	 *  never carry over to the next monster. */
	livesRemaining: number;
	/** Kills required to defeat this monster = the active player count (1p→1, 2p→2, …). */
	livesTotal: number;
	/** 0-based difficulty rung. Once lives hit 0, the next (stronger) monster comes out
	 *  at the round boundary. */
	ladderIndex: number;
	/** Total monsters in the escalation ladder. */
	ladderMax: number;
}

export interface MonsterDrawState {
	cards: MonsterState[];
	maxCards: number;
}

/** Static facts about one Abyss difficulty deck, shown on its card back. Computed from the
 *  catalog at game start; `count` (cards left) is filled in by the projection. */
export interface MonsterDeckSummary {
	difficulty: 1 | 2 | 3;
	/** Cards dealt into this deck at game start. */
	total: number;
	/** Cards left to draw (projection only). */
	count?: number;
	/** Range of the cards' Barrier (damage needed to defeat them). */
	barrierMin: number;
	barrierMax: number;
	/** Distinct Victory Point totals one kill grants across the deck's cards, ascending (a kill grants every reward). */
	vpValues: number[];
	/** Arcane Abyss Summons one kill grants, across the deck's cards. */
	summonMin: number;
	summonMax: number;
	/** Other reward kinds found on the deck's cards (e.g. "Rune", "Restore Barrier"). */
	extraRewards: string[];
}

export type CombatKind = 'monster' | 'pvp';
export type CombatStep = 'prep' | 'roll' | 'damage' | 'aftermath' | 'resolved';

/** Attack accounting, not a second roll. The final Barrier is on CombatState.monster. */
export interface MonsterOutcome {
	/** Before damage and any post-combat restoration. */
	barrierBefore: number;
	/** Includes reflection; excludes overkill. */
	barrierLost: number;
	attackDice: number;
	/** Damage actually stopped by the card, at the player's pre-fight status. */
	reduction: number;
	statusBefore: (typeof STATUS_LADDER)[number];
	deflected: number;
}

export interface CombatSide {
	seat: SeatColor;
	initiative: number;
	/** The side of the initiative die this combatant rolled (1 to 12); `initiative` is then its side's total,
	 *  one for each die of the side that hit. */
	initiativeRoll?: number;
	/** All its initiative dice (a Paladin's owner has more than one), and how many of them hit. */
	initiativeRolls?: number[];
	initiativeDiceHit?: number;
	/** The player attacked (even if the attack dealt zero). Older monster records always set true. */
	rolled: boolean;
	damageDealt: number;
	/** Monster fight: the player had more initiative than the monster (1) and attacked before it. */
	attackedFirst?: boolean;
	/** Monster fights from 2026-12-17: what the monster's initiative die gave (1 or 0). Older records lack it: 1. */
	opponentInitiative?: number;
	/** Which side of a group Encounter (PvP) this combatant fought on. */
	side?: 'evil' | 'good';
	/** Knocked out of the exchange (zero barrier / corrupted, not stun-immune). */
	stunned?: boolean;
	/** Corrupted at any point during this exchange — direct hit or deflected bounce
	 *  (drives the Evil side's per-corruption PvP VP bonus). */
	corrupted?: boolean;
}

export interface CombatState {
	id: string;
	kind: CombatKind;
	step: CombatStep;
	sides: CombatSide[];
	monster: MonsterState | null;
	/** Absent on earlier records, group encounters and instant defeats without battle. */
	monsterOutcome?: MonsterOutcome;
	/** Human-readable resolution log shown in the combat overlay. */
	log: string[];
	killed: boolean;
}

export interface GameActor {
	memberId: string;
	displayName: string;
	role: MemberRole;
	seatColor: SeatColor | null;
}

export interface PlayCatalogGuardian {
	id: string;
	name: string;
	originId: string | null;
}

/** One resolved mat line of a spirit's awaken cost (a rune UUID + how many of it). */
export interface AwakenMatRequirement {
	runeId: string;
	name: string;
	kind: MatItemKind;
	/** Number of copies of this rune required (repeated UUIDs collapse into this). */
	count: number;
	/** True for the wildcard id (Any Rune) — accepts any item of that kind. */
	wildcard: boolean;
}

/** Normalized awakening requirement: a payable mat cost, or un-encodable text. */
export type NormalizedAwaken =
	| { kind: 'rune_cost'; mats: AwakenMatRequirement[] }
	| { kind: 'text'; text: string };

export interface PlayCatalogSpirit {
	id: string;
	name: string;
	cost: number;
	classes: Record<string, number>;
	origins: Record<string, number>;
	/** Normalized awaken_condition; undefined when the spirit has none. */
	awaken?: NormalizedAwaken;
}

export interface PlayCatalogRune {
	id: string;
	name: string;
	kind: MatItemKind;
	originId: string | null;
}

export interface PlayCatalogDie {
	id: string;
	name: string;
	diceType: DiceType;
	/** Numeric damage per face (non-numeric/special faces count as 0). */
	sides?: number[];
}

export interface PlayCatalogMonster {
	id: string;
	name: string;
	damage: number;
	barrier: number; // hit points to defeat
	rewardTrack: string[]; // icon_pool ids
	dicePool: string[]; // icon_pool ids (monster's own dice — informational for now)
	chooseAmount: number; // catalog value; ignored — a kill grants every reward
	stage: number;
	/** Difficulty rung within a stage (0 = weakest). Drives the escalation ladder. */
	order: number;
	/** Combat initiative (monsters_v2 `initiative`). Absent ⇒ infinite: the monster always strikes
	 *  first unless the player has an always-strike-first effect (the rule before 2026-11-13). */
	initiative?: number;
	/** The permanent monster (monsters_v2 `permanent: true`; Michael, 2026-11-14): never dealt into
	 *  a deck and never used up. At the Arcane Abyss a player may take a copy into the monster hand
	 *  instead of drawing from a deck. While the catalog has one, empty decks do not end the game. */
	permanent?: boolean;
	/** In its difficulty's pool at every player count (monsters_v2 `always_in_pool: true`; Michael,
	 *  2026-11-30): with limited pools (monsterPools) these cards are dealt first and only the other
	 *  places of the pool are a random pick. The four Difficulty 1 cards of 2 VP and an Arcane Abyss
	 *  Summon, and the four Difficulty 2 cards of 4 VP, a Summon and a rune, are the whole pool of a
	 *  2-player game; every further player adds two of the other cards. */
	alwaysInPool?: boolean;
}

/** A class trait carried into the engine, with its breakpoint effect schema intact. */
export interface PlayCatalogClass {
	id: string;
	name: string;
	classType: string | null;
	isSpecial: boolean;
	/** Verbatim effect_schema breakpoints from the classes table (null if unset). */
	effectSchema: ClassBreakpoint[] | null;
}

/** A Spirit World location with its DB reward rows (the engine's interaction set). */
export interface PlayCatalogLocation {
	name: string;
	originId: string | null;
	rewardRows: GameLocationRewardRow[];
}

export interface PlayCatalog {
	guardians: PlayCatalogGuardian[];
	spirits: PlayCatalogSpirit[];
	mats: PlayCatalogRune[];
	classes: PlayCatalogClass[];
	dice: PlayCatalogDie[];
	monsters?: PlayCatalogMonster[];
	/** Per-location reward rows, keyed by `name`. Empty for combat-only locations. */
	locations?: PlayCatalogLocation[];
	/** Per-cost bag copy-counts (editions table; Complete edition). Null ⇒ engine default. */
	costDuplicates?: Record<string, number> | null;
	/**
	 * Monster pool sizes (monster_pools.json): how many cards of each difficulty are dealt into
	 * the Abyss decks for a player count. Absent / empty / no row for the player count ⇒ every
	 * catalog card of that difficulty is dealt (the behaviour before 2026-11-13).
	 */
	monsterPools?: MonsterPoolRow[];
}


/** One monster_pools.json row: `size` cards of `difficulty` for a `players`-seat game. */
export interface MonsterPoolRow {
	players: number;
	difficulty: 1 | 2 | 3;
	size: number;
}

export interface PlaySpirit {
	slotIndex: number;
	id: string;
	name: string;
	cost: number;
	classes: Record<string, number>;
	origins: Record<string, number>;
	isFaceDown: boolean;
}

export interface PendingDrawState {
	sourceBag: SpiritSourceBag;
	drawCount: number;
	summonLimit: number;
	summonedCount: number;
	/** When true, a spirit summoned from this draw is flipped face-up and its
	 *  awakening fires immediately (Summoner / Florality "then awaken it"). */
	autoAwaken?: boolean;
}

export interface PlayDie {
	instanceId: string;
	diceId: string;
	name: string;
	diceType: DiceType;
	localX: number;
	localZ: number;
	faceIndex: number;
	rollRotation: {
		x: number;
		y: number;
		z: number;
	};
}

export interface PlayMatItem {
	instanceId: string;
	runeId: string;
	name: string;
	kind: MatItemKind;
	localX: number;
	localZ: number;
}

export interface LobbySeatState {
	seatColor: SeatColor;
	memberId: string | null;
	displayName: string | null;
	selectedGuardian: string | null;
	isBot?: boolean;
	/** Projection-only: the bot seat is an AI player (Claude, bot_profile 'ai'). */
	isAi?: boolean;
	/** Projection-only, active games: the seat's player has not been heard from for
	 *  SEAT_AWAY_MS (seatPresence.ts). Stamped by the view from the server clock, never stored. */
	away?: boolean;
	/** Projection-only: seconds since the seat's player was last heard from, while away. */
	awaySeconds?: number;
	/** Projection-only: away long enough that someone else may ask to take the seat back. */
	canTakeBack?: boolean;
}

/** Someone without a seat asks to take over a seat whose player is away (seatPresence.ts). */
export interface SeatRequest {
	memberId: string;
	displayName: string;
	/** Room-local generation. Older, still-live requests predate this field. */
	requestId?: string;
	/** Server clock, ms. A request lapses after SEAT_REQUEST_TTL_MS. */
	at: number;
}

export interface MarketSlotState {
	index: number;
	spiritId: string | null;
}

export interface RuntimeBagEntry {
	name: string;
	guid: string;
	id?: string;
	cost?: number;
	state?: string;
	barrier?: number;
	damage?: number;
	difficulty?: 1 | 2 | 3;
	rewardId?: string;
	rewardLabel?: string;
}

export interface RuntimeBagSnapshot {
	count: number;
	contents: RuntimeBagEntry[];
}

export interface RuntimeBagsState {
	hexSpirits: RuntimeBagSnapshot;
	monsters: RuntimeBagSnapshot;
	abyssFallen: RuntimeBagSnapshot;
	stageDeck: RuntimeBagSnapshot;
	/** One-shot Spirit World reward hexes; selected rewards return here. */
	rewardHexes?: RuntimeBagSnapshot;
	purgeBags: [];
	history: BagsData;
}

/**
 * A spirit augment the player has gained but not yet placed. Augments never sit in
 * rune slots; they wait here until the owner drags one onto a hex spirit, at which
 * point they become a permanent SpiritAugmentAttachment on that spirit.
 */
export interface PendingAugment {
	runeId: string;
	name: string;
	classId?: string;
	/** When set, this augment may ONLY be placed on this spirit slot (its designated
	 *  target — e.g. Herder's "gain 2 augments for THIS spirit"). Unset = the
	 *  owner may place it on any of their spirits (subject to the 1-augment cap). */
	boundSlotIndex?: number;
	/** Human label for the bound target (the spirit's name), for the placement UI. */
	boundLabel?: string;
	/** When set, this augment may ONLY be placed on a spirit that HAS this class.
	 *  Unlike boundSlotIndex (one fixed spirit) this restricts to a CATEGORY of host. */
	hostClass?: string;
	/** Augment capacity to allow on the host for this augment, overriding the host's
	 *  default 1-per-spirit cap. */
	hostCapacity?: number;
}

export interface NavigationPowerTrade {
	id: string;
	fromSeat: SeatColor;
	toSeat: SeatColor;
	giveSpiritSlots: number[];
	receiveSpiritSlots: number[];
	giveRuneSlots: number[];
	receiveRuneSlots: number[];
}

export interface PrivatePlayerState {
	powerInventory?: NavigationPowerId[];
	pendingPowerDrafts?: NavigationPowerId[][];
	/** The current paid draft replaces one owned power when confirmed. */
	pendingPowerReplacement?: boolean;
	navigationPowerOffers?: NavigationPowerOffer[];
	navigationPowerUsed?: boolean;
	navigationPowerTradeEnabled?: boolean;
	pendingNavigationTrade?: NavigationPowerTrade | null;
	navigationPowerCombatEnabled?: boolean;
	navigationPowerBattleTriggered?: boolean;
	navigationPowerTemporaryDice?: string[];

	playerColor: SeatColor;
	displayName: string | null;
	selectedGuardian: string;
	navigationDestination: string | null;
	/**
	 * Broken Barrier — max-barrier tokens flipped to the corrupted side. Derived value,
	 * always kept equal to (maxBarrier − barrier): taking damage breaks barrier→broken
	 * barrier, restoring flips broken barrier→barrier. This IS the game's "broken barrier".
	 */
	brokenBarrier: number;
	victoryPoints: number;
	/** Victory Points at the end of each completed round (one entry per round, in
	 *  order) — powers the post-game "points over time" chart. Empty until the first
	 *  round closes; the live total is always {@link victoryPoints}. */
	vpHistory: number[];
	/** Barrier — max-barrier tokens still on the intact side. */
	barrier: number;
	/** Max Barrier — total tokens in the pool (capacity). Only grown by class effects. */
	maxBarrier: number;
	statusLevel: number;
	statusToken: string | null;
	/** How many times this player has corrupted — drives the escalating forced discard
	 *  (1st corruption sheds 1 spirit, 2nd sheds 2, …). Optional/defaults to 0. */
	corruptionCount?: number;
	spirits: PlaySpirit[];
	/** Private saved Abyss cards; omitted from other players' projections. */
	monsterHand?: MonsterState[];
	/** Current two-card Abyss reveal awaiting a keep choice. */
	pendingMonsterDraw?: MonsterDrawState | null;
	/** Round of this player's last monster-deck draw. */
	monsterDrawRound?: number;
	/** The Great Plains Monster Fight trade (Michael, 2026-12-15: pay 2 basic runes to draw a monster
	 *  card and do a monster fight): what payments of round `round` still give. Each payment gives 1
	 *  draw and 1 fight; both are optional. */
	plainsFight?: { round: number; draws: number; fights: number };
	/** Difficulty 2 deck cards this player has defeated (the Difficulty 2 ability reads it; rules.ts difficulty2Enraged). */
	difficulty2Kills?: number;
	/** Difficulty 1 deck cards this player has defeated (the same ability on Difficulty 1 cards). */
	difficulty1Kills?: number;
	/** Difficulty 3 deck kills for the player readout. Its debuff depends on status, not kills. */
	difficulty3Kills?: number;
	/** Draws made in `monsterDrawRound` (one a visit; two with an active Tidal Tempo, never with Star Traveler). */
	monsterDrawCount?: number;
	mats: MatSlotSnapshot[];
	handDraws: HandDrawSnapshot[];
	pendingDraw: PendingDrawState | null;
	/**
	 * A monster-kill reward selection awaiting this player (Arcane Abyss). Owner-only
	 * in the projection; blocks ending the Location phase until claimed.
	 */
	pendingReward: PendingRewardState | null;
	/**
	 * A Cursed-Spirit Awakening-Phase reward selection awaiting this player. Built in
	 * `enterCleanup` when the player crossed a corruption stage this round while
	 * holding ≥1 Cursed Spirit. Owner-only in the projection; blocks committing
	 * cleanup until claimed via `resolveAwakenReward`.
	 */
	pendingAwakenReward: PendingAwakenRewardState | null;
	/**
	 * Draws queued behind the active one — used when a single reward row grants
	 * more than one summon (e.g. Water Region's "Summon + Abyss Summon"). The next
	 * queued draw auto-starts once the current draw is resolved or discarded.
	 */
	pendingDrawQueue: {
		sourceBag: SpiritSourceBag;
		drawCount: number;
		summonLimit: number;
		autoAwaken?: boolean;
	}[];
	spawnedDice: PlayDie[];
	spawnedItems: PlayMatItem[];
	spiritAugmentAttachments: SpiritAugmentAttachment[];
	/**
	 * Spirit augments gained this game but not yet placed on a spirit. Owner-only in
	 * the projection. Optional for backward compatibility with older snapshots.
	 */
	unplacedAugments?: PendingAugment[];
	/**
	 * A forced corruption discard the owner still owes (set when corruption lowered
	 * their status below the Spirit Tableau limit). Owner-only in the projection;
	 * blocks ending the Location phase until the owed spirits are discarded. Optional
	 * for backward compatibility with older snapshots.
	 */
	pendingCorruptionDiscard?: PendingCorruptionDiscard | null;

	// ── Rules-engine fields (2D play mode) ──────────────────────────────────
	/** Secret navigation choice; hidden from other viewers until all seats lock. */
	pendingDestination: NavigationDestination | null;
	/** Pixia (guardian): the player she navigates with this round; secret until the reveal. */
	navigateWith?: SeatColor | null;
	/** Consumable Navigation Power committed with the pending destination. */
	pendingNavigationPower?: NavigationPowerId | null;
	/** Consumable Navigation Power committed for the revealed round. */
	navigationPower?: NavigationPowerId | null;
	/** Combat dice pool, with tiers (separate from the free-form spawnedDice tool). */
	attackDice: AttackDie[];
	/** Combat initiative accumulated this combat. */
	initiative: number;
	/** Location reward-rows / actions already used this round (once-per-round gate). */
	actionsUsedThisRound: string[];
	/** Spirit slot indices that became awaken-eligible this round. */
	awakenEligible: number[];
	/** Cleanup-phase awaken offers: one per awaken-eligible face-down spirit, with
	 *  its requirement spelled out and (for discard handlers) the candidate items
	 *  the owner may choose to spend. Parallel to {@link awakenEligible}; rebuilt by
	 *  `enterCleanup` and after each awaken / cleanup rune discard. */
	awakenOffers: AwakenOffer[];
	/** Cleanup-phase informative hints for face-down spirits that are NOT yet
	 *  awakenable (unmet discard/rune/location condition). Passive, non-clickable —
	 *  so the owner always sees what a Faerie etc. needs to awaken. Rebuilt next to
	 *  {@link awakenOffers}. */
	awakenLocked: AwakenLockedOffer[];
	/** Per-phase "I'm done" flag used to gate simultaneous phase advance. */
	phaseReady: boolean;
	/** Un-encodable class effects the player must resolve by hand. */
	manualPrompts: ManualPrompt[];
	/** Optional ("may")/choice class effects surfaced as resolvable decision cards. */
	pendingDecisions: PendingDecision[];
	/** Outcome of the most recent resolved location action (for the result-card view). */
	lastAction: ActionResult | null;

	// ── Effect-framework fields (P1; all default 0/false ⇒ no behavior change) ──
	/** Flat reduction applied to incoming combat damage before barriers. */
	damageReduction: number;
	/** Extra damage absorbed (deflected) on top of damageReduction. */
	deflect: number;
	/** Flat bonus added to the player's dealt combat damage. */
	combatDamageBonus: number;
	/** Embers (guardian): damage dealt more in every combat this round, from runes discarded at the reveal. */
	embersDamageThisRound?: number;
	/** Petra (guardian): the take-an-augment card is offered again after the one just answered. */
	petraTakeAgain?: boolean;
	/** Petra (guardian): the round in which she took augments off at the Great Plains (no location interaction that round). */
	petraRearrangedRound?: number;
	/** Petra (guardian): VP scored at the end of the game for the Spirit Augments in her reserve. */
	petraReserveVp?: number;
	/** The attack value rolled for the current fight (dice + flat bonus, × multiplier). */
	combatValueThisFight?: number;
	/** Spellblade priority for the current combat; reset with other combat flags. */
	alwaysAttackFirst?: boolean;
	/** Initiative added to this player's dice in the current combat (Feral: 1); reset with the other combat flags. */
	combatInitiativeBonus?: number;
	/**
	 * NOTHING GRANTS THIS SINCE 24 DECEMBER 2026 (Ash Paladin lost the die); kept for rooms in play.
	 * Initiative dice gained for good, on top of the one every player has (Paladin: "On this
	 * spirit's Awakening, gain 1 Initiative Die permanently."). Never reset; each die is rolled in
	 * every combat and each one that hits is 1 initiative.
	 */
	extraInitiativeDice?: number;
	/** Damage this player's attacks dealt in the combats of this round, to monsters and to players
	 *  (Root Druid). Set to 0 when a round starts. */
	damageDealtThisRound?: number;
	/** The side of the initiative die this player rolled in the last combat (1 to 12). */
	initiativeRoll?: number;
	/** Every initiative die this player rolled in the last combat, in order (the first is `initiativeRoll`). */
	initiativeRolls?: number[];
	/**
	 * Raged Berserker until 2026-12-24 (her old ability): attack-die instance ids marked to be
	 * discarded before the next combat roll. No longer written or used by the rules; a room started
	 * before that day may still hold some.
	 */
	sentinelDiscardIds?: string[];
	/** Raged Berserker: the owner's standing answer "do not roll my initiative dice" (deal 3 more
	 *  damage). Set on her Awakening-Phase card; holds until answered again. */
	berserkerNoInitiative?: boolean;
	/** Raged Berserker: this combat's initiative dice are not rolled. Per combat. */
	skipInitiativeRoll?: boolean;
	/** The sum of the values this player's attack dice showed in the current combat (the dice
	 *  alone, before any bonus). Star Aligner reads it. Per combat. */
	attackRollSum?: number;
	/** Ash Paladin: the hit being taken does at most this much damage, after every reduction.
	 *  Set by `onTakeDamage` for one hit; `takeDamage` reads and clears it. */
	incomingDamageCap?: number;
	/** Witch: attack dice taken from an opponent for the current PvP combat; given back when
	 *  that combat ends. */
	witchBorrowedDice?: { fromSeat: SeatColor; die: AttackDie }[];
	/** Fire Salamander: roll again each attack die that shows less than its average, once. Per combat. */
	rerollAttackDice?: boolean;
	/** Wanderer: the location of the previous round (set when a new round begins). */
	previousDestination?: string | null;
	/** Spirit slots a class answer asked the runtime to discard through the normal discard (Hero Nyra's
	 *  3 spirits); the runtime empties it right after the answer. */
	queuedSpiritDiscards?: number[];
	/** Spirit slots a class effect asked the runtime to awaken at no cost (Apothecary Fairy on a
	 *  Cultivate); the runtime empties it right after the Cultivate. */
	queuedFreeAwakens?: number[];
	/** When true, the player ignores Stun effects. */
	stunImmune: boolean;
	/** Knocked out of the CURRENT combat exchange (hit zero barrier / corrupted, and
	 *  not stun-immune). Per-combat — reset by `resetCombatFlags`. Stunned players
	 *  cannot strike back in the same exchange. Optional: defaults falsy; the player
	 *  factory and normalizer set it, so older snapshots / fixtures stay valid. */
	stunned?: boolean;
	/** This player's vote during the Encounter phase. An Evil aggressor's group attack
	 *  fires only when every co-located Evil player has voted `'attack'`; any `'decline'`
	 *  cancels it. Reset to null when the Encounter phase begins. Optional for the same
	 *  back-compat reason as `stunned`. */
	encounterVote?: 'attack' | 'decline' | null;
	/** Spirit Augment specials the player holds. */
	spiritAugments: number;
	/** Extra actions granted this round, keyed by action type. */
	extraActions: Record<string, number>;
	/** Wildling: its extra battle action was given this round (once a round; cleared with the round). */
	wildlingActionUsed?: boolean;

	// ── P4 per-combat flags (reset at the START of each combat ⇒ no leakage) ────
	/**
	 * Multiplier applied to dealt combat damage (default 1). Paladin sets it
	 * to 2 when its barrier is odd. Applied inside `rollAttack`.
	 */
	combatDamageMultiplier: number;
	/**
	 * When true, the attack is rolled TWICE and the higher total kept — Assassin
	 * (Space Invader). Applied inside `rollAttack`. Default false ⇒ a single roll.
	 */
	attackRollAdvantage: boolean;
	/**
	 * When true, incoming damage is halved (rounded up) after flat reductions —
	 * Bastion, when the opponent has higher initiative. Applied in `takeDamage`.
	 */
	halveIncoming: boolean;
	/**
	 * When true, the next take-damage step is skipped entirely — Guardian, when the
	 * hit would corrupt. Applied in `takeDamage` (which then leaves the player
	 * untouched). The Guardian spirit is discarded by its handler.
	 */
	skipTakeDamage: boolean;

	// ── P5 per-turn / per-round flags ──────────────────────────────────────────
	/**
	 * Rune-gain doubling for the current turn (Rune Traveler). Honored by the
	 * rune-gain code (the `gainRune` action and the cultivate origin-rune grant).
	 * Reset at the start of navigation each round.
	 */
	doubleRunes: boolean;
	/**
	 * A summon redraw is available this summon (Mystic). The summon path
	 * surfaces a redraw affordance; cleared when the summon resolves / a new draw
	 * begins. Modeled as a flag honored by the summon UI + bots.
	 */
	redrawAvailable: boolean;
	/**
	 * Status thresholds crossed this round, recorded by the `onStatusChange`
	 * trigger and consumed in the Awakening Phase (cleanup) by the status-driven
	 * grants (Cursed Spirit, Abyss Harbinger). Reset at the start of navigation each
	 * round so a single round's corruption grants exactly once.
	 */
	becameTaintedThisRound: boolean;
	becameCorruptThisRound: boolean;
	becameFallenThisRound: boolean;
	/** True if the player corrupted (status rose) at all this round (Abyss Harbinger). */
	corruptedThisRound: boolean;

	// ── P6 awakening-progress flags ─────────────────────────────────────────────
	/**
	 * Event-driven awakening progress for the scripted `text` spirits whose
	 * condition is satisfied by a one-off in-game event rather than a payable cost
	 * (e.g. Arcane Huntress "engage in PvP while fallen", Hollow Eyes "deal >3
	 * damage", Contessa/Cosmic Guardian/Shadowtaker cultivate-while-aligned). The
	 * event source sets a key here (see `AWAKEN_PROGRESS_KEYS`); the matching
	 * `AWAKEN_HANDLERS` entry's `check` reads it. Persisted on the player so it
	 * survives across phases within a game.
	 */
	awakenProgress: Record<string, boolean>;
}

export interface PublicGameState {
	/** Version of the two-action region map applied to saved row-use markers. */
	regionActionsVersion?: number;
	roomCode: string;
	revision: number;
	status: GameSessionStatus;
	gameId: string | null;
	scenario: string | { id?: string; name?: string; requested?: string | null } | null;
	round: number;
	guardianPool: string[];
	seats: Record<SeatColor, LobbySeatState>;
	activeSeats: SeatColor[];
	players: Partial<Record<SeatColor, PrivatePlayerState>>;
	market: MarketSlotState[];
	bags: RuntimeBagsState;

	// ── Rules-engine fields (2D play mode) ──────────────────────────────────
	/** Deterministic RNG cursor (seeded at startGame); see rng.ts. */
	rng: RngState;
	/** Current round phase. */
	phase: GamePhase;
	/** Per-seat navigation readiness. */
	navigation: Partial<Record<SeatColor, NavigationLockState>>;
	/** True once all active seats have locked navigation (destinations revealed). */
	revealedDestinations: boolean;
	/**
	 * Host-configured navigation timer (ms) chosen in the lobby. `null` = no limit —
	 * navigation only advances once every seat has locked. Read at the server boundary to
	 * stamp the navigation deadline; the pure reducer never reads the clock.
	 */
	navigationDurationMs: number | null;
	/** Epoch ms when the navigation countdown expires (null outside navigation). */
	navigationDeadline: number | null;
	/**
	 * The ORIGINAL (un-shortened) navigation deadline. When every active seat locks
	 * early the server collapses navigationDeadline to a short grace; this remembers
	 * the full deadline so a back-out (unlock) can restore the normal countdown.
	 */
	navigationFullDeadline: number | null;
	/**
	 * Epoch ms when the CURRENT phase may be force-advanced by the server past any
	 * silent/disconnected seat (null outside an active game). Stamped + compared
	 * with the SERVER clock only; the client copy is display-only.
	 */
	phaseDeadline: number | null;
	/**
	 * How many activity-based graces the CURRENT phase has already been granted
	 * (see {@link DEADLINE_MAX_EXTENSIONS}). Reset to 0 on entry to each protected
	 * phase (Location, Benefits, Awakening, Cleanup), so every phase gets its own
	 * budget; only read while `phase` is one of those. Bounds the extension so a
	 * disconnected seat can't hold the room hostage forever.
	 */
	phaseDeadlineExtensions: number;
	/** Which seats are at each destination (computed at reveal). */
	locationOccupancy: Partial<Record<NavigationDestination, SeatColor[]>>;
	/** Active combats this round. */
	combats: CombatState[];
	/** Set when a player reaches the VP target; game then finishes. */
	winnerSeat: SeatColor | null;
	/** Set when every monster card is defeated — the spirit world is saved and the
	 *  game ends at that cleanup with final scoring (Michael's ruling, 2026-07-07). */
	spiritWorldSaved?: boolean;
	/** The three Abyss difficulty decks (static facts for the card backs). */
	monsterDecks?: MonsterDeckSummary[];
	/** The catalog's permanent monster as a card (written only when the catalog has one). */
	permanentMonster?: MonsterState;
	/** What each seat did and what it gained or lost, newest last, at most
	 *  {@link SEAT_HISTORY_CAP} per seat (see seatHistory.ts). Never in the room projection:
	 *  served by the history route, with secret Navigation entries held back until the reveal. */
	seatHistory?: Partial<Record<SeatColor, SeatHistoryEntry[]>>;
	/** Open requests to take back an away player's seat, by seat (seatPresence.ts). Changes no
	 *  rule: a transfer only changes which member holds the seat. */
	seatRequests?: Partial<Record<SeatColor, SeatRequest>>;
	/** The same log under its name before 2026-11-29, when only bot seats were listed. Read for
	 *  games that began before then (seatHistory.ts seatLog); never written. */
	botReasoning?: Partial<Record<SeatColor, SeatHistoryEntry[]>>;
	/** "Reader seat is reading target seat's reasoning" marks (one per reader). A mark counts
	 *  only in the round it was made and while the game is active (see seatHistory.ts). */
	reasoningReaders?: Partial<Record<SeatColor, ReasoningReadMark>>;
}

/**
 * One line of a seat's history: something the seat did, or something that happened to it,
 * recorded with the commit that applied it (seatHistoryRecord.ts).
 */
export interface SeatHistoryEntry {
	round: number;
	phase: GamePhase;
	/** What happened, in a few plain words ("Went to Fire Region", "Start of Benefits"). */
	label: string;
	/** What the seat publicly gained or lost in this step ("+3 Victory Points", "−1 Barrier"). */
	gains?: string[];
	/** The command that made this entry, when a command of this seat did. */
	kind?: string;
	/** A bot seat's own reason (plain text, at most 400 characters); absent for built-in bots
	 *  and for players. */
	reason?: string;
	/** The room revision the action was applied at. */
	revision: number;
	/** Made during a secret Navigation choice: hidden until that round's reveal. */
	secret?: true;
	/** A choice about the seat's private Navigation Powers (kept, offered, traded): its label
	 *  and reason are withheld until the game ends (the cards are private in the projection). */
	private?: true;
	/** Set only in what is served: this entry's label and reason are withheld for now. */
	redacted?: true;
	/** An AI seat played by the built-in bot because the AI did not answer in time. */
	auto?: true;
}

export interface ReasoningReadMark {
	target: SeatColor;
	round: number;
}

export interface PlayerProjection extends Omit<PrivatePlayerState, 'displayName'> {
	displayName: string | null;
	handDraws: HandDrawSnapshot[];
}

/** A spirit remaining in a draw bag, grouped by id (count = copies left). */
export interface BagSpiritSummary {
	id: string;
	name: string;
	cost: number;
	count: number;
}

export interface SpectatorProjection {
	roomCode: string;
	revision: number;
	/** Canonical content hash of the FULL authoritative state this projection was built
	 *  from (viewer-independent — see stateHash.ts). Equal (revision, stateHash) pairs on
	 *  two clients ⇒ they are looking at the same history; a mismatch at the same revision
	 *  is a fork. Optional only for snapshots predating the field. */
	stateHash?: string;
	status: GameSessionStatus;
	/** Truthful room metadata, stamped by the authoritative view layers on BOTH
	 *  transports (never derivable from wire input): play mode, central visibility/
	 *  admission, and whether the game is actually rated. Optional only for
	 *  projections snapshotted before the fields existed. */
	mode?: 'casual' | 'ranked';
	visibility?: 'public' | 'private';
	rated?: boolean;
	gameId: string | null;
	round: number;
	guardianPool: string[];
	viewer: {
		role: MemberRole;
		seatColor: SeatColor | null;
		displayName: string | null;
	};
	seats: Record<SeatColor, LobbySeatState>;
	activeSeats: SeatColor[];
	market: MarketSlotState[];
	players: Partial<Record<SeatColor, PlayerProjection>>;
	bagCounts: {
		hexSpirits: number;
		monsters: number;
		abyssFallen: number;
		stageDeck: number;
	};
	/** Spirits remaining in each draw bag, grouped by id (order hidden). */
	bagSpirits: {
		spiritWorld: BagSpiritSummary[];
		arcaneAbyss: BagSpiritSummary[];
	};

	// ── Rules-engine fields (2D play mode) ──────────────────────────────────
	phase: GamePhase;
	navigation: Partial<Record<SeatColor, NavigationLockState>>;
	revealedDestinations: boolean;
	/** Host-configured navigation timer (ms); `null` = no limit. Mirrors the game state. */
	navigationDurationMs: number | null;
	navigationDeadline: number | null;
	navigationFullDeadline: number | null;
	phaseDeadline: number | null;
	locationOccupancy: Partial<Record<NavigationDestination, SeatColor[]>>;
	/** Abyss difficulty decks with cards-left counts (card order and contents stay hidden). */
	monsterDecks?: MonsterDeckSummary[];
	/** The permanent monster a player may take at the Abyss (absent when the game has none). */
	permanentMonster?: MonsterState;
	/** The seat that holds the permanent monster now: it is one card, so nobody else can take it
	 *  until that player defeats it or gives it up (absent while it is in the pool). */
	permanentMonsterHeldBy?: SeatColor;
	/** Every seat that holds a copy of the permanent monster now (four players: two copies). When
	 *  `permanentMonsterHeldBy` is absent, a copy is still in the pool. */
	permanentMonsterHolders?: SeatColor[];
	combats: CombatState[];
	winnerSeat: SeatColor | null;
	/**
	 * Whether the HOST may start the game, with a reason when not (fixes S4 — start
	 * enablement was client-derived and ignored guardians). Present ONLY for the host
	 * viewer in a `lobby`-status room; absent for players, spectators, and started games.
	 * Engine-computed from the same rule the `startGame` reducer enforces.
	 */
	canStart?: LobbyStartGate;
	/** Who is reading whose bot reasoning now: reader seat → bot seat (public; absent when
	 *  nobody is). Stale marks (an earlier round, a finished game, an empty seat) are dropped. */
	reasoningReaders?: Partial<Record<SeatColor, SeatColor>>;
	/** Open requests to take back an away seat that still count now (projection-only, stamped
	 *  by the view): seat → who asks, and whether it is this viewer's own request. */
	seatRequests?: Partial<Record<SeatColor, { displayName: string; mine: boolean; requestId?: string }>>;
}

/** The host's lobby start-gate: can the game start, and if not, why. */
export interface LobbyStartGate {
	ok: boolean;
	/** Human-readable blocker shown on the disabled Start-Game CTA (absent when `ok`). */
	reason?: string;
}

export interface HistorySnapshotRow {
	game_id: string;
	navigation_count: number;
	game_timestamp: string;
	player_color: SeatColor;
	tts_username: string | null;
	navigation_destination: string | null;
	selected_character: string;
	blood: number;
	victory_points: number;
	barrier: number;
	max_tokens: number;
	status_level: number;
	status_token: string | null;
	spirits: PlaySpirit[];
	mats: MatSlotSnapshot[];
	spirit_augment_attachments: SpiritAugmentAttachment[];
	hand_draws: HandDrawSnapshot[];
	bags: BagsData;
	scenario: PublicGameState['scenario'];
}

/**
 * A single dev-only god-mode grant (payload of the `debugGrant` command). Ids are
 * resolved against the catalog server-side, so the command stays small. See the
 * `debugGrant` reducer case.
 */
export type DebugGrant =
	| { kind: 'navigationPower'; powerId: NavigationPowerId }
	| { kind: 'attackDice'; tier: DiceTier; amount: number }
	| { kind: 'maxBarrier'; amount: number }
	| { kind: 'vp'; amount: number }
	/** Add `amount` augments to the unplaced pouch; `classId` (optional) classes them. */
	| { kind: 'augment'; classId?: string; amount: number }
	/** Add a catalog spirit to an open slot, face-up or face-down (to test awaken). */
	| { kind: 'spirit'; spiritId: string; faceDown: boolean }
	/** Add a catalog rune/augment-item to the rune mat (e.g. to pay an awaken cost). */
	| { kind: 'rune'; runeId: string }
	/** Set the player's status level (0 Pure … 3 Fallen). */
	| { kind: 'status'; level: number }
	/** Clear all Broken Barrier (restore barrier to full). */
	| { kind: 'fullHeal' };

export type GameCommand =
	| { type: 'claimSeat'; seatColor: SeatColor }
	| { type: 'releaseSeat'; seatColor?: SeatColor }
	| { type: 'selectGuardian'; guardianName: string }
	/** Host sets the navigation timer (ms) in the lobby; `null` = no limit. */
	| { type: 'setNavigationTimer'; durationMs: number | null }
	/**
	 * `openingSpirits` (tests only; absent in a normal game): for a seat, names of Spirit World
	 * spirits that its opening four must include (`class:<Class>`: any spirit of that class). See
	 * `seedOpeningSpirits` in runtime.ts.
	 */
	| { type: 'startGame'; seed?: number; openingSpirits?: Partial<Record<SeatColor, string[]>> }
	| { type: 'selectNavigationDestination'; destination: string }
	// ── Phase machine (2D play mode) ──────────────────────────────────────
	| {
			type: 'lockNavigation';
			destination: NavigationDestination;
			navigationPowerId?: NavigationPowerId | null;
	  }
	| { type: 'unlockNavigation' }
	| { type: 'chooseNavigationPower'; powerId: NavigationPowerId; replacePowerId?: NavigationPowerId }
	| { type: 'acquireNavigationPower'; runeSlot: number }
	| { type: 'resolveNavigationPower'; offerId: string; optionId: string }
	| {
			type: 'tradeNavigationPower';
			targetSeat: SeatColor;
			giveSpiritSlots?: number[];
			receiveSpiritSlots?: number[];
			giveRuneSlots?: number[];
			receiveRuneSlots?: number[];
	  }
	| { type: 'respondNavigationPowerTrade'; tradeId: string; accept: boolean }
	| { type: 'endLocationActions' }
	/** Confirm the Benefits step (rewards claimed) → advance to the Awakening step. */
	| { type: 'commitBenefits' }
	/** Confirm the Awakening step (spirits flipped) → advance to the Cleanup step. */
	| { type: 'commitAwakening' }
	| { type: 'commitCleanup' }
	/**
	 * Claim the Cursed-Spirit Awakening-Phase rewards (Cleanup). `taintedMaxBarrier`
	 * = how many of the Tainted line's units to take as max barrier; the rest become
	 * Enchanted Attack dice (defaults to 0 ⇒ all Enchanted). Ignored when there is
	 * no Tainted line.
	 */
	| {
			type: 'resolveAwakenReward';
			taintedMaxBarrier?: number;
			corruptMaxBarrier?: number;
			corruptRunePicks?: number[];
			fallenMaxBarrier?: number;
	  }
	| { type: 'forceAdvancePhase' }
	/** Say that this seat now reads `seatColor`'s bot reasoning (public; no game effect). */
	| { type: 'openReasoning'; seatColor: SeatColor }
	/** Say that this seat stopped reading bot reasoning (no game effect). */
	| { type: 'closeReasoning' }
	| { type: 'dismissManualPrompt'; id: string }
	/**
	 * Resolve a pending class decision. `selectedInstanceIds` is an optional payload
	 * for picker-style decisions (e.g. Arcane Alchemist choosing WHICH 4 attack dice to
	 * convert); plain Yes/No decisions ignore it, and bots that omit it fall back to
	 * the resolver's auto-pick.
	 */
	| {
			type: 'resolveDecision';
			decisionId: string;
			optionId: string;
			selectedInstanceIds?: string[];
	  }
	/**
	 * Flip a face-down spirit face-up, paying its awaken cost. `runeInstanceIds`
	 * disambiguates which rune copies pay a `rune_cost`; `discardRefs` lets the
	 * owner choose which items satisfy a scripted discard cost (a Fairy Rune vs a
	 * Fire Rune, which runes/traits to shed). Both default to the engine's
	 * auto-pick when omitted.
	 */
	| {
			type: 'awakenSpirit';
			slotIndex: number;
			runeInstanceIds?: string[];
			discardRefs?: AwakenDiscardRef[];
	  }
	/**
	 * Owner (or host) confirms that a `text` awaken condition with no encodable
	 * script was resolved by hand, flipping the spirit face-up. Only legal for a
	 * face-down spirit whose condition is `text` AND is NOT in `AWAKEN_HANDLERS`
	 * (scripted text spirits must use `awakenSpirit`). Dismisses the matching
	 * pending manual prompt.
	 */
	| { type: 'manualAwaken'; slotIndex: number }
	/**
	 * DEV-ONLY god-mode grant. Mutates a player's state to hand them any resource for
	 * testing ability UX (attack dice, max barrier, VP, a spirit, a rune, an
	 * augment, a status level, full restore). `seatColor` targets another player (e.g. set
	 * someone's corruption level from the roster); omitted ⇒ the sender's own seat.
	 * Server-gated to dev builds in the commands endpoint — never resolvable in production.
	 */
	| { type: 'debugGrant'; grant: DebugGrant; seatColor?: SeatColor }
	// ── Location actions (P1) ─────────────────────────────────────────────
	/**
	 * Resolve a location reward row by index — the ONLY way to act at a Spirit World
	 * location. Each location's available actions ARE its reward rows (Rest, Cultivate,
	 * Summon, heals, trades are all rows); there are no generic always-available actions.
	 * `choices[k]` selects which option to take for the k-th "or" gain in that row
	 * (defaults to the first option). `costChoices` lets the player pick WHICH held
	 * slot to discard for each WILDCARD cost ("any basic rune") — array
	 * indices into `player.mats`. Omitted/invalid entries fall back to auto-pick, so
	 * bots and specific (non-wildcard) costs are unaffected.
	 */
	| {
			type: 'resolveLocationInteraction';
			rowIndex: number;
			choices?: number[];
			costChoices?: number[];
	  }
	// ── Combat: fight one monster card from your own hand ─────────────────
	// At the Arcane Abyss, or at the Great Plains through its Monster Fight trade (2 basic runes):
	// there `costChoices` picks which held runes pay (array indices into `player.mats`, like
	// `resolveLocationInteraction`); omitted or invalid entries fall back to auto-pick.
	| { type: 'startCombat'; handIndex: number; costChoices?: number[] }
	/** Draw (reveal) the top monster card of an Abyss difficulty deck. */
	| { type: 'drawMonsterCards'; difficulty: 1 | 2 | 3; /** Take the permanent monster instead, when nobody holds it (difficulty is ignored). */ permanent?: boolean; /** At the Great Plains: the rune slots that pay the Monster Fight trade. */ costChoices?: number[] }
	/**
	 * Keep the revealed card (one card is revealed). `returnToDeck` puts the revealed card back on top
	 * of its deck instead of keeping it; `replaceHandIndex` keeps it and puts that held card back on
	 * top of its own deck at full Barrier (needed when the hand is full).
	 */
	| { type: 'keepMonsterCard'; index: number; returnToDeck?: boolean; replaceHandIndex?: number }
	/**
	 * Claim monster-kill rewards. A kill grants EVERY reward on the card, so `picks`
	 * is ignored by the engine (clients send every index; kept for bot/ML encoders);
	 * `choices[k]` selects the rune for the k-th "choose a rune" reward, in card
	 * order (default: first).
	 */
	| { type: 'resolveMonsterReward'; picks: number[]; choices?: number[]; /** No kill offers Arcane Blood: a claim that asks for it is refused. */ arcaneBlood?: boolean }
	// ── Encounter / PvP (P2) ──────────────────────────────────────────────
	| { type: 'initiatePvp' }
	| { type: 'passEncounter' }
	| { type: 'refillMarket' }
	/**
	 * `replaceSlotIndex` (only under the `summonReplaceWhenFull` rule, only with all 7 slots
	 * full): discard the spirit in that slot (as `discardSpirit`) and summon into its slot.
	 */
	| { type: 'spawnHandSpirit'; guid: string; slotIndex?: number; replaceSlotIndex?: number }
	| { type: 'discardHandDraws' }
	/**
	 * Mystic: "On a Spirit World or Abyss Summon, you may put all spirits back
	 * and draw again." Returns the current hand draws to their bag (reshuffled) and
	 * draws a fresh set from the same bag, preserving how many picks are still left.
	 * Legal only while `redrawAvailable` is set (one-shot per summon; re-armed each
	 * time a spirit is summoned).
	 */
	| { type: 'redrawHandDraws' }
	| { type: 'flipSpirit'; slotIndex: number }
	| { type: 'discardSpirit'; slotIndex: number }
	/** Discard a held rune (Cleanup phase) to get under the carry limit. */
	| { type: 'discardRune'; slotIndex: number }
	/**
	 * Throw away one of your own attack dice, by choice, at any time in an active game (Michael,
	 * 2026-11-28: press and hold a die in the player info bar). The die is gone for good and
	 * nothing is gained for it. Players only: it is not offered to bots or AI seats.
	 */
	| { type: 'discardAttackDie'; instanceId: string }
	/**
	 * Infiltrator (ENCODER): swap one attack die with each co-located player. Each
	 * entry exchanges `myInstanceId` (one of your attack dice) for `theirInstanceId`
	 * (one of the target's). Legal once per round (Location phase) when an awakened
	 * Infiltrator shares a location with the targets.
	 */
	| {
			type: 'infiltratorSwap';
			swaps: { targetSeat: SeatColor; myInstanceId: string; theirInstanceId: string }[];
	  }
	| { type: 'spawnDiceBatch'; diceId: string; count: number }
	| { type: 'rollSpawnedDice' }
	| { type: 'clearSpawnedDice' }
	| { type: 'spawnMatItem'; runeId: string }
	| { type: 'clearSpawnedItems' }
	| {
			type: 'moveMatObject';
			objectType: 'die' | 'item';
			instanceId: string;
			localX: number;
			localZ: number;
	  }
	| { type: 'adjustMaxBarrier'; amount: number }
	| { type: 'takeSpirit'; marketIndex: number; slotIndex?: number }
	| { type: 'replaceSpirit'; marketIndex: number; slotIndex: number }
	| { type: 'absorbSpirit'; slotIndex: number }
	| { type: 'moveRuneToSlot'; runeId: string; slotIndex: number }
	| { type: 'attachRuneToSpirit'; runeId: string; spiritSlotIndex: number }
	| { type: 'detachRuneFromSpirit'; runeId: string; spiritSlotIndex: number }
	/**
	 * Permanently attach one of the player's unplaced spirit augments onto the spirit
	 * in `spiritSlotIndex`. `augmentIndex` indexes into `unplacedAugments`; `augmentRuneId`
	 * is the rune the client believed sat there, used to reject a stale index if the
	 * pouch reordered between drag-start and drop. Cannot be undone; if that spirit is
	 * later discarded the augment is lost with it.
	 */
	| {
			type: 'placeAugmentOnSpirit';
			augmentIndex: number;
			augmentRuneId: string;
			spiritSlotIndex: number;
			/** The Spirit Augment class the player chose for this token (one of the six
			 *  SPIRIT_AUGMENT_CLASSES). The placed augment adds this class. */
			className?: string;
	  }
	/**
	 * Forfeit every still-unplaced Spirit Augment in the player's pouch. Augments are an
	 * optional benefit attached at will; when the player has more than they can (or care
	 * to) place — e.g. all host spirits are already at augment capacity — this clears the
	 * pouch so the placement prompt can never soft-lock the turn or carry into later rounds.
	 */
	| { type: 'discardUnplacedAugments' }
	| { type: 'adjustBarrier'; amount: number }
	| { type: 'adjustBrokenBarrier'; amount: number }
	| { type: 'adjustStatus'; amount: number }
	| { type: 'adjustVictoryPoints'; amount: number }
	| { type: 'commitRound' };

export type CommandResult =
	| { ok: true; state: PublicGameState }
	| {
			ok: false;
			error: {
				code: string;
				message: string;
			};
	  };
