import { LOCATIONS, LOCATION_LABEL, locationLabel } from '../../locations';
import { RETIRED_DESTINATIONS, type NavigationDestination, type PrivatePlayerState, type SeatColor } from '../../types';
import { runAction } from '../actions';
import { pixiaFollows } from '../../guardians';
import type { EffectContext } from '../context';
import type { ClassAbility, ClassDecisions } from './types';
import { syncJungleGirl } from './wildling';

// Ocean King — "At the Navigation reveal, you may change your destination and gain 1 Arcane Attack
// Dice." (Michael, 26 December 2026, BALANCE thread: "ocean king should grant 1 arcane attack
// instead of 2". From 3 December 2026 it was 2: "Storm king should be at navigation reveal, you may
// change your destination and gain 2 Arcane Attack Dice.") The die comes at every Navigation reveal,
// through the normal gain path (the dice cap applies). Until 3 December 2026 the class flipped 2 Barriers of all
// other players at the location instead of giving dice; that is gone.
export const STORM_KING_ARCANE_DICE = 1;
export const OCEAN_KING_REDIRECT = 'deepSeaHunterRedirect';

/** A previous round's unanswered redirect cannot write a public destination (and
 *  carry a secret Pixia follower there) during the next secret Navigation. */
export function lapseOceanKingRedirect(player: PrivatePlayerState): void {
	if (player.pendingDecisions?.some((d) => d.kind === OCEAN_KING_REDIRECT)) {
		player.pendingDecisions = player.pendingDecisions.filter((d) => d.kind !== OCEAN_KING_REDIRECT);
	}
}

export const ability: ClassAbility[] = [
	{
		on: 'onNavigate',
		run(ctx) {
			runAction(ctx, { kind: 'gainAttackDice', tier: 'arcane', amount: STORM_KING_ARCANE_DICE });
		}
	},
	{
		on: 'onNavigate',
		breakpoints: [
			{
				count: 1,
				actions: [
					{
						kind: 'choose',
						decisionKind: OCEAN_KING_REDIRECT,
						prompt: 'At the Navigation reveal, you may change your destination.',
						options: [
							{ id: 'keep', label: 'Keep my destination' },
							{ id: 'Forest Region', label: `Move to ${LOCATION_LABEL['Forest Region']}` },
							{ id: 'Water Region', label: `Move to ${LOCATION_LABEL['Water Region']}` },
							{ id: 'Fire Region', label: `Move to ${LOCATION_LABEL['Fire Region']}` },
							{ id: 'Arcane Abyss', label: 'Move to Arcane Abyss' }
						]
					}
				]
			}
		]
	}
];

function rebuildOccupancy(ctx: EffectContext): void {
	const occ: Partial<Record<NavigationDestination, SeatColor[]>> = {};
	for (const seat of ctx.state.activeSeats) {
		const dest = ctx.state.players[seat]?.navigationDestination as NavigationDestination | null;
		if (dest) (occ[dest] ??= []).push(seat);
	}
	ctx.state.locationOccupancy = occ;
}

export const decisions: ClassDecisions = {
	[OCEAN_KING_REDIRECT](ctx, optionId) {
		// A decision saved before the Mountain Region left the map may still offer it: the Forest.
		const target: string = RETIRED_DESTINATIONS[optionId] ?? optionId;
		if (target === 'keep' || !(target in LOCATIONS)) return;
		const dest = target as NavigationDestination;
		if (ctx.player.navigationDestination === dest) return;
		ctx.player.navigationDestination = dest;
		ctx.player.pendingDestination = dest;
		pixiaFollows(ctx.state, ctx.seat, ctx.log);
		rebuildOccupancy(ctx);
		ctx.log.push(`Ocean King: changed destination to ${locationLabel(dest)}.`);
		syncJungleGirl(ctx.player, ctx.log);
	}
};
