import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { clearLegacyRoomCredentialCookies, setLastRoomCookie } from '$lib/play/server/cookies';
import { aiPlayersEnabled } from '$lib/play/server/aiPlayers';
import { fillBotSeats } from '$lib/play/server/botSim';
import { createRoom, loadRoomView, runRoomCommand } from '$lib/play/server/service';
import { SEAT_COLORS } from '$lib/play/types';
import { enforceRateLimit } from '$lib/server/rateLimit';

function pickRandom<T>(items: T[]): T | null {
	if (items.length === 0) return null;
	return items[Math.floor(Math.random() * items.length)] ?? null;
}

export const POST: RequestHandler = async (event) => {
	const { request, cookies, locals } = event;
	enforceRateLimit(event, 'solo-play-create', 8, 60_000);

	const body = await request.json().catch(() => ({}));
	const displayName = typeof body?.displayName === 'string' ? body.displayName : '';
	// Solo is casual by definition; the validated (possibly anonymous) account owns
	// the membership — createRoom rejects unauthenticated callers.
	const { user } = await locals.safeGetSession();
	if (!user) {
		throw error(401, 'Sign in (a guest identity is created automatically) to start solo play.');
	}

	// Never start an empty match or silently downgrade if the worker is not configured.
	if (!aiPlayersEnabled())
		throw error(503, 'Opus 5.6 opponents are unavailable. Try again shortly.');
	// Only these two sizes are supported; never accept a client-supplied model or count.
	const mode = body?.mode === 'heads-up' ? 'heads-up' : 'solo';
	const targetSeats = mode === 'heads-up' ? 2 : 4;

	// Client-minted ENTRY-OP id (abort compensation): the created solo session is
	// stamped with it, so an abort at ANY later point of this multi-step setup —
	// even with no response delivered — resolves and unwinds exactly this room.
	const originOp = typeof body?.opId === 'string' ? body.opId : null;
	const created = await createRoom(displayName, user.id, 'casual', { originOp });
	// A lost reply can be retried. Never race an in-progress setup by claiming,
	// re-rolling guardians or minting more bots in an existing lobby.
	if (created.replayStatus === 'lobby') {
		throw error(409, 'Solo setup has not completed. Please retry.');
	}
	const replay = created.replayStatus
		? await loadRoomView(created.roomCode, { userId: user.id }, { includeAffordances: true })
		: null;
	if (
		replay &&
		(replay.member.id !== created.memberId ||
			replay.member.role !== 'host' ||
			(replay.projection.status !== 'active' && replay.projection.status !== 'finished'))
	) {
		throw error(410, 'This solo game is no longer available.');
	}
	clearLegacyRoomCredentialCookies(cookies);
	setLastRoomCookie(cookies, created.roomCode, event.url);
	if (replay) return json(replay);

	const seat = SEAT_COLORS[0];
	const claim = await runRoomCommand({
		roomCode: created.roomCode,
		trustedMemberId: created.memberId,
		expectedRevision: null,
		command: { type: 'claimSeat', seatColor: seat }
	});

	const guardian = pickRandom(claim.projection.guardianPool);
	if (guardian) {
		await runRoomCommand({
			roomCode: created.roomCode,
			trustedMemberId: created.memberId,
			expectedRevision: null,
			command: { type: 'selectGuardian', guardianName: guardian }
		});
	}

	await fillBotSeats(created.roomCode, created.memberId, { targetSeats, shuffleGuardians: true });

	// startGame already returns this host's committed board; don't fetch it again.
	const view = await runRoomCommand({
		roomCode: created.roomCode,
		trustedMemberId: created.memberId,
		expectedRevision: null,
		includeAffordances: true,
		command: { type: 'startGame' }
	});
	return json(view);
};
