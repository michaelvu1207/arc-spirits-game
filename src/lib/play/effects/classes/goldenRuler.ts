import type { ClassAbility } from './types';

// Aurelion — "Each Awakening phase, gain 1 VP. If you become Corrupted, you must discard me."
// The VP is a Benefits claim (phases.ts collectBenefitGrants); the discard is in
// effects/corruption.ts. There is no effect-system entry here.
export const ability: ClassAbility[] = [];
