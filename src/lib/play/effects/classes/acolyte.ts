import { isEncounterAttacker, isEncounterDefender } from '../../types';
import type { ClassAbility } from './types';

// Acolyte (Exiled Princess; named Moon Traitor until 2026-12-24: "rename moon traitor to exiled
// princess") — "When an Evil player attacks you in [Combat], gain 1 initiative and deal
// 2 more damage." (Michael, 2026-12-22: "rework moon traitor such that it is an evil player instead
// of a player with moon spirits", then "it should be deal 2 more damage"; it was 4. From 2026-12-15 it needed an attacker with Moon spirits; before
// that the spirit was Fallen Princess and cut the incoming damage by the damage its owner dealt.)
//  - Attacked: the owner is on the defending side of a fight between players.
//  - An Evil player: an attacker at the owner's location. Only Evil players attack (Corrupt or
//    Fallen; when every player is Evil, the Fallen attack the Corrupt), so every attacker counts.
export const MOON_TRAITOR_INITIATIVE = 1;
export const MOON_TRAITOR_DAMAGE = 2;

export const ability: ClassAbility[] = [
	{
		on: 'inCombat',
		run(ctx) {
			if (ctx.opponent === undefined) return; // a monster fight
			if (!isEncounterDefender(ctx.state, ctx.seat)) return;
			const attacked = ctx.state.activeSeats.some((seat) => {
				if (seat === ctx.seat || !isEncounterAttacker(ctx.state, seat)) return false;
				const other = ctx.state.players[seat];
				return !!other && other.navigationDestination === ctx.player.navigationDestination;
			});
			if (!attacked) return;
			ctx.player.combatInitiativeBonus = (ctx.player.combatInitiativeBonus ?? 0) + MOON_TRAITOR_INITIATIVE;
			ctx.player.combatDamageBonus += MOON_TRAITOR_DAMAGE;
			ctx.log.push(
				`Exiled Princess: an Evil player attacks you — gain ${MOON_TRAITOR_INITIATIVE} initiative and deal ${MOON_TRAITOR_DAMAGE} more damage.`
			);
		}
	}
];
