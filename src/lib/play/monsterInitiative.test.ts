/**
 * A monster rolls its own initiative die: 1 initiative on 9 of 12 sides, else 0 (Michael, 2026-12-17: "add a
 * monster initiative dice ... a 9/12 chance of having the initiative"; before, every monster had 1). The side
 * with more initiative attacks first (Michael, 2026-11-29).
 */
import { describe, expect, it } from 'vitest';
import { fightMonster, MONSTER_INITIATIVE } from './combat';
import { MONSTER_INITIATIVE_HITS } from './rules';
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
	it('the monster die: 1 initiative on 9 of 12 sides, 0 on the others', () => {
		expect(MONSTER_INITIATIVE).toBe(1);
		expect(MONSTER_INITIATIVE_HITS).toBe(9);
		let withInitiative = 0;
		for (const seed of SEEDS) {
			const { result, log } = fight(seed, {}, {});
			expect([0, 1]).toContain(result.monsterInitiative);
			const roll = Number(/Test Monster rolls the monster initiative die: (\d+) /.exec(log)![1]);
			expect(result.monsterInitiative).toBe(roll <= 9 ? 1 : 0);
			withInitiative += result.monsterInitiative;
		}
		// 400 fights: about 300 with the initiative.
		expect(Math.abs(withInitiative / SEEDS.length - 9 / 12)).toBeLessThan(0.07);
	});

	it('a monster without initiative: 1 initiative attacks first, none attacks at the same time', () => {
		let first = 0;
		let same = 0;
		for (const seed of SEEDS) {
			const { result, log } = fight(seed, {}, { hp: 30 }, PURE);
			if (result.monsterInitiative !== 0) continue;
			if (result.initiative === 1) {
				first += 1;
				expect(result.attackedFirst).toBe(true);
				expect(log).toContain('You have more initiative than Test Monster (1 against 0) — you attack first.');
			} else {
				same += 1;
				expect(result.attackedFirst).toBe(false);
				expect(log).toContain('You and Test Monster have the same initiative (0 against 0) — you attack at the same time.');
				// 9 damage against 5 Barrier corrupts, and the attack still lands.
				expect(result.corrupted).toBe(true);
				expect(result.playerDamage).toBeGreaterThanOrEqual(4);
			}
		}
		expect(first).toBeGreaterThan(30);
		expect(same).toBeGreaterThan(10);
	});

	it('one die never gives more than 1: the player attacks first only against a monster without initiative', () => {
		for (const seed of SEEDS) {
			const { result } = fight(seed, {}, {});
			expect(result.initiative).toBeLessThanOrEqual(1);
			expect(result.attackedFirst).toBe(result.initiative > result.monsterInitiative);
		}
	});

	it('2 initiative: the player attacks first and a monster defeated by that attack deals no damage', () => {
		let first = 0;
		for (const seed of SEEDS) {
			// 4 Exalted dice deal at least 4; the monster has 4 Barrier left. Pure: both dice hit in 4/9 of the fights.
			const { player, result, log } = fight(seed, {}, { hp: 4 }, { extraInitiativeDice: 1, ...PURE });
			if (result.initiative <= result.monsterInitiative) {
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
			if (result.initiative !== 1 || result.monsterInitiative !== 1) continue;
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
			if (result.initiative !== 0 || result.monsterInitiative !== 1) continue;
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

	it('Mystic (2): a die that does not show the status is rolled again, once; one that shows it is kept', () => {
		// Michael, 2026-12-14: "mystic 2 should be you may reroll the initiative dice(s) once in combat".
		// The player is Fallen: 2 of 12 sides show the status. One roll: 1/6. With the reroll: 11/36.
		let plain = 0;
		let mystic = 0;
		let rerolled = 0;
		for (const seed of SEEDS) {
			plain += fight(seed, {}, {}).result.initiative;
			const { result, log, player } = fight(seed, { Mystic: 2 }, {});
			expect([0, 1]).toContain(result.initiative);
			mystic += result.initiative;
			// The die of the record is the last side rolled, and it decides.
			expect(result.initiative).toBe(player.initiativeRolls![0] <= 2 ? 1 : 0);
			const first = Number(/You roll the initiative die: (\d+) /.exec(log)![1]);
			const again = /You reroll the initiative die: (\d+) /.exec(log);
			if (first <= 2) {
				// It showed the status: no reroll, and no second roll line.
				expect(again).toBeNull();
				expect(result.initiative).toBe(1);
			} else {
				rerolled += 1;
				expect(log).toContain('Mystic (2): the initiative dice that do not show the status are rolled again, once.');
				expect(Number(again![1])).toBe(player.initiativeRolls![0]);
				// Once only: one reroll line for the one die.
				expect(log.match(/You reroll /g)).toHaveLength(1);
			}
		}
		expect(rerolled).toBeGreaterThan(250);
		// 400 fights: about 67 with one roll, about 122 with the reroll.
		expect(plain).toBeGreaterThan(40);
		expect(plain).toBeLessThan(95);
		expect(mystic).toBeGreaterThan(95);
		expect(mystic).toBeLessThan(150);
	});

	it('Mystic (2) no longer gives 1 initiative by itself, and one Mystic rerolls nothing', () => {
		let none = 0;
		for (const seed of SEEDS) {
			const { result, log } = fight(seed, { Mystic: 2 }, { hp: 30 });
			if (result.initiative === 0 && result.monsterInitiative === 1) {
				none += 1;
				// No initiative: the monster attacks first, and its corrupting hit stops the attack.
				expect(log).toContain('has more initiative (1 against 0) — it attacks first');
				expect(result.playerDamage).toBe(0);
			}
			expect(fight(seed, { Mystic: 1 }, {}).log).not.toContain('reroll');
		}
		expect(none).toBeGreaterThan(150);
	});

	it('Mystic (2) with two dice: each die that does not show the status is rolled again', () => {
		const seen = new Set<number>();
		for (const seed of SEEDS) {
			const { result, log, player } = fight(seed, { Mystic: 2 }, {}, { extraInitiativeDice: 1, ...PURE });
			const firstRolls = [...log.matchAll(/You roll (?:the|another) initiative die: (\d+) /g)].map((m) => Number(m[1]));
			expect(firstRolls).toHaveLength(2);
			const misses = firstRolls.filter((r) => r > 8).length;
			expect((log.match(/You reroll /g) ?? []).length).toBe(misses);
			expect(result.initiative).toBe(player.initiativeRolls!.filter((r) => r <= 8).length);
			seen.add(result.initiative);
		}
		expect([...seen].sort()).toEqual([0, 1, 2]);
	});

	it('Feral gains 1 initiative: 1 with a missed die (same time), 2 with a die that hits (attacks first)', () => {
		const seen = new Set<number>();
		for (const seed of SEEDS) {
			const { result } = fight(seed, { 'Feral Beast': 1 }, {});
			seen.add(result.initiative);
			expect(result.attackedFirst).toBe(result.initiative > result.monsterInitiative);
		}
		expect([...seen].sort()).toEqual([1, 2]);
	});

});
