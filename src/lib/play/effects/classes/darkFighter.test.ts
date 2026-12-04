import { describe, expect, it } from 'vitest';
import { fire, makePlayer, makeState, spirit } from './testHelpers';
import { applyTrigger } from '../apply';
import { fightMonster, resetCombatFlags, resolveEncounterCombat } from '../../combat';
import { ASSASSIN_POWER_DAMAGE } from './darkFighter';
import type { MonsterState, PrivatePlayerState } from '../../types';

/** Assassin (Moon Mercenary) — "When you use a Power, gain 5 damage this turn. When you defeat a side,
 *  gain 1 random Power." (text since 2026-12-03; the rule is unchanged.) A side is defeated: a monster
 *  defeated, or a player corrupted. (Michael, 2026-11-29.) */

function inCombat(me: Partial<PrivatePlayerState>) {
	const red = makePlayer({ spirits: [spirit(1, { 'Moon Mercenary': 1 })], ...me });
	const blue = makePlayer({ playerColor: 'Blue' });
	const state = makeState(red, { Blue: blue });
	resetCombatFlags(red);
	const log: string[] = [];
	applyTrigger(state, 'Red', 'inCombat', log, { opponent: 'Blue' });
	return { red, log };
}

const monster = (hp: number): MonsterState =>
	({ id: 'm', name: 'Test Monster', hp, maxHp: hp, damage: 0, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 }) as unknown as MonsterState;

describe('Moon Mercenary', () => {
	it('with a Power used this round: 5 more damage, against a player and against a monster', () => {
		const { red, log } = inCombat({ navigationPower: 'forest-bounty' });
		expect(ASSASSIN_POWER_DAMAGE).toBe(5);
		expect(red.combatDamageBonus).toBe(5);
		expect(log).toContain('Moon Mercenary: you used a Power this round — 5 more damage.');
		expect(fire({ 'Moon Mercenary': 1 }, 'inCombat', { player: { navigationPower: 'forest-bounty' } }).player.combatDamageBonus).toBe(5);
	});

	it('no Power used this round, or face-down: nothing', () => {
		expect(inCombat({}).red.combatDamageBonus).toBe(0);
		const down = inCombat({ navigationPower: 'forest-bounty', spirits: [spirit(1, { 'Moon Mercenary': 1 }, { faceDown: true })] });
		expect(down.red.combatDamageBonus).toBe(0);
	});

	it('the old rules are gone: no damage for more attack dice, no initiative, no roll-twice', () => {
		const red = makePlayer({ spirits: [spirit(1, { 'Moon Mercenary': 1 })] });
		const blue = makePlayer({ playerColor: 'Blue', attackDice: [{ instanceId: 'b1', tier: 'basic' }, { instanceId: 'b2', tier: 'basic' }] });
		resetCombatFlags(red);
		applyTrigger(makeState(red, { Blue: blue }), 'Red', 'inCombat', [], { opponent: 'Blue' });
		expect(red.combatDamageBonus).toBe(0);
		expect(red.initiative).toBe(0);
		expect(red.attackRollAdvantage).toBe(false);
	});

	it('defeats a monster: gains 1 random Power', () => {
		const red = makePlayer({ spirits: [spirit(1, { 'Moon Mercenary': 1 })], navigationPower: 'forest-bounty', barrier: 10, maxBarrier: 10, monsterHand: [monster(5)] });
		const result = fightMonster(makeState(red), 'Red', undefined, 0)!;
		expect(result.killed).toBe(true);
		expect(red.powerInventory?.length).toBe(1);
		expect(result.log.some((l) => l.startsWith('Moon Mercenary: defeated a monster — gained 1 random Power: '))).toBe(true);
	});

	it('does not defeat the monster: no Power', () => {
		const red = makePlayer({ spirits: [spirit(1, { 'Moon Mercenary': 1 })], barrier: 10, maxBarrier: 10, monsterHand: [monster(50)] });
		const result = fightMonster(makeState(red), 'Red', undefined, 0)!;
		expect(result.killed).toBe(false);
		expect(red.powerInventory ?? []).toEqual([]);
	});

	/** Fallen Red (the Assassin's owner, +5 with a Power) against Blue with `blueBarrier` Barrier. */
	function pvp(blueBarrier: number, red: Partial<PrivatePlayerState> = {}) {
		const r = makePlayer({
			statusLevel: 3,
			statusToken: 'Fallen',
			navigationDestination: 'Forest Region',
			barrier: 10,
			maxBarrier: 10,
			navigationPower: 'forest-bounty',
			spirits: [spirit(1, { 'Moon Mercenary': 1 })],
			...red
		});
		const b = makePlayer({ playerColor: 'Blue', navigationDestination: 'Forest Region', barrier: blueBarrier, maxBarrier: 10 });
		const state = makeState(r, { Blue: b });
		const combat = resolveEncounterCombat(state, undefined, ['Red'], ['Blue']);
		return { r, b, combat };
	}

	it('corrupts a player: gains 1 random Power', () => {
		const { r, b, combat } = pvp(5);
		expect(b.statusLevel).toBe(1); // corrupted: one step up
		expect(combat.sides.find((s) => s.seat === 'Blue')!.corrupted).toBe(true);
		expect(r.powerInventory?.length).toBe(1);
		expect(combat.log.some((l) => l.startsWith('Moon Mercenary: corrupted a player — gained 1 random Power: '))).toBe(true);
	});

	it('the player is not corrupted, or the Assassin is face-down: no Power', () => {
		const alive = pvp(10);
		expect(alive.b.barrier).toBe(5);
		expect(alive.r.powerInventory ?? []).toEqual([]);
		const down = pvp(1, { spirits: [spirit(1, { 'Moon Mercenary': 1 }, { faceDown: true }), spirit(2, { 'Fire Queen': 1 })] });
		expect(down.combat.sides.find((s) => s.seat === 'Blue')!.corrupted).toBe(true);
		expect(down.r.powerInventory ?? []).toEqual([]);
	});
});
