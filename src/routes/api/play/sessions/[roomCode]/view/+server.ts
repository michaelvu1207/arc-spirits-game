import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { loadRoomViewConditional } from '$lib/play/server/service';

function parseSinceRevision(raw: string | null): number | null {
	if (raw == null || raw.trim() === '') return null;
	const parsed = Number(raw);
	return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

// Lightweight "fetch my current room view" endpoint. The realtime broadcast
// (DB trigger → `realtime.send`) only tells a client that the room's revision
// changed; the client then GETs this to pull its own owner-gated projection.
// Backup/heartbeat polls pass `?sinceRevision=<rev>` so unchanged rooms return
// `304 Not Modified` from a metadata-only query without reading `public_state`
// or running the rules engine.
export const GET: RequestHandler = async ({ params, url, locals }) => {
	const roomCode = String(params.roomCode ?? '');
	// The validated account (session cookie same-origin; Bearer for the cookieless
	// native shell) is the ONLY identity channel — no member cookies, headers or
	// query params. Membership, role, seat and private fields are re-derived from it
	// on every call, so an account switch or sign-out changes the answer immediately.
	// Private rooms 404 for non-members inside loadRoomViewConditional.
	const { user } = await locals.safeGetSession();
	const sinceRevision = parseSinceRevision(url.searchParams.get('sinceRevision'));
	const result = await loadRoomViewConditional(
		roomCode,
		{ userId: user?.id ?? null },
		{ sinceRevision, includeAffordances: true }
	);
	if (result.notModified) {
		return new Response(null, {
			status: 304,
			headers: {
				'Cache-Control': 'no-store',
				ETag: `"${result.roomCode}:${result.revision}"`
			}
		});
	}
	return json(result.view, {
		// Always revalidate — this is live game state.
		headers: {
			'Cache-Control': 'no-store',
			ETag: `"${result.view.projection.roomCode}:${result.view.projection.revision}"`
		}
	});
};
