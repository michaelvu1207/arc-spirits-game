import { describe, expect, it } from 'vitest';
import { fire } from './testHelpers';

describe('Storm King', () => {
	it('offers a navigation redirect and 2 Arcane dice, without granting initiative', () => {
		const { player } = fire({ 'Storm King': 1 }, 'onNavigate');
		expect(player.pendingDecisions[0]?.kind).toBe('deepSeaHunterRedirect');
		expect(player.attackDice.map((d) => d.tier)).toEqual(['arcane', 'arcane']); // see spellbladeFlip.test.ts
		expect(player.initiative).toBe(0);
	});

	it('gives no initiative in combat (it did until 2026-11-29)', () => {
		const { player } = fire({ 'Storm King': 1 }, 'inCombat');
		expect(player.alwaysAttackFirst ?? false).toBe(false);
	});
});
