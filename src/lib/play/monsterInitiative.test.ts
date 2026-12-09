/**
 * A monster has 1 initiative and the side with more initiative attacks first (Michael, 2026-11-29:
 * "monsters have 1 initiative, a player with 2 initiative can attack first").
 */
import { describe, expect, it } from 'vitest';
import { fightMonster, MONSTER_INITIATIVE } from './combat';
import { makePlayer, makeState, spirit } from './effects/classes/testHelpers';
import type { DiceTier, MonsterState, PrivatePlayerState } from './types';

const SEEDS = Array.from({ length: 400 }, (_, i) => i + 1);
/** Pure (8 of 12): two dice both hit in 4/9 of the fights. A Fallen player (2 of 12) has two hits in only 1/36. */
const PURE: Partial<PrivatePlayerState> = { statusLevel: 0, statusToken: 'Pure' };

function fight(
	seed: number,
	classes: Record<string, number>,
	monster: Partial<MonsterState>,
	patch: Partial<PrivatePlayerState> = {},
	tiers: DiceTier[] = ['exalted', 'exalted', 'exalted', 'exalted']
) {
	const player = makePlayer({
		spirits: Object.entries(classes).map(([cls, n], i) => spirit(i, { [cls]: n })),
		attackDice: tiers.map((tier, i) => ({ instanceId: `d${i}`, tier })),
		barrier: 5,
		maxBarrier: 5,
		statusLevel: 3,
		statusToken: 'Fallen',
		...patch
	});
	player.monsterHand = [
		{ id: 'm', name: 'Test Monster', hp: 30, maxHp: 30, damage: 9, difficulty: 2, ...monster } as MonsterState
	];
	const state = makeState(player, {}, seed);
	const result = fightMonster(state, 'Red')!;
	return { player, result, log: result.log.join('\n') };
}

describe('monster initiative', () => {
	it('a monster has 1 initiative', () => {
		expect(MONSTER_INITIATIVE).toBe(1);
	});

	it('one die never gives more than 1: the player does not attack first', () => {
		for (const seed of SEEDS) {
			const { result } = fight(seed, {}, {});
			expect(result.initiative).toBeLessThanOrEqual(1);
			expect(result.attackedFirst).toBe(false);
		}
	});

	it('2 initiative: the player attacks first and a monster defeated by that attack deals no damage', () => {
		let first = 0;
		for (const seed of SEEDS) {
			// 4 Exalted dice deal at least 4; the monster has 4 Barrier left. Pure: both dice hit in 4/9 of the fights.
			const { player, result, log } = fight(seed, {}, { hp: 4 }, { extraInitiativeDice: 1, ...PURE });
			if (result.initiative < 2) {
				expect(result.attackedFirst).toBe(false);
				continue;
			}
			first += 1;
			expect(result.attackedFirst).toBe(true);
			expect(result.killed).toBe(true);
			expect(result.barrierLost).toBe(0);
			expect(result.corrupted).toBe(false);
			expect(player.barrier).toBe(5);
			expect(player.statusLevel).toBe(0);
			expect(log).toContain('you attack first');
			expect(log).toContain('is defeated before it attacks');
			expect(log).not.toContain('attacks for 9');
		}
		expect(first).toBeGreaterThan(50);
	});

	it('2 initiative, monster survives: the player has attacked before the hit that corrupts', () => {
		let first = 0;
		for (const seed of SEEDS) {
			const { result, log } = fight(seed, {}, { hp: 30 }, { extraInitiativeDice: 1, ...PURE });
			if (!result.attackedFirst) continue;
			first += 1;
			expect(result.playerDamage).toBeGreaterThanOrEqual(4);
			expect(result.killed).toBe(false);
			expect(result.corrupted).toBe(true); // 9 damage against 5 Barrier
			expect(result.fought?.hp).toBe(30 - result.playerDamage);
			expect(log.indexOf('You attack first')).toBeLessThan(log.indexOf('attacks for 9'));
		}
		expect(first).toBeGreaterThan(50);
	});

	it('1 initiative with two dice: at the same time, as before', () => {
		let same = 0;
		for (const seed of SEEDS) {
			const { result, log } = fight(seed, {}, { hp: 30 }, { extraInitiativeDice: 1 });
			if (result.initiative !== 1) continue;
			same += 1;
			expect(result.attackedFirst).toBe(false);
			expect(log).toContain('you attack at the same time');
			expect(result.corrupted).toBe(true);
			expect(result.playerDamage).toBeGreaterThanOrEqual(4);
		}
		expect(same).toBeGreaterThan(50);
	});

	it('no initiative: the monster attacks first and a corrupted player does not strike back', () => {
		let none = 0;
		for (const seed of SEEDS) {
			const { result, log } = fight(seed, {}, { hp: 30 });
			if (result.initiative !== 0) continue;
			none += 1;
			expect(log).toContain('has more initiative (1 against 0) — it attacks first');
			expect(result.playerDamage).toBe(0);
		}
		expect(none).toBeGreaterThan(50);
	});

	it('Prince deals 5 more with or without more initiative than the monster', () => {
		let first = 0;
		let other = 0;
		for (const seed of SEEDS) {
			const { result, log } = fight(seed, { 'Fire Assassin': 1 }, { hp: 30, damage: 1 }, { extraInitiativeDice: 1, ...PURE }, []);
			if (result.attackedFirst) first += 1;
			else other += 1;
			expect(result.playerDamage).toBe(5);
			expect(log).toContain('Fire Assassin: 5 more damage.');
		}
		expect(first).toBeGreaterThan(50);
		expect(other).toBeGreaterThan(50);
	});

	it('Mystic (2) with one die rolls nothing and has 1; with two dice it rolls and can attack first', () => {
		for (const seed of SEEDS.slice(0, 40)) {
			const { result, log } = fight(seed, { Mystic: 2 }, {});
			expect(result.initiative).toBe(1);
			expect(log).toContain('No initiative die is rolled');
		}
		const seen = new Set<number>();
		for (const seed of SEEDS) {
			const { result } = fight(seed, { Mystic: 2 }, {}, { extraInitiativeDice: 1 });
			expect(result.initiative).toBeGreaterThanOrEqual(1);
			seen.add(result.initiative);
		}
		expect([...seen].sort()).toEqual([1, 2]);
	});

	it('Feral gains 1 initiative: 1 with a missed die (same time), 2 with a die that hits (attacks first)', () => {
		const seen = new Set<number>();
		for (const seed of SEEDS) {
			const { result } = fight(seed, { 'Feral Beast': 1 }, {});
			seen.add(result.initiative);
			expect(result.attackedFirst).toBe(result.initiative === 2);
		}
		expect([...seen].sort()).toEqual([1, 2]);
	});

	it('an armed Firecracker makes 0 into 1, never into 2', () => {
		for (const seed of SEEDS) {
			const { result } = fight(seed, {}, {}, { strikeFirstCharges: 1 } as never);
			expect(result.initiative).toBe(1);
			expect(result.attackedFirst).toBe(false);
		}
	});
});
