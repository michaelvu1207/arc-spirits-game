import type { SeatColor, SpectatorProjection } from './types';

/** The only choices older rooms can still require before play can continue. */
export type NavigationPowerChoice = 'incomingTrade' | 'draft' | 'offer';

/**
 * Powers have left the game. Only explicit pending work in an older save can
 * interrupt the board; never infer an action from a location, rune or inventory.
 */
export function navigationPowerChoice(
	room: SpectatorProjection,
	seat: SeatColor | null
): NavigationPowerChoice | null {
	const player = seat ? (room.players[seat] ?? null) : null;
	if (room.status !== 'active' || !player) return null;
	// Even an optional offer blocks a trade response in the reducer.
	if (player.navigationPowerOffers?.length) return 'offer';
	if (player.pendingNavigationTrade?.toSeat === seat) return 'incomingTrade';
	return player.pendingPowerDrafts?.[0]?.length ? 'draft' : null;
}
