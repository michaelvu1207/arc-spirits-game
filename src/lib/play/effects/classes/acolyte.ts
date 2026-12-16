import { isEncounterAttacker, isEncounterDefender } from '../../types';
import type { PrivatePlayerState } from '../../types';
import type { ClassAbility } from './types';

// Acolyte (Moon Traitor) — "When a player with Moon spirits attacks you in combat, gain 1 initiative
// and deal 4 more damage." (Michael, 2026-12-15: "if you are attacked by a player with Moon Spirits,
// gain 1 initiative and 4 damage"; the spirit was Fallen Princess until then, and cut the incoming
// damage by the damage its owner dealt.)
//  - Attacked: the owner is on the defending side of a fight between players.
//  - A player with Moon spirits: an attacker at the location with at least one awake Moon spirit (a
//    reading: face-down spirits do not count).
export const MOON_TRAITOR_INITIATIVE = 1;
export const MOON_TRAITOR_DAMAGE = 4;

const awakeMoonSpirits = (player: PrivatePlayerState): number =>
	(player.spirits ?? []).reduce((n, s) => (s.isFaceDown ? n : n + (s.origins?.['Moon'] ?? 0)), 0);

export const ability: ClassAbility[] = [
	{
		on: 'inCombat',
		run(ctx) {
			if (ctx.opponent === undefined) return; // a monster fight
			if (!isEncounterDefender(ctx.state, ctx.seat)) return;
			const attackedByMoon = ctx.state.activeSeats.some((seat) => {
				if (seat === ctx.seat || !isEncounterAttacker(ctx.state, seat)) return false;
				const other = ctx.state.players[seat];
				return (
					!!other &&
					other.navigationDestination === ctx.player.navigationDestination &&
					awakeMoonSpirits(other) > 0
				);
			});
			if (!attackedByMoon) return;
			ctx.player.combatInitiativeBonus = (ctx.player.combatInitiativeBonus ?? 0) + MOON_TRAITOR_INITIATIVE;
			ctx.player.combatDamageBonus += MOON_TRAITOR_DAMAGE;
			ctx.log.push(
				`Moon Traitor: a player with Moon spirits attacks you — gain ${MOON_TRAITOR_INITIATIVE} initiative and deal ${MOON_TRAITOR_DAMAGE} more damage.`
			);
		}
	}
];
