import { describe, it, expect } from 'vitest';
import { makePlayer, makeState, spirit } from './testHelpers';
import { applyTrigger } from '../apply';
import type { PrivatePlayerState } from '../../types';

// Hero Nyra — "If you are Good, when you summon a spirit and discard a spirit with a Spirit Augment
// on it, gain 1 Arcane Attack Dice (once a round)." (Michael, 2026-12-20.) The runtime fires
// `onSpiritSummonReplacement` when a summon takes the place of a spirit on a full board and says
// whether that spirit carried a placed Spirit Augment.

function nyra(overrides: Partial<PrivatePlayerState> = {}): PrivatePlayerState {
	return makePlayer({ spirits: [spirit(1, { 'Hero Nyra': 1 }), spirit(2, {}, { name: 'Carrier' })], ...overrides });
}

const arcane = (p: PrivatePlayerState) => p.attackDice.filter((d) => d.tier === 'arcane').length;

function replace(p: PrivatePlayerState, hadAugment: boolean, round = 3) {
	const state = makeState(p);
	state.round = round;
	const log: string[] = [];
	applyTrigger(state, 'Red', 'onSpiritSummonReplacement', log, {
		summon: { replacedSlotIndex: 2, replacedHadAugment: hadAugment }
	});
	return log;
}

describe('Hero Nyra', () => {
	it('gives 1 Arcane die when the replaced spirit carried a Spirit Augment', () => {
		const p = nyra();
		const log = replace(p, true);
		expect(arcane(p)).toBe(1);
		expect(p.pendingDecisions).toHaveLength(0);
		expect(log.some((l) => l.includes('Hero Nyra'))).toBe(true);
	});

	it('gives nothing when the replaced spirit carried no Spirit Augment', () => {
		const p = nyra();
		replace(p, false);
		expect(arcane(p)).toBe(0);
	});

	it('gives the die once a round, and again in the next round', () => {
		const p = nyra();
		replace(p, true, 3);
		replace(p, true, 3);
		expect(arcane(p)).toBe(1);
		replace(p, true, 4);
		expect(arcane(p)).toBe(2);
	});

	it('gives nothing on Cultivate, however many Spirit Augments are placed', () => {
		const aug = (runeId: string) => ({ runeId, spiritId: 's2', spiritSlotIndex: 2, className: 'Beast', classId: 'c-beast' });
		const p = nyra({ spiritAugmentAttachments: [aug('a'), aug('b'), aug('c')] as never });
		applyTrigger(makeState(p), 'Red', 'onCultivate', []);
		expect(arcane(p)).toBe(0);
		expect(p.pendingDecisions).toHaveLength(0);
		expect(p.spiritAugmentAttachments).toHaveLength(3);
	});

	it('gives nothing while the player is Evil (every Hero ability needs Good)', () => {
		const p = nyra({ statusLevel: 2, statusToken: 'Corrupt' } as never);
		replace(p, true);
		expect(arcane(p)).toBe(0);
	});

	it('gives nothing without an awake Hero Nyra', () => {
		const p = makePlayer({ spirits: [spirit(1, { Fighter: 1 }), spirit(2, {})] });
		replace(p, true);
		expect(arcane(p)).toBe(0);
	});
});
