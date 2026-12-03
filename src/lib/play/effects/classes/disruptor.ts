import type { ClassAbility, ClassHandler } from './types';

/**
 * Elk Guardian — "In combat, if you have at least 1 initiative, halve incoming damage (round up)."
 * (Michael, 3 December 2026: "Rework Elk Guardian, instead have it say that if you have a non-zero
 * initiative, half damage".) The initiative is the one of this combat: in a monster fight the player's
 * own, in a fight between players the pooled initiative of the player's side (`player.initiative`).
 * A hit outside a combat (a Power's damage) carries no combat initiative and is not halved.
 * Until 3 December 2026: every monster hit was halved, and a player's hit when the opposing side had
 * more initiative.
 */
const disruptorOnTakeDamage: ClassHandler = (ctx) => {
	const inCombat =
		ctx.combat?.vsMonster === true || ctx.combat?.opponentInitiative != null || (ctx.combat?.opponent ?? ctx.opponent) != null;
	if (!inCombat) return;
	if ((ctx.player.initiative ?? 0) < 1) return;
	ctx.player.halveIncoming = true;
	ctx.log.push('Elk Guardian: you have initiative — incoming damage is halved.');
};

export const ability: ClassAbility[] = [{ on: 'onTakeDamage', run: disruptorOnTakeDamage }];
