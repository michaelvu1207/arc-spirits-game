import type { ClassAbility } from './types';

/** Hero Ironmane's reduction of each hit in a combat in which the owner has 0 initiative. */
export const IRONMANE_REDUCTION = 2;

// Monster Hunter (Hero Ironmane) — "If you are Good, in Combat, if you have 0 initiative, reduce
// incoming damage by 2." (Michael, 2026-12-23: "hero ironmane's ability should be that if you have
// zero initiative this turn, reduce incoming damage by 2".) It replaces the Initiative Die: earlier
// that day for 4 other spirits discarded on a Rest, from 2026-12-15 for 5 spirits discarded in one
// round. Until 2026-12-15: at the Arcane Abyss a monster draw could be used as a battle action
// (`DRAW_AS_BATTLE` in locationInteractions.ts; nothing sets that key any more).
//  - The initiative is the one of this combat, like Elk Guardian's (its opposite: Elk Guardian needs
//    at least 1): in a monster fight the player's own, in a fight between players the pooled
//    initiative of the player's side (`player.initiative`).
//  - Every hit of that combat is 2 less. A hit outside a combat carries no combat initiative and is
//    not reduced.
// Readings, not his words: "this turn" is the combat; against monsters and players alike.
// A Hero gives no class count while the player is Evil (apply.ts), so it works for Good players only.
export const ability: ClassAbility[] = [
	{
		on: 'onTakeDamage',
		run(ctx) {
			const inCombat =
				ctx.combat?.vsMonster === true || ctx.combat?.opponentInitiative != null || (ctx.combat?.opponent ?? ctx.opponent) != null;
			if (!inCombat) return;
			if ((ctx.player.initiative ?? 0) !== 0) return;
			ctx.player.damageReduction += IRONMANE_REDUCTION;
			ctx.log.push(`Hero Ironmane: you have 0 initiative — take ${IRONMANE_REDUCTION} less damage.`);
		}
	}
];
