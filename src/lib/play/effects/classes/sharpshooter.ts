import { IVERN_INITIATIVE_DAMAGE } from '../../rules';
import type { ClassAbility } from './types';

// Sharpshooter (Hero Ivern) — "In combat, if you have at least 1 initiative, deal 2 more damage."
// (Michael, 2026-12-05: "hero ivern should be that when you have non-zero initiative in combat,
// gain 2 damage"; Powers leave the game, so "when you use a Power" is gone.) It fires after the
// initiative of the combat is known (`onInitiative`) and before the attack roll. `player.initiative`
// is the number the combat uses: your own against a monster, your side's in a combat between
// players.
export const ability: ClassAbility[] = [
	{
		on: 'onInitiative',
		run(ctx) {
			if ((ctx.player.initiative ?? 0) <= 0) return;
			ctx.player.combatDamageBonus += IVERN_INITIATIVE_DAMAGE;
			ctx.log.push(`Hero Ivern: you have at least 1 initiative — ${IVERN_INITIATIVE_DAMAGE} more damage.`);
		}
	}
];
