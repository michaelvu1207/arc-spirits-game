import { describe, expect, it } from 'vitest';
import { fire, spirit } from './testHelpers';
import { awakenedArcaneCount } from './golemOfWishes';

// Fire Queen — "In Combat, deal 2 more damage and take 2 less damage for every awakened Arcane
// spirit you have." (Michael, 2026-12-23; 1 and 1 from 2026-12-21.) Arcane spirits are the spirits of the Arcane Abyss bag
// (cost 7 to 9); Fire Queen (cost 9) counts herself.
const arcane = (slot: number, classes: Record<string, number>, faceDown = false) => ({ ...spirit(slot, classes, { faceDown }), cost: slot === 1 ? 9 : 7 });

describe('Fire Queen', () => {
	it('alone and awake she counts herself: 2 damage, 2 less damage taken, no initiative', () => {
		const { player } = fire({ 'Fire Queen': 1 }, 'inCombat', { player: { spirits: [arcane(1, { 'Fire Queen': 1 })] } });
		expect(player.damageReduction).toBe(2);
		expect(player.combatDamageBonus).toBe(2);
		expect(player.initiative).toBe(0);
	});

	it('counts every awakened Arcane spirit; not a face-down one, not a Spirit World spirit or a Hero', () => {
		const spirits = [
			arcane(1, { 'Fire Queen': 1 }),
			arcane(2, { 'Fire Fairy': 1 }),
			arcane(3, { 'Ash Paladin': 1 }),
			arcane(4, { 'Fire Fox': 1 }, true),
			spirit(5, { Fighter: 1 }),
			{ ...spirit(6, { 'Hero Ivern': 1 }), cost: 1 }
		];
		expect(awakenedArcaneCount({ spirits })).toBe(3);
		const { player } = fire({ 'Fire Queen': 1 }, 'inCombat', { player: { spirits } });
		expect(player.damageReduction).toBe(6);
		expect(player.combatDamageBonus).toBe(6);
	});

	it('a Fire Queen that is not awake gives nothing', () => {
		const { player } = fire({ 'Fire Queen': 1 }, 'inCombat', { player: { spirits: [arcane(1, { 'Fire Queen': 1 }, true), arcane(2, { 'Fire Fairy': 1 })] } });
		expect(player.damageReduction).toBe(0);
		expect(player.combatDamageBonus).toBe(0);
	});
});
