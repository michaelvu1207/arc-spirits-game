/**
 * What the Navigation Power screens show for one seat, worked out from the room alone.
 * Shared by the held-Powers list (left column), the Power screen in the centre stage and
 * the board (which decides when that screen owns the centre), so all three agree.
 */
import { isNavigationPowerRune } from './navigationPowers';
import type { NavigationDestination, SeatColor, SpectatorProjection } from './types';

/** A Power screen the player opened themselves (the rest are opened by the game). */
export type NavigationPowerFlow = 'trade' | 'acquire';

/** Which Power screen the centre stage shows, first match first. */
export type NavigationPowerChoice =
	| 'incomingTrade'
	| 'draft'
	| 'offer'
	| 'acquire'
	| 'trade'
	| 'destination';

/** What the seat may start by itself at its location. */
export function navigationPowerAccess(room: SpectatorProjection, seat: SeatColor | null) {
	const player = seat ? (room.players[seat] ?? null) : null;
	const active = room.status === 'active' && !!player;
	const inLocation = active && room.phase === 'location';
	/** At the Mountain Region the rune buys a replacement (reveal 3, choose 1), not a new Power. */
	const replacementTrade = player?.navigationDestination === 'Mountain Region';
	const availableRunes = (player?.mats ?? []).filter(isNavigationPowerRune);
	const tradeEnabled = inLocation && !!player?.navigationPowerTradeEnabled;
	const tradePartners =
		player && seat
			? room.activeSeats.filter(
					(other) =>
						other !== seat &&
						room.players[other]?.navigationDestination === player.navigationDestination
				)
			: [];
	const canAcquire =
		inLocation &&
		!!player &&
		!player.phaseReady &&
		['Forest Region', 'Mountain Region'].includes(player.navigationDestination ?? '') &&
		(!replacementTrade || (player.powerInventory?.length ?? 0) > 0) &&
		availableRunes.length > 0;
	return { replacementTrade, availableRunes, tradeEnabled, tradePartners, canAcquire };
}

/** The Power screen to show now, or null when there is none. */
export function navigationPowerChoice(
	room: SpectatorProjection,
	seat: SeatColor | null,
	opened: { destination: NavigationDestination | null; flow: NavigationPowerFlow | null }
): NavigationPowerChoice | null {
	const player = seat ? (room.players[seat] ?? null) : null;
	if (room.status !== 'active' || !player) return null;
	const offers = player.navigationPowerOffers ?? [];
	const offer = offers.find((entry) => entry.mandatory) ?? offers[0] ?? null;
	const trade = player.pendingNavigationTrade ?? null;
	// A Power that must be resolved comes before everything else.
	if (trade && trade.toSeat === seat && !offer?.mandatory) return 'incomingTrade';
	if ((player.pendingPowerDrafts?.[0]?.length ?? 0) > 0 && !offer?.mandatory) return 'draft';
	if (offer) return 'offer';
	if (opened.flow === 'acquire') return 'acquire';
	if (opened.flow === 'trade') return 'trade';
	if (opened.destination) return 'destination';
	return null;
}
