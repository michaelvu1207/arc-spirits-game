import { FERAL_INITIATIVE } from '../../rules';
import { isEvilAlignment } from '../../types';
import type { ClassAbility } from './types';

// Feral — "When a monster or an Evil player attacks you, gain 1 initiative." (Michael, 2026-11-29:
// "rework feral to say you gain 1 initiative". Until then: at least 1 initiative.) No extra damage
// (Michael, 2026-11-18).
// - Monster combat (`inCombat` with no opposing seat): the monster attacks in every monster
//   fight, so the owner has 1 initiative more than the dice give (a die that hits makes 2: the
//   owner attacks before the monster).
// - PvP Encounter (`inCombat` carries the opposing seat): when that seat is Evil and this player
//   is not, this player adds 1 to its side's initiative.
export const ability: ClassAbility[] = [
	{
		on: 'inCombat',
		run(ctx) {
			if (ctx.opponent === undefined) {
				ctx.player.combatInitiativeBonus = (ctx.player.combatInitiativeBonus ?? 0) + FERAL_INITIATIVE;
				ctx.log.push('Feral Beast: a monster attacks — you gain 1 initiative.');
				return;
			}
			const opponent = ctx.state.players[ctx.opponent];
			if (!opponent) return;
			if (!isEvilAlignment(opponent.statusLevel) || isEvilAlignment(ctx.player.statusLevel)) return;
			ctx.player.combatInitiativeBonus = (ctx.player.combatInitiativeBonus ?? 0) + FERAL_INITIATIVE;
			ctx.log.push('Feral Beast: an Evil player attacks — you gain 1 initiative.');
		}
	}
];
