/**
 * Phase state machine for the simultaneous round loop.
 *
 * Arc Spirits has no turn order: every round, all seated players act at once and
 * the round advances only when everyone is ready. We model that as "all-ready
 * gates" — pure functions that mutate the (already-cloned) state in place and are
 * invoked from the runtime reducer's command cases.
 *
 * Round phases:
 *   navigation → encounter → location → cleanup → (next round | finished)
 *
 * The runtime stays a pure reducer; these helpers contain no I/O.
 */

import { keepPendingDice, pendingDiceReplacement, refreshDiceReplacements } from './diceReplacement';
import type {
	AwakenGrant,
	AwakenLockedOffer,
	AwakenOffer,
	PlayCatalog,
	PrivatePlayerState,
	PublicGameState,
	SeatColor
} from './types';
import {
	MAX_ROUNDS,
	ALL_DESTINATIONS,
	RUNE_CARRY_LIMIT,
	STATUS_LADDER,
	isEvilAlignment,
	isEncounterAttacker,
	isEncounterDefender
} from './types';
import { nextInt } from './rng';
import { getPowerAutoCommand } from './navigationPowerProgress';
import { lapseOceanKingRedirect } from './effects/classes/deepSeaHunter';
import { buildEffectContext } from './effects/context';
import { buildAwakenLockedOffer, buildAwakenOffer, canAutoAwaken } from './effects/awaken';
import { applyTrigger, awakenedClassCounts } from './effects/apply';
import { DECISION_RESOLVERS } from './effects/decisions';
import { eclipseDuelTarget, applyGuardianFinalScoring, augmentsKeptAtRoundEnd, embersCard, isGuardian, lapseEmbersCard, offerEmbersBurn, offerPetraTake, offerPixiaGain, offerPixiaNavigate, PETRA, pixiaDecisionInPhase, resolvePixiaDestination } from './guardians';
import { augmentPlacementEligibility } from './augments';
import { pvpAllowedAt, VP_TO_WIN } from './rules';
import { MASTER_CULTIVATE_KIND } from './effects/classes/master';
import { FAIRY_AWAKEN_KIND } from './effects/classes/fairy';
import { TRADER_KIND } from './effects/classes/trader';
import { FAIRY_QUEEN_KIND } from './effects/classes/fairyQueen';
import { recordTravelingTraderProgress } from './effects/awakenHandlers';
import { advanceMonsterIfDefeated } from './combat';
import {
	resolveNavigationPowerReveal,
	resolveNavigationPowerChoice
} from './navigationPowerEffects';

/** Reset the per-phase "ready" flag for every active seat. */
function clearPhaseReady(state: PublicGameState): void {
	for (const seat of state.activeSeats) {
		const player = state.players[seat];
		if (player) player.phaseReady = false;
	}
}

/**
 * Does this seat have anything REAL to do in the current resolution phase
 * (`benefits` / `awakening` / `cleanup`)?
 *
 * This is the engine-side twin of the client's old per-phase auto-pass gates: a
 * seat with no work here is auto-readied at phase entry (and re-checked whenever
 * mid-phase work resolves), so players never sit through — or even SEE — empty
 * resolution steps. A seat with work keeps `phaseReady === false` and the phase
 * stops for it exactly as before.
 */
export function seatHasResolutionWork(state: PublicGameState, seat: SeatColor): boolean {
	const player = state.players[seat];
	if (!player) return false;
	if (pendingDiceReplacement(player)) return true;
	if (pixiaDecisionInPhase(state.phase, player)) return true;
	if (
		player.navigationPowerOffers?.length ||
		player.pendingNavigationTrade ||
		(player.pendingPowerDrafts?.length && player.actionsUsedThisRound.includes('gain-power'))
	)
		return true;
	// An in-flight draw/reward or an unplaced Spirit Augment holds the seat in ANY
	// resolution step (advancing would abandon/forfeit it).
	if (player.pendingDraw || player.pendingReward) return true;
	if ((player.pendingDrawQueue?.length ?? 0) > 0) return true;
	// Petra's reserve may stay unplaced: it holds her seat only in the Awakening step, and only
	// while one of its augments has a spirit to go on.
	if ((player.unplacedAugments?.length ?? 0) > 0) {
		if (!isGuardian(player, PETRA)) return true;
		if (
			state.phase === 'awakening' &&
			player.unplacedAugments!.some((a) => augmentPlacementEligibility(player, a).eligibleSpiritSlots.length > 0)
		)
			return true;
	}
	switch (state.phase) {
		case 'benefits':
			// The round's class grants must be claimed before Benefits can pass.
			return !!player.pendingAwakenReward;
		case 'awakening': {
			// Anything the awakening stage surfaces: offers, still-eligible face-down
			// flips, hand-resolved effects, or decision cards.
			if ((player.awakenOffers?.length ?? 0) > 0) return true;
			if ((player.manualPrompts?.length ?? 0) > 0) return true;
			if ((player.pendingDecisions?.length ?? 0) > 0) return true;
			return (player.awakenEligible ?? []).some(
				(slot) => player.spirits.find((s) => s.slotIndex === slot)?.isFaceDown
			);
		}
		case 'cleanup': {
			// Rune overflow must be trimmed; a payable corruption debt must be paid.
			if ((player.mats ?? []).filter((r) => r.hasRune).length > RUNE_CARRY_LIMIT) return true;
			return !!(player.pendingCorruptionDiscard && player.spirits.length > 0);
		}
		default:
			return false;
	}
}

/**
 * Auto-ready every seat with no work in the current resolution phase, then advance
 * if that turns out to be everyone. Because each `enter*` step calls this at the end
 * of its setup, a round where NOBODY has resolution work collapses the whole
 * `benefits → awakening → cleanup` sequence inside one reducer step — clients go
 * straight from the location phase to the next round's navigation and never render
 * the empty steps (same pattern as the encounter phase's no-aggressors skip).
 */
export function autoAdvanceResolution(state: PublicGameState, catalog?: PlayCatalog): void {
	const phase = state.phase;
	if (phase !== 'benefits' && phase !== 'awakening' && phase !== 'cleanup') return;
	if (state.status !== 'active') return;
	for (const seat of state.activeSeats) {
		const player = state.players[seat];
		if (!player || player.phaseReady) continue;
		if (!seatHasResolutionWork(state, seat)) player.phaseReady = true;
	}
	if (phase === 'benefits') tryAdvanceFromBenefits(state, catalog);
	else if (phase === 'awakening') tryAdvanceFromAwakening(state, catalog);
	else tryAdvanceFromCleanup(state, catalog);
}

function allActiveSeatsReady(state: PublicGameState): boolean {
	if (state.activeSeats.length === 0) return false;
	return state.activeSeats.every((seat) => state.players[seat]?.phaseReady === true);
}

/** Initialize navigation tracking for a fresh round. */
function beginNavigation(state: PublicGameState): void {
	state.phase = 'navigation';
	state.revealedDestinations = false;
	state.navigationDeadline = null; // stamped by the service when navigation opens
	state.navigationFullDeadline = null; // ditto — remembers the un-shortened deadline
	state.phaseDeadline = null; // re-stamped by the service for the new phase
	state.locationOccupancy = {};
	state.navigation = {};
	state.combats = [];
	for (const seat of state.activeSeats) {
		state.navigation[seat] = { locked: false };
		const player = state.players[seat];
		if (player) {
			player.embersDamageThisRound = 0;
			lapseEmbersCard(player);
			lapseOceanKingRedirect(player);
			player.pendingDestination = null;
			player.navigateWith = null;
			player.pendingNavigationPower = null;
			player.navigationPower = null;
			player.navigationPowerUsed = false;
			player.navigationPowerOffers = [];
			player.navigationPowerTradeEnabled = false;
			player.pendingNavigationTrade = null;
			player.navigationPowerCombatEnabled = false;
			player.navigationPowerBattleTriggered = false;
			player.navigationPowerTemporaryDice = [];
			// Wanderer reads where the player was last round.
			player.previousDestination = player.navigationDestination ?? null;
			player.navigationDestination = null;
			player.phaseReady = false;
			player.actionsUsedThisRound = [];
			player.lastAction = null;
			player.pendingReward = null;
			// P5 per-turn / per-round flags reset at the start of each round, BEFORE
			// onNavigate fires (so Rune Traveler's doubleRunes / Mystic's redraw
			// re-arm cleanly) and the corruption-tracking flags zero out for the new
			// round's Awakening-Phase grants.
			player.doubleRunes = false;
			player.redrawAvailable = false;
			player.becameTaintedThisRound = false;
			player.becameCorruptThisRound = false;
			player.becameFallenThisRound = false;
			player.corruptedThisRound = false;
			// Per-round extra-action credits (Ironmane's extra Monster Combat,
			// Nomad's doubled location interactions) are re-granted each
			// round by onNavigate, so clear last round's allowance here first.
			player.extraActions = {};
			player.wildlingActionUsed = false;
			// Root Druid counts the damage dealt in one round.
			player.damageDealtThisRound = 0;
			// Compact rune slots for the new round: drop spent/discarded slots,
			// re-index, and enforce the carry limit (a host force-advance can bypass
			// the cleanup discard, so trim here as a backstop).
			player.mats = player.mats
				.filter((r) => r.hasRune)
				.slice(0, RUNE_CARRY_LIMIT)
				.map((r, i) => ({ ...r, slotIndex: i + 1 }));
		}
	}
	// Pixia (guardian) has no Realm Navigator: a card to choose the player she navigates with.
	for (const seat of state.activeSeats) offerPixiaNavigate(state, seat);
}

/** Called once when the game starts (lobby → active). */
export function initRoundLoop(state: PublicGameState): void {
	state.round = 1;
	beginNavigation(state);
}

/**
 * If every active seat has locked a destination, reveal them, compute occupancy,
 * and advance into the encounter phase (which P0 auto-skips to location).
 */
export function tryRevealNavigation(state: PublicGameState, catalog?: PlayCatalog): void {
	if (state.activeSeats.length === 0) return;
	const allLocked = state.activeSeats.every((seat) => state.navigation[seat]?.locked === true);
	if (!allLocked) return;

	// Pixia (guardian) goes where the player she chose goes.
	for (const seat of state.activeSeats) resolvePixiaDestination(state, seat, (n) => nextInt(state.rng, n));
	state.revealedDestinations = true;
	state.navigationDeadline = null; // countdown no longer applies once revealed
	state.navigationFullDeadline = null;
	const occupancy: PublicGameState['locationOccupancy'] = {};
	for (const seat of state.activeSeats) {
		const player = state.players[seat];
		const destination = player?.pendingDestination ?? null;
		if (!player || !destination) continue;
		player.navigationDestination = destination; // now public
		const selected = player.pendingNavigationPower;
		const index = selected ? (player.powerInventory ?? []).indexOf(selected) : -1;
		player.navigationPower = index >= 0 ? selected : null;
		if (index >= 0) player.powerInventory!.splice(index, 1);
		player.pendingNavigationPower = null;
		(occupancy[destination] ??= []).push(seat);
	}
	state.locationOccupancy = occupancy;

	// onNavigate fires once per active player AFTER every destination is public, so
	// co-location is correct (Rune Traveler shares its doubleRunes flag with the
	// players already revealed at the same location). Manual destination-change (Ocean King) /
	// Undercover prompts surface here too.
	for (const seat of state.activeSeats) {
		if (!state.players[seat]?.navigationDestination) continue;
		applyTrigger(state, seat, 'onNavigate', [], { catalog });
	}

	// Embers (guardian): at the reveal, may discard runes for more damage this round.
	for (const seat of state.activeSeats) offerEmbersBurn(state, seat);

	resolveNavigationPowerReveal(state, catalog!);
	enterEncounter(state, catalog);
}

/** Evil seats that share a location with a Good seat (potential PvP), in the three regions and
 *  the Arcane Abyss (`pvpAllowedAt`). */
export function encounterAggressors(
	state: PublicGameState,
	catalog?: unknown
): Set<SeatColor> {
	const actors = new Set<SeatColor>();
	for (const [dest, seats] of Object.entries(state.locationOccupancy)) {
		if (!pvpAllowedAt(dest)) continue;
		const list = (seats ?? []) as SeatColor[];
		const evil = list.filter((s) => isEncounterAttacker(state, s));
		const good = list.filter((s) => isEncounterDefender(state, s));
		if (evil.length > 0 && good.length > 0) {
			for (const s of evil) actors.add(s);
		}
	}
	// Eclipse (guardian), alone with a more corrupt player, may start a combat with them.
	for (const seat of state.activeSeats) if (eclipseDuelTarget(state, seat)) actors.add(seat);
	return actors;
}

/**
 * Encounter (PvP) phase. If any Evil player shares a location with a Good player,
 * those aggressors may initiate combat (or pass) before location actions; everyone
 * else is auto-ready. With no mixed-alignment co-location we skip straight to the
 * location phase (the common case — players only turn Evil late).
 */
export function enterEncounter(state: PublicGameState, catalog?: PlayCatalog): void {
	state.phase = 'encounter';
	state.phaseDeadline = null; // re-stamped by the service for the new phase
	state.phaseDeadlineExtensions = 0;
	// Fresh phase → clear last round's encounter votes for everyone.
	for (const seat of state.activeSeats) {
		const player = state.players[seat];
		if (player) player.encounterVote = null;
	}
	const aggressors = encounterAggressors(state, catalog);
	if (aggressors.size === 0) {
		enterLocation(state, catalog);
		return;
	}
	// An Embers player at a location where an attack may come answers the reveal card first.
	const contested = new Set([...aggressors].map((s) => state.players[s]?.navigationDestination));
	for (const seat of state.activeSeats) {
		const player = state.players[seat];
		if (!player) continue;
		refreshDiceReplacements(player);
		const mustAnswer = !!pendingDiceReplacement(player) ||
			(!!embersCard(player) && contested.has(player.navigationDestination));
		player.phaseReady = !aggressors.has(seat) && !mustAnswer;
	}
}

/** Advance out of the encounter phase once every aggressor has acted. */
export function tryAdvanceFromEncounter(state: PublicGameState, catalog?: PlayCatalog): void {
	if (state.phase !== 'encounter') return;
	if (!allActiveSeatsReady(state)) return;
	enterLocation(state, catalog);
}

export function enterLocation(state: PublicGameState, catalog?: PlayCatalog): void {
	state.phase = 'location';
	state.phaseDeadline = null; // re-stamped by the service for the new phase
	state.phaseDeadlineExtensions = 0; // fresh grace budget for this phase
	clearPhaseReady(state);
	// Location-Phase class cards (Falconer's trade from any location) are offered here, so
	// they show before the player's own location interactions.
	for (const seat of state.activeSeats) {
		if (!state.players[seat]?.navigationDestination) continue;
		applyTrigger(state, seat, 'locationPhase', [], { catalog });
		refreshDiceReplacements(state.players[seat]!);
	}
	// Petra (guardian): may take Spirit Augments off her spirits into her reserve.
	for (const seat of state.activeSeats) offerPetraTake(state, seat);
	// Pixia (guardian): may gain 1 Basic Attack Dice, 1 Max Barrier or 1 dice upgrade.
	for (const seat of state.activeSeats) {
		offerPixiaGain(state, seat);
		if (state.players[seat]) refreshDiceReplacements(state.players[seat]!);
	}
}

/**
 * End the Location-Phase cards (`expiresAt: 'benefits'`) that the player did not answer:
 * apply the card's `expiryOptionId` (Rider's "choose one" is not optional), else drop it.
 */
function expireLocationPhaseDecisions(
	state: PublicGameState,
	seat: SeatColor,
	log: string[],
	catalog?: PlayCatalog
): void {
	const player = state.players[seat];
	if (!player) return;
	const expiring = (player.pendingDecisions ?? []).filter((d) => d.expiresAt === 'benefits');
	if (expiring.length === 0) return;
	player.pendingDecisions = player.pendingDecisions.filter((d) => d.expiresAt !== 'benefits');
	for (const decision of expiring) {
		const resolver = DECISION_RESOLVERS[decision.kind];
		if (!decision.expiryOptionId || !resolver) continue;
		const ctx = buildEffectContext({
			state,
			seat,
			player,
			trigger: 'awakeningPhase',
			log,
			traitCount: 0,
			catalog
		});
		resolver(ctx, decision.expiryOptionId);
	}
}

/** Advance to the Benefits step once every seat has ended its location actions. */
export function tryAdvanceFromLocation(state: PublicGameState, catalog?: PlayCatalog): void {
	if (!allActiveSeatsReady(state)) return;
	enterBenefits(state, catalog);
}

/**
 * Benefits step — first of the three post-location resolution phases
 * (`benefits → awakening → cleanup`).
 *
 * Fire the `awakeningPhase` trigger for EACH active player, in seat order. Within
 * one player the dispatch resolves declarative breakpoints FIRST — the status-driven
 * grants (Cursed Spirit, Abyss Harbinger) — then the bespoke handlers — the VP win-cons
 * (Dawn Sovereign's VP + self-discard, Relic Sentinel). So the order is:
 * status grants → VP win-cons, and every VP grant lands before any winner is declared
 * (findWinner runs in tryAdvanceFromCleanup, strictly after this whole sequence).
 *
 * The grants are not auto-applied — they're surfaced as a claimable selection
 * (`pendingAwakenReward`, claimed via `resolveAwakenReward`) which blocks committing
 * the Benefits step. The Abyss monster also advances here, at the round boundary.
 */
export function enterBenefits(state: PublicGameState, catalog?: PlayCatalog): void {
	state.phase = 'benefits';
	state.phaseDeadline = null; // re-stamped by the service for the new phase
	state.phaseDeadlineExtensions = 0; // fresh grace budget for this phase
	clearPhaseReady(state);

	for (const seat of state.activeSeats) {
		const player = state.players[seat];
		if (!player) continue;
		const awakeningLog: string[] = [];
		// The Location step is over: record "went there and did no interaction" awaken progress.
		recordTravelingTraderProgress(player);
		expireLocationPhaseDecisions(state, seat, awakeningLog, catalog);
		applyTrigger(state, seat, 'awakeningPhase', awakeningLog, { catalog });
		refreshDiceReplacements(player);
		// Surface the awakening-phase grants (Cursed Spirit rewards, Abyss Harbinger,
		// Dawn Sovereign VP, …) so the player sees what they earned this round.
		if (awakeningLog.length > 0) {
			player.lastAction = { key: 'awakening', label: 'Benefits', log: awakeningLog };
		}
	}

	// For each player, gather every grant they're owed this round (gated by their
	// awakened class counts + each class's condition) into one pending claim.
	for (const seat of state.activeSeats) {
		const player = state.players[seat];
		if (!player) continue;
		// Always start from a clean slate so a stale claim (e.g. a prior round the host
		// force-advanced before it was claimed) can never linger and block this step.
		player.pendingAwakenReward = null;
		const grants = collectBenefitGrants(player);
		if (grants.length > 0) {
			player.pendingAwakenReward = { grants };
		}
	}

	// Round boundary: a defeated Abyss monster card leaves the game, a surviving one recovers
	// 1 Barrier, and any monster reveal left open is returned to its deck. Done here (not
	// mid-fight) so the shared monster never changes during the Location phase.
	advanceMonsterIfDefeated(state, catalog);

	// Seats with nothing to claim skip the step silently; if that's everyone the whole
	// resolution sequence collapses here (see autoAdvanceResolution).
	autoAdvanceResolution(state, catalog);
}

/**
 * The per-round Benefits grants a player is owed (gated by awakened class counts +
 * each class's condition). Shared by {@link enterBenefits} (surfaced as a claimable
 * `pendingAwakenReward`) and the round-cap final-scoring pass (VP grants applied
 * directly — the game is over, there is nobody left to click a claim).
 */
function collectBenefitGrants(player: PrivatePlayerState): AwakenGrant[] {
	const counts = awakenedClassCounts(player);
	const grants: AwakenGrant[] = [];

	// Cursed Spirit — one line per corruption stage entered this round, each ×N.
	const cursed = counts['Cursed Spirit'] ?? 0;
	if (cursed >= 1) {
		if (player.becameTaintedThisRound)
			grants.push({ kind: 'taintedChoice', amount: cursed, source: 'Cursed Spirit' });
		if (player.becameCorruptThisRound)
			grants.push({ kind: 'corruptChoice', amount: cursed, source: 'Cursed Spirit' });
		if (player.becameFallenThisRound)
			grants.push({ kind: 'fallenChoice', amount: cursed, source: 'Cursed Spirit' });
	}
	// Aurelion — "Each [Awakening] phase, if you are Good, gain 1 VP." (Michael, 2026-12-24:
	// "change aurelion's description to each awakening phase if you are good. no need for the
	// discarding". From 2026-12-06 a Corrupt or Fallen holder lost the spirit.) Good is Pure or
	// Tainted; an Evil holder keeps the spirit and gets no point.
	if ((counts['Aurelion'] ?? 0) >= 1 && !isEvilAlignment(player.statusLevel ?? 0)) {
		grants.push({ kind: 'vp', amount: 1, source: 'Aurelion' });
	}
	// (Corruptor's old "+1 Arcane die after a corruption" claim is not in the November 2026
	// text; its effects live in effects/classes/theCorruptor.ts.)
	// (Relic Sentinel's old "+6 VP at 24 VP while Good" claim is not in the November 2026
	// text.)

	return grants;
}

/**
 * FINAL SCORING at the round cap: the round order puts Benefits before Awakening, so a
 * spirit awakened in the last round would never see the Benefits phase its class pays
 * out in — at a physical table players count those points anyway (rules decision,
 * 2026-07-03). So when the game ends on the {@link MAX_ROUNDS} cap, run one last
 * benefits pass for every seat, for scoring only: the `awakeningPhase` trigger (bespoke
 * handlers) plus the DIRECT application of every VP-kind Benefits
 * grant (Relic Sentinel, Dawn Sovereign). Non-VP grants (dice, relics, augment picks) are
 * skipped — they cannot affect the result of a finished game. The last vpHistory point
 * is re-synced so the points-over-time chart shows the final score.
 */
function applyFinalScoring(state: PublicGameState, catalog?: PlayCatalog): void {
	for (const seat of state.activeSeats) {
		const player = state.players[seat];
		if (!player) continue;
		const log: string[] = [];
		applyTrigger(state, seat, 'awakeningPhase', log, { catalog });
		// There is no next turn in which to use a die.
		keepPendingDice(player);
		for (const grant of collectBenefitGrants(player)) {
			if (grant.kind === 'vp' && grant.amount > 0) {
				player.victoryPoints = (player.victoryPoints ?? 0) + grant.amount;
				log.push(`Final scoring: +${grant.amount} VP (${grant.source}).`);
			}
		}
		if (log.length > 0) {
			player.lastAction = { key: 'final-scoring', label: 'Final Scoring', log };
		}
		if (player.vpHistory && player.vpHistory.length > 0) {
			player.vpHistory[player.vpHistory.length - 1] = player.victoryPoints;
		}
	}
}

/** Advance to the Awakening step once every seat has confirmed its benefits. */
export function tryAdvanceFromBenefits(state: PublicGameState, catalog?: PlayCatalog): void {
	if (!allActiveSeatsReady(state)) return;
	enterAwakening(state, catalog);
}

/**
 * Awakening step — flip & pay for face-down spirits. Marks every face-down spirit
 * whose awaken condition is auto-satisfiable as awaken-eligible (for the UI + bots)
 * and builds their offer/locked cards.
 */
export function enterAwakening(state: PublicGameState, catalog?: PlayCatalog): void {
	state.phase = 'awakening';
	state.phaseDeadline = null; // re-stamped by the service for the new phase
	state.phaseDeadlineExtensions = 0; // fresh grace budget for this phase
	clearPhaseReady(state);
	recomputeAwakenEligibility(state, catalog);
	// Seats with nothing to awaken/resolve skip the step silently.
	autoAdvanceResolution(state, catalog);
}

/** Advance to the Cleanup step once every seat has confirmed its awakenings. */
export function tryAdvanceFromAwakening(state: PublicGameState, catalog?: PlayCatalog): void {
	if (!allActiveSeatsReady(state)) return;
	enterCleanup(state, catalog);
}

/**
 * Cleanup step — the final housekeeping phase: trim held runes down to the
 * carry limit and resolve any outstanding corruption sacrifice, then pass. The grants
 * (Benefits) and awaken flips happened in the two prior phases.
 */
export function enterCleanup(state: PublicGameState, catalog?: PlayCatalog): void {
	// Backstop for seats that did not press "Done awakening" (auto-ready, host force-advance,
	// deadline): cards that are not carried into the next round are closed before Cleanup.
	for (const seat of state.activeSeats) {
		const player = state.players[seat];
		if (!player) continue;
		// Trader: an unanswered card discards nothing and is not carried into the next round.
		if ((player.pendingDecisions ?? []).some((d) => d.kind === TRADER_KIND))
			player.pendingDecisions = player.pendingDecisions.filter((d) => d.kind !== TRADER_KIND);
		// A Cultivate card made after the Location step (rule
		// `masterBarrierChoice`) is not carried into the next round: unanswered, it gives its
		// default reward now.
		const open = (player.pendingDecisions ?? []).filter(
			(d) =>
				(d.kind === MASTER_CULTIVATE_KIND || d.kind === FAIRY_AWAKEN_KIND || d.kind === FAIRY_QUEEN_KIND) &&
				d.expiryOptionId
		);
		if (open.length === 0) continue;
		player.pendingDecisions = player.pendingDecisions.filter((d) => !open.includes(d));
		for (const card of open) {
			const ctx = buildEffectContext({
				state,
				seat,
				player,
				trigger: 'awakeningPhase',
				log: [],
				traitCount: 0,
				catalog
			});
			DECISION_RESOLVERS[card.kind]?.(ctx, card.expiryOptionId!);
		}
	}
	state.phase = 'cleanup';
	state.phaseDeadline = null; // re-stamped by the service for the new phase
	state.phaseDeadlineExtensions = 0; // fresh grace budget for this phase
	clearPhaseReady(state);
	// Keep offers/eligibility coherent for any UI that still reads them (no new flips
	// happen here, but a spirit may have been left face-down).
	recomputeAwakenEligibility(state, catalog);
	// Seats with no overflow/corruption housekeeping skip the step silently.
	autoAdvanceResolution(state, catalog);
}

/**
 * Recompute every active player's awaken eligibility + Cleanup offer cards.
 *
 * A face-down spirit is awaken-eligible when its condition is auto-satisfiable
 * right now (free, a payable rune cost, or a scripted text condition currently
 * met); unscripted text + unpayable conditions are excluded (manual path). Each
 * eligible slot also gets an {@link AwakenOffer} naming its cost — and, for
 * discard handlers, the items the owner may choose to spend.
 *
 * Called at `enterCleanup` and again after any awaken / cleanup rune discard, so
 * the offers never go stale as the player's held items change. With no catalog
 * threaded we fall back to offering every face-down slot (free flips) with no
 * offer detail, preserving pre-P2 behavior for callers that don't pass one.
 */
export function recomputeAwakenEligibility(state: PublicGameState, catalog?: PlayCatalog): void {
	for (const seat of state.activeSeats) {
		const player = state.players[seat];
		if (!player) continue;
		const eligible: number[] = [];
		const offers: AwakenOffer[] = [];
		const locked: AwakenLockedOffer[] = [];
		for (const s of player.spirits) {
			if (!s.isFaceDown) continue;
			if (!catalog) {
				eligible.push(s.slotIndex);
				continue;
			}
			const ctx = buildEffectContext({
				state,
				seat,
				player,
				trigger: 'awakening',
				log: [],
				traitCount: 0,
				catalog
			});
			if (!canAutoAwaken(ctx, { spirit: s })) {
				// Not yet payable — surface a passive hint of what it needs (Faeries
				// waiting on a rune, location-gated discards, etc.).
				const lockedOffer = buildAwakenLockedOffer(ctx, { spirit: s });
				if (lockedOffer) locked.push(lockedOffer);
				continue;
			}
			eligible.push(s.slotIndex);
			const offer = buildAwakenOffer(ctx, { spirit: s });
			if (offer) offers.push(offer);
		}
		player.awakenEligible = eligible;
		player.awakenOffers = offers;
		player.awakenLocked = locked;
	}
}

/**
 * Once every seat confirms cleanup, either finish the game (a player reached the
 * VP target) or roll into the next round's navigation phase.
 */
export function tryAdvanceFromCleanup(state: PublicGameState, catalog?: PlayCatalog): void {
	if (!allActiveSeatsReady(state)) return;

	// Snapshot each player's VP for the post-game "points over time" chart. This runs
	// once per round as cleanup closes — and on the final round before finishing — so
	// the series captures every round including the last.
	for (const seat of state.activeSeats) {
		const p = state.players[seat];
		if (!p) continue;
		p.vpHistory = [...(p.vpHistory ?? []), p.victoryPoints];
		// Spirit Augments are a place-this-round benefit; any still unplaced at the round
		// boundary are forfeited so the placement prompt never carries into the next round.
		// Petra keeps up to 4 of them: her reserve.
		p.unplacedAugments = augmentsKeptAtRoundEnd(p);
	}

	const winner = findWinner(state, catalog);
	if (winner) {
		// Petra's reserve is counted when the game ends, so it can change who is ahead.
		applyGuardianFinalScoring(state);
		state.winnerSeat = highestVpSeat(state) ?? winner;
		state.status = 'finished';
		return;
	}

	// End condition: the FINAL ladder monster was defeated this round — the spirit world
	// is saved. Run final scoring (same cash-out pass as the round cap) and end; the
	// player with the most Victory Points wins (ties → seat order).
	if (state.spiritWorldSaved) {
		applyFinalScoring(state, catalog);
		applyGuardianFinalScoring(state);
		state.winnerSeat = highestVpSeat(state);
		state.status = 'finished';
		return;
	}

	// End condition: once every player has Fallen (the deepest corruption), the game
	// ends — the player with the most Victory Points wins (ties broken by seat order).
	if (allPlayersFallen(state)) {
		applyGuardianFinalScoring(state);
		state.winnerSeat = highestVpSeat(state);
		state.status = 'finished';
		return;
	}

	// Hard round cap: round MAX_ROUNDS is the last round. If its cleanup closes with no VP-target
	// winner and not all Fallen, run FINAL SCORING (one last benefits pass — see
	// applyFinalScoring) and end — the player with the most Victory Points wins (ties → seat
	// order). Runs only after allActiveSeatsReady, so round 30 is fully played (all cleanup VP claims
	// and the vpHistory snapshot above have landed) before the winner is read. `>=` is defensive.
	if (state.round >= MAX_ROUNDS) {
		applyFinalScoring(state, catalog);
		applyGuardianFinalScoring(state);
		state.winnerSeat = highestVpSeat(state);
		state.status = 'finished';
		return;
	}

	state.round += 1;
	beginNavigation(state);
}

/** The first active seat at/over the VP target, in seat order, or null. */
export function findWinner(
	state: PublicGameState,
	catalog?: unknown
): SeatColor | null {
	const target = VP_TO_WIN;
	let best: { seat: SeatColor; vp: number } | null = null;
	for (const seat of state.activeSeats) {
		const vp = state.players[seat]?.victoryPoints ?? 0;
		if (vp >= target && (!best || vp > best.vp)) {
			best = { seat, vp };
		}
	}
	return best?.seat ?? null;
}

/** True when there is at least one active player and EVERY active player has Fallen
 *  (statusLevel at the deepest rung of {@link STATUS_LADDER}). Triggers game end. */
export function allPlayersFallen(state: PublicGameState): boolean {
	const seats = state.activeSeats;
	if (seats.length === 0) return false;
	const fallen = STATUS_LADDER.length - 1; // 3 = Fallen
	return seats.every((seat) => (state.players[seat]?.statusLevel ?? 0) >= fallen);
}

/** The active seat with the most Victory Points; ties broken by seat order. Null when
 *  there are no active seats. */
function highestVpSeat(state: PublicGameState): SeatColor | null {
	let best: { seat: SeatColor; vp: number } | null = null;
	for (const seat of state.activeSeats) {
		const vp = state.players[seat]?.victoryPoints ?? 0;
		if (!best || vp > best.vp) best = { seat, vp };
	}
	return best?.seat ?? null;
}

/**
 * Host override: shove the current phase forward without waiting on stragglers.
 */
export function forceAdvancePhase(state: PublicGameState, catalog?: PlayCatalog): void {
	// Only deadlines force optional choices; normal play never auto-accepts a benefit.
	if (state.phase !== 'navigation' && catalog) {
		for (let count = 0; count < 200; count++) {
			let progressed = false;
			for (const seat of state.activeSeats) {
				const cmd = getPowerAutoCommand(state, seat);
				if (cmd?.type === 'resolveNavigationPower') {
					const outcome = resolveNavigationPowerChoice(state, seat, cmd, catalog);
					if (outcome.ok) progressed = true;
				} else if (cmd?.type === 'respondNavigationPowerTrade') {
					const trade = state.players[seat]?.pendingNavigationTrade;
					if (trade) {
						state.players[trade.fromSeat]!.pendingNavigationTrade = null;
						state.players[trade.toSeat]!.pendingNavigationTrade = null;
						progressed = true;
					}
				} else if (cmd?.type === 'chooseNavigationPower') {
					const p = state.players[seat]!;
					if (p.pendingPowerReplacement && cmd.replacePowerId) {
						const index = p.powerInventory?.indexOf(cmd.replacePowerId) ?? -1;
						if (index < 0) continue;
						p.powerInventory!.splice(index, 1);
						p.pendingPowerReplacement = false;
					}
					(p.powerInventory ??= []).push(cmd.powerId);
					p.pendingPowerDrafts!.shift();
					progressed = true;
				}
			}
			if (!progressed) break;
		}
	}
	// The outgoing step can itself grant dice (e.g. an auto-claimed reward).
	// Keep the owner's current pool. New offers from the NEXT step must survive.
	for (const seat of state.activeSeats) {
		const player = state.players[seat];
		if (player) keepPendingDice(player);
	}
	switch (state.phase) {
		case 'navigation': {
			// Anyone who ran out the clock without choosing gets a random destination
			// (a Pixia without a choice gets a player at random, at the reveal).
			for (const seat of state.activeSeats) {
				const player = state.players[seat];
				if (player && !player.pendingDestination) {
					player.pendingDestination = ALL_DESTINATIONS[nextInt(state.rng, ALL_DESTINATIONS.length)];
				}
				state.navigation[seat] = { locked: true };
			}
			tryRevealNavigation(state, catalog);
			return;
		}
		case 'encounter': {
			enterLocation(state, catalog);
			return;
		}
		case 'location': {
			enterBenefits(state, catalog);
			return;
		}
		case 'benefits': {
			enterAwakening(state, catalog);
			return;
		}
		case 'awakening': {
			enterCleanup(state, catalog);
			return;
		}
		case 'cleanup': {
			for (const seat of state.activeSeats) {
				const player = state.players[seat];
				if (player) player.phaseReady = true;
			}
			tryAdvanceFromCleanup(state, catalog);
			return;
		}
	}
}
