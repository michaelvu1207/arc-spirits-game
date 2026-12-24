import type { ClassAbility } from './types';

/** Damage Fire Queen adds, and incoming damage she takes off, for each awakened Arcane spirit. */
export const FIRE_QUEEN_PER_ARCANE = 2;

/** The player's awakened Arcane spirits: awake spirits of the Arcane Abyss bag (cost 7 to 9, see
 *  bags.ts ARCANE_ABYSS_COST_MIN/MAX). Fire Queen is one herself. */
export function awakenedArcaneCount(player: { spirits: { cost?: number; isFaceDown?: boolean }[] }): number {
	return player.spirits.filter((s) => !s.isFaceDown && (s.cost ?? 0) >= 7 && (s.cost ?? 0) <= 9).length;
}

// Fire Queen — "In Combat, deal 2 more damage and take 2 less damage for every awakened Arcane
// spirit you have." (Michael, 2026-12-21: "she gains 1 damage and reduce 1 incoming damage for
// every awakened arcane spirit"; a flat 6 and 6 before. 2026-12-23: "2 less damage and 2 more damage for every awakened
// Arcane Spirit", 1 and 1 before.) Fire Queen counts herself. She gives no
// initiative.
export const ability: ClassAbility[] = [
	{
		on: 'inCombat',
		run(ctx) {
			const amount = awakenedArcaneCount(ctx.player) * FIRE_QUEEN_PER_ARCANE;
			if (amount <= 0) return;
			ctx.player.damageReduction += amount;
			ctx.player.combatDamageBonus += amount;
			const count = awakenedArcaneCount(ctx.player);
			ctx.log.push(`Fire Queen: ${count} awakened Arcane spirit${count === 1 ? '' : 's'}: deal ${amount} more damage and take ${amount} less.`);
		}
	}
];
