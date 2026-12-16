import { describe, it, expect } from 'vitest';
import { ability, ELK_GUARDIAN_REDUCTION } from './disruptor';
import { fire, ctxFor, makePlayer } from './testHelpers';

// Elk Guardian — "In combat, if you have at least 1 initiative, reduce incoming damage by 2."
// (Michael, 2026-12-15; the damage was halved before.) Adds to `player.damageReduction` for the
// hit, plus a log line.
const elk = (initiative: number) =>
	makePlayer({
		spirits: [{ slotIndex: 1, id: 's1', name: 'S1', cost: 2, classes: { 'Elk Guardian': 1 }, origins: {}, isFaceDown: false }],
		initiative
	});

describe('Elk Guardian', () => {
	it('takes 2 less from a player hit when you have at least 1 initiative, whatever the other side has', () => {
		expect(ELK_GUARDIAN_REDUCTION).toBe(2);
		for (const opponentInitiative of [0, 1, 5]) {
			const player = elk(1);
			const ctx = ctxFor(player, { trigger: 'onTakeDamage' });
			ctx.combat = { dealt: 4, overkill: 0, killed: false, opponentInitiative };
			ability[0].run!(ctx);
			expect(player.damageReduction).toBe(2);
			expect(player.halveIncoming).toBe(false);
			expect(ctx.log).toContain('Elk Guardian: you have initiative — take 2 less damage.');
		}
	});

	it('nothing with 0 initiative, also when the other side has more', () => {
		const player = elk(0);
		const ctx = ctxFor(player, { trigger: 'onTakeDamage' });
		ctx.combat = { dealt: 4, overkill: 0, killed: false, opponentInitiative: 5 };
		ability[0].run!(ctx);
		expect(player.damageReduction).toBe(0);
		expect(ctx.log).toHaveLength(0);
	});

	it('a monster hit is reduced only with initiative', () => {
		for (const [initiative, reduction] of [[0, 0], [1, 2], [2, 2]] as const) {
			const player = elk(initiative);
			const ctx = ctxFor(player, { trigger: 'onTakeDamage' });
			ctx.combat = { dealt: 4, overkill: 0, killed: false, opponentInitiative: 1, vsMonster: true };
			ability[0].run!(ctx);
			expect(player.damageReduction).toBe(reduction);
		}
	});

	it('a hit outside a combat is not reduced, even with initiative left from a fight', () => {
		const player = elk(2);
		const ctx = ctxFor(player, { trigger: 'onTakeDamage' });
		ability[0].run!(ctx);
		expect(player.damageReduction).toBe(0);
	});

	it('is registered for the onTakeDamage trigger and dispatches without error', () => {
		const { player } = fire({ 'Elk Guardian': 1 }, 'onTakeDamage');
		expect(player.damageReduction).toBe(0);
		expect(ability[0].on).toBe('onTakeDamage');
	});
});
