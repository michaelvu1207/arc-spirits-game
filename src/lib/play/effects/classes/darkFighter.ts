import { navigationPowerPool } from '../../navigationPowers';
import { nextInt } from '../../rng';
import type { ClassAbility, ClassHandler } from './types';

/** Assassin's extra damage in a round when its owner uses a Power. */
export const ASSASSIN_POWER_DAMAGE = 5;

// Assassin (Moon Mercenary) — "When you use a Power, deal 5 more damage this round. When you defeat an
// enemy, gain 1 random Power." An enemy is defeated when you defeat a monster or corrupt a player
// (the card's summary says so; the short text fits the card). (Michael, 2026-11-29: "rework moonrend, his
// ability should be when you use a power, gain 5 damage. when you kill an enemy, gain 1 power.")
//  - A Power is used when it is played with the destination and revealed: `navigationPower` holds
//    it for the round (the same rule as Sharpshooter and Monster Hunter).
//  - The Power gained is random, from the same pool as Captain's and the Forest Region's.
//  - A player is "killed" when they are corrupted in a combat in which this player attacked.
// Until 2026-11-29 the class dealt 3 more damage to a player with more attack dice; that is gone.
const gainRandomPower = (reason: string): ClassHandler => (ctx) => {
	const powers = navigationPowerPool(ctx.catalog);
	if (powers.length === 0) return;
	const power = powers[nextInt(ctx.state.rng, powers.length)];
	(ctx.player.powerInventory ??= []).push(power.id);
	ctx.log.push(`Moon Mercenary: ${reason} — gained 1 random Power: ${power.name}.`);
};

const onMonsterDefeated = gainRandomPower('defeated a monster');
const onPlayerCorrupted = gainRandomPower('corrupted a player');

export const ability: ClassAbility[] = [
	{
		on: 'inCombat',
		run(ctx) {
			if (!ctx.player.navigationPower) return;
			ctx.player.combatDamageBonus += ASSASSIN_POWER_DAMAGE;
			ctx.log.push(`Moon Mercenary: you used a Power this round — ${ASSASSIN_POWER_DAMAGE} more damage.`);
		}
	},
	{
		on: 'onMonsterKill',
		run(ctx) {
			if (ctx.combat?.killed) onMonsterDefeated(ctx);
		}
	},
	{ on: 'onPlayerCorrupt', run: onPlayerCorrupted }
];
