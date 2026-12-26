import type { ClassAbility } from './types';

/** Shadow Fighter's extra damage in a combat in which its owner has 0 initiative. */
export const SHADOW_FIGHTER_NO_INITIATIVE_DAMAGE = 3;

// Assassin (Shadow Fighter) — "In [Combat], if you have 0 initiative, deal 3 more damage."
// (Michael, 2026-12-26, BALANCE thread: "shadow fighter should be that if you have 0 initiative, deal
// 3 more damage instead of its current ability". Until then, from 2026-12-05: "In [Combat], if you
// have at least 1 initiative, deal 5 more damage.")
//  - The initiative is the owner's in that combat: the initiative die in a monster fight, the
//    side's initiative in a combat between players (the same number Hero Ivern and Hero Ironmane
//    read).
//  - It fires after the initiative of the combat is known (`onInitiative`), before the attack roll.
export const ability: ClassAbility[] = [
	{
		on: 'onInitiative',
		run(ctx) {
			if ((ctx.player.initiative ?? 0) > 0) return;
			ctx.player.combatDamageBonus += SHADOW_FIGHTER_NO_INITIATIVE_DAMAGE;
			ctx.log.push(`Shadow Fighter: you have 0 initiative — ${SHADOW_FIGHTER_NO_INITIATIVE_DAMAGE} more damage.`);
		}
	}
];
