/**
 * Server-side efficiency & correctness tests for Option A:
 *  - loadRoomViewConditional returns `notModified: true` via metadata-only query (no `public_state` read).
 *  - Private rooms still 404 to non-members on the conditional path.
 *  - When a player crosses SEAT_AWAY_MS, conditional falls through to full projection so `away` stamps appear.
 *  - last_seen_at writes are throttled (skipped within 8s).
 *  - listRoomChatMessages uses metadata-only session query (never reads `public_state`).
 *  - listPendingAiDecisions skips rebuilding prompts when all due seats are in `skipKeys`.
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { FakePlayDb } from './fakePlayDb';
import { loadFrozenCatalog } from '../agents/catalog';
import { SEAT_AWAY_MS } from '../seatPresence';

const state = vi.hoisted(() => ({
	db: null as FakePlayDb | null,
	selectCalls: [] as { table: string; cols: string | undefined }[],
	updateCalls: [] as { table: string; patch: Record<string, unknown> }[],
	broadcasts: [] as { roomCode: string; event: string; payload: Record<string, unknown> }[]
}));

vi.mock('$lib/server/supabaseAdmin', () => ({
	getSupabaseAdmin: (schema?: string) => {
		if (schema === 'arc_spirits_game') return null;
		const real = state.db;
		if (!real) return null;
		return {
			rpc: real.rpc.bind(real),
			from: (table: string) => {
				const q = real.from(table);
				const origSelect = q.select.bind(q);
				q.select = (cols?: string, opts?: unknown) => {
					state.selectCalls.push({ table, cols });
					return origSelect(cols, opts as never);
				};
				const origUpdate = q.update.bind(q);
				q.update = (patch: Record<string, unknown>) => {
					state.updateCalls.push({ table, patch });
					return origUpdate(patch);
				};
				return q;
			}
		};
	}
}));
vi.mock('./catalog', () => ({
	loadPlayCatalog: vi.fn(async () => loadFrozenCatalog())
}));
vi.mock('$lib/server/realtimeBroadcast', () => ({
	broadcastRoomEvent: vi.fn(async (roomCode: string, event: string, payload: Record<string, unknown>) => {
		state.broadcasts.push({ roomCode, event, payload });
	})
}));

import {
	createRoom,
	createRoomChatMessage,
	listOpenRooms,
	listRoomChatMessages,
	loadAiRoom,
	loadRoomViewConditional
} from './service';
import { aiPendingSkipKey, listPendingAiDecisions } from './aiSeats';
import { createAgentLobby, pickGuardians, seatsFor } from '../agents/setup';

beforeEach(() => {
	state.db = new FakePlayDb({ rpc: true });
	state.selectCalls = [];
	state.updateCalls = [];
	state.broadcasts = [];
});

/** FakePlayDb doesn't auto-stamp Postgres `last_seen_at default now()`, so mirror Postgres for newly created members. */
function stampFreshMembers() {
	const now = new Date().toISOString();
	for (const m of state.db!.rowsFor('play_session_members')) {
		if (!m.last_seen_at) m.last_seen_at = now;
	}
}

describe('conditional /view, throttled presence, and lightweight queries', () => {
	test('loadRoomViewConditional returns notModified without reading public_state and throttles last_seen_at', async () => {
		const { roomCode } = await createRoom('Host', 'user-1', 'casual', { visibility: 'public' });
		// First unconditional load returns the full view + affordances.
		const full = await loadRoomViewConditional(roomCode, { userId: 'user-1' }, { includeAffordances: true });
		expect(full.notModified).toBe(false);
		if (full.notModified) throw new Error('expected full view');
		const rev = full.view.projection.revision;

		// Clear telemetry and perform a conditional poll at the same revision.
		state.selectCalls = [];
		state.updateCalls = [];
		const cond = await loadRoomViewConditional(
			roomCode,
			{ userId: 'user-1' },
			{ sinceRevision: rev, cachedViewer: full.view.member.id, includeAffordances: true }
		);
		expect(cond).toEqual({ notModified: true, revision: rev, roomCode });

		// Never requested `public_state` (select('*')) on play_game_sessions!
		const sessionSelects = state.selectCalls.filter((c) => c.table === 'play_game_sessions');
		expect(sessionSelects).toHaveLength(1);
		expect(sessionSelects[0].cols).not.toBe('*');
		expect(sessionSelects[0].cols).not.toContain('public_state');

		// `last_seen_at` was just stamped milliseconds ago → UPDATE skipped!
		expect(state.updateCalls.filter((c) => c.table === 'play_session_members')).toHaveLength(0);
	});

	test('private room still 404s to non-members on conditional /view', async () => {
		const { roomCode } = await createRoom('Host', 'user-1', 'casual', { visibility: 'private' });
		await expect(
			loadRoomViewConditional(roomCode, { userId: 'intruder' }, { sinceRevision: 0, cachedViewer: 'spectator' })
		).rejects.toMatchObject({ status: 404 });
	});

	test('conditional /view falls through to full projection when a human crosses SEAT_AWAY_MS', async () => {
		const { roomCode, memberId } = await createRoom('Host', 'user-1', 'casual', { visibility: 'public' });
		stampFreshMembers();
		// Promote room to active with two humans and age user-2's last_seen_at past SEAT_AWAY_MS.
		const catalog = loadFrozenCatalog();
		const seats = seatsFor(2);
		const guardians = pickGuardians(catalog, 5, 2);
		const active = createAgentLobby(
			catalog,
			5,
			seats.map((seat, i) => ({ seat, guardian: guardians[i] }))
		);
		active.roomCode = roomCode;
		active.seats[seats[0]].memberId = memberId;
		active.seats[seats[1]].memberId = 'member-2';
		const sess = state.db!.rowsFor('play_game_sessions').find((s) => s.room_code === roomCode)!;
		sess.status = 'active';
		sess.revision = active.revision;
		sess.public_state = active;
		state.db!.rowsFor('play_session_members').push({
			id: 'member-2',
			session_id: sess.id,
			display_name: 'Friend',
			role: 'player',
			seat_color: seats[1],
			selected_guardian: guardians[1],
			private_state: {},
			created_at: new Date().toISOString(),
			joined_at: new Date().toISOString(),
			updated_at: new Date().toISOString(),
			last_seen_at: new Date(Date.now() - SEAT_AWAY_MS - 5_000).toISOString(),
			user_id: 'user-2',
			is_bot: false,
			bot_profile: null
		});

		const res = await loadRoomViewConditional(
			roomCode,
			{ userId: 'user-1' },
			{ sinceRevision: active.revision, cachedViewer: memberId, includeAffordances: true }
		);
		expect(res.notModified).toBe(false);
		if (res.notModified) throw new Error('expected full view when a player is away');
		expect(res.view.projection.seats[seats[1]].away).toBe(true);
		expect(res.view.affordances?.[seats[0]]).toBeDefined();
	});

	test('listRoomChatMessages never reads public_state and createRoomChatMessage broadcasts chat event', async () => {
		const { roomCode } = await createRoom('Host', 'user-1', 'casual', { visibility: 'public' });
		stampFreshMembers();
		state.selectCalls = [];
		await createRoomChatMessage({ roomCode, userId: 'user-1', body: 'Hello room!' });
		expect(state.broadcasts).toHaveLength(1);
		expect(state.broadcasts[0]).toMatchObject({ roomCode, event: 'chat' });

		state.selectCalls = [];
		const msgs = await listRoomChatMessages({ roomCode, userId: 'user-1' });
		expect(msgs).toHaveLength(1);
		const sessionSelects = state.selectCalls.filter((c) => c.table === 'play_game_sessions');
		expect(sessionSelects).toHaveLength(1);
		expect(sessionSelects[0].cols).not.toBe('*');
	});

	test('listOpenRooms reads play_game_sessions only ONCE (single pass)', async () => {
		await createRoom('Host', 'user-1', 'casual', { visibility: 'public' });
		stampFreshMembers();
		state.selectCalls = [];
		const rooms = await listOpenRooms();
		expect(rooms).toHaveLength(1);
		const sessionSelects = state.selectCalls.filter((c) => c.table === 'play_game_sessions');
		expect(sessionSelects).toHaveLength(1);
		expect(sessionSelects[0].cols).toContain('state_seats:public_state->seats');
		expect(sessionSelects[0].cols?.split(',').map((s) => s.trim())).not.toContain('public_state');
	});

	test('worker loads session and members only ONCE', async () => {
		const { roomCode, memberId } = await createRoom('Host', 'user-1', 'casual', { visibility: 'public' });
		stampFreshMembers();
		state.selectCalls = [];
		const ctx = await loadAiRoom(roomCode);
		expect(ctx?.aiSeats.size).toBe(0);
		expect(state.selectCalls.filter((c) => c.table === 'play_game_sessions')).toHaveLength(1);
		expect(state.selectCalls.filter((c) => c.table === 'play_session_members')).toHaveLength(1);
	});

	test.each(['ai', 'ai:opus', 'neural', 'expert', null])('pending recognizes current and existing seats (%s) and skips in-flight decisions', async (profile) => {
		const { roomCode, memberId } = await createRoom('Host', 'user-1', 'casual', { visibility: 'public' });
		stampFreshMembers();
		const catalog = loadFrozenCatalog();
		const seats = seatsFor(2);
		const guardians = pickGuardians(catalog, 9, 2);
		const active = createAgentLobby(
			catalog,
			9,
			seats.map((seat, i) => ({ seat, guardian: guardians[i] }))
		);
		active.roomCode = roomCode;
		active.seats[seats[0]].memberId = memberId;
		active.seats[seats[1]].memberId = 'ai-bot-1';
		const sess = state.db!.rowsFor('play_game_sessions').find((s) => s.room_code === roomCode)!;
		sess.status = 'active';
		sess.revision = active.revision;
		sess.public_state = active;
		state.db!.rowsFor('play_session_members').push({
			id: 'ai-bot-1',
			session_id: sess.id,
			display_name: 'Claude',
			role: 'player',
			seat_color: seats[1],
			selected_guardian: guardians[1],
			private_state: {},
			created_at: new Date().toISOString(),
			joined_at: new Date().toISOString(),
			updated_at: new Date().toISOString(),
			last_seen_at: new Date().toISOString(),
			user_id: null,
			is_bot: true,
			bot_profile: profile
		});

		const pending = await listPendingAiDecisions();
		expect(pending).toHaveLength(1);
		expect(pending[0].model).toBe('claude-opus-5-6');
		expect(pending[0].seat).toBe(seats[1]);
		const skipKey = aiPendingSkipKey(roomCode, pending[0].seat, pending[0].revision);

		const skipped = await listPendingAiDecisions(Date.now(), { skipKeys: new Set([skipKey]) });
		expect(skipped).toEqual([]);
	});
});
