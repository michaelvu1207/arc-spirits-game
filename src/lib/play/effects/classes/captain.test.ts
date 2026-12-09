/**
 * Captain — "In combat, deal 1 more damage for every other Hero." (Michael, 2026-12-05: "hero
 * captain should be gain 1 damage for every OTHER hero in your team".) Awake Heroes count; the
 * Captain does not count itself.
 */

import { describe, it, expect } from 'vitest';
import { ability, captainDamage } from './captain';
import { fire, makePlayer, spirit } from './testHelpers';

/** A Captain and `others` more awake Heroes. */
function team(others: number, faceDownOthers = 0) {
	const spirits = [spirit(1, { 'Hero Captain': 1 })];
	for (let i = 0; i < others; i += 1) spirits.push(spirit(2 + i, { 'Hero Ivern': 1 }));
	for (let i = 0; i < faceDownOthers; i += 1) spirits.push(spirit(10 + i, { 'Hero Nyra': 1 }, { faceDown: true }));
	return spirits;
}

describe('Hero Captain (1 more damage for every other Hero)', () => {
	it('alone: nothing', () => {
		const { player, log } = fire({ 'Hero Captain': 1 }, 'inCombat', { player: { spirits: team(0) } });
		expect(player.combatDamageBonus).toBe(0);
		expect(log.some((l) => l.includes('Hero Captain'))).toBe(false);
	});

	it('two other Heroes: 2 more damage; a Hero that is face-down and a spirit that is no Hero do not count', () => {
		const spirits = [...team(2, 1), spirit(20, { 'Fire Queen': 1 })];
		const { player, log } = fire({ 'Hero Captain': 1 }, 'inCombat', { player: { spirits } });
		// Fire Queen adds its own 6.
		expect(player.combatDamageBonus).toBe(2 + 6);
		expect(log).toContain('Hero Captain: 2 more damage for the other Heroes.');
	});

	it('a Hero by the old Human Enclave origin counts too', () => {
		const spirits = [spirit(1, { 'Hero Captain': 1 }), spirit(2, {}, { origins: { 'Human Enclave': 1 } })];
		expect(fire({ 'Hero Captain': 1 }, 'inCombat', { player: { spirits } }).player.combatDamageBonus).toBe(1);
	});

	it('two Captains each count the other', () => {
		const spirits = [spirit(1, { 'Hero Captain': 1 }), spirit(2, { 'Hero Captain': 1 }), spirit(3, { 'Hero Zarek': 1 })];
		expect(captainDamage(makePlayer({ spirits }), 2)).toBe(4);
		expect(fire({ 'Hero Captain': 1 }, 'inCombat', { player: { spirits } }).player.combatDamageBonus).toBe(4);
	});

	it('no Power after a kill, no Cultivate or discard clause', () => {
		expect(ability.map((x) => x.on)).toEqual(['inCombat']);
		const killed = fire({ 'Hero Captain': 1 }, 'onMonsterKill');
		expect(killed.player.powerInventory ?? []).toHaveLength(0);
		expect(fire({ 'Hero Captain': 1 }, 'onSpiritDiscard').player.attackDice).toHaveLength(0);
	});
});
