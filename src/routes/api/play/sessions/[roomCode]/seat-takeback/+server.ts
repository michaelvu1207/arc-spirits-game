import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { SEAT_COLORS, type SeatColor } from '$lib/play/types';
import { seatTakeback } from '$lib/play/server/service';
import { enforceRateLimit } from '$lib/server/rateLimit';

/**
 * Take back an away player's seat in a running game (seatPresence.ts).
 *  - `{ seat }` from a member with no seat: ask for it. It is given at once when no seated
 *    player is present to answer; otherwise a seated, present player must allow it.
 *  - `{ seat, requestId, allow }` from a seated player: answer the request they saw.
 * The account is the validated session; a seat is never named by a member id from the wire.
 */
export const POST: RequestHandler = async (event) => {
	const { params, locals, request } = event;
	enforceRateLimit(event, 'seat-takeback', 12, 60_000);
	const { user } = await locals.safeGetSession();
	if (!user) throw error(401, 'Join the room first (a guest identity is created automatically).');
	const body = (await request.json().catch(() => null)) as {
		seat?: unknown;
		allow?: unknown;
		requestId?: unknown;
	} | null;
	const seat = body?.seat as SeatColor;
	if (!SEAT_COLORS.includes(seat)) throw error(400, 'seat must be a seat color.');
	if (body?.allow !== undefined && typeof body.allow !== 'boolean') throw error(400, 'allow must be true or false.');
	const result = await seatTakeback({
		roomCode: String(params.roomCode ?? ''),
		userId: user.id,
		seat,
		requestId: typeof body?.requestId === 'string' ? body.requestId : undefined,
		allow: body?.allow as boolean | undefined
	});
	return json(result, { headers: { 'Cache-Control': 'no-store' } });
};
