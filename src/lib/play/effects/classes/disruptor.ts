import type { ClassAbility, ClassHandler } from './types';

/** Elk Guardian's reduction of each hit in a combat in which the owner has initiative. */
export const ELK_GUARDIAN_REDUCTION = 2;

/**
 * Elk Guardian — "In combat, if you have at least 1 initiative, reduce incoming damage by 2."
 * (Michael, 15 December 2026: "If you have at least one initiative, reduce incoming damage by 2."
 * From 3 December 2026 until then the damage was halved.) The initiative is the one of this combat:
 * in a monster fight the player's own, in a fight between players the pooled initiative of the
 * player's side (`player.initiative`). A hit outside a combat carries no combat initiative and is
 * not reduced.
 */
const disruptorOnTakeDamage: ClassHandler = (ctx) => {
	const inCombat =
		ctx.combat?.vsMonster === true || ctx.combat?.opponentInitiative != null || (ctx.combat?.opponent ?? ctx.opponent) != null;
	if (!inCombat) return;
	if ((ctx.player.initiative ?? 0) < 1) return;
	ctx.player.damageReduction += ELK_GUARDIAN_REDUCTION;
	ctx.log.push(`Elk Guardian: you have initiative — take ${ELK_GUARDIAN_REDUCTION} less damage.`);
};

export const ability: ClassAbility[] = [{ on: 'onTakeDamage', run: disruptorOnTakeDamage }];
