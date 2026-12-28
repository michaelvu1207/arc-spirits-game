import type { ClassAbility } from './types';

// Fire Fox — "In combat, if another player is at your location, deal 3 more damage." (Wording of
// 2026-12-15; the rule is the same as "In a round when another player is at your location".)
// 3 since 2026-12-24 (Michael: "reduce the damage increase from 4 to 3"; 4 from 2026-11-28). She
// awakens for 2 Fire Runes (again since 2026-12-27, Michael: "firefox should cost 2 fire runes";
// from 24 to 27 December by entering a combat with another player at her location).
// (Michael, 2026-11-26.) Monster fights and player fights; Firetail gives no initiative.

/** Firetail's extra damage in a combat of a round when another player is at this player's location. */
export const FIRETAIL_DAMAGE = 3;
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
