import { IVERN_INITIATIVE_DAMAGE } from '../../rules';
import type { ClassAbility } from './types';

/** Hero Ivern's reduction of each hit in a combat in which the owner has 0 initiative. */
export const IVERN_REDUCTION = 1;

// Sharpshooter (Hero Ivern) — "If you are Good, in Combat, if you have at least 1 initiative, deal
// 1 more damage. If you don't, reduce incoming damage by 1." (1 since 2026-12-27, Michael: "have hero
// ivern deal +1 additional damage instead of 2".)
// (Michael, 2026-12-24: "hero ivern should also say if you don't (have 1 initiative), reduce
// incoming damage by 1". On 2026-12-05: "hero ivern should be that when you have non-zero
// initiative in combat, gain 2 damage"; Powers leave the game, so "when you use a Power" is gone.)
//  - The damage fires after the initiative of the combat is known (`onInitiative`) and before the
//    attack roll. `player.initiative` is the number the combat uses: your own against a monster,
//    your side's in a combat between players.
//  - The reduction is played like Hero Ironmane's (ironmane.ts): with 0 initiative, every hit of
//    that combat is 1 less; a hit outside a combat carries no combat initiative and is not reduced.
//    Never both halves in one combat.
// A Hero gives no class count while the player is Evil (apply.ts), so both halves work for Good
// players only.
export const ability: ClassAbility[] = [
	{
		on: 'onInitiative',
		run(ctx) {
			if ((ctx.player.initiative ?? 0) <= 0) return;
			ctx.player.combatDamageBonus += IVERN_INITIATIVE_DAMAGE;
			ctx.log.push(`Hero Ivern: you have at least 1 initiative — ${IVERN_INITIATIVE_DAMAGE} more damage.`);
		}
	},
	{
		on: 'onTakeDamage',
		run(ctx) {
			const inCombat =
				ctx.combat?.vsMonster === true || ctx.combat?.opponentInitiative != null || (ctx.combat?.opponent ?? ctx.opponent) != null;
			if (!inCombat) return;
			if ((ctx.player.initiative ?? 0) !== 0) return;
			ctx.player.damageReduction += IVERN_REDUCTION;
			ctx.log.push(`Hero Ivern: you have 0 initiative — take ${IVERN_REDUCTION} less damage.`);
		}
	}
];
