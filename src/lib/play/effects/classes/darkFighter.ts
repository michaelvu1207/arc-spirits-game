import type { ClassAbility } from './types';

/** Moon Mercenary's extra damage in a combat in which its owner has at least 1 initiative. */
export const MERCENARY_INITIATIVE_DAMAGE = 5;

// Assassin (Moon Mercenary) — "In combat, if you have at least 1 initiative, deal 5 more damage."
// (Michael, 2026-12-05: "moon mercenary should be gain 5 damage if you have the initiative";
// Powers leave the game, so both older halves are gone: 5 damage when a Power is used, and a Power
// gained when an enemy is defeated.)
//  - "Have the initiative" is read as the engine reads "gain the initiative" (Mystic, Firecracker):
//    at least 1 initiative. The other reading, more initiative than the enemy, is one line here.
//  - It fires after the initiative of the combat is known (`onInitiative`), before the attack roll.
export const ability: ClassAbility[] = [
	{
		on: 'onInitiative',
		run(ctx) {
			if ((ctx.player.initiative ?? 0) <= 0) return;
			ctx.player.combatDamageBonus += MERCENARY_INITIATIVE_DAMAGE;
			ctx.log.push(`Moon Mercenary: you have at least 1 initiative — ${MERCENARY_INITIATIVE_DAMAGE} more damage.`);
		}
	}
];
