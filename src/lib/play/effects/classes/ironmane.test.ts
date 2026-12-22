/**
 * Hero Ironmane — "If you are Good, once you have discarded 5 or more spirits in one round (not
 * through corruption), gain 1 Initiative Die permanently." (Michael, 2026-12-15.) Until that day: a monster
 * draw at the Arcane Abyss could be used as a battle action.
 */

import { describe, it, expect } from 'vitest';
import { applyTrigger } from '../apply';
import { DRAW_AS_BATTLE } from '../../locationInteractions';
import { ability, checkIronmane, noteSpiritDiscarded, IRONMANE_DISCARDS } from './ironmane';
import { makePlayer, makeState, spirit } from './testHelpers';

const ironmane = (over: Parameters<typeof makePlayer>[0] = {}) =>
	makePlayer({ spirits: [spirit(1, { 'Hero Ironmane': 1 })], ...over });

describe('Hero Ironmane (an Initiative Die after 5 spirits discarded)', () => {
	it('the fifth discard gives 1 Initiative Die; earlier ones give nothing', () => {
		expect(IRONMANE_DISCARDS).toBe(5);
		const player = ironmane();
		const log: string[] = [];
		for (let i = 0; i < 4; i += 1) noteSpiritDiscarded(player, log);
		expect(player.extraInitiativeDice ?? 0).toBe(0);
		expect(log).toHaveLength(0);
		noteSpiritDiscarded(player, log);
		expect(player.spiritsDiscarded).toBe(5);
		expect(player.extraInitiativeDice).toBe(1);
		expect(log[0]).toContain('Hero Ironmane');
	});

	it('only once: later discards give no second die', () => {
		const player = ironmane();
		for (let i = 0; i < 9; i += 1) noteSpiritDiscarded(player, []);
		expect(player.extraInitiativeDice).toBe(1);
	});

	it('the die adds to Ash Paladin\'s', () => {
		const player = ironmane({ extraInitiativeDice: 1, spiritsDiscarded: 4 });
		noteSpiritDiscarded(player, []);
		expect(player.extraInitiativeDice).toBe(2);
	});

	it('nothing while Corrupt or Fallen, or while the Hero is face-down or not on the board', () => {
		for (const statusLevel of [2, 3]) {
			const evil = ironmane({ statusLevel, spiritsDiscarded: 4 });
			noteSpiritDiscarded(evil, []);
			expect(evil.extraInitiativeDice ?? 0).toBe(0);
		}
		const tainted = ironmane({ statusLevel: 1, spiritsDiscarded: 4 });
		noteSpiritDiscarded(tainted, []);
		expect(tainted.extraInitiativeDice).toBe(1);
		const faceDown = makePlayer({ spirits: [spirit(1, { 'Hero Ironmane': 1 }, { faceDown: true })], spiritsDiscarded: 4 });
		noteSpiritDiscarded(faceDown, []);
		expect(faceDown.extraInitiativeDice ?? 0).toBe(0);
		const none = makePlayer({ spirits: [spirit(1, { Beast: 1 })], spiritsDiscarded: 4 });
		noteSpiritDiscarded(none, []);
		expect(none.extraInitiativeDice ?? 0).toBe(0);
	});

	it('a Hero Ironmane that awakens after the fifth discard gives the die at once', () => {
		expect(ability.map((x) => x.on)).toEqual(['awakening']);
		const player = ironmane({ spiritsDiscarded: 6 });
		const log: string[] = [];
		applyTrigger(makeState(player), 'Red', 'awakening', log, {});
		expect(player.extraInitiativeDice).toBe(1);
		// A second awakening of another spirit does not give it again.
		applyTrigger(makeState(player), 'Red', 'awakening', log, {});
		expect(player.extraInitiativeDice).toBe(1);
	});

	it('two awake copies give one die each', () => {
		const player = makePlayer({
			spirits: [spirit(1, { 'Hero Ironmane': 1 }), spirit(2, { 'Hero Ironmane': 1 })],
			spiritsDiscarded: 5
		});
		checkIronmane(player, []);
		expect(player.extraInitiativeDice).toBe(2);
		checkIronmane(player, []);
		expect(player.extraInitiativeDice).toBe(2);
	});

	it('the count is for one round: discards of earlier rounds are gone (phases.ts sets it to 0)', () => {
		const player = ironmane();
		for (let i = 0; i < 4; i += 1) noteSpiritDiscarded(player, []);
		player.spiritsDiscarded = 0; // a new round starts
		for (let i = 0; i < 4; i += 1) noteSpiritDiscarded(player, []);
		expect(player.extraInitiativeDice ?? 0).toBe(0);
		noteSpiritDiscarded(player, []);
		expect(player.extraInitiativeDice).toBe(1);
	});

	it('no longer turns a monster draw into a battle action', () => {
		const player = ironmane();
		applyTrigger(makeState(player), 'Red', 'onNavigate', [], {});
		expect(player.extraActions?.[DRAW_AS_BATTLE] ?? 0).toBe(0);
	});
});
