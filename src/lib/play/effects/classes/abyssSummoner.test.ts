import { describe, expect, it } from 'vitest';
import { ability, SUMMONER_VP_PER_FOREST } from './abyssSummoner';
import { fire, spirit } from './testHelpers';

const queen = (faceDown = false) =>
	spirit(1, { 'Forest Queen': 1 }, { origins: { 'Forest Region': 1 }, faceDown });
const forest = (n: number, faceDown = false) =>
	Array.from({ length: n }, (_, i) => spirit(2 + i, {}, { origins: { 'Forest Region': 1 }, faceDown }));

describe('Forest Queen: "When you [Cultivate], gain 1 VP for every awakened Forest spirit you have." (2026-12-22)', () => {
	it('has one handler, on Cultivate', () => {
		expect(ability.map((a) => a.on)).toEqual(['onCultivate']);
		expect(SUMMONER_VP_PER_FOREST).toBe(1);
	});

	it('1 VP for every awakened Forest spirit (she is one of them)', () => {
		for (const others of [0, 2, 5, 6]) {
			const { player, log } = fire({ 'Forest Queen': 1 }, 'onCultivate', { player: { spirits: [queen(), ...forest(others)] } });
			expect(player.victoryPoints).toBe(others + 1);
			expect(log).toContain(
				`Forest Queen: Cultivated with ${others + 1} awakened Forest ${others === 0 ? 'spirit' : 'spirits'} — gain ${others + 1} VP.`
			);
		}
	});

	it('face-down Forest spirits and spirits of another element do not count', () => {
		const others = [
			...forest(2),
			...forest(2, true).map((s, i) => ({ ...s, slotIndex: 4 + i })),
			spirit(6, {}, { origins: { 'Water Region': 1 } })
		];
		const { player } = fire({ 'Forest Queen': 1 }, 'onCultivate', { player: { spirits: [queen(), ...others] } });
		expect(player.victoryPoints).toBe(3);
	});

	it('a face-down Forest Queen: nothing', () => {
		const { player } = fire({ 'Forest Queen': 1 }, 'onCultivate', { player: { spirits: [queen(true), ...forest(6)] } });
		expect(player.victoryPoints).toBe(0);
	});

	it('the old rule is gone: nothing in the Awakening Phase', () => {
		const { player } = fire({ 'Forest Queen': 1 }, 'awakeningPhase', { player: { spirits: [queen(), ...forest(6)] } });
		expect(player.victoryPoints).toBe(0);
	});
});
