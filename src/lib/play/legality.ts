/**
 * canApply — a PURE, side-effect-free legality oracle for the simulator's hot path.
 *
 * Determining "is this command legal?" by deep-cloning the state and trial-applying it
 * (the `applyGameCommand` clone oracle) is ~71% of all simulation time — we clone a ~38 KB
 * state thousands of times per game just to read one boolean. `canApply` answers the same
 * question by READING the state (no clone, no mutation), so `legalActions` can decide a
 * candidate without a clone.
 *
 * Contract:
 *   - returns `true`  → the reducer WOULD accept this command (provably, from pure reads)
 *   - returns `false` → the reducer WOULD reject it (a precondition provably fails)
 *   - returns `undefined` → not cheaply decidable; the caller MUST fall back to the clone oracle
 *
 * FIDELITY GUARANTEE: `_canApply.test.ts` drives full games across every profile/phase and, for
 * every enumerated candidate, asserts `canApply(...) === undefined || canApply(...) === applyGameCommand(...).ok`.
 * So `canApply` can only ever be MORE conservative than the reducer (defer), never WRONG — the
 * legal action set stays a faithful, complete oracle of the real game (the binding directive).
 * When in any doubt about a command's guards, return `undefined` (correct but slow) rather than a
 * guess (fast but potentially unfaithful).
 *
 * Each `case` reads only state/player/catalog (no RNG, no mutation) and mirrors the reducer's
 * reachable `failure(...)` guards for that command type. The guard set per command was mapped from
 * src/lib/play/runtime.ts (see docs/sim-optimization-plan.md). Commands whose acceptance depends on
 * impure / ctx-heavy checks (combat, awaken conditions, augment placement) reject on their cheap
 * pure guards and otherwise DEFER (`undefined`).
 */

import { eclipseDuelTarget, petraRearranging, navigatesWithAPlayer } from './guardians';
import { ALL_DESTINATIONS, isEncounterAttacker, isEvilAlignment, RUNE_CARRY_LIMIT } from './types';
import type {
	GameActor,
	GameCommand,
	PlayCatalog,
	PrivatePlayerState,
	PublicGameState
} from './types';
import { buildLocationInteractions, isAbyssSummonRow, isMonsterFightRow, locationRowAllowance, matchRewardCost, monsterDrawsLeft, monsterFightsLeft, monsterFightTradeAt, plainsFightCredit } from './locationInteractions';
import { runesAreWild } from './effects/matMatch';
import { OCEAN_KING_REDIRECT } from './effects/classes/deepSeaHunter';
import { MONSTER_HAND_LIMIT, permanentMonsterHolder } from './rules';
import { abyssDrawBlockedBy } from './abyssDrawOrder';
import { navigationPowerBlockers } from './navigationPowerEffects';
import { pendingDiceReplacement } from './diceReplacement';
import { diceReplacementError } from './decisionPicker';

/** Pure mirror of activePlayerForActor's null-ness (no mutating ensurePlayerCollections backfill). */
function seatPlayer(state: PublicGameState, actor: GameActor): PrivatePlayerState | null {
	const seat = actor.seatColor;
	if (!seat) return null;
	return state.players[seat] ?? null;
}

/** Pure replica of runtime.ts firstOpenSpiritSlot — first 1..7 slot not occupied, else undefined. */
function firstOpenSpiritSlot(player: PrivatePlayerState): number | undefined {
	for (let i = 1; i <= 7; i++) {
		if (!player.spirits.some((s) => s.slotIndex === i)) return i;
	}
	return undefined;
}

export function canApply(
	state: PublicGameState,
	actor: GameActor,
	command: GameCommand,
	catalog: PlayCatalog
): boolean | undefined {
	const active = state.status === 'active';
	const owner = seatPlayer(state, actor);
	const replacement = pendingDiceReplacement(owner);
	if (active && replacement && owner && command.type !== 'forceAdvancePhase') {
		return command.type === 'resolveDecision' && command.decisionId === replacement.id &&
			!diceReplacementError(replacement, owner, command.optionId, command.selectedInstanceIds);
	}

	// Same rule as the reducer (navigationPowerBlockers): another seat's owner-only choice
	// does not hold this seat.
	const powerPending = navigationPowerBlockers(state, actor.seatColor).length > 0;
	if (
		powerPending &&
		![
			'resolveNavigationPower',
			'chooseNavigationPower',
			'forceAdvancePhase',
			'debugGrant'
		].includes(command.type)
	)
		return false;
	const mandatory = owner?.navigationPowerOffers?.filter((o) => o.mandatory) ?? [];
	if (
		mandatory.length &&
		command.type !== 'forceAdvancePhase' &&
		!(command.type === 'resolveNavigationPower' && mandatory.some((o) => o.id === command.offerId))
	)
		return false;
	if (
		owner &&
		['endLocationActions', 'commitBenefits', 'commitAwakening', 'commitCleanup'].includes(
			command.type
		) &&
		(owner.pendingNavigationTrade ||
			(owner.pendingPowerDrafts?.length && owner.actionsUsedThisRound.includes('gain-power')))
	)
		return false;
	switch (command.type) {
		case 'chooseNavigationPower': {
			const me = seatPlayer(state, actor);
			return active && !!me?.pendingPowerDrafts?.[0]?.includes(command.powerId) && (!me.pendingPowerReplacement || (!!command.replacePowerId && command.replacePowerId !== command.powerId && !!me.powerInventory?.includes(command.replacePowerId)));
		}
		case 'resolveNavigationPower': {
			const me = seatPlayer(state, actor);
			const offer = me?.navigationPowerOffers?.find((o) => o.id === command.offerId);
			if (!active || !offer || !offer.options.some((x) => x.id === command.optionId)) return false;
			// A rune-payment option (Watchful Eye "slot:rune", Stone Shelter "slot") is built when
			// the offer is made; a rune given away since then (e.g. to a Stone Shelter holder in the
			// same reveal) leaves the option stale, and the reducer rejects it.
			if (command.optionId !== 'decline' && (offer.kind === 'exchange' || offer.kind === 'give-rune')) {
				const slot = Number(command.optionId.split(':')[0]);
				if (!(me?.mats ?? []).some((m) => m.slotIndex === slot && m.hasRune)) return false;
			}
			return true;
		}
		case 'acquireNavigationPower':
			return false; // Retired. Old clients may still send this command.
		case 'tradeNavigationPower':
		case 'respondNavigationPowerTrade':
			return undefined;

		// ─── No reducer case exists → switch `default` always returns failure('unsupported_command').
		//     These are enumerated (× spirits / × mats) but rejected 100% of the time — pure free win.
		case 'absorbSpirit':
		case 'attachRuneToSpirit':
		case 'detachRuneFromSpirit':
		// Market family removed from the player surface (rules v1.1): the reducer
		// rejects all three unconditionally ('unsupported_command').
		case 'takeSpirit':
		case 'replaceSpirit':
		case 'refillMarket':
			return false;

		// ─── Navigation phase ───────────────────────────────────────────────
		case 'selectNavigationDestination':
			// Legacy selection has its own validation in the reducer.
			return actor.seatColor && navigatesWithAPlayer(state, actor.seatColor) ? false : undefined;
		case 'lockNavigation': {
			if (!active || state.phase !== 'navigation' || state.revealedDestinations) return false;
			const p = seatPlayer(state, actor);
			if (!p) return false;
			if (command.navigationPowerId && !p.powerInventory?.includes(command.navigationPowerId))
				return false;
			// Pixia has no Realm Navigator: she chooses a player on her card instead.
			if (actor.seatColor && navigatesWithAPlayer(state, actor.seatColor)) return false;
			return ALL_DESTINATIONS.includes(command.destination as (typeof ALL_DESTINATIONS)[number]);
		}
		case 'unlockNavigation': {
			if (!active || state.phase !== 'navigation' || state.revealedDestinations) return false;
			if (actor.seatColor && navigatesWithAPlayer(state, actor.seatColor) && !state.navigation[actor.seatColor]?.locked) return false;
			return seatPlayer(state, actor) !== null;
		}

		// ─── Encounter phase ────────────────────────────────────────────────
		case 'passEncounter': {
			if (!active || state.phase !== 'encounter') return false;
			return seatPlayer(state, actor) !== null;
		}
		case 'initiatePvp': {
			if (!active || state.phase !== 'encounter') return false;
			const me = seatPlayer(state, actor);
			if (!me) return false;
			if (!(actor.seatColor && isEncounterAttacker(state, actor.seatColor)) && !(actor.seatColor && eclipseDuelTarget(state, actor.seatColor))) return false;
			return undefined; // no_targets needs encounterGoodTargets(state, seat) — defer (1 candidate)
		}

		// ─── Location phase: hand draws (summoning) ─────────────────────────
		case 'spawnHandSpirit': {
			if (!active) return false;
			const me = seatPlayer(state, actor);
			if (!me) return false;
			if (!me.pendingDraw || (me.handDraws?.length ?? 0) === 0) return false;
			const draw = (me.handDraws ?? []).find((e) => e.guid === command.guid);
			// A Spirit World reward hex has no spirit id; the reducer resolves it without a slot.
			if (draw?.rewardId) return command.replaceSlotIndex === undefined;
			if (!draw?.id) return false;
			if (!catalog.spirits.find((e) => e.id === draw.id)) return false;
			// Replace-on-summon: all 7 slots full, an occupied slot named.
			if (command.replaceSlotIndex !== undefined) {
				if (firstOpenSpiritSlot(me)) return false;
				if (command.slotIndex !== undefined && command.slotIndex !== command.replaceSlotIndex)
					return false;
				return me.spirits.some((e) => e.slotIndex === command.replaceSlotIndex);
			}
			const slotIndex = command.slotIndex ?? firstOpenSpiritSlot(me);
			if (!slotIndex || slotIndex < 1 || slotIndex > 7) return false;
			return true;
		}
		case 'discardHandDraws': {
			if (!active) return false;
			const me = seatPlayer(state, actor);
			if (!me) return false;
			return (me.handDraws?.length ?? 0) > 0;
		}
		case 'redrawHandDraws': {
			if (!active) return false;
			const me = seatPlayer(state, actor);
			if (!me) return false;
			if (!me.redrawAvailable) return false;
			return !!me.pendingDraw && (me.handDraws?.length ?? 0) > 0;
		}

		// ─── Location phase: combat / reward / yield ────────────────────────
		case 'startCombat': {
			if (!active || state.phase !== 'location') return false;
			const me = seatPlayer(state, actor);
			if (!me) return false;
			// At the Arcane Abyss, or at the Great Plains through its Monster Fight trade (paid with 2 basic runes).
			const fightTrade = me.navigationDestination === 'Arcane Abyss' ? null : monsterFightTradeAt(catalog?.locations, me.navigationDestination);
			if (me.navigationDestination !== 'Arcane Abyss' && !fightTrade) return false;
			if (fightTrade && petraRearranging(state, me)) return false;
			if (fightTrade && (me.phaseReady || me.pendingPowerDrafts?.length || me.pendingDraw != null || (me.handDraws?.length ?? 0) > 0)) return false;
			if (fightTrade && plainsFightCredit(me, state.round).fights <= 0 && !matchRewardCost(fightTrade.cost, me.mats, command.costChoices, { runesWild: runesAreWild(me) }).ok) return false;
			const card = me.monsterHand?.[command.handIndex];
			if (!Number.isInteger(command.handIndex) || !card || card.hp <= 0) return false;
			// The Arcane Abyss Summon action, once taken, holds the place of one fight.
			if (monsterFightsLeft(me, true, state.round) <= 0) return false;
			return undefined; // mutate-before-reject handler; all reachable rejects covered, defer on pass (1 candidate)
		}
		case 'drawMonsterCards': {
			if (!active || state.phase !== 'location') return false;
			const me = seatPlayer(state, actor);
			// The Great Plains Monster Fight trade: 2 basic runes give a draw from any deck and a fight.
			const plainsTrade = !me || me.navigationDestination === 'Arcane Abyss' ? null : monsterFightTradeAt(catalog?.locations, me.navigationDestination);
			if (me && plainsTrade) {
				if (me.pendingMonsterDraw?.cards.length) return false;
				if (me.phaseReady || me.pendingPowerDrafts?.length || me.pendingDraw != null || (me.handDraws?.length ?? 0) > 0) return false;
				if (command.permanent) {
					if (!(catalog?.monsters ?? []).some((m) => m.permanent) || permanentMonsterHolder(state)) return false;
					if ((me.monsterHand?.length ?? 0) >= MONSTER_HAND_LIMIT) return false;
				} else if (!state.bags.monsters.contents.some((entry) => entry.difficulty === command.difficulty)) return false;
				if (plainsFightCredit(me, state.round).draws > 0) return true;
				if (petraRearranging(state, me)) return false;
				return matchRewardCost(plainsTrade.cost, me.mats, command.costChoices, { runesWild: runesAreWild(me) }).ok;
			}
			return (
				!!me &&
				me.navigationDestination === 'Arcane Abyss' &&
				!me.pendingMonsterDraw?.cards.length &&
				// A full hand may still draw from a deck (the card can replace a held one).
				((me.monsterHand?.length ?? 0) < MONSTER_HAND_LIMIT || !command.permanent) &&
				monsterDrawsLeft(me, state.round) > 0 &&
				(command.permanent
					? (catalog?.monsters ?? []).some((m) => m.permanent) && !permanentMonsterHolder(state)
					: state.bags.monsters.contents.some((entry) => entry.difficulty === command.difficulty) &&
						!(actor.seatColor && abyssDrawBlockedBy(catalog, state, actor.seatColor)))
			);
		}
		case 'keepMonsterCard': {
			if (!active || state.phase !== 'location') return false;
			const me = seatPlayer(state, actor);
			if (!me?.pendingMonsterDraw || !Number.isInteger(command.index) || command.index < 0 || command.index >= me.pendingMonsterDraw.cards.length) return false;
			if (command.returnToDeck) return true;
			if (command.replaceHandIndex !== undefined) return Number.isInteger(command.replaceHandIndex) && !!me.monsterHand?.[command.replaceHandIndex];
			return (me.monsterHand?.length ?? 0) < MONSTER_HAND_LIMIT;
		}
		case 'resolveMonsterReward': {
			if (!active || state.phase !== 'location') return false;
			const me = seatPlayer(state, actor);
			if (!me) return false;
			if (!me.pendingReward) return false;
			return undefined; // picks/choice validity needs buildMonsterRewards — defer on pass
		}
		case 'endLocationActions': {
			if (!active || state.phase !== 'location') return false;
			const me = seatPlayer(state, actor);
			if (!me) return false;
			if (
				me.pendingDraw ||
				(me.handDraws?.length ?? 0) > 0 ||
				(me.pendingDrawQueue?.length ?? 0) > 0 ||
				(me.pendingMonsterDraw?.cards.length ?? 0) > 0
			)
				return false;
			// A payable corruption debt blocks passing (must discard first); an UNPAYABLE one
			// (zero spirits) does not — the reducer settles it as VP loss on this command.
			if (me.pendingCorruptionDiscard && me.spirits.length > 0) return false;
			if (me.pendingReward) return false;
			return true;
		}

		// ─── Location phase: the high-fanout reward-row resolver ────────────
		case 'resolveLocationInteraction': {
			if (!active || state.phase !== 'location') return false;
			const me = seatPlayer(state, actor);
			if (!me) return false;
			if (me.pendingDraw != null || (me.handDraws?.length ?? 0) > 0) return false;
			if (!me.navigationDestination) return false;
			if (petraRearranging(state, me)) return false;
			const rows = buildLocationInteractions(
				(catalog.locations ?? []).find((l) => l.name === me.navigationDestination)?.rewardRows, me.navigationDestination
			);
			const interaction = rows.find((i) => i.rowIndex === command.rowIndex);
			if (!interaction || me.phaseReady || me.pendingPowerDrafts?.length) return false;
			// The Monster Fight trade is resolved by startCombat (it needs the card to fight).
			if (isMonsterFightRow(interaction)) return false;
			// The Arcane Abyss Summon action takes the place of a fight, so it needs one left.
			if (
				me.navigationDestination === 'Arcane Abyss' &&
				isAbyssSummonRow(interaction) &&
				monsterFightsLeft(me, true, state.round) <= 0
			)
				return false;
			if (interaction.gains.some(g => g.type === 'navigationPower' && g.replace) && !me.powerInventory?.length) return false;
			const usedForRow = (me.actionsUsedThisRound ?? []).filter(
				(a) => a === `row:${command.rowIndex}`
			).length;
			if (interaction.kind !== 'trade' && usedForRow >= locationRowAllowance(me, me.navigationDestination)) return false;
			// Affordability always follows the database-authored trade cost.
			if (interaction.cost.length > 0) {
				if (!matchRewardCost(interaction.cost, me.mats, command.costChoices, { runesWild: runesAreWild(me) }).ok) return false;
			}
			return true;
		}

		// ─── Awakening phase ────────────────────────────────────────────────
		case 'awakenSpirit': {
			if (!active || state.phase !== 'awakening') return false;
			const me = seatPlayer(state, actor);
			if (!me) return false;
			const spirit = me.spirits.find((e) => e.slotIndex === command.slotIndex);
			if (!spirit) return false;
			if (spirit.isFaceDown === false) return false;
			return undefined; // awaken condition + payment are ctx/impure — defer on pass
		}
		case 'manualAwaken': {
			if (!active) return false;
			const me = seatPlayer(state, actor);
			if (!me) return false;
			const spirit = me.spirits.find((e) => e.slotIndex === command.slotIndex);
			if (!spirit) return false;
			if (spirit.isFaceDown === false) return false;
			return undefined; // not_manual_awaken needs needsManualAwaken(ctx) — defer on pass
		}
		case 'resolveDecision': {
			if (!active) return false;
			const me = seatPlayer(state, actor);
			if (!me) return false;
			const decision = me.pendingDecisions?.find((e) => e.id === command.decisionId);
			if (!decision || (decision.kind === OCEAN_KING_REDIRECT && state.phase === 'navigation' && !state.revealedDestinations)) return false;
			return decision.options.some((o) => o.id === command.optionId);
		}
		case 'placeAugmentOnSpirit': {
			if (!active) return false;
			const me = seatPlayer(state, actor);
			if (!me) return false;
			if (!me.spirits.find((e) => e.slotIndex === command.spiritSlotIndex)) return false;
			return undefined; // augment resolution + capacity are fiddly — defer on pass after cheap rejects
		}
		case 'resolveAwakenReward': {
			if (!active || state.phase !== 'benefits') return false;
			const me = seatPlayer(state, actor);
			if (!me) return false;
			return !!me.pendingAwakenReward;
		}
		case 'dismissManualPrompt': {
			return seatPlayer(state, actor) !== null;
		}
		case 'commitBenefits': {
			if (!active || state.phase !== 'benefits') return false;
			const me = seatPlayer(state, actor);
			if (!me) return false;
			return !me.pendingAwakenReward;
		}
		case 'commitAwakening': {
			if (!active || state.phase !== 'awakening') return false;
			return seatPlayer(state, actor) !== null;
		}

		// ─── Cleanup phase ──────────────────────────────────────────────────
		case 'discardSpirit': {
			if (!active) return false;
			const me = seatPlayer(state, actor);
			if (!me) return false;
			return me.spirits.some((e) => e.slotIndex === command.slotIndex);
		}
		case 'discardAttackDie': {
			if (!active) return false;
			const me = seatPlayer(state, actor);
			return !!me && (me.attackDice ?? []).some((die) => die.instanceId === command.instanceId);
		}
		case 'discardRune': {
			if (!active || state.phase !== 'cleanup') return false;
			const me = seatPlayer(state, actor);
			if (!me) return false;
			return (me.mats ?? []).some((r) => r.slotIndex === command.slotIndex && r.hasRune);
		}
		case 'commitCleanup': {
			if (!active || state.phase !== 'cleanup') return false;
			const me = seatPlayer(state, actor);
			if (!me) return false;
			const heldRunes = (me.mats ?? []).filter((s) => s.hasRune).length;
			if (heldRunes > RUNE_CARRY_LIMIT) return false;
			// A payable corruption debt blocks the commit (must discard first); an UNPAYABLE
			// one (zero spirits) does not — the reducer settles it as VP loss on commit.
			if (me.pendingCorruptionDiscard && me.spirits.length > 0) return false;
			return true;
		}

		default:
			return undefined;
	}
}
