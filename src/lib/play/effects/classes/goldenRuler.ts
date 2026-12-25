import type { ClassAbility } from './types';

// Aurelion — "Each [Awakening] phase, if you are Good, gain 1 VP." (Michael, 2026-12-24; the
// discard of 2026-12-06, "If you are not Good, discard me.", is gone.)
// The VP is a Benefits claim (phases.ts collectBenefitGrants). There is no effect-system entry here.
export const ability: ClassAbility[] = [];
