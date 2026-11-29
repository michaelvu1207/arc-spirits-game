import type { ClassAbility } from './types';

/** Titan's flat damage in every combat (also in the average attack shown to players). */
export const TITAN_DAMAGE = 6;

// Titan — "When you take damage, take 6 less. Gain 6 damage." Titan gives no initiative.
export const ability: ClassAbility[] = [
	{
		on: 'inCombat',
		breakpoints: [
			{
				count: 1,
				actions: [
					{ kind: 'reduceIncomingDamage', amount: 6 },
					{ kind: 'combatBonus', amount: TITAN_DAMAGE }
				]
			}
		]
	}
];
