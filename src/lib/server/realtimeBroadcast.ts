import { env as publicEnv } from '$env/dynamic/public';
import { env } from '$env/dynamic/private';

const BROADCAST_TIMEOUT_MS = 1_500;

/**
 * Best-effort server-side Supabase Realtime broadcast over the REST endpoint
 * (`POST /realtime/v1/api/broadcast`). Works identically against Supabase Cloud
 * and the local game backend (`scripts/local-game/backend.mjs`).
 *
 * Used to push instant chat notifications (eliminating 2-second `/chat` polling)
 * and as a lightweight backup push alongside the Postgres revision trigger.
 * Never throws: a missed push falls back cleanly to the slow safety poll.
 */
export async function broadcastRoomEvent(
	roomCode: string,
	event: 'sync' | 'chat',
	payload: Record<string, unknown>
): Promise<void> {
	const supabaseUrl = publicEnv.PUBLIC_SUPABASE_URL?.trim().replace(/\/+$/, '');
	const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
	if (!supabaseUrl || !serviceRoleKey) return;
	// Skip placeholder/test origins so unit tests never wait on DNS.
	if (supabaseUrl.includes('.invalid')) return;

	try {
		const res = await fetch(`${supabaseUrl}/realtime/v1/api/broadcast`, {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				apikey: serviceRoleKey,
				authorization: `Bearer ${serviceRoleKey}`
			},
			body: JSON.stringify({
				messages: [
					{
						topic: `room:${roomCode.trim().toUpperCase()}`,
						event,
						payload,
						private: false
					}
				]
			}),
			signal: AbortSignal.timeout(BROADCAST_TIMEOUT_MS)
		});
		// Drain body so the underlying connection can be reused cleanly.
		await res.arrayBuffer().catch(() => {});
	} catch {
		// Best-effort — backup poll covers any dropped broadcast.
	}
}
