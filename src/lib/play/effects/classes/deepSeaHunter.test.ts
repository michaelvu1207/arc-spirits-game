import { describe, expect, it } from 'vitest';
import { fire } from './testHelpers';

describe('Zac, the Storm King', () => {
	it('offers a navigation redirect without granting initiative', () => {
		const { player } = fire({ 'Zac, the Storm King': 1 }, 'onNavigate');
		expect(player.pendingDecisions[0]?.kind).toBe('deepSeaHunterRedirect');
		expect(player.initiative).toBe(0);
	});

	it('gives no initiative in combat (it did until 2026-11-29)', () => {
		const { player } = fire({ 'Zac, the Storm King': 1 }, 'inCombat');
		expect(player.alwaysAttackFirst ?? false).toBe(false);
	});
});
