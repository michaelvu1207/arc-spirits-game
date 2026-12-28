import { botSeatNeedsToAct } from '../server/botPolicy';
import type { PublicGameState, SeatColor } from '../types';

/** Seats that must act now. Shared by the harness runner and live AI seats (server/aiPlayers.ts). */
export function seatsToAct(state: PublicGameState): SeatColor[] {
	return state.activeSeats.filter((seat) => botSeatNeedsToAct(state, seat));
}
