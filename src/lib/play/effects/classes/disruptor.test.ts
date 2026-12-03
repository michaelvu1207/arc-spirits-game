import { describe, it, expect } from 'vitest';
import { ability } from './disruptor';
import { fire, ctxFor, makePlayer } from './testHelpers';

// Elk Guardian — "In combat, if you have at least 1 initiative, halve incoming damage (round up)."
// Surfaces as a combat flag (player.halveIncoming), which combat.ts uses to halve the hit after
// reductions, plus a log line.
const elk = (initiative: number) =>
	makePlayer({
		spirits: [{ slotIndex: 1, id: 's1', name: 'S1', cost: 2, classes: { 'Elk Guardian': 1 }, origins: {}, isFaceDown: false }],
		initiative
	});

describe('Elk Guardian', () => {
	it('halves a player hit when you have at least 1 initiative, whatever the other side has', () => {
		for (const opponentInitiative of [0, 1, 5]) {
			const player = elk(1);
			const ctx = ctxFor(player, { trigger: 'onTakeDamage' });
			ctx.combat = { dealt: 4, overkill: 0, killed: false, opponentInitiative };
			ability[0].run!(ctx);
			expect(player.halveIncoming).toBe(true);
			expect(ctx.log).toContain('Elk Guardian: you have initiative — incoming damage is halved.');
		}
	});

	it('does NOT halve with 0 initiative, also when the other side has more', () => {
		const player = elk(0);
		const ctx = ctxFor(player, { trigger: 'onTakeDamage' });
		ctx.combat = { dealt: 4, overkill: 0, killed: false, opponentInitiative: 5 };
		ability[0].run!(ctx);
		expect(player.halveIncoming).toBe(false);
		expect(ctx.log).toHaveLength(0);
	});

	it('a monster hit is halved only with initiative (it was always halved before)', () => {
		for (const [initiative, halved] of [[0, false], [1, true], [2, true]] as const) {
			const player = elk(initiative);
			const ctx = ctxFor(player, { trigger: 'onTakeDamage' });
			ctx.combat = { dealt: 4, overkill: 0, killed: false, opponentInitiative: 1, vsMonster: true };
			ability[0].run!(ctx);
			expect(player.halveIncoming).toBe(halved);
		}
	});

	it('a hit outside a combat is not halved, even with initiative left from a fight', () => {
		const player = elk(2);
		const ctx = ctxFor(player, { trigger: 'onTakeDamage' });
		ability[0].run!(ctx);
		expect(player.halveIncoming).toBe(false);
	});

	it('is registered for the onTakeDamage trigger and dispatches without error', () => {
		const { player } = fire({ 'Elk Guardian': 1 }, 'onTakeDamage');
		expect(player.halveIncoming).toBe(false);
		expect(ability[0].on).toBe('onTakeDamage');
	});
});
