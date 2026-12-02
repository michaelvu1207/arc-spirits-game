import { describe, expect, it } from 'vitest';
import { ability, SUMMONER_ROUND_VP } from './abyssSummoner';
import { fire, spirit } from './testHelpers';

describe('Florality, the Forest Queen (Florality, the Forest Queen): "In the Awakening Phase, gain 5 VP."', () => {
	it('has one handler, in the Awakening Phase', () => expect(ability.map((a) => a.on)).toEqual(['awakeningPhase']));

	it('awake: 5 VP in the Awakening Phase, whatever the board', () => {
		const { player, log } = fire({ 'Florality, the Forest Queen': 1 }, 'awakeningPhase');
		expect(SUMMONER_ROUND_VP).toBe(5);
		expect(player.victoryPoints).toBe(5);
		expect(log).toContain('Florality, the Forest Queen: Awakening Phase — gain 5 VP.');
	});

	it('face-down: nothing', () => {
		const { player } = fire({ 'Florality, the Forest Queen': 1 }, 'awakeningPhase', { player: { spirits: [spirit(1, { 'Florality, the Forest Queen': 1 }, { faceDown: true })] } });
		expect(player.victoryPoints).toBe(0);
	});

	it('the old rule is gone: a Cultivate with 7 Forest spirits gives no points', () => {
		const spirits = [spirit(1, { 'Florality, the Forest Queen': 1 }, { origins: { 'Forest Region': 1 } }), ...Array.from({ length: 6 }, (_, i) => spirit(2 + i, {}, { origins: { 'Forest Region': 1 } }))];
		const { player } = fire({ 'Florality, the Forest Queen': 1 }, 'onCultivate', { player: { spirits } });
		expect(player.victoryPoints).toBe(0);
	});
});
