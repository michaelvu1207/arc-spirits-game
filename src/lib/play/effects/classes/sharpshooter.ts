import { SHARPSHOOTER_POWER_DAMAGE } from '../../rules';
import type { ClassAbility } from './types';

// Sharpshooter (Hero Ivern) — "When you use a Power, deal 2 more damage this round." (Michael,
// 2026-11-29: "rework hero ivern to give you +2 damage for this turn if you use a power this turn",
// then "Remove the discard part of sharpshooter".) A Power is used when it is played with the
// destination and revealed: `navigationPower` holds it for the round. Until 2026-11-29 the class
// also made its owner attack at the same time as an enemy that attacked first, and gave 1 Enchanted
// Attack when discarded; both are gone.
export const ability: ClassAbility[] = [
	{
		on: 'inCombat',
		run(ctx) {
			if (!ctx.player.navigationPower) return;
			ctx.player.combatDamageBonus += SHARPSHOOTER_POWER_DAMAGE;
			ctx.log.push(`Sharpshooter: you used a Power this round — ${SHARPSHOOTER_POWER_DAMAGE} more damage.`);
		}
	}
];
