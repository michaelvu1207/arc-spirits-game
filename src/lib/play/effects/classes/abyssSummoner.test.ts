import { describe, expect, it } from 'vitest';
import { ability, SUMMONER_CULTIVATE_VP, SUMMONER_FOREST_NEED } from './abyssSummoner';
import { fire, spirit } from './testHelpers';

const queen = (faceDown = false) =>
	spirit(1, { 'Florality, the Forest Queen': 1 }, { origins: { 'Forest Region': 1 }, faceDown });
const forest = (n: number, faceDown = false) =>
	Array.from({ length: n }, (_, i) => spirit(2 + i, {}, { origins: { 'Forest Region': 1 }, faceDown }));

describe('Florality, the Forest Queen: "When you Cultivate with 6 awakened Forest spirits, gain 4 VP."', () => {
	it('has one handler, on Cultivate', () => {
		expect(ability.map((a) => a.on)).toEqual(['onCultivate']);
		expect([SUMMONER_FOREST_NEED, SUMMONER_CULTIVATE_VP]).toEqual([6, 4]);
	});

	it('6 awakened Forest spirits (she is one of them): 4 VP on a Cultivate', () => {
		const { player, log } = fire({ 'Florality, the Forest Queen': 1 }, 'onCultivate', { player: { spirits: [queen(), ...forest(5)] } });
		expect(player.victoryPoints).toBe(4);
		expect(log).toContain('Florality, the Forest Queen: Cultivated with 6 awakened Forest spirits — gain 4 VP.');
	});

	it('face-down Forest spirits do not count', () => {
		const { player } = fire({ 'Florality, the Forest Queen': 1 }, 'onCultivate', { player: { spirits: [queen(), ...forest(4), ...forest(2, true).map((s, i) => ({ ...s, slotIndex: 6 + i }))] } });
		expect(player.victoryPoints).toBe(0);
	});

	it('face-down Florality: nothing', () => {
		const { player } = fire({ 'Florality, the Forest Queen': 1 }, 'onCultivate', { player: { spirits: [queen(true), ...forest(6)] } });
		expect(player.victoryPoints).toBe(0);
	});

	it('the old rule is gone: nothing in the Awakening Phase', () => {
		const { player } = fire({ 'Florality, the Forest Queen': 1 }, 'awakeningPhase', { player: { spirits: [queen(), ...forest(6)] } });
		expect(player.victoryPoints).toBe(0);
	});
});
