import { aiPlayersEnabled } from '$lib/play/server/aiPlayers';
import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { authenticateRoomMember } from '$lib/play/server/service';
import { fillBots } from '$lib/play/server/botSim';

export const POST: RequestHandler = async ({ request, params, locals }) => {
	if (!aiPlayersEnabled()) throw error(503, 'Opus 5.6 players are unavailable.');
	const roomCode = String(params.roomCode ?? '');
	// Resolve the validated account to the trusted internal member id at the edge —
	// botSim helpers only ever receive server-verified identities.
	const { user } = await locals.safeGetSession();
	const caller = await authenticateRoomMember(roomCode, user?.id ?? null);
	if (!caller) {
		throw error(401, 'Join this room before adding bots.');
	}

	const body = await request.json().catch(() => ({}));
	const targetSeats = typeof body?.targetSeats === 'number' ? body.targetSeats : undefined;
	if (targetSeats != null && !Number.isSafeInteger(targetSeats))
		throw error(400, 'Invalid lobby size.');

	try {
		return json(await fillBots(roomCode, caller.memberId, { targetSeats }));
	} catch (err) {
		const message = err instanceof Error ? err.message : 'Failed to fill bots.';
		// Ranked games reject bots — surface as a clean 400.
		if (message.includes('Bots are not allowed in ranked games')) throw error(400, message);
		if (message.includes('Only the host')) throw error(403, message);
		if (message.includes('lobby')) throw error(409, message);
		throw err;
	}
};
