import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { SEAT_COLORS, type SeatColor } from '$lib/play/types';
import { loadSeatReasoning } from '$lib/play/server/service';

/**
 * One bot seat's reasoning log (`?seat=red`), newest first. Public to everyone who may view
 * the room (members; spectators of a public room). Entries of a secret Navigation choice are
 * withheld until that round's reveal (botReasoning.ts visibleReasoning). The room projection
 * carries only who is reading; the page fetches this while its Reasoning tab is open.
 */
export const GET: RequestHandler = async ({ params, url, locals }) => {
	const roomCode = String(params.roomCode ?? '');
	const seat = url.searchParams.get('seat') as SeatColor | null;
	if (!seat || !SEAT_COLORS.includes(seat)) throw error(400, 'seat must be a seat color.');
	const { user } = await locals.safeGetSession();
	const reasoning = await loadSeatReasoning(roomCode, seat, { userId: user?.id ?? null });
	return json(reasoning, { headers: { 'Cache-Control': 'no-store' } });
};
