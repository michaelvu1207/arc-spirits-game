import { describe, expect, it } from 'vitest';
import { ability, awakenedArcaneForestCount, SUMMONER_VP_PER_FOREST } from './abyssSummoner';
import { fire, spirit } from './testHelpers';

// Arcane spirits cost 7 to 9 (the Arcane Abyss bag); Spirit World spirits cost less.
const queen = (faceDown = false) => ({
	...spirit(1, { 'Forest Queen': 1 }, { origins: { 'Forest Region': 1 }, faceDown }),
	cost: 9
});
const arcaneForest = (n: number, faceDown = false, from = 2) =>
	Array.from({ length: n }, (_, i) => ({
		...spirit(from + i, {}, { origins: { 'Forest Region': 1 }, faceDown }),
		cost: 7
	}));
const worldForest = (n: number, from = 2) =>
	Array.from({ length: n }, (_, i) => spirit(from + i, {}, { origins: { 'Forest Region': 1 } }));

describe('Forest Queen: "When you [Cultivate], gain 1 VP for every awakened Arcane Forest spirit you have." (2026-12-22)', () => {
	it('has one handler, on Cultivate', () => {
		expect(ability.map((a) => a.on)).toEqual(['onCultivate']);
		expect(SUMMONER_VP_PER_FOREST).toBe(1);
	});

	it('1 VP for every awakened Arcane Forest spirit (she is one of them)', () => {
		for (const others of [0, 2, 5, 6]) {
			const { player, log } = fire({ 'Forest Queen': 1 }, 'onCultivate', {
				player: { spirits: [queen(), ...arcaneForest(others)] }
			});
			expect(player.victoryPoints).toBe(others + 1);
			expect(log).toContain(
				`Forest Queen: Cultivated with ${others + 1} awakened Arcane Forest ${others === 0 ? 'spirit' : 'spirits'} — gain ${others + 1} VP.`
			);
		}
	});

	it('Forest spirits of the Spirit World do not count', () => {
		const { player } = fire({ 'Forest Queen': 1 }, 'onCultivate', {
			player: { spirits: [queen(), ...worldForest(6)] }
		});
		expect(player.victoryPoints).toBe(1);
	});

	it('face-down Arcane Forest spirits and Arcane spirits of another element do not count', () => {
		const others = [
			...arcaneForest(2),
			...arcaneForest(2, true, 4),
			{ ...spirit(6, {}, { origins: { 'Water Region': 1 } }), cost: 7 }
		];
		const { player } = fire({ 'Forest Queen': 1 }, 'onCultivate', { player: { spirits: [queen(), ...others] } });
		expect(player.victoryPoints).toBe(3);
	});

	it('counts the whole Arcane cost range, 7 to 9, and nothing outside it', () => {
		const at = (cost: number) => ({ ...spirit(2, {}, { origins: { 'Forest Region': 1 } }), cost });
		expect([6, 7, 8, 9, 10].map((cost) => awakenedArcaneForestCount({ spirits: [at(cost)] }))).toEqual([0, 1, 1, 1, 0]);
	});

	it('a face-down Forest Queen: nothing', () => {
		const { player } = fire({ 'Forest Queen': 1 }, 'onCultivate', {
			player: { spirits: [queen(true), ...arcaneForest(6)] }
		});
		expect(player.victoryPoints).toBe(0);
	});

	it('the old rule is gone: nothing in the Awakening Phase', () => {
		const { player } = fire({ 'Forest Queen': 1 }, 'awakeningPhase', {
			player: { spirits: [queen(), ...arcaneForest(6)] }
		});
		expect(player.victoryPoints).toBe(0);
	});
});
