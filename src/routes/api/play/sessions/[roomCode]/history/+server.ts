import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { SEAT_COLORS, type SeatColor } from '$lib/play/types';
import { loadSeatHistory } from '$lib/play/server/service';

/**
 * One seat's history (`?seat=red`), newest first: what it did each round and what it gained
 * or lost; a bot seat's entries carry its reasons. Public to everyone who may view the room
 * (members; spectators of a public room). Entries of a secret Navigation choice are withheld
 * until that round's reveal (seatHistory.ts visibleHistory). The room projection carries only
 * who is reading a bot's history; the page fetches this while its History tab is open.
 */
export const GET: RequestHandler = async ({ params, url, locals }) => {
	const roomCode = String(params.roomCode ?? '');
	const seat = url.searchParams.get('seat') as SeatColor | null;
	if (!seat || !SEAT_COLORS.includes(seat)) throw error(400, 'seat must be a seat color.');
	const { user } = await locals.safeGetSession();
	const history = await loadSeatHistory(roomCode, seat, { userId: user?.id ?? null });
	return json(history, { headers: { 'Cache-Control': 'no-store' } });
};
