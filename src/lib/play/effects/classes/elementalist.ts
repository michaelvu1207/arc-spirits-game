import { ELEMENTALIST_UPGRADES } from '../../rules';
import type { PrivatePlayerState } from '../../types';
import { runAction } from '../actions';
import type { ClassAbility } from './types';

// Elementalist — dice QUALITY. An upgrade raises the player's lowest Basic or Enchanted die one
// step (Basic → Enchanted → Exalted; never to Arcane).
//
// Upgrades come from Cultivate only (Michael, 2026-11-22: "move elementalists to on cultivate
// instead of on rest so it doesn't conflict with fighters"): 1 / 2 / 3 / 5 upgrades at 2 / 3 / 4 / 5
// Elementalists, the lowest die first. A lone Elementalist does nothing.

/**
 * The upgrades one Cultivate gives a player with `count` Elementalists: 1 / 2 / 3 / 5 at
 * 2 / 3 / 4 / 5 (`_player` is kept for the callers; it is not read).
 */
export function elementalistRestUpgrades(
	catalog: unknown,
	count: number,
	_player?: Pick<PrivatePlayerState, 'mats'>
): number {
	const capped = Math.min(count, 5);
	return capped >= 2 ? ELEMENTALIST_UPGRADES[capped - 2] : 0;
}

export const ability: ClassAbility[] = [
	{
		on: 'onCultivate',
		run(ctx) {
			const times = elementalistRestUpgrades(ctx.catalog, ctx.traitCount, ctx.player);
			if (times) runAction(ctx, { kind: 'upgradeDice', times });
		}
	}
];
