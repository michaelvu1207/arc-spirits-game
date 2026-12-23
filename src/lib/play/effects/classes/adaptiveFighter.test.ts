/**
 * Hero Zarek — "If you are Good and have 10 Attack Dice, deal 2 more damage in [Combat]."
 * (Michael, 22 December 2026; 3 since 15 December.) Also the rule of every Hero: the ability works only while the
 * player is Good (Pure or Tainted).
 */

import { describe, it, expect } from 'vitest';
import { applyTrigger, awakenedClassCounts } from '../apply';
import { makePlayer, makeState, spirit } from './testHelpers';
import type { AttackDie, PrivatePlayerState } from '../../types';

const dice = (n: number): AttackDie[] =>
	Array.from({ length: n }, (_, i) => ({ instanceId: `d${i}`, tier: 'basic' as const }));

/** Fire the combat-start trigger for Red with the given board. */
function fireCombat(overrides: Partial<PrivatePlayerState>): { player: PrivatePlayerState; log: string[] } {
	const player = makePlayer({ spirits: [spirit(1, { 'Hero Zarek': 1 })], ...overrides });
	const state = makeState(player);
	const log: string[] = [];
	player.combatDamageBonus = 0;
	applyTrigger(state, 'Red', 'inCombat', log, {});
	return { player, log };
}

describe('Hero Zarek', () => {
	it('Good with 10 attack dice: 2 more damage', () => {
		const { player, log } = fireCombat({ attackDice: dice(10), statusLevel: 1 });
		expect(player.combatDamageBonus).toBe(2);
		expect(log).toContain('Hero Zarek: you have 10 attack dice — 2 more damage.');
	});

	it('Good with 9 attack dice: nothing', () => {
		const { player } = fireCombat({ attackDice: dice(9), statusLevel: 0 });
		expect(player.combatDamageBonus).toBe(0);
	});

	it('Evil (Corrupt or Fallen) with 10 attack dice: nothing', () => {
		for (const statusLevel of [2, 3]) {
			const { player } = fireCombat({ attackDice: dice(10), statusLevel });
			expect(player.combatDamageBonus).toBe(0);
		}
	});

	it('two awake copies give 4; a face-down copy gives nothing', () => {
		const two = fireCombat({
			attackDice: dice(10),
			spirits: [spirit(1, { 'Hero Zarek': 1 }), spirit(2, { 'Hero Zarek': 1 })]
		});
		expect(two.player.combatDamageBonus).toBe(4);
		const down = fireCombat({
			attackDice: dice(10),
			spirits: [{ ...spirit(1, { 'Hero Zarek': 1 }), isFaceDown: true }]
		});
		expect(down.player.combatDamageBonus).toBe(0);
	});

	it('a kill with damage to spare no longer gives Max Barrier', () => {
		const player = makePlayer({ spirits: [spirit(1, { 'Hero Zarek': 1 })] });
		const before = player.maxBarrier;
		applyTrigger(makeState(player), 'Red', 'onMonsterKill', [], { combat: { dealt: 10, overkill: 4, killed: true } });
		expect(player.maxBarrier).toBe(before);
	});
});

describe('every Hero: "If you are Good"', () => {
	const heroes = ['Hero Zarek', 'Hero Nyra', 'Hero Ironmane', 'Hero Captain', 'Hero Ivern', 'Hero Mintyheart'];
	const board = () => [...heroes.map((h, i) => spirit(i + 1, { [h]: 1 })), spirit(7, { Fighter: 1 })];

	it('a Good player (Pure, Tainted) has every Hero class', () => {
		for (const statusLevel of [0, 1]) {
			const counts = awakenedClassCounts(makePlayer({ spirits: board(), statusLevel }));
			for (const h of heroes) expect(counts[h]).toBe(1);
		}
	});

	it('an Evil player (Corrupt, Fallen) has no Hero class; other classes stay', () => {
		for (const statusLevel of [2, 3]) {
			const counts = awakenedClassCounts(makePlayer({ spirits: board(), statusLevel }));
			for (const h of heroes) expect(counts[h] ?? 0).toBe(0);
			expect(counts.Fighter).toBe(1);
		}
	});
});
