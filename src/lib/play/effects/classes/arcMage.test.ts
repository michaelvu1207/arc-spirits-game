import { describe, it, expect } from 'vitest';
import { makePlayer, makeState, spirit } from './testHelpers';
import { applyTrigger } from '../apply';
import { buildEffectContext, EMPTY_CATALOG } from '../context';
import { DECISION_RESOLVERS } from '../decisions';
import { GENERIC_AUGMENT_RUNE_ID } from '../actions';
import { NYRA_REST_KIND, upgradeNyraOptions } from './arcMage';
import { applyGameCommand, buildSessionProjection, createLobbyState } from '../../runtime';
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

	it('keeps repeated generic tokens independently selectable on a multi-augment spirit', () => {
		const generic = GENERIC_AUGMENT_RUNE_ID;
		const first = aug(2, generic, 'Fighter');
		const otherSlot = aug(1, generic);
		const otherRune = aug(2, 'power-augment:Beast');
		const second = aug(2, generic, 'Mystic');
		const p = nyra({ spiritAugmentAttachments: [first, otherSlot, otherRune, second] });
		const state = rest(p);
		const options = cards(p)[0].options;
		expect(options.map((o) => o.id)).toEqual([
			`aug:2:${generic}`, `aug:1:${generic}`, 'aug:2:power-augment:Beast', `aug-copy:1:aug:2:${generic}`, 'no'
		]);
		expect(options[3].label).toContain('Mystic');
		answer(state, p, options[3].id);
		expect(p.spiritAugmentAttachments).toEqual([first, otherSlot, otherRune]);
		expect(exalted(p)).toBe(1);
	});

	it('does not retarget another pending Rest when an earlier copy is discarded', () => {
		const first = aug(2, GENERIC_AUGMENT_RUNE_ID, 'Fighter');
		const second = aug(2, GENERIC_AUGMENT_RUNE_ID, 'Beast');
		const third = aug(2, GENERIC_AUGMENT_RUNE_ID, 'Mystic');
		const p = nyra({ spiritAugmentAttachments: [first, second, third] });
		const state = rest(p);
		applyTrigger(state, 'Red', 'onRest', []);
		const [a, b] = cards(p);
		const [firstId, secondId] = a.options.map((o) => o.id);
		answer(state, p, firstId);
		p.pendingDecisions = [b]; // the runtime closes the answered card
		expect(b.options.some((o) => o.id === firstId)).toBe(false);
		expect(b.options.find((o) => o.id === secondId)?.label).toContain('Beast');
		answer(state, p, secondId);
		expect(p.spiritAugmentAttachments).toEqual([third]);
		expect(exalted(p)).toBe(2);
	});

	it('repairs saved duplicate ids identically for projection and command validation, without adding new choices', () => {
		const first = aug(2, GENERIC_AUGMENT_RUNE_ID, 'Fighter');
		const second = aug(2, GENERIC_AUGMENT_RUNE_ID, 'Beast');
		const p = nyra({ spiritAugmentAttachments: [first, second] });
		rest(p);
		const card = cards(p)[0];
		const firstId = card.options[0].id;
		card.options[1].id = firstId; // pending before the upgrade
		const otherCard = { ...structuredClone(card), kind: 'anotherKind' };
		upgradeNyraOptions(otherCard);
		expect(otherCard.options).toEqual(card.options);
		const later = aug(1, 'later');
		p.spiritAugmentAttachments.push(later);
		const state = createLobbyState({ roomCode: 'TEST', guardianNames: [] });
		state.status = 'active';
		state.phase = 'location';
		state.activeSeats = ['Red'];
		state.players.Red = p;
		const actor = { seatColor: 'Red', role: 'player', displayName: 'Tester', memberId: 'test' } as const;
		const projection = buildSessionProjection(structuredClone(state), actor);
		const projected = projection.players.Red!.pendingDecisions[0];
		const ids = projected.options.map((o) => o.id);
		expect(ids).toEqual([firstId, `aug-copy:1:${firstId}`, 'no']);
		upgradeNyraOptions(projected);
		expect(projected.options.map((o) => o.id)).toEqual(ids);
		const choose = (optionId: string) =>
			applyGameCommand(state, actor, { type: 'resolveDecision', decisionId: card.id, optionId }, EMPTY_CATALOG);
		for (const [i, expected] of [[0, [second, later]], [1, [first, later]], [2, [first, second, later]]] as const) {
			const result = choose(ids[i]);
			if (!result.ok) throw new Error(result.error.message);
			const red = result.state.players.Red!;
			expect(red.spiritAugmentAttachments).toEqual(expected);
			expect(exalted(red)).toBe(i === 2 ? 0 : 1);
			expect(cards(red)).toHaveLength(0);
		}
		expect(choose('aug:1:later')).toMatchObject({ ok: false, error: { code: 'invalid_option' } });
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
