import { describe, it, expect } from 'vitest';
import { makePlayer, makeState, spirit } from './testHelpers';
import { applyTrigger } from '../apply';
import { buildEffectContext } from '../context';
import { DECISION_RESOLVERS } from '../decisions';
import { NYRA_REST_KIND } from './arcMage';
import type { PrivatePlayerState } from '../../types';

// Hero Nyra — "If you are Good, when you Rest, you may discard 1 Spirit Augment or 3 spirits to gain
// 1 Exalted Attack Dice." (Michael, 2026-12-21.) Each Rest makes one card: every placed Spirit
// Augment, every set of three spirits, "No". The three spirits are left in `queuedSpiritDiscards`
// for the runtime, which discards them through the normal discard (rules.test.ts plays that).

const aug = (slot: number, runeId: string, className = 'Beast') => ({ runeId, spiritId: `s${slot}`, spiritSlotIndex: slot, className, classId: `c-${className}` });

function nyra(overrides: Partial<PrivatePlayerState> = {}): PrivatePlayerState {
	return makePlayer({ spirits: [spirit(1, { 'Hero Nyra': 1 }), spirit(2, {}, { name: 'Carrier' })], ...overrides });
}

const rest = (p: PrivatePlayerState) => {
	const state = makeState(p);
	applyTrigger(state, 'Red', 'onRest', []);
	return state;
};
const cards = (p: PrivatePlayerState) => p.pendingDecisions.filter((d) => d.kind === NYRA_REST_KIND);
const answer = (state: ReturnType<typeof makeState>, p: PrivatePlayerState, id: string) =>
	DECISION_RESOLVERS[NYRA_REST_KIND](buildEffectContext({ state, seat: 'Red', player: p, trigger: 'onRest', log: [], traitCount: 1 }), id);
const exalted = (p: PrivatePlayerState) => p.attackDice.filter((d) => d.tier === 'exalted').length;

describe('Hero Nyra', () => {
	it('on Rest with a placed Spirit Augment: a card with that augment and "No"; discarding it gives 1 Exalted die', () => {
		const p = nyra({ spiritAugmentAttachments: [aug(2, 'a')] as never });
		const state = rest(p);
		expect(cards(p)).toHaveLength(1);
		expect(cards(p)[0].options.map((o) => o.id)).toEqual(['aug:2:a', 'no']);
		answer(state, p, 'aug:2:a');
		expect(p.spiritAugmentAttachments).toEqual([]);
		expect(exalted(p)).toBe(1);
		expect(p.spirits).toHaveLength(2);
	});

	it('with three spirits: the set of three is offered; choosing it queues their slots and gives 1 Exalted die', () => {
		const p = nyra({ spirits: [spirit(1, { 'Hero Nyra': 1 }), spirit(2, {}), spirit(4, {})] });
		const state = rest(p);
		expect(cards(p)[0].options.map((o) => o.id)).toEqual(['spirits:1,2,4', 'no']);
		answer(state, p, 'spirits:1,2,4');
		expect(p.queuedSpiritDiscards).toEqual([1, 2, 4]);
		expect(exalted(p)).toBe(1);
	});

	it('four spirits and two augments: 2 augment options, 4 sets of three, "No"', () => {
		const p = nyra({
			spirits: [spirit(1, { 'Hero Nyra': 1 }), spirit(2, {}), spirit(3, {}), spirit(4, {})],
			spiritAugmentAttachments: [aug(2, 'a'), aug(3, 'b', 'Fighter')] as never
		});
		rest(p);
		expect(cards(p)[0].options.map((o) => o.id)).toEqual(['aug:2:a', 'aug:3:b', 'spirits:1,2,3', 'spirits:1,2,4', 'spirits:1,3,4', 'spirits:2,3,4', 'no']);
	});

	it('"No" and a stale answer give nothing', () => {
		const p = nyra({ spiritAugmentAttachments: [aug(2, 'a')] as never });
		const state = rest(p);
		answer(state, p, 'no');
		answer(state, p, 'aug:2:gone');
		answer(state, p, 'spirits:1,2,7');
		expect(exalted(p)).toBe(0);
		expect(p.spiritAugmentAttachments).toHaveLength(1);
		expect(p.queuedSpiritDiscards ?? []).toEqual([]);
	});

	it('no card with fewer than three spirits and no placed augment', () => {
		const p = nyra();
		rest(p);
		expect(cards(p)).toHaveLength(0);
	});

	it('no card on Cultivate, and none while the player is Evil (every Hero ability needs Good)', () => {
		const good = nyra({ spiritAugmentAttachments: [aug(2, 'a')] as never });
		applyTrigger(makeState(good), 'Red', 'onCultivate', []);
		expect(cards(good)).toHaveLength(0);
		const evil = nyra({ statusLevel: 2, statusToken: 'Corrupt', spiritAugmentAttachments: [aug(2, 'a')] } as never);
		rest(evil);
		expect(cards(evil)).toHaveLength(0);
	});
});
