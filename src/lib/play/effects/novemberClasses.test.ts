/**
 * November 2026 catalog — deterministic tests for every new or changed class ability and for
 * the relic tools. Texts quoted from ~/ArcSpiritsArt/game/classes.json (`effect_schema`) and
 * relics.json (`ability`).
 */

import { describe, expect, it } from 'vitest';
import { fire, makePlayer, makeState, spirit } from './classes/testHelpers';
import { applyCultivate, applyTrigger } from './apply';
import { checkAwakenCondition } from './awaken';
import { buildEffectContext } from './context';
import { DECISION_RESOLVERS } from './decisions';
import { offerHeldRelicTools, CLEANSING_TEAPOT_ID, FIRECRACKER_ID, FLOWER_ID, DIAMOND_ID } from './relicTools';
import {
	fightMonster,
	resetCombatFlags,
	resolveEncounterCombat,
	rollAttack,
	takeDamage
} from '../combat';
import { WILDCARD_MAT_IDS } from '../awakenConditions';
import { enterBenefits } from '../phases';
import { upgradeRelicRuneSlots } from '../baseRunes';
import { addGainedRune } from '../runtime';
import { autoPickCostSlots, matchRewardCost, type CostRequirement } from '../locationInteractions';
import type { MonsterState, PlayCatalog, PrivatePlayerState, PublicGameState, SeatColor } from '../types';
import type { MatSlotSnapshot } from '$lib/types';

const WATER_RUNE = '5eba8681-16b8-4563-b017-22c80a84b35b';
const FIRE_RUNE = '480cd5f7-adea-481d-8ea9-aad776599d7b';
const WATER_ORIGIN = '294cee31-a7ac-4292-9b61-d4293c05c146';
const FIRE_ORIGIN = '178449e9-cc6b-45ab-8522-5183fe1d9307';
const MOUNTAIN_RUNE = '356f3ad2-4cac-4b69-a3cc-7559f8891d8e';
const MOUNTAIN_ORIGIN = 'fa7db249-d99d-4c1d-a37d-9027c9f5a31e';

function rune(slotIndex: number, id: string, name: string, originId: string): MatSlotSnapshot {
	return { slotIndex, hasRune: true, id, name, type: 'rune', originId };
}

function relicTool(slotIndex: number, id: string, name: string): MatSlotSnapshot {
	return { slotIndex, hasRune: true, id, name, type: 'relic', special: true, relicTool: true };
}

/** A two-seat PvP state: Red (Good) and Blue (Evil) at the same location. */
function pvp(red: Partial<PrivatePlayerState>, blue: Partial<PrivatePlayerState>, seed = 1) {
	const r = makePlayer({ playerColor: 'Red', navigationDestination: 'Forest Region', ...red });
	const b = makePlayer({
		playerColor: 'Blue',
		statusLevel: 3,
		statusToken: 'Fallen',
		navigationDestination: 'Forest Region',
		...blue
	});
	const state = makeState(r, { Blue: b }, seed);
	return { state, red: r, blue: b };
}

function monster(damage: number, hp: number): MonsterState {
	return {
		id: 'm',
		name: 'Test Monster',
		hp,
		maxHp: hp,
		damage,
		rewardTrack: [],
		chooseAmount: 0,
		livesRemaining: 1,
		livesTotal: 1,
		ladderIndex: 0,
		ladderMax: 1
	} as MonsterState;
}

describe('Ash Paladin — "On this spirit\'s Awakening, gain 1 Initiative Die permanently." (the tie-break is gone)', () => {
	it('gives no initiative number and no extra die in combat', () => {
		const { player } = fire({ 'Ash Paladin': 1 }, 'inCombat');
		expect(player.initiative).toBe(0);
		expect(player.extraInitiativeDice ?? 0).toBe(0);
	});

	it('no longer breaks a PvP initiative tie for its side', () => {
		// Seed 7: both dice hit (Red Pure rolls 1, Blue Fallen rolls 1), so each side has exactly 1 initiative. Tied at 1.
		const { state } = pvp(
			{ spirits: [spirit(1, { 'Ash Paladin': 1 }), spirit(2, { 'Storm King': 1 })] },
			{ spirits: [spirit(1, { 'Storm King': 1 })] },
			7
		);
		const combat = resolveEncounterCombat(state, undefined, ['Blue'], ['Red']);
		expect(combat.log).toContain('Both sides have 1 initiative — they attack at the same time.');
	});

	it('both sides with a Paladin stay tied (simultaneous)', () => {
		const { state } = pvp(
			{ spirits: [spirit(1, { 'Ash Paladin': 1 }), spirit(2, { 'Storm King': 1 })] },
			{ spirits: [spirit(1, { 'Ash Paladin': 1 }), spirit(2, { 'Storm King': 1 })] },
			7 // both dice hit: 1 against 1
		);
		const combat = resolveEncounterCombat(state, undefined, ['Blue'], ['Red']);
		expect(combat.log).toContain('Both sides have 1 initiative — they attack at the same time.');
	});

	it('no longer restores barrier when max barrier grows (old Aegis Weaver text)', () => {
		const player = makePlayer({
			barrier: 2,
			maxBarrier: 4,
			spirits: [spirit(1, { 'Ash Paladin': 1 }), spirit(2, { Cultivator: 2 })]
		});
		applyTrigger(makeState(player), 'Red', 'onCultivate', []);
		// Cultivator (2): +1 Max Barrier, which arrives intact; Paladin restores nothing on top.
		expect(player.maxBarrier).toBe(5);
		expect(player.barrier).toBe(3);
	});
});

describe('Elk Guardian — "In combat, if you have at least 1 initiative, halve incoming damage (round up)."', () => {
	it('halves a 5-damage hit to 3 when you have initiative', () => {
		const { state, red } = pvp({ spirits: [spirit(1, { 'Elk Guardian': 1 })], barrier: 10, maxBarrier: 10 }, { initiative: 5 });
		resetCombatFlags(red);
		red.initiative = 1; // the initiative die hit in this combat
		takeDamage(red, 5, { state, seat: 'Red', opponent: 'Blue', opponentInitiative: 5 }, []);
		expect(red.barrier).toBe(7);
	});
});

describe('Raged Berserker — "Before you roll in combat, you may discard attack dice. For each dice that you discard, deal 1 more damage."', () => {
	it('monster combat: 2 chosen dice are discarded before the roll and deal 2 more damage, once', () => {
		const player = makePlayer({
			spirits: [spirit(1, { 'Raged Berserker': 1 })],
			attackDice: [
				{ instanceId: 'a', tier: 'basic' },
				{ instanceId: 'b', tier: 'basic' }
			],
			sentinelDiscardIds: ['a', 'b'],
			monsterHand: [monster(0, 10)]
		});
		const state = makeState(player);
		const result = fightMonster(state, 'Red', undefined, 0)!;
		expect(result.playerDamage).toBe(2); // no dice left to roll: 0 + 2 × 1
		expect(player.attackDice).toHaveLength(0);
		expect(result.log.some((l) => l.includes('Raged Berserker: discarded 2 attack dice'))).toBe(true);
		// The bonus is for that combat only.
		expect(fightMonster(state, 'Red', undefined, 0)!.playerDamage).toBe(0);
	});

	it('with no chosen dice, a Sentinel adds nothing (the even-value rule is gone)', () => {
		const player = makePlayer({ spirits: [spirit(1, { 'Raged Berserker': 1 })], monsterHand: [monster(0, 10)] });
		expect(fightMonster(makeState(player), 'Red', undefined, 0)!.playerDamage).toBe(0);
	});

	it('PvP: the chosen dice are discarded before the locked roll and add 1 damage each', () => {
		const { state, red } = pvp(
			{
				spirits: [spirit(1, { 'Raged Berserker': 1 })],
				attackDice: [{ instanceId: 'r1', tier: 'basic' }],
				sentinelDiscardIds: ['r1']
			},
			{ spirits: [] }
		);
		const combat = resolveEncounterCombat(state, undefined, ['Blue'], ['Red']);
		expect(red.attackDice).toHaveLength(0);
		expect(combat.sides.find((s) => s.seat === 'Red')!.damageDealt).toBe(1);
	});
});

describe('Elk Guardian — "In combat, if you have at least 1 initiative, halve incoming damage (round up)."', () => {
	it('halves a monster hit when the initiative die hits, and not when it misses', () => {
		const seen = new Set<number>();
		for (let seed = 1; seed <= 60; seed += 1) {
			const player = makePlayer({
				barrier: 10,
				maxBarrier: 10,
				spirits: [spirit(1, { 'Elk Guardian': 1 })],
				monsterHand: [monster(5, 99)]
			});
			const result = fightMonster(makeState(player, {}, seed), 'Red', undefined, 0)!;
			const lost = (player.initiative ?? 0) >= 1 ? 3 : 5; // ceil(5 / 2) with initiative
			expect(result.barrierLost).toBe(lost);
			expect(player.barrier).toBe(10 - lost);
			seen.add(lost);
		}
		expect([...seen].sort()).toEqual([3, 5]);
	});

	it('without Elk Guardian the same monster hit lands in full', () => {
		const player = makePlayer({ barrier: 10, maxBarrier: 10, monsterHand: [monster(5, 99)] });
		expect(fightMonster(makeState(player), 'Red', undefined, 0)!.barrierLost).toBe(5);
	});
});

describe('Ocean Princess — "In the Awakening Phase, if you are not Evil and all your spirits are awakened, gain 1 Any basic Rune."', () => {
	// 2 December 2026: "question mark means rune of your choice. there should not be a physical any
	// rune piece" — the Princess offers a card (Fire, Forest, Mountain, Water) instead of a wild rune.
	const RUNE_IDS = { Fire: '480cd5f7-adea-481d-8ea9-aad776599d7b', Forest: '34b2a963-f8c6-4fc0-8272-ddc50b0036a8', Mountain: '356f3ad2-4cac-4b69-a3cc-7559f8891d8e', Water: '5eba8681-16b8-4563-b017-22c80a84b35b' };
	it('offers 1 rune of your choice (and no VP, no wild rune) when Good and every spirit is awake', () => {
		const { player, state } = fire({ 'Ocean Princess': 1 }, 'awakeningPhase');
		expect(player.victoryPoints).toBe(0);
		expect(player.mats).toHaveLength(0);
		expect(player.pendingDecisions).toHaveLength(1);
		const card = player.pendingDecisions[0];
		expect(card).toMatchObject({ kind: 'runeOfChoice', sourceLabel: 'Ocean Princess', expiresAt: 'benefits', expiryOptionId: RUNE_IDS.Fire });
		expect(card.options.map((o) => [o.id, o.label])).toEqual(Object.entries(RUNE_IDS).map(([name, id]) => [id, `${name} Rune`]));
		// Answered: the chosen rune goes on the board.
		const ctx = buildEffectContext({ state, seat: 'Red' as SeatColor, player, trigger: 'awakeningPhase', log: [], traitCount: 0 });
		DECISION_RESOLVERS.runeOfChoice(ctx, RUNE_IDS.Water);
		expect(player.mats).toEqual([
			expect.objectContaining({ id: RUNE_IDS.Water, name: 'Water Rune', type: 'rune', hasRune: true })
		]);
		expect(player.mats.some((m) => m.id === WILDCARD_MAT_IDS.anyRune)).toBe(false);
	});
	it('an open card is not offered twice', () => {
		const { player, state } = fire({ 'Ocean Princess': 1 }, 'awakeningPhase');
		applyTrigger(state, 'Red', 'awakeningPhase', []);
		expect(player.pendingDecisions.filter((d) => d.kind === 'runeOfChoice')).toHaveLength(1);
	});
	it('unanswered, the card gives its first rune (Fire) at the next Benefits step', () => {
		const { player, state } = fire({ 'Ocean Princess': 1 }, 'awakeningPhase');
		Object.assign(state, { status: 'active', phase: 'location', round: 1, combats: [] });
		enterBenefits(state);
		expect(player.mats.filter((m) => m.hasRune).map((m) => m.name)).toEqual(['Fire Rune']);
		// …and this round's Awakening Phase offers a fresh card (the Princess is still Good and awake).
		expect(player.pendingDecisions.filter((d) => d.kind === 'runeOfChoice')).toHaveLength(1);
	});
	it('gains nothing while Evil, or with a face-down spirit', () => {
		const evil = fire({ 'Ocean Princess': 1 }, 'awakeningPhase', { player: { statusLevel: 3 } }).player;
		expect([evil.mats.length, evil.pendingDecisions.length]).toEqual([0, 0]);
		const faceDown = fire({ 'Ocean Princess': 1 }, 'awakeningPhase', {
			player: { spirits: [spirit(1, { 'Ocean Princess': 1 }), spirit(2, {}, { faceDown: true })] }
		});
		expect([faceDown.player.mats.length, faceDown.player.pendingDecisions.length]).toEqual([0, 0]);
	});
});

describe('Feral Beast — "When a monster or an Evil player attacks you, gain 1 initiative."', () => {
	it('the Good Feral side gains 1 initiative against an Evil attacker and deals no extra damage', () => {
		const { state } = pvp({ spirits: [spirit(1, { 'Feral Beast': 1 })] }, { spirits: [spirit(1, { 'Moon Mercenary': 1 })] });
		const combat = resolveEncounterCombat(state, undefined, ['Blue'], ['Red']);
		const red = combat.sides.find((s) => s.seat === 'Red')!;
		expect([1, 2]).toContain(red.initiative); // Feral's 1, and 1 more when the die hits
		expect(red.damageDealt).toBe(0); // no dice and no bonus
	});
	it('a monster fight: 1 initiative more than the dice give, no extra damage', () => {
		const { player } = fire({ 'Feral Beast': 1 }, 'inCombat');
		expect(player.combatInitiativeBonus).toBe(1);
		expect(player.alwaysAttackFirst).toBeFalsy();
		expect(player.combatDamageBonus).toBe(0);
		const fighter = makePlayer({ barrier: 10, maxBarrier: 10, spirits: [spirit(1, { 'Feral Beast': 1 })], monsterHand: [monster(2, 3)] });
		const result = fightMonster(makeState(fighter, {}, 2), 'Red', undefined, 0)!;
		expect(fighter.initiative).toBe(1); // seed 2: the Pure die misses (a 9)
		expect(result.log).toContain('You and Test Monster have the same initiative (1 against 1) — you attack at the same time.');
		expect(result.playerDamage).toBe(0);
		expect(fighter.barrier).toBe(8); // the monster still hits
	});
	it('a face-down Feral: no initiative from it and no bonus against a monster', () => {
		const fighter = makePlayer({
			barrier: 10,
			maxBarrier: 10,
			spirits: [spirit(1, { 'Feral Beast': 1 }, { faceDown: true })],
			monsterHand: [monster(2, 3)]
		});
		const result = fightMonster(makeState(fighter), 'Red', undefined, 0)!;
		expect(fighter.combatInitiativeBonus ?? 0).toBe(0);
		expect(result.playerDamage).toBe(0);
		expect(fighter.barrier).toBe(8);
	});
	it('with Bastion: having the initiative does not change the halving of a monster hit', () => {
		const fighter = makePlayer({
			barrier: 10,
			maxBarrier: 10,
			spirits: [spirit(1, { 'Feral Beast': 1 }), spirit(2, { 'Elk Guardian': 1 })],
			monsterHand: [monster(6, 30)]
		});
		const result = fightMonster(makeState(fighter), 'Red', undefined, 0)!;
		expect(result.playerDamage).toBe(0);
		expect(fighter.barrier).toBe(7); // 6 halved to 3
	});
	it('a Good opponent in PvP: nothing', () => {
		const { state, red } = pvp({ spirits: [spirit(1, { 'Feral Beast': 1 })] }, { statusLevel: 0, statusToken: 'Pure' });
		resetCombatFlags(red);
		applyTrigger(state, 'Red', 'inCombat', [], { opponent: 'Blue' });
		expect(red.combatInitiativeBonus ?? 0).toBe(0);
		expect(red.combatDamageBonus).toBe(0);
	});
});

describe('Traveling Trader — "In the Awakening Phase, you may discard 1 Rune to gain 2 Max Barrier or 3 Basic Attack Dice."', () => {
	const catalog: PlayCatalog = {
		guardians: [],
		classes: [],
		mats: [],
		dice: [],
		monsters: [],
		spirits: [
			{
				id: 'fire-cost',
				name: 'Fire Cost',
				cost: 7,
				classes: {},
				origins: {},
				awaken: {
					kind: 'rune_cost',
					mats: [{ runeId: FIRE_RUNE, name: 'Fire Rune', kind: 'rune', count: 2, wildcard: false }]
				}
			}
		]
	};
	const target = { slotIndex: 2, id: 'fire-cost', name: 'Fire Cost', cost: 7, classes: {}, origins: {}, isFaceDown: true };
	const check = (classes: Record<string, number>, second = rune(2, WATER_RUNE, 'Water Rune', WATER_ORIGIN)) => {
		const player = makePlayer({
			spirits: [spirit(1, classes), target],
			mats: [rune(1, FIRE_RUNE, 'Fire Rune', FIRE_ORIGIN), second]
		});
		const ctx = buildEffectContext({ state: makeState(player), seat: 'Red', player, trigger: 'awakening', log: [], traitCount: 0, catalog });
		return checkAwakenCondition(ctx, { spirit: target }).ok;
	};
	it('the old text is gone: a Water or Mountain Rune does not pay a Fire Rune cost, with or without Trader', () => {
		expect(check({ 'Traveling Trader': 1 })).toBe(false);
		expect(check({ Fighter: 1 })).toBe(false);
		const mountain = rune(2, MOUNTAIN_RUNE, 'Mountain Rune', MOUNTAIN_ORIGIN);
		expect(check({ 'Traveling Trader': 1 }, mountain)).toBe(false);
	});
	const holding = (...mats: MatSlotSnapshot[]) => fire({ 'Traveling Trader': 1 }, 'awakeningPhase', { player: { mats, maxBarrier: 4, barrier: 4 } });
	const trade = (state: PublicGameState, player: PrivatePlayerState, optionId: string) => {
		const log: string[] = [];
		const ctx = buildEffectContext({ state, seat: 'Red', player, trigger: 'awakeningPhase', log, traitCount: 0 });
		DECISION_RESOLVERS.traderExchange(ctx, optionId);
		return log;
	};
	it('the Awakening Phase makes one card: keep, or discard a held rune for either reward', () => {
		const { player } = holding(rune(1, FIRE_RUNE, 'Fire Rune', FIRE_ORIGIN), rune(2, FIRE_RUNE, 'Fire Rune', FIRE_ORIGIN), rune(3, WATER_RUNE, 'Water Rune', WATER_ORIGIN));
		expect(player.pendingDecisions).toHaveLength(1);
		const card = player.pendingDecisions[0];
		expect(card.kind).toBe('traderExchange');
		expect(card.options).toEqual([
			{ id: 'keep', label: 'Keep my runes' },
			{ id: 'barrier|Fire Rune', label: 'Discard 1 Fire Rune: gain 2 Max Barrier' },
			{ id: 'dice|Fire Rune', label: 'Discard 1 Fire Rune: gain 3 Basic Attack Dice' },
			{ id: 'barrier|Water Rune', label: 'Discard 1 Water Rune: gain 2 Max Barrier' },
			{ id: 'dice|Water Rune', label: 'Discard 1 Water Rune: gain 3 Basic Attack Dice' }
		]);
	});
	it('1 rune for 2 Max Barrier', () => {
		const { player, state } = holding(rune(1, FIRE_RUNE, 'Fire Rune', FIRE_ORIGIN), rune(2, WATER_RUNE, 'Water Rune', WATER_ORIGIN));
		const log = trade(state, player, 'barrier|Water Rune');
		expect(player.maxBarrier).toBe(6);
		expect(player.mats.filter((m) => m.hasRune).map((m) => m.name)).toEqual(['Fire Rune']);
		expect(player.attackDice).toHaveLength(0);
		expect(log[0]).toBe('Traveling Trader: discarded 1 Water Rune.');
	});
	it('1 rune for 3 Basic Attack Dice', () => {
		const { player, state } = holding(rune(1, FIRE_RUNE, 'Fire Rune', FIRE_ORIGIN));
		trade(state, player, 'dice|Fire Rune');
		expect(player.attackDice.map((d) => d.tier)).toEqual(['basic', 'basic', 'basic']);
		expect(player.maxBarrier).toBe(4);
		expect(player.mats.filter((m) => m.hasRune)).toHaveLength(0);
	});
	it('"keep" discards nothing; one rune is discarded, not every rune of that name', () => {
		const { player, state } = holding(rune(1, FIRE_RUNE, 'Fire Rune', FIRE_ORIGIN), rune(2, FIRE_RUNE, 'Fire Rune', FIRE_ORIGIN));
		trade(state, player, 'keep');
		expect(player.mats.filter((m) => m.hasRune)).toHaveLength(2);
		trade(state, player, 'barrier|Fire Rune');
		expect(player.mats.filter((m) => m.hasRune)).toHaveLength(1);
	});
	it('no card without a rune (a relic is not a rune), with a face-down Trader, or twice in a round', () => {
		expect(holding().player.pendingDecisions).toEqual([]);
		expect(holding(relicTool(1, 'relic-x', 'Some Relic')).player.pendingDecisions).toEqual([]);
		const down = makePlayer({ spirits: [spirit(1, { 'Traveling Trader': 1 }, { faceDown: true })], mats: [rune(1, FIRE_RUNE, 'Fire Rune', FIRE_ORIGIN)] });
		applyTrigger(makeState(down), 'Red', 'awakeningPhase', []);
		expect(down.pendingDecisions).toEqual([]);
		const { player, state } = holding(rune(1, FIRE_RUNE, 'Fire Rune', FIRE_ORIGIN));
		applyTrigger(state, 'Red', 'awakeningPhase', []);
		expect(player.pendingDecisions).toHaveLength(1);
	});
	it('a relic tool (a named relic) does not pay a rune cost', () => {
		expect(check({ 'Traveling Trader': 1 }, relicTool(2, 'relic-x', 'Some Relic'))).toBe(false);
	});
	it('trades: any held basic rune pays a rune-of-an-origin cost; an exact rune is spent first', () => {
		const waterCost: CostRequirement[] = [
			{ match: 'origin', originId: WATER_ORIGIN, originName: 'Water Region', label: 'Water Rune' }
		];
		const mats = [rune(1, FIRE_RUNE, 'Fire Rune', FIRE_ORIGIN), rune(2, WATER_RUNE, 'Water Rune', WATER_ORIGIN)];
		expect(matchRewardCost(waterCost, [mats[0]]).ok).toBe(false);
		expect(matchRewardCost(waterCost, [mats[0]], [], { runesWild: true }).ok).toBe(true);
		expect(matchRewardCost(waterCost, mats, [], { runesWild: true }).consumedArrayIndexes).toEqual([1]);
		expect(autoPickCostSlots(waterCost, mats, { runesWild: true })).toEqual([1]);
		const relicOnly = [relicTool(1, 'relic-x', 'Some Relic')];
		expect(matchRewardCost(waterCost, relicOnly, [], { runesWild: true }).ok).toBe(false);
	});
});

describe('Old Master — "On Cultivate, gain 2 Max Barrier or restore 2 Barrier."', () => {
	it('gains 2 max barrier on Cultivate at full Barrier (restoring would give nothing, so no choice)', () => {
		const player = makePlayer({ maxBarrier: 4, barrier: 4, spirits: [spirit(1, { 'Old Master': 1 })] });
		applyCultivate(makeState(player), 'Red', []);
		expect(player.maxBarrier).toBe(6);
	});
});

describe('Jungle Girl — "Once a round, when you defeat a monster, you have 1 extra battle action."', () => {
	// Titan: 6 damage with no dice, so a monster with 5 Barrier is defeated and one with 50 is not.
	const hunter = (patch: Partial<PrivatePlayerState> = {}) =>
		makePlayer({ barrier: 10, maxBarrier: 10, spirits: [spirit(1, { 'Jungle Girl': 1 }), spirit(2, { 'Fire Queen': 1 })], monsterHand: [monster(0, 5)], ...patch });

	it('defeats a monster: 1 extra battle action', () => {
		const player = hunter();
		const result = fightMonster(makeState(player), 'Red', undefined, 0)!;
		expect(result.killed).toBe(true);
		expect(player.extraActions.combat).toBe(1);
		expect(result.log).toContain('Jungle Girl: defeated a monster — 1 extra battle action this round.');
	});
	it('once a round: a second monster defeated in the round gives no more', () => {
		const player = hunter();
		const state = makeState(player);
		fightMonster(state, 'Red', undefined, 0);
		player.monsterHand = [monster(0, 5)];
		const second = fightMonster(state, 'Red', undefined, 0)!;
		expect(second.killed).toBe(true);
		expect(player.extraActions.combat).toBe(1);
		expect(second.log.some((l) => l.startsWith('Jungle Girl:'))).toBe(false);
	});
	it('the monster is not defeated, or the Wildling is face-down: no extra action', () => {
		const alive = hunter({ monsterHand: [monster(0, 50)] });
		expect(fightMonster(makeState(alive), 'Red', undefined, 0)!.killed).toBe(false);
		expect(alive.extraActions.combat ?? 0).toBe(0);
		expect(alive.wildlingActionUsed ?? false).toBe(false);
		const down = hunter({ spirits: [spirit(1, { 'Jungle Girl': 1 }, { faceDown: true }), spirit(2, { 'Fire Queen': 1 })] });
		expect(fightMonster(makeState(down), 'Red', undefined, 0)!.killed).toBe(true);
		expect(down.extraActions.combat ?? 0).toBe(0);
	});
	it('the old rule is gone: a gain of attack dice adds no Exalted die', () => {
		const player = makePlayer({ spirits: [spirit(1, { 'Jungle Girl': 1 }), spirit(2, { Fighter: 3 })] });
		applyTrigger(makeState(player), 'Red', 'onRest', []);
		// Fighter ×3 → 2 basic.
		expect(player.attackDice.map((d) => d.tier)).toEqual(['basic', 'basic']);
	});
});

describe('Fox Wanderer — "When you enter a location where you were not last round, gain 2 Basic Attack Dice."', () => {
	it('gains 2 basic dice at a new location', () => {
		const { player } = fire({ 'Fox Wanderer': 1 }, 'onNavigate', {
			player: { navigationDestination: 'Water Region', previousDestination: 'Fire Region' }
		});
		expect(player.attackDice.map((d) => d.tier)).toEqual(['basic', 'basic']);
	});
	it('gains nothing at the same location as last round', () => {
		const { player } = fire({ 'Fox Wanderer': 1 }, 'onNavigate', {
			player: { navigationDestination: 'Water Region', previousDestination: 'Water Region' }
		});
		expect(player.attackDice).toHaveLength(0);
	});
});


describe('Fire Assassin (Fire Assassin) — "Deal 5 more damage. After a combat in which you defeat an enemy, discard this spirit."', () => {
	it('PvP: 5 more damage, with or without more initiative', () => {
		for (const seed of [1, 2]) {
			const { state } = pvp({ spirits: [spirit(1, { 'Fire Assassin': 1 })] }, {}, seed);
			const combat = resolveEncounterCombat(state, undefined, ['Blue'], ['Red']);
			expect(combat.sides.find((s) => s.seat === 'Red')!.damageDealt).toBe(5);
			expect(combat.log).toContain('Fire Assassin: 5 more damage.');
		}
	});
	it('against a monster: 5 more damage, also when the monster attacks first', () => {
		const player = makePlayer({ barrier: 10, maxBarrier: 10, spirits: [spirit(1, { 'Fire Assassin': 1 })], monsterHand: [monster(1, 10)] });
		const result = fightMonster(makeState(player), 'Red', undefined, 0)!;
		expect(result.playerDamage).toBe(5);
	});
	it('face-down: nothing', () => {
		const player = makePlayer({ barrier: 10, maxBarrier: 10, spirits: [spirit(1, { 'Fire Assassin': 1 }, { faceDown: true })], monsterHand: [monster(1, 10)] });
		expect(fightMonster(makeState(player), 'Red', undefined, 0)!.playerDamage).toBe(0);
	});
	// The discard after a combat in which its owner defeats the enemy is done by the reducer:
	// see runtime.test.ts ("Fire Assassin").
});

describe('Fire Salamander — "In combat, roll again each attack dice that shows 0, once."', () => {
	it('rolls more total damage than the same seed without the reroll (zeros are re-rolled)', () => {
		const dice = Array.from({ length: 10 }, (_, i) => ({ instanceId: `d${i}`, tier: 'basic' as const }));
		const totals = (reroll: boolean) => {
			let sum = 0;
			for (let seed = 1; seed <= 20; seed += 1) {
				const player = makePlayer({ attackDice: dice, rerollZeroDice: reroll });
				sum += rollAttack(makeState(player, {}, seed), player);
			}
			return sum;
		};
		expect(totals(true)).toBeGreaterThan(totals(false));
	});
	it('arms the reroll flag in combat', () => {
		expect(fire({ 'Fire Salamander': 1 }, 'inCombat').player.rerollZeroDice).toBe(true);
	});
});

describe('Fire Fox — "In a round when another player is at your location, deal 4 more damage in combat."', () => {
	it('+4 damage (and no initiative) when another player shares the location', () => {
		const other = makePlayer({ playerColor: 'Blue', navigationDestination: 'Fire Region' });
		const { player } = fire({ 'Fire Fox': 1 }, 'inCombat', {
			player: { navigationDestination: 'Fire Region' },
			extra: { Blue: other }
		});
		expect(player.combatDamageBonus).toBe(4);
		expect(player.initiative).toBe(0);
	});
	it('nothing when alone', () => {
		expect(fire({ 'Fire Fox': 1 }, 'inCombat', { player: { navigationDestination: 'Fire Region' } }).player.combatDamageBonus).toBe(0);
	});
});

describe('Sun Chorus — "When you awaken a spirit (this one included), restore all your Barrier and gain 2 Max Barrier."', () => {
	it('restores all Barrier and adds 2 max barrier on an awakening', () => {
		const { player } = fire({ 'Sun Chorus': 1 }, 'awakening', {
			command: { slotIndex: 1 },
			player: { barrier: 1, maxBarrier: 6, brokenBarrier: 5 }
		});
		expect(player.maxBarrier).toBe(8);
		expect(player.barrier).toBe(8); // restored to 6, + 2 intact new capacity
	});
});

describe('Relic Envoy — its old +3 initiative is gone (not in the text)', () => {
	it('starts combat with 0 initiative', () => {
		const player = makePlayer({ spirits: [spirit(1, { 'Relic Envoy': 1 })] });
		resetCombatFlags(player);
		expect(player.initiative).toBe(0);
	});
});

describe('Gained relics stay relics — a Firecracker / Flower / Diamond / Teapot gain is a relic tool', () => {
	it('a gained Firecracker is held as a relic tool, not converted to a Fire Rune', () => {
		const player = makePlayer();
		addGainedRune(player, {
			runeId: FIRECRACKER_ID,
			name: 'Firecracker Relic',
			originId: null,
			classId: null,
			special: true,
			type: 'relic'
		});
		expect(player.mats).toHaveLength(1);
		expect(player.mats[0]).toMatchObject({ id: FIRECRACKER_ID, type: 'relic', relicTool: true, hasRune: true });
		expect(player.relics).toBe(1);
	});
});

describe('Relic tools — "You may <effect>, then discard this." (no VP side)', () => {
	// Current data (relics.json without a VP clause): the catalog carries relicToolVp 0.
	const NO_VP = { guardians: [], spirits: [], mats: [], classes: [], dice: [], relicToolVp: 0 } as PlayCatalog;
	const resolve = (player: PrivatePlayerState, state: PublicGameState, optionId: string, catalog: PlayCatalog = NO_VP) => {
		const card = player.pendingDecisions.find((d) => d.kind === 'relicTool')!;
		const ctx = buildEffectContext({ state, seat: 'Red', player, trigger: 'awakeningPhase', log: [], traitCount: 0, catalog });
		DECISION_RESOLVERS.relicTool(ctx, optionId);
	};

	it('the Teapot cannot awaken a "Have 7 <Origin> Spirits" spirit without that board', () => {
		const capstone = { id: 'cap', name: 'Forest Queen', cost: 9, classes: {}, origins: { 'Forest Region': 1 }, awaken: { kind: 'text', text: 'Have 7 Forest Spirits.' } };
		const plain = { id: 'plain', name: 'Shorekeeper', cost: 7, classes: {}, origins: { 'Water Region': 1 }, awaken: { kind: 'text', text: 'Cultivate.' } };
		const catalog = { ...NO_VP, spirits: [capstone, plain] } as unknown as PlayCatalog;
		const board = (forest: number) => [
			{ slotIndex: 1, id: 'cap', name: 'Forest Queen', cost: 9, classes: {}, origins: { 'Forest Region': 1 }, isFaceDown: true },
			{ slotIndex: 2, id: 'plain', name: 'Shorekeeper', cost: 7, classes: {}, origins: { 'Water Region': 1 }, isFaceDown: true },
			...Array.from({ length: forest }, (_, i) => ({ slotIndex: 3 + i, id: `f${i}`, name: `Forest ${i}`, cost: 3, classes: {}, origins: { 'Forest Region': 1 }, isFaceDown: false }))
		];
		const offered = (forest: number) => {
			const player = makePlayer({ mats: [relicTool(1, CLEANSING_TEAPOT_ID, 'Cleansing Teapot')], relics: 1, spirits: board(forest) as never });
			offerHeldRelicTools(makeState(player), player, [], catalog);
			const card = player.pendingDecisions.find((d) => d.kind === 'relicTool')!;
			return { ids: card.options.filter((o) => o.id.startsWith('awaken:')).map((o) => o.id.split(':').pop()), prompt: card.prompt };
		};
		expect(offered(4).ids).toEqual(['2']); // 5 Forest spirits with the capstone: not enough
		expect(offered(5).ids).toEqual(['2']); // 6
		expect(offered(6).ids).toEqual(['1', '2']); // 7 with the capstone itself
		expect(offered(4).prompt).toContain('awakened origin spirits');
	});

	it('each held relic tool is offered once (keep / effect; no VP option)', () => {
		const player = makePlayer({ mats: [relicTool(1, FLOWER_ID, 'Flower')], relics: 1 });
		const state = makeState(player);
		offerHeldRelicTools(state, player, [], NO_VP);
		offerHeldRelicTools(state, player, [], NO_VP); // a new round replaces the old card
		const cards = player.pendingDecisions.filter((d) => d.kind === 'relicTool');
		expect(cards).toHaveLength(1);
		// The card header names the relic (it is not a class ability).
		expect(cards[0].sourceLabel).toBe('Relic: Flower');
		expect(cards[0].options.map((o) => o.id)).toEqual([
			`keep:1:${FLOWER_ID}`,
			`effect:1:${FLOWER_ID}`
		]);
	});

	it('a vp answer gives no VP and keeps the relic', () => {
		const player = makePlayer({ mats: [relicTool(1, DIAMOND_ID, 'Diamond')], relics: 1 });
		const state = makeState(player);
		offerHeldRelicTools(state, player, [], NO_VP);
		resolve(player, state, `vp:1:${DIAMOND_ID}`);
		expect(player.victoryPoints).toBe(0);
		expect(player.mats[0].hasRune).toBe(true);
		expect(player.relics).toBe(1);
	});

	it('keep leaves the relic held', () => {
		const player = makePlayer({ mats: [relicTool(1, DIAMOND_ID, 'Diamond')], relics: 1 });
		const state = makeState(player);
		offerHeldRelicTools(state, player, [], NO_VP);
		resolve(player, state, `keep:1:${DIAMOND_ID}`);
		expect(player.mats[0].hasRune).toBe(true);
	});

	it('a stale card (the relic slot now holds something else) does nothing', () => {
		const player = makePlayer({ mats: [relicTool(1, DIAMOND_ID, 'Diamond')], relics: 1 });
		const state = makeState(player);
		offerHeldRelicTools(state, player, [], NO_VP);
		player.mats[0] = relicTool(1, FLOWER_ID, 'Flower');
		resolve(player, state, `vp:1:${DIAMOND_ID}`);
		expect(player.victoryPoints).toBe(0);
		expect(player.mats[0].hasRune).toBe(true);
	});

	it('Flower restores Barrier to full', () => {
		const player = makePlayer({ barrier: 1, maxBarrier: 7, brokenBarrier: 6, mats: [relicTool(1, FLOWER_ID, 'Flower')], relics: 1 });
		const state = makeState(player);
		offerHeldRelicTools(state, player, [], NO_VP);
		resolve(player, state, `effect:1:${FLOWER_ID}`);
		expect(player.barrier).toBe(7);
		expect(player.brokenBarrier).toBe(0);
		expect(player.mats[0].hasRune).toBe(false);
	});

	it('Diamond gives 1 Spirit Augment of your choice', () => {
		const player = makePlayer({ mats: [relicTool(1, DIAMOND_ID, 'Diamond')], relics: 1 });
		const state = makeState(player);
		offerHeldRelicTools(state, player, [], NO_VP);
		resolve(player, state, `effect:1:${DIAMOND_ID}`);
		expect(player.unplacedAugments).toHaveLength(1);
	});

	it('Firecracker: in your next combat you gain the initiative if you do not have it (one use)', () => {
		const player = makePlayer({ mats: [relicTool(1, FIRECRACKER_ID, 'Firecracker')], relics: 1, monsterHand: [monster(5, 10), monster(5, 10)] });
		const state = makeState(player);
		offerHeldRelicTools(state, player, [], NO_VP);
		resolve(player, state, `effect:1:${FIRECRACKER_ID}`);
		expect(player.strikeFirstCharges).toBe(1);
		// The view shows the armed initiative at once, and a flag reset keeps it while armed.
		expect(player.alwaysAttackFirst).toBe(true);
		resetCombatFlags(player);
		expect(player.alwaysAttackFirst).toBe(true);
		const first = fightMonster(state, 'Red', undefined, 0)!;
		expect(first.log).toContain('Firecracker: at least 1 initiative in this combat.');
		expect(player.initiative).toBe(1);
		expect(first.log).toContain('You and Test Monster have the same initiative (1 against 1) — you attack at the same time.');
		expect(player.strikeFirstCharges).toBe(0);
		expect(player.alwaysAttackFirst).toBe(true); // what that combat did
		const second = fightMonster(state, 'Red', undefined, 0)!;
		expect(second.log.some((l) => l.includes('Firecracker'))).toBe(false);
		expect(player.alwaysAttackFirst).toBe(false); // spent: the next combat has no such ability
	});

	it('Cleansing Teapot awakens a chosen face-down spirit (cost ignored) and fires awakening effects', () => {
		const player = makePlayer({
			barrier: 1,
			maxBarrier: 6,
			mats: [relicTool(1, CLEANSING_TEAPOT_ID, 'Cleansing Teapot')],
			relics: 1,
			spirits: [spirit(1, { 'Sun Chorus': 1 }), spirit(2, { 'Tide Huntress': 1 }, { faceDown: true, name: 'Tide Huntress' })]
		});
		const state = makeState(player);
		offerHeldRelicTools(state, player, [], NO_VP);
		resolve(player, state, `awaken:1:${CLEANSING_TEAPOT_ID}:2`);
		expect(player.spirits[1].isFaceDown).toBe(false);
		expect(player.attackDice.filter((d) => d.tier === 'arcane')).toHaveLength(2); // Huntress on awaken
		expect(player.maxBarrier).toBe(8); // Chorus: restore all Barrier, then 2 Max Barrier (intact)
		expect(player.barrier).toBe(8);
		expect(player.mats[0].hasRune).toBe(false);
	});

	it('the legacy relic → rune save migration leaves relic tools alone', () => {
		const player = makePlayer({
			mats: [
				relicTool(1, FIRECRACKER_ID, 'Firecracker'),
				{ slotIndex: 2, hasRune: true, id: FIRECRACKER_ID, name: 'Firecracker', type: 'relic' }
			]
		});
		const state = makeState(player);
		upgradeRelicRuneSlots(state);
		expect(player.mats[0]).toMatchObject({ type: 'relic', id: FIRECRACKER_ID });
		expect(player.mats[1]).toMatchObject({ type: 'rune', id: FIRE_RUNE }); // legacy slot converts
	});

	it('the Benefits step offers held relic tools', async () => {
		const { enterBenefits } = await import('../phases');
		const player = makePlayer({ mats: [relicTool(1, FLOWER_ID, 'Flower')], relics: 1 });
		const state = makeState(player);
		state.status = 'active';
		enterBenefits(state);
		expect(player.pendingDecisions.some((d) => d.kind === 'relicTool')).toBe(true);
	});
	it('a catalog without relicToolVp (saved before 2026-11-13) keeps the old 2 VP side, so old records replay', () => {
		const player = makePlayer({ mats: [relicTool(1, DIAMOND_ID, 'Diamond')], relics: 1 });
		const state = makeState(player);
		offerHeldRelicTools(state, player, []);
		const card = player.pendingDecisions.find((d) => d.kind === 'relicTool')!;
		expect(card.options.map((o) => o.id)).toContain(`vp:1:${DIAMOND_ID}`);
		expect(card.prompt).toBe('Diamond: You may gain 2 VP or gain 1 Spirit Augment of your choice, then discard this.');
		const legacy = { guardians: [], spirits: [], mats: [], classes: [], dice: [] } as PlayCatalog;
		resolve(player, state, `vp:1:${DIAMOND_ID}`, legacy);
		expect(player.victoryPoints).toBe(2);
		expect(player.mats[0].hasRune).toBe(false);
	});
});

describe('A spirit with no awaken requirement (fallback; no catalog spirit uses it since 2026-11-11)', () => {
	it('a cost-7 spirit with no awaken condition (null in the data) awakens for free', () => {
		const target = { slotIndex: 1, id: 'free', name: 'Free Spirit', cost: 7, classes: { 'Ocean Princess': 1 }, origins: {}, isFaceDown: true };
		const player = makePlayer({ spirits: [target] });
		const catalog: PlayCatalog = {
			guardians: [],
			classes: [],
			mats: [],
			dice: [],
			monsters: [],
			spirits: [{ id: 'free', name: 'Free Spirit', cost: 7, classes: { 'Ocean Princess': 1 }, origins: {}, awaken: undefined }]
		};
		const ctx = buildEffectContext({ state: makeState(player), seat: 'Red' as SeatColor, player, trigger: 'awakening', log: [], traitCount: 0, catalog });
		expect(checkAwakenCondition(ctx, { spirit: target }).ok).toBe(true);
	});
});
