import { describe, expect, it } from 'vitest';
import { fire } from './testHelpers';

describe('Fire Queen', () => {
	it('grants six mitigation and six damage in combat, and no initiative', () => {
		const { player } = fire({ 'Fire Queen': 1 }, 'inCombat');
		expect(player.damageReduction).toBe(6);
		expect(player.combatDamageBonus).toBe(6);
		expect(player.initiative).toBe(0);
	});
});
