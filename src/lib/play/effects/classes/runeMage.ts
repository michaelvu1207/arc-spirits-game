import type { ClassAbility } from './types';

// Star Aligner (named Aureate Mage until 2026-12-26) — "In [Combat], when your side's rolled attack dice
// values sum to an even number, double your side's dice damage." (Michael, 2026-12-27: "star aligner should
// only double dice damage", and the same day "keep star aligner at 4 runes, but remove the arcane attack
// dice that it gives": until then the text began "When I awaken, gain 1 Arcane Attack Dice.")
// Michael, 2026-12-26 (BALANCE thread): "rename aureate mage to Star Aligner. on awaken gain 1 arcane
// attack. when your side rolled attack dice values sums to an even number, double your side's total
// damage." (the whole damage until 2026-12-27). Until then: "When I awaken, gain 2 Arcane Attack Dice." (3 until 2026-12-03).
//  - The doubling is in combat.ts (`starAlignerDoubles`): it needs the rolled dice of the whole
//    side, which no single player's effect sees.
// The file keeps its old name.

/** Nothing on her awakening since 27 December 2026 (MAGE_AWAKEN_ARCANE_DICE is 0): her doubling lives in combat.ts. */
export const ability: ClassAbility[] = [
];
