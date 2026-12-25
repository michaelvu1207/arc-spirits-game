import { runAction } from '../actions';
import type { ClassAbility, ClassHandler } from './types';

/**
 * Solar Guardian — "In [Combat], for every Sun spirit you have, reduce incoming damage by 1 and deal 1 more damage."
 * (Michael, 14 December 2026: "change the ability of solar guardian, for every sun spirit you have, reduce
 * incoming damage by 1 and increase your damage by 1.")
 *
 * It replaces the whole earlier ability (a relic of your choice on awakening; 3 less damage for every
 * unique relic held); relics left the game on 2026-12-14.
 *
 * Sun spirits are counted as Shorekeeper counts Water spirits: awake spirits of the Sun origin, Solar
 * Guardian herself included. The reduction is added when damage is taken (`onTakeDamage`), the damage in
 * every combat, against a monster or a player (`inCombat`, a flat bonus like Snow Hunter's).
 */

/** Damage taken off, and damage added, for each awake Sun spirit. */
export const SOLAR_GUARDIAN_PER_SUN_SPIRIT = 1;

/** The player's awake Sun spirits. */
export function sunSpiritCount(player: {
	spirits?: { isFaceDown?: boolean; origins?: Record<string, number> }[];
}): number {
	return (player.spirits ?? []).reduce(
		(total, spirit) => (spirit.isFaceDown ? total : total + (spirit.origins?.['Sun'] ?? 0)),
		0
	);
}

const reduceBySunSpirits: ClassHandler = (ctx) => {
	const amount = sunSpiritCount(ctx.player) * SOLAR_GUARDIAN_PER_SUN_SPIRIT;
	if (amount <= 0) return;
	ctx.player.damageReduction += amount;
	ctx.log.push(`Solar Guardian: ${amount} Sun Spirit(s) reduce incoming damage by ${amount}.`);
};

const damageBySunSpirits: ClassHandler = (ctx) => {
	const amount = sunSpiritCount(ctx.player) * SOLAR_GUARDIAN_PER_SUN_SPIRIT;
	if (amount <= 0) return;
	runAction(ctx, { kind: 'combatBonus', amount });
};

export const ability: ClassAbility[] = [
	{ on: 'onTakeDamage', run: reduceBySunSpirits },
	{ on: 'inCombat', run: damageBySunSpirits }
];
