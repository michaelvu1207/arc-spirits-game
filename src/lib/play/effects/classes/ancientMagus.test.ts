/**
 * Solar Guardian — "For every Sun spirit you have, reduce incoming damage by 1 and deal 1 more damage."
 * (Michael, 14 December 2026; the relic ability is gone.)
 */

import { describe, expect, it } from 'vitest';
import { attackAverage } from '../../combat';
import { ability, sunSpiritCount } from './ancientMagus';
import { ctxFor, fire, makePlayer } from './testHelpers';

const spirit = (slotIndex: number, origin: string, classes: Record<string, number> = {}, isFaceDown = false) =>
	({ id: `s-${slotIndex}`, name: `Spirit ${slotIndex}`, cost: 7, slotIndex, classes, origins: { [origin]: 1 }, isFaceDown }) as never;

/** Solar Guardian (a Sun spirit herself) with `sun` more awake Sun spirits and one Moon spirit. */
const board = (sun: number) => [
	spirit(1, 'Sun', { 'Solar Guardian': 1 }),
	...Array.from({ length: sun }, (_, i) => spirit(i + 2, 'Sun')),
	spirit(7, 'Moon')
];

describe('Solar Guardian', () => {
	it('acts when damage is taken and in every combat; no relic on awakening any more', () => {
		expect(ability.map((a) => a.on)).toEqual(['onTakeDamage', 'inCombat']);
	});

	it('counts awake Sun spirits, herself included; not face-down ones, not other origins', () => {
		expect(sunSpiritCount({ spirits: board(2) })).toBe(3);
		expect(sunSpiritCount({ spirits: [...board(0), spirit(3, 'Sun', {}, true)] })).toBe(1);
	});

	it('takes 1 less damage for every Sun spirit, on top of other reduction', () => {
		const player = makePlayer({ spirits: board(2), damageReduction: 2 });
		const ctx = ctxFor(player, { trigger: 'onTakeDamage' });
		ability[0].run!(ctx);
		expect(player.damageReduction).toBe(5);
		expect(ctx.log.join('\n')).toMatch(/Solar Guardian: 3 Sun Spirit\(s\) reduce incoming damage by 3/);
	});

	it('deals 1 more damage for every Sun spirit in every combat (the handler has no monster-only condition)', () => {
		const monster = fire({ 'Solar Guardian': 1 }, 'inCombat', { player: { spirits: board(2), combatDamageBonus: 0 } });
		expect(monster.player.combatDamageBonus).toBe(3);
		const fewer = fire({ 'Solar Guardian': 1 }, 'inCombat', { player: { spirits: board(1), combatDamageBonus: 0 } });
		expect(fewer.player.combatDamageBonus).toBe(2);
	});

	it('relics no longer matter', () => {
		const { player } = fire({ 'Solar Guardian': 1 }, 'onTakeDamage', {
			player: { spirits: board(0), damageReduction: 0, mats: [{ slotIndex: 1, hasRune: true, name: 'Teapot', type: 'relic' }] }
		});
		expect(player.damageReduction).toBe(1); // herself only
	});

	it('is in the average attack', () => {
		const player = makePlayer({ spirits: board(2), attackDice: [] });
		expect(attackAverage(player).parts).toContainEqual({ source: 'Solar Guardian', amount: 3 });
	});
});
