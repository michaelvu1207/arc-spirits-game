import { describe, it, expect } from 'vitest';
import { fire, makePlayer, ctxFor, spirit } from './testHelpers';
import { ALCHEMIST_AUGMENT_KIND, decisions } from './arcMage';
import { applyTrigger } from '../apply';
import type { AttackDie, PrivatePlayerState } from '../../types';

// Hero Nyra — "When you Cultivate, you may discard 3 of your Spirit Augments to gain 2 Arcane
// Attack Dice (once a round)." (3 for 2 since 2026-12-16.) A card lists every set of three placed
// augments ("No" last); the chosen three are removed and give 2 Arcane dice. Once a round.

const MAGE = { runeId: 'aug-mage', spiritId: 's2', spiritSlotIndex: 2, className: 'Aureate Mage', classId: 'c-mage' };
const THIRD = { runeId: 'aug-beast', spiritId: 's2', spiritSlotIndex: 2, className: 'Beast', classId: 'c-beast' };
const AUGMENT = { runeId: 'aug-fighter', spiritId: 's2', spiritSlotIndex: 2, className: 'Fighter', classId: 'c-fighter' };

function alchemist(overrides: Partial<PrivatePlayerState> = {}): PrivatePlayerState {
	return makePlayer({
		spirits: [spirit(1, { 'Hero Nyra': 1 }), spirit(2, {}, { name: 'Carrier' })],
		spiritAugmentAttachments: [{ ...AUGMENT }, { ...MAGE }, { ...THIRD }],
		...overrides
	});
}

function basicDice(n: number): AttackDie[] {
	return Array.from({ length: n }, (_, i) => ({ instanceId: `d${i}`, tier: 'basic' as const }));
}

describe('Hero Nyra', () => {
	it('offers the opt-in conversion card on cultivate when three Spirit Augments are placed', () => {
		const { player, log } = fire({ 'Hero Nyra': 1 }, 'onCultivate', {
			player: { spirits: alchemist().spirits, spiritAugmentAttachments: [{ ...AUGMENT }, { ...MAGE }, { ...THIRD }] }
		});
		expect(player.pendingDecisions).toHaveLength(1);
		const dec = player.pendingDecisions[0];
		expect(dec.kind).toBe(ALCHEMIST_AUGMENT_KIND);
		expect(dec.options.map((o) => o.id)).toEqual(['aug:2:aug-fighter|2:aug-mage|2:aug-beast', 'no']);
		expect(log.some((l) => l.includes('discard 3 Spirit Augments'))).toBe(true);
	});

	it('does NOT offer a card with only two placed augments', () => {
		const { player } = fire({ 'Hero Nyra': 1 }, 'onCultivate', {
			player: { spirits: alchemist().spirits, spiritAugmentAttachments: [{ ...AUGMENT }, { ...MAGE }] }
		});
		expect(player.pendingDecisions).toHaveLength(0);
	});

	it('does NOT offer a card without a placed augment, however many dice are held', () => {
		const { player } = fire({ 'Hero Nyra': 1 }, 'onCultivate', {
			player: { attackDice: basicDice(8) }
		});
		expect(player.pendingDecisions).toHaveLength(0);
	});

	it('does not offer the card on a non-cultivate trigger', () => {
		const { player } = fire({ 'Hero Nyra': 1 }, 'awakening', {
			player: { spirits: alchemist().spirits, spiritAugmentAttachments: [{ ...AUGMENT }] }
		});
		expect(player.pendingDecisions).toHaveLength(0);
	});

	it('converting removes the three chosen augments and gives 2 Arcane dice (other dice untouched)', () => {
		const player = alchemist({ attackDice: [{ instanceId: 'x', tier: 'exalted' }] });
		const ctx = ctxFor(player);
		ctx.state.round = 2;
		decisions[ALCHEMIST_AUGMENT_KIND](ctx, 'aug:2:aug-fighter|2:aug-mage|2:aug-beast');
		expect(player.spiritAugmentAttachments).toEqual([]);
		expect(player.attackDice.map((d) => d.tier).sort()).toEqual(['arcane', 'arcane', 'exalted']);
		expect(ctx.log).toContain('Hero Nyra: discarded the Fighter, Aureate Mage and Beast augments for 2 Arcane Attack Dice.');
	});

	it('No does nothing (opt-out)', () => {
		const player = alchemist();
		const ctx = ctxFor(player);
		ctx.state.round = 2;
		decisions[ALCHEMIST_AUGMENT_KIND](ctx, 'no');
		expect(player.spiritAugmentAttachments).toHaveLength(3);
		expect(player.attackDice).toHaveLength(0);
	});

	it('is once a round: a second conversion in the same round is refused, and no new card comes', () => {
		const more = (n: string) => ({ ...AUGMENT, runeId: n, className: 'Beast', classId: 'c-beast' });
		const player = alchemist({ spiritAugmentAttachments: [{ ...AUGMENT }, { ...MAGE }, { ...THIRD }, more('aug-b1'), more('aug-b2'), more('aug-b3')] });
		const ctx = ctxFor(player, { trigger: 'onCultivate' });
		ctx.state.round = 2;
		decisions[ALCHEMIST_AUGMENT_KIND](ctx, 'aug:2:aug-fighter|2:aug-mage|2:aug-beast');
		decisions[ALCHEMIST_AUGMENT_KIND](ctx, 'aug:2:aug-b1|2:aug-b2|2:aug-b3');
		expect(player.attackDice).toHaveLength(2);
		expect(player.spiritAugmentAttachments).toHaveLength(3);
		expect(ctx.log).toContain('Hero Nyra: already converted augments this round.');
		applyTrigger(ctx.state, 'Red', 'onCultivate', []);
		expect(player.pendingDecisions).toHaveLength(0);
	});
});
