/**
 * Spellblade (Zac, the Storm King): "On Navigation Reveal, flip 2 Barriers of all other players at your
 * location (this cannot be reduced). Then you may change your destination."
 * Michael, 2026-11-29: "the storm king's ability of granting intiative should be changed to on
 * navigation reveal, flip 2 barriers of all players in your location (this doesn't count as damage)"
 * and "by this doesn't count as damage i mean it cannot be reduced".
 */
import { describe, expect, it } from 'vitest';
import { spellbladeBarrierFlip } from './phases';
import { makePlayer, makeState, spirit } from './effects/classes/testHelpers';
import type { PrivatePlayerState } from './types';

const at = (where: string, patch: Partial<PrivatePlayerState> = {}) =>
	makePlayer({ barrier: 6, maxBarrier: 6, navigationDestination: where, ...patch } as never);

function table(blue: Partial<PrivatePlayerState>, green: Partial<PrivatePlayerState> = {}, greenAt = 'Water Region') {
	const red = at('Fire Region', { spirits: [spirit(1, { 'Zac, the Storm King': 1 })] });
	const state = makeState(red, { Blue: at('Fire Region', { playerColor: 'Blue', ...blue } as never), Green: at(greenAt, { playerColor: 'Green', ...green } as never) }, 5);
	spellbladeBarrierFlip(state);
	return { state, red, blue: state.players.Blue!, green: state.players.Green! };
}

describe('Zac, the Storm King: Barrier flip at Navigation Reveal', () => {
	it('flips 2 Barriers of every other player at the location; not the owner, not players elsewhere', () => {
		const { red, blue, green } = table({});
		expect(blue.barrier).toBe(4);
		expect(blue.brokenBarrier).toBe(2);
		expect(red.barrier).toBe(6);
		expect(green.barrier).toBe(6);
		expect(blue.lastAction?.log[0]).toBe("Red's Zac, the Storm King flipped 2 Barriers of yours at Navigation Reveal.");
		expect(red.lastAction?.log[0]).toBe('Zac, the Storm King: flipped Barriers of Blue (2 Barriers).');
	});

	it('cannot be reduced: Titan, Warden, Shieldbearer, Monk, Bastion and Relic Sentinel change nothing', () => {
		const { blue } = table({
			spirits: [
				spirit(1, { 'Caldera, the Fire Queen': 1 }),
				spirit(2, { 'Shorekeeper': 1 }, { origins: { 'Water Region': 1 } }),
				spirit(3, { 'Dawn Knight': 1 }),
				spirit(4, { 'Mountain Monk': 1 }),
				spirit(5, { 'Elk Guardian': 1 }),
				spirit(6, { 'Relic Sentinel': 1 })
			],
			relicGuardMode: 'everyHit',
			damageReduction: 9,
			deflect: 9,
			halveIncoming: true,
			skipTakeDamage: true
		} as never);
		expect(blue.barrier).toBe(4);
	});

	it('hits every player at the location', () => {
		const { blue, green } = table({}, {}, 'Fire Region');
		expect([blue.barrier, green.barrier]).toEqual([4, 4]);
	});

	it('a player whose last Barrier is flipped is corrupted, as by any hit', () => {
		const { blue, red } = table({ barrier: 2, statusLevel: 0, statusToken: 'Pure' } as never);
		expect(blue.statusLevel).toBe(1);
		expect(blue.barrier).toBe(blue.maxBarrier);
		expect(blue.lastAction?.log[0]).toContain('you are corrupted');
		expect(red.lastAction?.log[0]).toBe('Zac, the Storm King: flipped Barriers of Blue (2 Barriers, corrupted).');
	});

	it('a Spellblade that is not awake does nothing', () => {
		const red = at('Fire Region', { spirits: [spirit(1, { 'Zac, the Storm King': 1 }, { faceDown: true })] });
		const state = makeState(red, { Blue: at('Fire Region', { playerColor: 'Blue' } as never) }, 5);
		spellbladeBarrierFlip(state);
		expect(state.players.Blue!.barrier).toBe(6);
	});
});
