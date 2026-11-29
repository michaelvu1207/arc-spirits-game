import type { ClassAbility } from './types';

/** The most damage Woundreaver adds (1 for each broken Barrier). */
export const WOUNDREAVER_MAX_DAMAGE = 4;

// Woundreaver — "In Combat, deal 1 damage per broken barrier (max 4)."
export const ability: ClassAbility[] = [
	{
		on: 'inCombat',
		breakpoints: [{ count: 1, actions: [{ kind: 'combatBonusFromBrokenBarrier', max: WOUNDREAVER_MAX_DAMAGE }] }]
	}
];
