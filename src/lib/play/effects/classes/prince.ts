import type { ClassAbility } from './types';

// Prince — "When your side has more initiative than the enemy, deal 3 more damage." (3 since
// 2026-11-28; rules.ts PRINCE_DAMAGE.)
// Engine-handled in combat.ts (`strikeFirstDamageBonus`): more damage for this player when their
// side strikes first in a PvP exchange, or when they attack first against a monster (monsters
// otherwise strike first). A tied, simultaneous exchange is not "first".
export const ability: ClassAbility[] = [];
