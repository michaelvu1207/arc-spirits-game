import { MAX_ATTACK_DICE } from '../../types';
import type { PrivatePlayerState } from '../../types';
import type { ClassAbility } from './types';

// Hero Zarek — "If you are Good and have 10 Attack Dice, deal 2 more damage in [Combat]."
// (Michael, 22 December 2026: "hero zarek should grant +2 instead of +3 damage". It was 3 since
// 15 December 2026: "if hero zarek is good and you have 10 dice, gain 3 damage", which replaced
// "If you overkill by 1 damage, gain 1 Max Barrier.")
//  - "If you are Good" is the rule of every Hero: an Evil player has no Hero class count
//    (effects/apply.ts awakenedClassCounts), so this ability does not run for them.
//  - The dice are counted when the combat starts, before Raged Berserker's dice are discarded.
//  - Each awake Hero Zarek gives the 2 (two copies: 4), like Hero Captain.
export const ZAREK_DAMAGE = 2;

/** Hero Zarek's damage for `zareks` awake copies: 2 each while the player has all 10 attack dice. */
export function zarekDamage(player: Pick<PrivatePlayerState, 'attackDice'>, zareks: number): number {
	if ((player.attackDice?.length ?? 0) < MAX_ATTACK_DICE) return 0;
	return Math.max(0, zareks) * ZAREK_DAMAGE;
}

export const ability: ClassAbility[] = [
	{
		on: 'inCombat',
		run(ctx) {
			const amount = zarekDamage(ctx.player, ctx.traitCount);
			if (amount <= 0) return;
			ctx.player.combatDamageBonus += amount;
			ctx.log.push(`Hero Zarek: you have ${MAX_ATTACK_DICE} attack dice — ${amount} more damage.`);
		}
	}
];
