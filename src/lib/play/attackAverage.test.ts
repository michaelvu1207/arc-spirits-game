/**
 * The average attack a player sees must count the classes that add damage in every combat
 * (Michael, 2026-11-28: "make sure the titan class or any damage increasing class properly shows
 * in the avg damage"), and the number must be the real mean of `fightMonster`'s attack.
 */
import { describe, expect, it } from 'vitest';
import { attackAverage, attackAverageTitle, expectedAttack, fightMonster } from './combat';
import { makePlayer, makeState, spirit } from './effects/classes/testHelpers';
import type { DiceTier, MonsterState, PrivatePlayerState } from './types';

function setup(classes: Record<string, number>, tiers: DiceTier[], patch: Partial<PrivatePlayerState> = {}) {
	const player = makePlayer({
		spirits: Object.entries(classes).map(([cls, n], i) => spirit(i, { [cls]: n })),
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

	it('Titan adds 6 and Beast 1 for each trait (the build in the report: 10 Basic dice)', () => {
		const { player } = setup({ Titan: 1, Beast: 1, Firetail: 1 }, tenBasic);
		const average = attackAverage(player);
		expect(average.total).toBeCloseTo(10 / 3 + 6 + 1);
		expect(average.parts).toEqual([
			{ source: 'Titan', amount: 6 },
			{ source: 'Beast', amount: 1 }
		]);
		// Firetail needs another player at the location: listed, not in the number.
		expect(average.situational.map((part) => [part.source, part.amount])).toEqual([['Firetail', 4]]);
		expect(attackAverageTitle(average)).toBe(
			'Average attack 10.3: dice 3.3, Titan +6, Beast +1. Not included: Firetail +4 with another player at your location.'
		);
	});

	it('a class on a spirit that is not awake adds nothing', () => {
		const { player } = setup({ Titan: 1 }, tenBasic);
		player.spirits[0]!.isFaceDown = true;
		expect(expectedAttack(player)).toBeCloseTo(10 / 3);
	});

	it('Ram counts placed Spirit Augments; Woundreaver counts broken Barrier, at most 4', () => {
		const ram = setup({ Ram: 1 }, ['exalted'], {
			spiritAugmentAttachments: [
				{ spiritSlotIndex: 0, className: 'Beast' },
				{ spiritSlotIndex: 0, className: 'Mystic' }
			] as never
		}).player;
		expect(attackAverage(ram).parts).toContainEqual({ source: 'Ram', amount: 2 });
		const wound = setup({ Woundreaver: 1 }, ['exalted'], { maxBarrier: 10, barrier: 7 }).player;
		expect(attackAverage(wound).parts).toEqual([{ source: 'Woundreaver', amount: 3 }]);
		wound.barrier = 1;
		expect(attackAverage(wound).parts).toEqual([{ source: 'Woundreaver', amount: 4 }]);
		wound.barrier = 10;
		expect(attackAverage(wound).parts).toEqual([]);
	});

	it('Salamander: a 0 is rolled again once', () => {
		const { player } = setup({ Salamander: 1 }, ['basic', 'arcane', 'exalted']);
		// basic 1/3 + (4/6)(1/3), arcane 2 + (2/6)(2), exalted 1.5 (no 0 on the die)
		expect(expectedAttack(player)).toBeCloseTo(1 / 3 + 2 / 9 + 2 + 2 / 3 + 1.5);
	});

	it('Hunter and Assassin are listed with their condition and are not in the number; Prince is in it', () => {
		const { player } = setup({ Hunter: 1, Prince: 1, Assassin: 1 }, ['exalted']);
		const average = attackAverage(player);
		expect(average.total).toBeCloseTo(1.5 + 5);
		expect(average.parts).toEqual([{ source: 'Prince', amount: 5 }]);
		expect(average.situational.map((part) => `${part.source} +${part.amount} ${part.when}`)).toEqual([
			'Hunter +4 against a monster',
			'Assassin +5 in a round when you use a Power'
		]);
	});

	it('is the mean of the real monster fights (Titan, Beast, Ram, Woundreaver, Salamander)', () => {
		const classes = { Titan: 1, Beast: 2, Ram: 1, Woundreaver: 1, Salamander: 1 };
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

describe('the build in the report: Titan against a monster that deals 7', () => {
	it('takes 1, is not corrupted, and the fight record says so', () => {
		const { state, player } = setup({ Titan: 1, Beast: 1, Firetail: 1 }, tenBasic, {
			maxBarrier: 10,
			barrier: 10,
			statusLevel: 2,
			statusToken: 'Corrupt'
		});
		player.monsterHand = [
			{ id: 'm', name: 'The Bell of the Void', hp: 14, maxHp: 24, damage: 7, difficulty: 3, rewardTrack: [] } as unknown as MonsterState
		];
		const result = fightMonster(state, 'Red')!;
		expect(result.barrierLost).toBe(1);
		expect(result.corrupted).toBe(false);
		expect(player.barrier).toBe(9);
		expect(player.statusLevel).toBe(2);
		// The status name is in the initiative line; that line is not a corruption.
		expect(result.log.some((line) => /Corrupt needs/.test(line))).toBe(true);
		expect(result.log.some((line) => /^You were corrupted/.test(line))).toBe(false);
	});
});
