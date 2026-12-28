import { describe, it, expect } from 'vitest';
import { fire } from './testHelpers';

// Cultivator — on Rest since 2026-12-17 (on Cultivate before), an awakened Cultivator POOL grants potential
// on a ladder by Cultivator count: 2/3/4/5 traits -> +1/+2/+3/+5 potential (Max Barrier).
// A lone Cultivator (count 1) grants nothing. gainPotential is capped at maxTokens 10.
//
// UX channel: an engine action (gainPotential) that surfaces as a "Gained N potential."
// log line and grows the acting player's max barrier while restoring each new barrier.
//
// `fire` builds ONE awakened spirit carrying the class counts, so {Cultivator: N}
// gives an awakened pool of N. maxTokens defaults to 4 (cap 10), so to observe the
// raw ladder amount below the cap we start from maxTokens 0.

describe('Cultivator', () => {
	it('count 2 grants +1 potential on Rest', () => {
		const { player, log } = fire({ Cultivator: 2 }, 'onRest', {
			player: { maxBarrier: 4, barrier: 2, brokenBarrier: 2 }
		});
		expect(player.maxBarrier).toBe(5);
		expect(player.barrier).toBe(3);
		expect(player.brokenBarrier).toBe(2);
		expect(log.join("\n")).toContain('Gained 1 Barrier token.');
	});

	it('count 3 grants +2 potential on Rest', () => {
		const { player, log } = fire({ Cultivator: 3 }, 'onRest', {
			player: { maxBarrier: 0, barrier: 0, brokenBarrier: 0 }
		});
		expect(player.maxBarrier).toBe(2);
		expect(log.join("\n")).toContain('Gained 2 Barrier tokens.');
	});

	it('count 4 grants +3 potential on Rest', () => {
		const { player, log } = fire({ Cultivator: 4 }, 'onRest', {
			player: { maxBarrier: 0, barrier: 0, brokenBarrier: 0 }
		});
		expect(player.maxBarrier).toBe(3);
		expect(log.join("\n")).toContain('Gained 3 Barrier tokens.');
	});

	it('count 5 grants +5 potential on Rest', () => {
		const { player, log } = fire({ Cultivator: 5 }, 'onRest', {
			player: { maxBarrier: 0, barrier: 0, brokenBarrier: 0 }
		});
		expect(player.maxBarrier).toBe(5);
		expect(log.join("\n")).toContain('Gained 5 Barrier tokens.');
	});

	it('count 5 also offers 1 rune of your choice on each Rest; count 4 does not (Michael, 2026-12-21)', () => {
		const five = fire({ Cultivator: 5 }, 'onRest', { player: { maxBarrier: 0, barrier: 0, brokenBarrier: 0 } });
		const cards = five.player.pendingDecisions.filter((d) => d.kind === 'runeOfChoice');
		expect(cards).toHaveLength(1);
		expect(cards[0].sourceLabel).toBe('Cultivator');
		expect(cards[0].options.map((o) => o.label)).toEqual(['Fire Rune', 'Forest Rune', 'Mountain Rune', 'Water Rune']);
		expect(five.player.maxBarrier).toBe(5);
		const four = fire({ Cultivator: 4 }, 'onRest', { player: { maxBarrier: 0, barrier: 0, brokenBarrier: 0 } });
		expect(four.player.pendingDecisions.filter((d) => d.kind === 'runeOfChoice')).toHaveLength(0);
	});

	it('count 5 caps gained potential at 10 (no overflow past maxTokens 10)', () => {
		// Starting from maxTokens 7, +5 would be 12 but caps at 10 -> grew 3.
		const { player, log } = fire({ Cultivator: 5 }, 'onRest', {
			player: { maxBarrier: 7, barrier: 7, brokenBarrier: 0 }
		});
		expect(player.maxBarrier).toBe(10);
		expect(log.join("\n")).toContain('Gained 3 Barrier tokens.');
	});

	it('a lone Cultivator (count 1) grants nothing — below the lowest breakpoint', () => {
		const { player, log } = fire({ Cultivator: 1 }, 'onRest', {
			player: { maxBarrier: 0, barrier: 0, brokenBarrier: 0 }
		});
		expect(player.maxBarrier).toBe(0);
		expect(log.some((l) => l.includes('potential'))).toBe(false);
	});

	it('picks the highest breakpoint at/below the count (count 6 still uses the count-5 rung)', () => {
		const { player } = fire({ Cultivator: 6 }, 'onRest', {
			player: { maxBarrier: 0, barrier: 0, brokenBarrier: 0 }
		});
		expect(player.maxBarrier).toBe(5);
	});

	it('does not grant potential on an unrelated trigger (no silent stacking)', () => {
		const { player } = fire({ Cultivator: 5 }, 'awakening', {
			player: { maxBarrier: 0, barrier: 0, brokenBarrier: 0 }
		});
		expect(player.maxBarrier).toBe(0);
	});

	it('surfaces to the player via a log line (no silent no-op)', () => {
		const { log } = fire({ Cultivator: 4 }, 'onRest', {
			player: { maxBarrier: 0, barrier: 0, brokenBarrier: 0 }
		});
		expect(log.some((l) => /Gained \d+ Barrier tokens?\./.test(l))).toBe(true);
	});
});
