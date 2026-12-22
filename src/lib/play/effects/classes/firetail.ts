import type { ClassAbility } from './types';

// Firetail — "In combat, if another player is at your location, deal 4 more damage." (Wording of
// 2026-12-15; the rule is the same as "In a round when another player is at your location".)
// (4 since 2026-11-28, and Fire Fox costs 2 Fire Runes to awaken.)
// (Michael, 2026-11-26.) Monster fights and player fights; Firetail gives no initiative.

/** Firetail's extra damage in a combat of a round when another player is at this player's location. */
export const FIRETAIL_DAMAGE = 4;
export const ability: ClassAbility[] = [
	{
		on: 'inCombat',
		run(ctx) {
			if (ctx.colocated.length === 0) return;
			ctx.player.combatDamageBonus += FIRETAIL_DAMAGE;
			ctx.log.push(`Fire Fox: another player is at your location — deal ${FIRETAIL_DAMAGE} more damage.`);
		}
	}
];
