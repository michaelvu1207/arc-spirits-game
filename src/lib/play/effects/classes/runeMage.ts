import { runAction } from '../actions';
import { MAGE_AWAKEN_ARCANE_DICE } from '../../rules';
import type { ClassAbility } from './types';

// Star Aligner (named Aureate Mage until 2026-12-26) — "When I awaken, gain 1 Arcane Attack Dice. In
// [Combat], when your side's rolled attack dice values sum to an even number, double your side's dice
// damage." (Michael, 2026-12-27: "star aligner should only double dice damage".)
// Michael, 2026-12-26 (BALANCE thread): "rename aureate mage to Star Aligner. on awaken gain 1 arcane
// attack. when your side rolled attack dice values sums to an even number, double your side's total
// damage." (the whole damage until 2026-12-27). Until then: "When I awaken, gain 2 Arcane Attack Dice." (3 until 2026-12-03).
//  - The die comes once, when the awakened spirit itself is Star Aligner.
//  - The doubling is in combat.ts (`starAlignerDoubles`): it needs the rolled dice of the whole
//    side, which no single player's effect sees.
// The file keeps its old name.

export const ability: ClassAbility[] = [
	{
		on: 'awakening',
		run(ctx) {
			const slot = (ctx.command as { slotIndex?: number } | undefined)?.slotIndex;
			const awakened = slot == null ? undefined : ctx.player.spirits.find((s) => s.slotIndex === slot);
			if (!awakened || (awakened.classes?.['Star Aligner'] ?? 0) <= 0) return;
			runAction(ctx, { kind: 'gainAttackDice', tier: 'arcane', amount: MAGE_AWAKEN_ARCANE_DICE });
		}
	}
];
