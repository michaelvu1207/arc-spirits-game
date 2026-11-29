import { SHARPSHOOTER_POWER_DAMAGE } from '../../rules';
import type { ClassAbility } from './types';

// Sharpshooter (Hero Ivern) — "When you use a Power, deal 2 more damage this round. When discarded,
// gain 1 Enchanted Attack." (Michael, 2026-11-29: "rework hero ivern to give you +2 damage for this
// turn if you use a power this turn".) A Power is used when it is played with the destination and
// revealed: `navigationPower` holds it for the round. Until 2026-11-29 the class made its owner
// attack at the same time as an enemy that attacked first; that is gone.
export const ability: ClassAbility[] = [
	{
		on: 'onSpiritDiscard',
		breakpoints: [
			{
				count: 1,
				actions: [{ kind: 'gainAttackDice', tier: 'enchanted', amount: 1 }]
			}
		]
	},
	{
		on: 'inCombat',
		run(ctx) {
			if (!ctx.player.navigationPower) return;
			ctx.player.combatDamageBonus += SHARPSHOOTER_POWER_DAMAGE;
			ctx.log.push(`Sharpshooter: you used a Power this round — ${SHARPSHOOTER_POWER_DAMAGE} more damage.`);
		}
	}
];
