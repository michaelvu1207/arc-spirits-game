import type { ClassAbility } from './types';

// Acolyte — "When you deal damage to a player, reduce incoming damage by the same quantity."
// (Michael, 2026-11-28; it restored that much Barrier before.) Engine-handled in the PvP exchange
// (`combat.ts` resolveEncounterCombat → strike): the hit on an awakened Acolyte's owner is reduced
// by the damage that player deals in the exchange (its locked roll). Monster combat is not affected.
export const ability: ClassAbility[] = [];
