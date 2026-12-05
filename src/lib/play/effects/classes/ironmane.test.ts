import { describe, it, expect } from 'vitest';
import { ability } from './ironmane';
import { fire, makePlayer } from './testHelpers';
import {
	ABYSS_SUMMON_USED,
	DRAW_AS_BATTLE,
	battleActionsThisRound,
	countMonsterDraw,
	monsterDrawsLeft,
	monsterFightsLeft
} from '../../locationInteractions';

/**
 * Monster Hunter (Hero Ironmane) — "At the Arcane Abyss, instead of drawing a monster card, you may
 * take a battle action." (Michael, 2026-12-05: "instead of drawing a monster card, you may instead
 * do a battle action in place of this action".)
 *
 * An `onNavigate` handler sets `extraActions.drawAsBattle` for the round (`phases.ts` clears
 * `extraActions` each round). With it, a monster draw that is not made counts as a battle action.
 */
const ROUND = 4;

describe('Hero Ironmane: a battle action in place of the monster draw', () => {
	it('sets the flag of the round at the Navigation Reveal, with or without a Power, and only once', () => {
		const { player } = fire({ 'Hero Ironmane': 2 }, 'onNavigate');
		expect(player.extraActions[DRAW_AS_BATTLE]).toBe(1);
		expect(player.extraActions.combat ?? 0).toBe(0);
		const none = fire({ 'Hero Ironmane': 1 }, 'onTakeDamage');
		expect(none.player.extraActions[DRAW_AS_BATTLE] ?? 0).toBe(0);
	});

	it('no draw made: two battle actions; the second one uses up the draw', () => {
		const me = makePlayer({ extraActions: { [DRAW_AS_BATTLE]: 1 } });
		expect(monsterFightsLeft(me, true, ROUND)).toBe(2);
		expect(battleActionsThisRound(me, ROUND)).toBe(2);
		expect(monsterDrawsLeft(me, ROUND)).toBe(1);
		me.actionsUsedThisRound.push('combat');
		expect(monsterFightsLeft(me, true, ROUND)).toBe(1);
		expect(monsterDrawsLeft(me, ROUND)).toBe(1);
		me.actionsUsedThisRound.push(ABYSS_SUMMON_USED);
		expect(monsterFightsLeft(me, true, ROUND)).toBe(0);
		expect(monsterDrawsLeft(me, ROUND)).toBe(0);
		expect(battleActionsThisRound(me, ROUND)).toBe(2);
	});

	it('the draw made: one battle action, as for everyone', () => {
		const me = makePlayer({ extraActions: { [DRAW_AS_BATTLE]: 1 } });
		countMonsterDraw(me, ROUND);
		expect(monsterDrawsLeft(me, ROUND)).toBe(0);
		expect(monsterFightsLeft(me, true, ROUND)).toBe(1);
		me.actionsUsedThisRound.push('combat');
		expect(monsterFightsLeft(me, true, ROUND)).toBe(0);
	});

	it('a draw of an earlier round does not count', () => {
		const me = makePlayer({ extraActions: { [DRAW_AS_BATTLE]: 1 } });
		countMonsterDraw(me, ROUND - 1);
		expect(monsterFightsLeft(me, true, ROUND)).toBe(2);
	});

	it('without Hero Ironmane: one battle action and one draw, independent of each other', () => {
		const me = makePlayer();
		expect(monsterFightsLeft(me, true, ROUND)).toBe(1);
		me.actionsUsedThisRound.push('combat');
		expect(monsterFightsLeft(me, true, ROUND)).toBe(0);
		expect(monsterDrawsLeft(me, ROUND)).toBe(1);
	});

	it('is one onNavigate handler', () => {
		expect(ability).toHaveLength(1);
		expect(ability[0].on).toBe('onNavigate');
		expect(ability[0].run).toBeDefined();
	});
});
