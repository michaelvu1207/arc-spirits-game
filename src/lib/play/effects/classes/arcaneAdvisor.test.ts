import { describe, expect, it } from 'vitest';
import { fire, spirit } from './testHelpers';
import { CLASS_DECISIONS } from '../abilities';

/** Dark Mystic — "Each [Awakening] phase, gain 1 Enchanted Attack Dice." (Michael, 2026-12-24:
 *  "change dark loom to just saying every awakening phase gain 1 enchanted attack dice"; until
 *  then only while Evil.) */
describe('Dark Mystic', () => {
	it('+1 Enchanted die in the Awakening Phase at every status', () => {
		for (const statusLevel of [0, 1, 2, 3]) {
			const { player } = fire({ 'Dark Mystic': 1 }, 'awakeningPhase', { player: { statusLevel } });
			expect(player.attackDice.map((d) => d.tier)).toEqual(['enchanted']);
		}
	});
	it('face-down: nothing', () => {
		const faceDown = fire({}, 'awakeningPhase', {
			player: { statusLevel: 3, spirits: [spirit(1, { 'Dark Mystic': 1 }, { faceDown: true })] }
		});
		expect(faceDown.player.attackDice).toHaveLength(0);
	});
	it('the normal gain path: the cap of 10 holds', () => {
		const full = Array.from({ length: 10 }, (_, i) => ({ instanceId: `d${i}`, tier: 'basic' as const }));
		const { player } = fire({ 'Dark Mystic': 1 }, 'awakeningPhase', { player: { statusLevel: 3, attackDice: full } });
		expect(player.attackDice).toHaveLength(10);
	});
	it('the old Exalted → Arcane upgrade card is gone', () => {
		const exalted = [{ instanceId: 'e', tier: 'exalted' as const }];
		const { player } = fire({ 'Dark Mystic': 1 }, 'awakeningPhase', { player: { attackDice: exalted } });
		expect(player.pendingDecisions).toHaveLength(0);
		expect(CLASS_DECISIONS['arcaneAdvisorUpgrade']).toBeUndefined();
	});
});
