import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { ability } from './childProdigy';
import { fire, makePlayer } from './testHelpers';
import {
	SPIRIT_WORLD_REPEAT,
	battleActionsOf,
	locationRowAllowance,
	monsterDrawsAllowed,
	monsterFightsLeft,
	ABYSS_SUMMON_USED
} from '../../locationInteractions';

/**
 * Star Traveler — "In the [Location] phase, you may do each location interaction up to two times,
 * except at the Arcane Abyss." (Michael, 2026-12-05: "star traveler cannot double actions in the
 * arcane abyss btw").
 *
 * An `onNavigate` breakpoint grants `extraAction SPIRIT_WORLD_REPEAT +1`. `locationRowAllowance`
 * counts it only at a Spirit World location: every row there may resolve twice per round. At the
 * Arcane Abyss it gives no second monster draw, no second battle action and no second Arcane Abyss
 * Summon; it never gives a battle action anywhere.
 */
describe('Star Traveler (onNavigate → one more use of each Spirit World location action)', () => {
	it('grants exactly one extra use on navigate, under its own key', () => {
		const { player } = fire({ 'Star Traveler': 1 }, 'onNavigate');
		expect(player.extraActions[SPIRIT_WORLD_REPEAT]).toBe(1);
		expect(player.extraActions.locationInteraction ?? 0).toBe(0);
	});

	it('surfaces to the player via a log line (no silent no-op)', () => {
		const { log } = fire({ 'Star Traveler': 1 }, 'onNavigate');
		expect(log.some((l) => new RegExp(`extra ${SPIRIT_WORLD_REPEAT} action`, 'i').test(l))).toBe(true);
	});

	it('two uses at each Spirit World location, one at the Arcane Abyss', () => {
		const { player } = fire({ 'Star Traveler': 1 }, 'onNavigate');
		for (const place of ['Forest Region', 'Water Region', 'Fire Region']) expect(locationRowAllowance(player, place)).toBe(2);
		expect(locationRowAllowance(player, 'Arcane Abyss')).toBe(1);
	});

	it('no extra monster draw and no extra battle action', () => {
		const { player } = fire({ 'Star Traveler': 1 }, 'onNavigate');
		expect(monsterDrawsAllowed(player)).toBe(1);
		expect(battleActionsOf(player)).toBe(1);
		expect(monsterFightsLeft(player, true, 1)).toBe(1);
		// After one Arcane Abyss Summon the battle action of the round is gone: no second Summon, no fight.
		player.actionsUsedThisRound = ['row:0', ABYSS_SUMMON_USED];
		expect(monsterFightsLeft(player, true, 1)).toBe(0);
	});

	it('an effect that works everywhere (Tidal Tempo) still counts at the Arcane Abyss', () => {
		const p = makePlayer({ extraActions: { locationInteraction: 1 } } as never);
		expect(locationRowAllowance(p, 'Arcane Abyss')).toBe(2);
		expect(monsterDrawsAllowed(p)).toBe(2);
	});

	it('does not grant the allowance on an unrelated trigger', () => {
		const { player } = fire({ 'Star Traveler': 1 }, 'onTakeDamage');
		expect(player.extraActions[SPIRIT_WORLD_REPEAT] ?? 0).toBe(0);
	});

	it('exposes a declarative onNavigate breakpoint ability', () => {
		// The only ability: the Awakening Phase rune was removed on 2026-11-28.
		expect(ability.map((a) => a.on)).toEqual(['onNavigate']);
		const bp = ability[0].breakpoints![0];
		expect(bp.count).toBe(1);
		expect(bp.actions).toEqual([{ kind: 'extraAction', actionKey: SPIRIT_WORLD_REPEAT, amount: 1 }]);
	});

	it('the printed text', () => {
		const row = (JSON.parse(readFileSync('data/classes.json', 'utf8')) as { name: string; description: string; effect_schema: { effects: { description: string }[] }[] }[]).find((c) => c.name === 'Star Traveler')!;
		expect(row.effect_schema[0].effects[0].description).toBe('In the [Location] phase, you may do each location interaction up to two times, except at the Arcane Abyss.');
		expect(row.description).toBe('Can perform each location interaction up to twice, except at the Arcane Abyss.');
	});
});
