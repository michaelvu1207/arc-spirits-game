/**
 * Hero Ironmane — "If you are Good, when you Rest, you may discard 4 other spirits to gain 1
 * Initiative Die permanently (once a game)." (Michael, 2026-12-23.) From 2026-12-15 it was 5 or more
 * spirits discarded in one round; until that day a monster draw at the Arcane Abyss could be used
 * as a battle action. Each Rest makes one card: every set of four other spirits, and "No". The four
 * spirits are left in `queuedSpiritDiscards` for the runtime, which discards them through the
 * normal discard.
 */

import { describe, it, expect } from 'vitest';
import { applyTrigger } from '../apply';
import { buildEffectContext } from '../context';
import { DECISION_RESOLVERS } from '../decisions';
import { DRAW_AS_BATTLE } from '../../locationInteractions';
import { ability, IRONMANE_DISCARDS, IRONMANE_REST_KIND } from './ironmane';
import { makePlayer, makeState, spirit } from './testHelpers';
import type { PrivatePlayerState } from '../../types';

/** Hero Ironmane in slot 1 and `others` plain spirits in the slots after it. */
function ironmane(others: number, over: Partial<PrivatePlayerState> = {}): PrivatePlayerState {
	const rest = Array.from({ length: others }, (_, i) => spirit(i + 2, { Beast: 1 }, { name: `Spirit ${i + 2}` }));
	return makePlayer({ spirits: [spirit(1, { 'Hero Ironmane': 1 }), ...rest], ...over });
}

const rest = (p: PrivatePlayerState) => {
	const state = makeState(p);
	applyTrigger(state, 'Red', 'onRest', []);
	return state;
};
const cards = (p: PrivatePlayerState) => p.pendingDecisions.filter((d) => d.kind === IRONMANE_REST_KIND);
const answer = (state: ReturnType<typeof makeState>, p: PrivatePlayerState, id: string) =>
	DECISION_RESOLVERS[IRONMANE_REST_KIND](buildEffectContext({ state, seat: 'Red', player: p, trigger: 'onRest', log: [], traitCount: 1 }), id);

describe('Hero Ironmane (on Rest: 4 other spirits for an Initiative Die)', () => {
	it('on Rest with 4 other spirits: one card with that set and "No"; taking it gives 1 Initiative Die', () => {
		expect(IRONMANE_DISCARDS).toBe(4);
		expect(ability.map((x) => x.on)).toEqual(['onRest']);
		const p = ironmane(4);
		const state = rest(p);
		expect(cards(p)).toHaveLength(1);
		expect(cards(p)[0].options.map((o) => o.id)).toEqual(['spirits:2,3,4,5', 'no']);
		answer(state, p, 'spirits:2,3,4,5');
		expect(p.extraInitiativeDice).toBe(1);
		expect(p.queuedSpiritDiscards).toEqual([2, 3, 4, 5]);
	});

	it('Hero Ironmane is never one of the four: with 3 other spirits there is no card', () => {
		const p = ironmane(3);
		rest(p);
		expect(cards(p)).toHaveLength(0);
	});

	it('with 6 other spirits the card has every set of four (15) and "No"; face-down spirits count', () => {
		const p = ironmane(6);
		p.spirits[2].isFaceDown = true;
		rest(p);
		const ids = cards(p)[0].options.map((o) => o.id);
		expect(ids).toHaveLength(16);
		expect(ids[0]).toBe('spirits:2,3,4,5');
		expect(ids).toContain('spirits:4,5,6,7');
		expect(ids.every((id) => id === 'no' || !id.slice(8).split(',').includes('1'))).toBe(true);
	});

	it('"No" changes nothing, and the card comes again on the next Rest', () => {
		const p = ironmane(4);
		const state = rest(p);
		answer(state, p, 'no');
		expect(p.extraInitiativeDice ?? 0).toBe(0);
		expect(p.queuedSpiritDiscards ?? []).toEqual([]);
		p.pendingDecisions = [];
		rest(p);
		expect(cards(p)).toHaveLength(1);
	});

	it('once a game: after the die is gained no later Rest makes a card', () => {
		const p = ironmane(6);
		const state = rest(p);
		answer(state, p, 'spirits:2,3,4,5');
		p.pendingDecisions = [];
		rest(p);
		expect(cards(p)).toHaveLength(0);
		// A card answered twice gives no second die.
		answer(state, p, 'spirits:2,3,6,7');
		expect(p.extraInitiativeDice).toBe(1);
	});

	it('the die adds to Ash Paladin\'s', () => {
		const p = ironmane(4, { extraInitiativeDice: 1 });
		const state = rest(p);
		answer(state, p, 'spirits:2,3,4,5');
		expect(p.extraInitiativeDice).toBe(2);
	});

	it('nothing while Corrupt or Fallen, or while the Hero is face-down or not on the board', () => {
		for (const statusLevel of [2, 3]) {
			const evil = ironmane(4, { statusLevel });
			rest(evil);
			expect(cards(evil)).toHaveLength(0);
		}
		const tainted = ironmane(4, { statusLevel: 1 });
		rest(tainted);
		expect(cards(tainted)).toHaveLength(1);
		const faceDown = ironmane(4);
		faceDown.spirits[0].isFaceDown = true;
		rest(faceDown);
		expect(cards(faceDown)).toHaveLength(0);
		const none = makePlayer({ spirits: [2, 3, 4, 5, 6].map((n) => spirit(n, { Beast: 1 })) });
		rest(none);
		expect(cards(none)).toHaveLength(0);
	});

	it('spirits that are gone, the Hero itself, or a wrong number of spirits give nothing', () => {
		const p = ironmane(4);
		const state = rest(p);
		answer(state, p, 'spirits:2,3,4,7');
		answer(state, p, 'spirits:1,2,3,4');
		answer(state, p, 'spirits:2,3,4');
		answer(state, p, 'spirits:2,2,3,4');
		expect(p.extraInitiativeDice ?? 0).toBe(0);
		expect(p.queuedSpiritDiscards ?? []).toEqual([]);
	});

	it('two awake copies give one die each, on two Rests', () => {
		const p = makePlayer({
			spirits: [spirit(1, { 'Hero Ironmane': 1 }), spirit(2, { 'Hero Ironmane': 1 }), ...[3, 4, 5, 6].map((n) => spirit(n, { Beast: 1 }))]
		});
		const state = rest(p);
		expect(cards(p)).toHaveLength(1);
		answer(state, p, 'spirits:3,4,5,6');
		expect(p.extraInitiativeDice).toBe(1);
		expect(p.ironmaneDiceGained).toBe(1);
	});

	it('no longer turns a monster draw into a battle action', () => {
		const p = ironmane(0);
		applyTrigger(makeState(p), 'Red', 'onNavigate', [], {});
		expect(p.extraActions?.[DRAW_AS_BATTLE] ?? 0).toBe(0);
	});
});
