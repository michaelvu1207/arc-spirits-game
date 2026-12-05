import { isHeroSpirit } from '../heroes';
import type { PlayCatalog, PrivatePlayerState } from '../../types';
import type { ClassAbility } from './types';

/**
 * Captain — "In combat, deal 1 more damage for every other Hero." (Michael, 2026-12-05: "hero
 * captain should be gain 1 damage for every OTHER hero in your team"; Powers leave the game, so
 * "gain a Power when you defeat a monster" is gone.)
 *  - A Hero counts when it is awake (face up), like every class count. The Captain does not count
 *    itself: a team of three awake Heroes, one of them the Captain, gives 2.
 *  - Two Captains each count the other.
 */
export function captainDamage(player: PrivatePlayerState, captains: number, catalog?: PlayCatalog): number {
	const heroes = (player.spirits ?? []).filter((s) => !s.isFaceDown && isHeroSpirit(s, catalog)).length;
	return Math.max(0, captains) * Math.max(0, heroes - 1);
}

export const ability: ClassAbility[] = [
	{
		on: 'inCombat',
		run(ctx) {
			const amount = captainDamage(ctx.player, ctx.traitCount, ctx.catalog);
			if (amount <= 0) return;
			ctx.player.combatDamageBonus += amount;
			ctx.log.push(`Hero Captain: ${amount} more damage for the other Heroes.`);
		}
	}
];
