/**
 * Member-row mirror sync (seat_color / selected_guardian / role), client-injected so
 * BOTH transports keep `play_session_members` consistent with the committed state.
 * The WebSocket path previously skipped this — a `claimSeat` over WS left the member
 * row stale, which is exactly the live failure the Godot port documented
 * ("WS claimSeat then HTTP /bots/add → 'Only seated player can change guardian'").
 *
 * No `$env` / SvelteKit imports — throws plain Errors; callers decide severity.
 */
import { SEAT_COLORS } from '../types';
import type { MemberRole, PublicGameState } from '../types';
import { COMMIT_TABLES, type PlayDbClient } from './commit';

const MEMBERS_TABLE = 'play_session_members';

interface MirrorMemberRow {
	id: string;
	role: MemberRole;
	seat_color: string | null;
	selected_guardian: string | null;
}

type MirrorState = Pick<PublicGameState, 'revision' | 'seats'>;

interface MirrorWrite {
	data: { id: string }[] | null;
	error: { message: string } | null;
}

/**
 * Mirror each member's seat/guardian/role from the committed state. Runs the
 * per-member writes CONCURRENTLY (independent rows). NOTE: never touches
 * last_seen_at — that column is a per-member liveness signal owned by the member's
 * own polls/commands.
 */
export async function syncMemberMirrorsWith(
	admin: PlayDbClient,
	sessionId: string,
	state: PublicGameState
): Promise<void> {
	let target: MirrorState = state;
	for (let attempt = 0; attempt < 3; attempt++) {
		const { data, error } = await admin
			.from(MEMBERS_TABLE)
			.select('id, role, seat_color, selected_guardian')
			.eq('session_id', sessionId);
		if (error) throw new Error(`Failed to load session members: ${error.message}`);

		const writes: PromiseLike<MirrorWrite>[] = [];
		for (const member of (data as MirrorMemberRow[] | null) ?? []) {
			const occupiedSeat =
				SEAT_COLORS.find((seatColor) => target.seats[seatColor]?.memberId === member.id) ?? null;
			const selectedGuardian = occupiedSeat
				? (target.seats[occupiedSeat].selectedGuardian ?? null)
				: null;
			const role: MemberRole =
				member.role === 'host' ? 'host' : occupiedSeat ? 'player' : 'spectator';

			// Compare with the actual mirror, not the previous game snapshot: an
			// earlier failed write still needs healing on a later outbox drain.
			if (
				member.role === role &&
				(member.seat_color ?? null) === occupiedSeat &&
				(member.selected_guardian ?? null) === selectedGuardian
			) continue;

			// Never overwrite a newer mirror (or a host promotion) between our
			// read and PATCH. Presence updates are deliberately independent.
			const write = admin
				.from(MEMBERS_TABLE)
				.update({ seat_color: occupiedSeat, selected_guardian: selectedGuardian, role })
				.eq('id', member.id)
				.eq('role', member.role);
			for (const key of ['seat_color', 'selected_guardian'] as const) {
				if (member[key] == null) write.is(key, null);
				else write.eq(key, member[key]);
			}
			writes.push(write.select('id'));
		}
		if (writes.length === 0) return;
		const results = await Promise.all(writes);
		const failed = results.find((result) => result.error);
		if (failed?.error) throw new Error(`Failed to update member mirror: ${failed.error.message}`);

		// A newer drain can finish before our member read, or skip an already
		// correct row while an older claim is in flight (claim → release).
		// Only a check AFTER a write catches both. Fetch seats, not full history;
		// retry from the durable layout on overlap or a lost member-row race.
		const { data: head, error: readError } = await admin
			.from(COMMIT_TABLES.SESSIONS)
			.select('revision, seats:public_state->seats')
			.eq('id', sessionId)
			.maybeSingle();
		if (readError || !head?.seats || head.revision < target.revision) {
			throw new Error(`Failed to verify member mirrors: ${readError?.message ?? 'missing session head'}`);
		}
		if (results.every((result) => result.data?.length === 1) && !seatMirrorsChanged(target, head)) {
			return;
		}
		target = head;
	}
	throw new Error('Concurrent changes prevented member mirror sync.');
}

/** Cheap change detector: do the committed seats differ from the prior state in any
 *  member-mirror-relevant way (occupant or guardian)? Lets the WS host skip the
 *  member-table writes on the hot path (bot ticks, in-phase actions). */
export function seatMirrorsChanged(prev: MirrorState, next: MirrorState): boolean {
	for (const seat of SEAT_COLORS) {
		const a = prev.seats[seat];
		const b = next.seats[seat];
		if ((a?.memberId ?? null) !== (b?.memberId ?? null)) return true;
		if ((a?.selectedGuardian ?? null) !== (b?.selectedGuardian ?? null)) return true;
	}
	return false;
}
