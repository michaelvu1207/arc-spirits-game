import type { ClassAbility } from './types';

// Root Druid — "When you upgrade an attack dice to an Exalted Attack Dice, you may gain 1 Exalted
// Attack Dice from the supply." (Michael, 2026-12-15.) Engine-handled where dice are upgraded
// (effects/actions.ts `druidAfterUpgrade`, called by `upgradeDice` and by Wolf Rider's upgrade):
// one die for each die that became Exalted, within the dice cap, taken automatically. The die from
// the supply is gained, not upgraded, so it does not cause this again. Nothing fires on a trigger
// here. Until 2026-12-15: one more die when an Exalted die was gained.
export const ability: ClassAbility[] = [];
