import { describe, expect, it } from 'vitest';
import { ctxFor, fire, makePlayer, makeState, spirit } from './testHelpers';
import { applyRest, applyTrigger } from '../apply';
import { decisions, RIDER_UPGRADE_DICE, riderDefaultOption, riderUpgradeTargets } from './rider';
import { setCorruptionDiscardObligation } from '../../types';
import type { DiceTier, PrivatePlayerState } from '../../types';

/** Wolf Rider — "When you Rest, gain 1 [Spirit Augment] or upgrade the weakest 3 attack dice."
 *  (Michael, 2026-12-03.) Until then: "When you navigate to the Mountain Region from a different
 *  location, choose one: restore 3 Barrier, gain 3 Max Barrier, gain 3 Basic Attack Dice, or gain
 *  1 Spirit Augment of your choice." */
const dice = (...tiers: DiceTier[]) => tiers.map((tier, i) => ({ instanceId: `d${i}`, tier }));
const tiers = (player: PrivatePlayerState) => player.attackDice.map((d) => d.tier);
const rider = (patch: Partial<PrivatePlayerState> = {}) =>
	makePlayer({ spirits: [spirit(1, { 'Wolf Rider': 1 })], ...patch });

/** One real Rest (the Forest Region action); returns the Wolf Rider cards. */
function rest(player: PrivatePlayerState, log: string[] = []) {
	applyRest(makeState(player), 'Red', log);
	return player.pendingDecisions.filter((d) => d.kind === 'riderRest');
}

function choose(player: PrivatePlayerState, optionId: string) {
	decisions.riderRest(ctxFor(player), optionId);
}

describe('Wolf Rider', () => {
	it('a Rest gives one card with the two options, ending at Benefits', () => {
		const player = rider();
		const cards = rest(player);
		expect(cards).toHaveLength(1);
		expect(cards[0].options.map((o) => o.id)).toEqual(['augment', 'upgrade']);
		expect(cards[0]).toMatchObject({ source: 'class', expiresAt: 'benefits', expiryOptionId: 'auto' });
	});

	it('the Rest still restores Barrier by status, and the card comes on top of it', () => {
		const player = rider({ barrier: 1, maxBarrier: 8 });
		const log: string[] = [];
		expect(rest(player, log)).toHaveLength(1);
		expect(player.barrier).toBe(5); // Pure: 4
		expect(log.at(-1)).toBe('Rested.');
	});

	it('every Rest gives a card (no "from a different location" condition any more)', () => {
		const player = rider({ navigationDestination: 'Forest Region', previousDestination: 'Forest Region' } as never);
		expect(rest(player)).toHaveLength(1);
		expect(rest(player)).toHaveLength(2);
	});

	it('gain 1 Spirit Augment of your choice (the type is chosen at placement)', () => {
		const player = rider({ attackDice: dice('basic') });
		choose(player, 'augment');
		expect(player.unplacedAugments).toHaveLength(1);
		expect(tiers(player)).toEqual(['basic']);
	});

	it('upgrade: the 3 weakest dice each go up one step; stronger dice are left', () => {
		const player = rider({ attackDice: dice('exalted', 'enchanted', 'basic', 'enchanted', 'basic', 'arcane') });
		choose(player, 'upgrade');
		// basic d2, basic d4 -> enchanted; the first enchanted (d1) -> exalted; d3 stays enchanted.
		expect(tiers(player)).toEqual(['exalted', 'exalted', 'enchanted', 'enchanted', 'enchanted', 'arcane']);
		expect(player.unplacedAugments ?? []).toHaveLength(0);
	});

	it('upgrade never makes an Arcane die: Exalted and Arcane dice are not targets', () => {
		const player = rider({ attackDice: dice('exalted', 'enchanted', 'arcane', 'exalted') });
		expect(riderUpgradeTargets(player).map((d) => d.instanceId)).toEqual(['d1']);
		const log: string[] = [];
		decisions.riderRest({ ...ctxFor(player), log }, 'upgrade');
		expect(tiers(player)).toEqual(['exalted', 'exalted', 'arcane', 'exalted']);
		expect(log).toContain('Wolf Rider: upgraded 1 attack die by one step.');
		expect(tiers(player)).not.toContain('enchanted');
	});

	it(`upgrade moves at most ${RIDER_UPGRADE_DICE} dice, one step each (Basic never jumps to Exalted)`, () => {
		expect(RIDER_UPGRADE_DICE).toBe(3);
		const player = rider({ attackDice: dice('basic', 'basic', 'basic', 'basic', 'basic') });
		choose(player, 'upgrade');
		expect(tiers(player)).toEqual(['enchanted', 'enchanted', 'enchanted', 'basic', 'basic']);
	});

	it('upgrade with nothing to upgrade changes nothing and says so', () => {
		const player = rider({ attackDice: dice('exalted', 'arcane') });
		const log: string[] = [];
		decisions.riderRest({ ...ctxFor(player), log }, 'upgrade');
		expect(tiers(player)).toEqual(['exalted', 'arcane']);
		expect(log).toContain('Wolf Rider: no attack dice can be upgraded.');
	});

	it('unanswered (bots): the engine upgrades when a die can go up, else gives the augment', () => {
		expect(riderDefaultOption(makePlayer({ attackDice: dice('basic') }))).toBe('upgrade');
		expect(riderDefaultOption(makePlayer({ attackDice: dice('exalted', 'arcane') }))).toBe('augment');
		expect(riderDefaultOption(makePlayer({ attackDice: [] }))).toBe('augment');
		const upgrader = rider({ attackDice: dice('basic', 'enchanted') });
		choose(upgrader, 'auto');
		expect([tiers(upgrader), (upgrader.unplacedAugments ?? []).length]).toEqual([['enchanted', 'exalted'], 0]);
		const noDice = rider();
		choose(noDice, 'auto');
		expect(noDice.unplacedAugments).toHaveLength(1);
	});

	it('face-down Rider: a Rest gives no card', () => {
		const player = makePlayer({ spirits: [spirit(1, { 'Wolf Rider': 1 }, { faceDown: true })] });
		expect(rest(player)).toHaveLength(0);
	});

	it('the old rule is gone: navigating to the Mountain Region gives no card', () => {
		for (const previousDestination of [null, 'Forest Region']) {
			const player = rider({ navigationDestination: 'Mountain Region' as never, previousDestination } as never);
			applyTrigger(makeState(player), 'Red', 'onNavigate', []);
			expect(player.pendingDecisions).toHaveLength(0);
		}
	});

	it('only a Rest gives a card: a Cultivate gives none', () => {
		const player = rider();
		applyTrigger(makeState(player), 'Red', 'onCultivate', []);
		expect(player.pendingDecisions).toHaveLength(0);
	});

	it('an older rule stays gone: a Rider does not lower the corruption sacrifice', () => {
		const { player } = fire({ 'Wolf Rider': 1 }, 'onRest', {
			player: { spirits: [spirit(1, { 'Wolf Rider': 1 }), spirit(2, {})] }
		});
		setCorruptionDiscardObligation(player, undefined, { statusBefore: 0 });
		expect(player.pendingCorruptionDiscard?.count).toBe(1);
	});
});
