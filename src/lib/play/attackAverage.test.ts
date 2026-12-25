/**
 * The average attack a player sees must count the classes that add damage in every combat
 * (Michael, 2026-11-28: "make sure the titan class or any damage increasing class properly shows
 * in the avg damage"), and the number must be the real mean of `fightMonster`'s attack.
 */
import { describe, expect, it } from 'vitest';
import { attackAverage, attackAverageTitle, expectedAttack, fightMonster } from './combat';
import { makePlayer, makeState, spirit } from './effects/classes/testHelpers';
import type { DiceTier, MonsterState, PrivatePlayerState } from './types';

const ARCANE_COST: Record<string, number> = { 'Fire Queen': 9, 'Fire Fox': 7, 'Fire Salamander': 7, 'Mountain Goat': 7 };

function setup(classes: Record<string, number>, tiers: DiceTier[], patch: Partial<PrivatePlayerState> = {}) {
	const player = makePlayer({
		// Arcane spirits get their Arcane cost: Fire Queen counts the awakened Arcane spirits (7 to 9).
		spirits: Object.entries(classes).map(([cls, n], i) => ({ ...spirit(i, { [cls]: n }), cost: ARCANE_COST[cls] ?? 2 })),
		attackDice: tiers.map((tier, i) => ({ instanceId: `d${i}`, tier })),
		barrier: 10,
		maxBarrier: 10,
		...patch
	});
	return { state: makeState(player, {}, 11), player };
}

const tenBasic: DiceTier[] = Array.from({ length: 10 }, () => 'basic');

describe('average attack', () => {
	it('dice only: the mean of the faces', () => {
		const { player } = setup({}, ['basic', 'basic', 'enchanted', 'exalted', 'arcane']);
		expect(expectedAttack(player)).toBeCloseTo(1 / 3 + 1 / 3 + 0.5 + 1.5 + 2);
		expect(attackAverage(player).parts).toEqual([]);
	});

	it('Fire Queen adds 2 for each awakened Arcane spirit (herself and Fire Fox) and Beast 1 for each trait', () => {
		const { player } = setup({ 'Fire Queen': 1, Beast: 1, 'Fire Fox': 1 }, tenBasic);
		const average = attackAverage(player);
		expect(average.total).toBeCloseTo(10 / 3 + 4 + 1);
		expect(average.parts).toEqual([
			{ source: 'Fire Queen', amount: 4 },
			{ source: 'Beast', amount: 1 }
		]);
		// Firetail needs another player at the location: listed, not in the number.
		expect(average.situational.map((part) => [part.source, part.amount])).toEqual([['Fire Fox', 3]]);
		expect(attackAverageTitle(average)).toBe(
			'Average attack 8.3: dice 3.3, Fire Queen +4, Beast +1. Not included: Fire Fox +3 with another player at your location.'
		);
	});

	it('a class on a spirit that is not awake adds nothing', () => {
		const { player } = setup({ 'Fire Queen': 1 }, tenBasic);
		player.spirits[0]!.isFaceDown = true;
		expect(expectedAttack(player)).toBeCloseTo(10 / 3);
	});

	it('Mountain Goat counts placed Spirit Augments', () => {
		const ram = setup({ 'Mountain Goat': 1 }, ['exalted'], {
			spiritAugmentAttachments: [
				{ spiritSlotIndex: 0, className: 'Beast' },
				{ spiritSlotIndex: 0, className: 'Mystic' }
			] as never
		}).player;
		expect(attackAverage(ram).parts).toContainEqual({ source: 'Mountain Goat', amount: 2 });
	});

	it('Fire Salamander: a die that shows less than its average is rolled again once', () => {
		const { player } = setup({ 'Fire Salamander': 1 }, ['basic', 'arcane', 'exalted']);
		// basic 1/3 + (4/6)(1/3); arcane 2 + (2 + 2 + 1)/6 (the 0s and the 1); exalted 1.5 + (3/6)(0.5) (the 1s)
		expect(expectedAttack(player)).toBeCloseTo(1 / 3 + 2 / 9 + 2 + 5 / 6 + 1.5 + 0.25);
	});

	it('Hunter and Assassin are listed with their condition and are not in the number; Prince is in it', () => {
		const { player } = setup({ 'Snow Hunter': 1, 'Fire Assassin': 1, 'Shadow Fighter': 1 }, ['exalted']);
		const average = attackAverage(player);
		expect(average.total).toBeCloseTo(1.5 + 5);
		expect(average.parts).toEqual([{ source: 'Fire Assassin', amount: 5 }]);
		expect(average.situational.map((part) => `${part.source} +${part.amount} ${part.when}`)).toEqual([
			'Snow Hunter +3 against a monster',
			'Shadow Fighter +5 with at least 1 initiative'
		]);
	});

	it('is the mean of the real monster fights (Fire Queen, Beast, Mountain Goat, Fire Salamander)', () => {
		const classes = { 'Fire Queen': 1, Beast: 2, 'Mountain Goat': 1, 'Fire Salamander': 1 };
		const tiers: DiceTier[] = ['basic', 'basic', 'enchanted', 'exalted', 'arcane'];
		const patch: Partial<PrivatePlayerState> = {
			maxBarrier: 30,
			barrier: 28,
			spiritAugmentAttachments: [{ spiritSlotIndex: 0, className: 'Mystic' }] as never
		};
		const shown = expectedAttack(setup(classes, tiers, patch).player);
		let sum = 0;
		const fights = 4000;
		const { state, player } = setup(classes, tiers, patch);
		for (let i = 0; i < fights; i += 1) {
			player.barrier = 28;
			player.maxBarrier = 30;
			player.statusLevel = 0;
			// A monster that deals no damage and cannot die: the fight shows the attack alone.
			player.monsterHand = [
				{ id: 'm', name: 'Dummy', hp: 100000, maxHp: 100000, damage: 0, difficulty: 1, rewardTrack: [] } as unknown as MonsterState
			];
			const result = fightMonster(state, 'Red')!;
			sum += result.playerDamage;
		}
		expect(Math.abs(sum / fights - shown)).toBeLessThan(0.15);
	});
});

describe('Fire Queen with 2 awakened Arcane spirits against a monster that deals 7', () => {
	it('takes 3, is not corrupted, and the fight record says so', () => {
		const { state, player } = setup({ 'Fire Queen': 1, Beast: 1, 'Fire Fox': 1 }, tenBasic, {
			maxBarrier: 10,
			barrier: 10,
			statusLevel: 2,
			statusToken: 'Corrupt'
		});
		player.monsterHand = [
			{ id: 'm', name: 'The Bell of the Void', hp: 14, maxHp: 24, damage: 7, difficulty: 3, rewardTrack: [] } as unknown as MonsterState
		];
		const result = fightMonster(state, 'Red')!;
		expect(result.barrierLost).toBe(3);
		expect(result.corrupted).toBe(false);
		expect(player.barrier).toBe(7);
		expect(player.statusLevel).toBe(2);
		// The status name is in the initiative line; that line is not a corruption.
		expect(result.log.some((line) => /Corrupt is on sides/.test(line))).toBe(true);
		expect(result.log.some((line) => /^You were corrupted/.test(line))).toBe(false);
	});
});
