import { describe, it, expect } from 'vitest';
import { fire, makePlayer, ctxFor, spirit } from './testHelpers';
import { ALCHEMIST_AUGMENT_KIND, decisions } from './arcMage';
import { applyTrigger } from '../apply';
import type { AttackDie, PrivatePlayerState } from '../../types';

// Hero Nyra — "When you Cultivate, you may convert 2 of your Spirit Augments into 1 Arcane Attack
// Dice (once a round)." (2 augments since 2026-12-06.) A card lists every pair of placed augments
// ("No" last); the chosen two are removed and give 1 Arcane die. At most one conversion a round.

const MAGE = { runeId: 'aug-mage', spiritId: 's2', spiritSlotIndex: 2, className: 'Aureate Mage', classId: 'c-mage' };
const AUGMENT = { runeId: 'aug-fighter', spiritId: 's2', spiritSlotIndex: 2, className: 'Fighter', classId: 'c-fighter' };

function alchemist(overrides: Partial<PrivatePlayerState> = {}): PrivatePlayerState {
	return makePlayer({
		spirits: [spirit(1, { 'Hero Nyra': 1 }), spirit(2, {}, { name: 'Carrier' })],
		spiritAugmentAttachments: [{ ...AUGMENT }, { ...MAGE }],
		...overrides
	});
}

function basicDice(n: number): AttackDie[] {
	return Array.from({ length: n }, (_, i) => ({ instanceId: `d${i}`, tier: 'basic' as const }));
}

describe('Hero Nyra', () => {
	it('offers the opt-in conversion card on cultivate when two Spirit Augments are placed', () => {
		const { player, log } = fire({ 'Hero Nyra': 1 }, 'onCultivate', {
			player: { spirits: alchemist().spirits, spiritAugmentAttachments: [{ ...AUGMENT }, { ...MAGE }] }
		});
		expect(player.pendingDecisions).toHaveLength(1);
		const dec = player.pendingDecisions[0];
		expect(dec.kind).toBe(ALCHEMIST_AUGMENT_KIND);
		expect(dec.options.map((o) => o.id)).toEqual(['aug:2:aug-fighter|2:aug-mage', 'no']);
		expect(log.some((l) => l.includes('convert 2 Spirit Augments'))).toBe(true);
	});

	it('does NOT offer a card with only one placed augment', () => {
		const { player } = fire({ 'Hero Nyra': 1 }, 'onCultivate', {
			player: { spirits: alchemist().spirits, spiritAugmentAttachments: [{ ...AUGMENT }] }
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

	it('converting removes the two chosen augments and gives 1 Arcane die (other dice untouched)', () => {
		const player = alchemist({ attackDice: [{ instanceId: 'x', tier: 'exalted' }] });
		const ctx = ctxFor(player);
		ctx.state.round = 2;
		decisions[ALCHEMIST_AUGMENT_KIND](ctx, 'aug:2:aug-fighter|2:aug-mage');
		expect(player.spiritAugmentAttachments).toEqual([]);
		expect(player.attackDice.map((d) => d.tier).sort()).toEqual(['arcane', 'exalted']);
		expect(ctx.log).toContain('Hero Nyra: converted the Fighter and Aureate Mage augments into 1 Arcane Attack Dice.');
	});

	it('No does nothing (opt-out)', () => {
		const player = alchemist();
		const ctx = ctxFor(player);
		ctx.state.round = 2;
		decisions[ALCHEMIST_AUGMENT_KIND](ctx, 'no');
		expect(player.spiritAugmentAttachments).toHaveLength(2);
		expect(player.attackDice).toHaveLength(0);
	});

	it('is once a round: a second conversion in the same round is refused, and no new card comes', () => {
		const more = (n: string) => ({ ...AUGMENT, runeId: n, className: 'Beast', classId: 'c-beast' });
		const player = alchemist({ spiritAugmentAttachments: [{ ...AUGMENT }, { ...MAGE }, more('aug-b1'), more('aug-b2')] });
		const ctx = ctxFor(player, { trigger: 'onCultivate' });
		ctx.state.round = 2;
		decisions[ALCHEMIST_AUGMENT_KIND](ctx, 'aug:2:aug-fighter|2:aug-mage');
		decisions[ALCHEMIST_AUGMENT_KIND](ctx, 'aug:2:aug-b1|2:aug-b2');
		expect(player.attackDice).toHaveLength(1);
		expect(player.spiritAugmentAttachments).toHaveLength(2);
		expect(ctx.log).toContain('Hero Nyra: already converted augments this round.');
		applyTrigger(ctx.state, 'Red', 'onCultivate', []);
		expect(player.pendingDecisions).toHaveLength(0);
	});
});
