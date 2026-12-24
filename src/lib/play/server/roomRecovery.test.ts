/** Exercise interleaved HTTP requests against the same durable state, not a
 * mocked room service. FakePlayDb models statement boundaries, not DB locks. */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { loadFrozenCatalog } from '../agents/catalog';
import { agentMemberId, createAgentLobby, pickGuardians, seatsFor } from '../agents/setup';
import { LOBBY_PRESENCE_WINDOW_MS } from '../roomLifecycle';
import { SEAT_TAKEBACK_AWAY_MS } from '../seatPresence';
import { POST as postCommand } from '../../../routes/api/play/sessions/[roomCode]/commands/+server';
import { GET as getView } from '../../../routes/api/play/sessions/[roomCode]/view/+server';
import { FakePlayDb } from './fakePlayDb';
import {
	closeAbandonedRooms,
	closeRoomIfNoHumanPlayers,
	listOpenRooms,
	loadRoomView,
	loadRoomViewConditional,
	runRoomCommand,
	seatTakeback
} from './service';

const holder = vi.hoisted(() => ({ db: null as FakePlayDb | null }));
vi.mock('$lib/server/supabaseAdmin', () => ({ getSupabaseAdmin: () => holder.db }));
vi.mock('./catalog', () => ({ loadPlayCatalog: async () => catalog }));

const catalog = loadFrozenCatalog();
const roomCode = 'REJOIN';
const sessionId = 'session';
const seats = seatsFor(2);
const [host, away] = seats;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
let db: FakePlayDb;
const current = () => db.getSession(roomCode)!;
const member = (seat: typeof host) =>
	db.rowsFor('play_session_members').find((row) => row.id === agentMemberId(seat))!;

beforeEach(() => {
	holder.db = db = new FakePlayDb({ rpc: true });
	const guardians = pickGuardians(catalog, 5, seats.length);
	const state = createAgentLobby(
		catalog,
		5,
		seats.map((seat, i) => ({ seat, guardian: guardians[i] }))
	);
	state.roomCode = roomCode;
	db.seedSession({
		id: sessionId,
		room_code: roomCode,
		visibility: 'public',
		status: 'active',
		started_at: ago(600_000),
		revision: state.revision,
		public_state: state
	});
	for (const seat of seats) {
		db.seedMember({
			id: agentMemberId(seat),
			session_id: sessionId,
			user_id: seat,
			display_name: seat,
			role: seat === host ? 'host' : 'player',
			seat_color: seat
		});
	}
});

// Insert another request immediately before a particular store statement.
function beforeQuery(tableName: string, n: number, other: () => Promise<void>) {
	const from = db.from.bind(db);
	const spy = vi.spyOn(db, 'from').mockImplementation((table) => {
		if (table === tableName && --n === 0) {
			spy.mockRestore();
			vi.spyOn(db, 'delay').mockImplementationOnce(other);
		}
		return from(table);
	});
}

describe('conditional heartbeat', () => {
	test('the HTTP route only returns 304 for a matching authenticated projection', async () => {
		const url = new URL(
			`https://example.test/api/play/sessions/${roomCode}/view?sinceRevision=${current().revision}`
		);
		const poll = (label: string) =>
			getView({
				params: { roomCode },
				url,
				request: new Request(url, {
					headers: {
						'X-Arc-Viewer': label,
						'If-None-Match': `"${roomCode}:${current().revision}"`
					}
				}),
				locals: { safeGetSession: async () => ({ user: { id: host } }) }
			} as unknown as Parameters<typeof getView>[0]);
		expect((await poll(agentMemberId(host))).status).toBe(304);
		const changed = await poll('spectator');
		expect(changed.status).toBe(200);
		expect(changed.headers.get('etag')).toBeNull();
		expect((await changed.json()).member.seatColor).toBe(host);
	});

	test('a changed or unidentified viewer gets its actual projection, never a stale 304', async () => {
		const sinceRevision = current().revision;
		for (const [userId, cachedViewer] of [
			[null, agentMemberId(host)],
			[host, 'spectator'],
			[host, agentMemberId(away)],
			[host, null]
		] as const) {
			const result = await loadRoomViewConditional(
				roomCode,
				{ userId },
				{ sinceRevision, cachedViewer }
			);
			expect(result).toMatchObject({ notModified: false, view: { member: { seatColor: userId } } });
		}
	});

	test('a failed presence update is retryable, not a false success', async () => {
		member(host).last_seen_at = ago(75_000);
		const poll = () =>
			loadRoomViewConditional(
				roomCode,
				{ userId: host },
				{
					sinceRevision: current().revision,
					cachedViewer: agentMemberId(host)
				}
			);
		db.failNextOp('play_session_members', 'update', 'error');
		await expect(poll()).rejects.toMatchObject({ status: 503 });
		await expect(poll()).resolves.toMatchObject({ notModified: true });
		expect(Date.parse(member(host).last_seen_at)).toBeGreaterThan(Date.now() - 5_000);
	});

	test('a delayed heartbeat cannot overwrite a newer timestamp from a second tab', async () => {
		member(host).last_seen_at = ago(75_000);
		const newer = ago(-1_000);
		beforeQuery('play_session_members', 2, async () => {
			member(host).last_seen_at = newer;
		});
		await loadRoomView(roomCode, { userId: host });
		expect(member(host).last_seen_at).toBe(newer);
	});
});

describe('presence sweeps', () => {
	test('new private rooms never displace the public list and projections retain seat counts', async () => {
		current().created_at = ago(900_000);
		for (let i = 0; i < 65; i++) {
			db.seedSession({
				id: 'private-' + i,
				room_code: 'HIDE' + i,
				visibility: 'private',
				status: 'lobby',
				revision: 0,
				public_state: null
			});
		}
		const rooms = await listOpenRooms();
		expect(rooms).toHaveLength(1);
		expect(rooms[0]).toMatchObject({
			roomCode,
			status: 'active',
			hostName: host,
			occupiedSeats: 2,
			totalSeats: Object.keys(current().public_state.seats).length,
			round: current().public_state.round
		});
		expect(rooms[0]).not.toHaveProperty('public_state');
	});

	test('a list-triggered close persists the entire game, never just the projected fields', async () => {
		for (const seat of seats) member(seat).last_seen_at = ago(600_000);
		const state = structuredClone(current().public_state);
		expect(state.players).toBeDefined();
		expect(await listOpenRooms()).toEqual([]);
		expect(current().status).toBe('closed');
		expect(current().public_state).toMatchObject({
			status: 'closed',
			players: state.players,
			guardianPool: state.guardianPool,
			revision: state.revision + 1
		});
	});

	test('a new match revision and heartbeat between summary and write keep the game open', async () => {
		for (const seat of seats) member(seat).last_seen_at = ago(600_000);
		beforeQuery('play_game_sessions', 2, async () => {
			current().public_state.revision = ++current().revision;
			member(host).last_seen_at = ago(0);
		});
		expect((await listOpenRooms()).map((r) => r.roomCode)).toContain(roomCode);
		expect(current().status).toBe('active');
	});

	test('a lobby between the two create writes is hidden, not closed; abandoned shells expire', async () => {
		const shell = db.seedSession({
			id: 'shell',
			room_code: 'NEW123',
			status: 'lobby',
			revision: 0,
			public_state: null
		});
		expect((await listOpenRooms()).map((r) => r.roomCode)).not.toContain(shell.room_code);
		await closeAbandonedRooms();
		expect(shell.status).toBe('lobby');
		shell.created_at = ago(LOBBY_PRESENCE_WINDOW_MS + 1);
		await closeAbandonedRooms();
		expect(shell.status).toBe('closed');
	});

	test.each(['list', 'sweep', 'bots'])(
		'a return after the %s batch read prevents closure',
		async (kind) => {
			for (const seat of seats) member(seat).last_seen_at = ago(600_000);
			beforeQuery('play_session_members', 2, async () => {
				await loadRoomView(roomCode, { userId: host });
			});
			if (kind === 'list') {
				expect((await listOpenRooms()).map((r) => r.roomCode)).toContain(roomCode);
			} else if (kind === 'sweep') {
				await closeAbandonedRooms();
			} else {
				expect(await closeRoomIfNoHumanPlayers(roomCode)).toBe(false);
			}
			expect(current().status).toBe('active');
		}
	);
});

describe('seat handoff', () => {
	beforeEach(() => {
		member(away).last_seen_at = ago(SEAT_TAKEBACK_AWAY_MS + 1);
		for (const user of ['A', 'B']) {
			db.seedMember({
				id: user,
				session_id: sessionId,
				user_id: user,
				display_name: user,
				role: 'spectator'
			});
		}
	});
	const ask = (userId: string) => seatTakeback({ roomCode, userId, seat: away });
	const grant = (requestId?: string) =>
		seatTakeback({ roomCode, userId: host, seat: away, allow: true, requestId });
	const displayedRequest = async () =>
		(await loadRoomView(roomCode, { userId: host })).projection.seatRequests?.[away]?.requestId;

	test('a delayed answer cannot approve a different request or an unbound legacy click', async () => {
		await ask('A');
		const first = await displayedRequest();
		expect(first).toBeTruthy();
		await ask('B');
		const second = await displayedRequest();
		expect(second).not.toBe(first);
		await expect(grant(first)).rejects.toMatchObject({ status: 409 });
		await expect(grant()).rejects.toMatchObject({ status: 409 });
		expect(current().public_state.seats[away].memberId).toBe(agentMemberId(away));
		await expect(grant(second)).resolves.toMatchObject({ status: 'taken' });
		expect(current().public_state.seats[away].memberId).toBe('B');
	});

	test('an open pre-upgrade request remains answerable with its displayed label', async () => {
		await ask('A');
		delete current().public_state.seatRequests[away].requestId;
		const label = await displayedRequest();
		await expect(grant(label)).resolves.toMatchObject({ status: 'taken' });
	});

	test('a player who returned and dropped again cannot lose their seat to the old request', async () => {
		await ask('A');
		const request = await displayedRequest();
		current().public_state.seatRequests[away].at = Date.now() - 90_000;
		member(away).last_seen_at = ago(65_000);
		expect(await displayedRequest()).toBeUndefined();
		await expect(grant(request)).rejects.toMatchObject({ status: 409 });
	});
});

describe('lost command responses', () => {
	const ledger = () => db.rowsFor('play_game_session_events');
	const lock = async (expectedRevision: number, cmdId: string, userId: string = host) =>
		postCommand({
			params: { roomCode },
			locals: { safeGetSession: async () => ({ user: { id: userId } }) },
			request: new Request('https://example.test/api/play/sessions/REJOIN/commands', {
				method: 'POST',
				body: JSON.stringify({
					cmdId,
					expectedRevision,
					command: { type: 'lockNavigation', destination: 'Arcane Abyss' }
				})
			})
		} as unknown as Parameters<typeof postCommand>[0]);

	function trackSessionReads() {
		const reads: string[] = [];
		const from = db.from.bind(db);
		vi.spyOn(db, 'from').mockImplementation((table) => {
			const query = from(table);
			if (table === 'play_game_sessions') {
				const select = query.select.bind(query);
				query.select = (cols, opts) => {
					reads.push(cols ?? '*');
					return select(cols, opts);
				};
			}
			return query;
		});
		return reads;
	}

	const force = (expectedRevision: number, cmdId: string) =>
		runRoomCommand({
			roomCode,
			userId: host,
			expectedRevision,
			cmdId,
			command: { type: 'forceAdvancePhase' }
		});

	test('HTTP checks membership on metadata, then loads just one full state for a move', async () => {
		const reads = trackSessionReads();
		const base = current().revision;
		await expect(lock(base, 'unknown', 'nonmember')).rejects.toMatchObject({ status: 401 });
		expect(reads).toHaveLength(1);
		expect(reads[0]).not.toMatch(/public_state|\*/);
		reads.length = 0;
		expect((await lock(base, 'move')).status).toBe(200);
		expect(reads).toHaveLength(2);
		expect(reads[0]).not.toMatch(/public_state|\*/);
		expect(reads[1]).toBe('*');
	});

	test('HTTP retry recovers a lost acknowledgement with one durable move', async () => {
		const base = current().revision;
		db.failNextRpcCall('commit_room_command', 'crash-after');
		await expect(lock(base, 'lost')).rejects.toMatchObject({ status: 500 });
		expect(current().revision).toBe(base + 1);
		const response = await lock(base, 'lost');
		expect(response.status).toBe(200);
		expect((await response.json()).projection.revision).toBe(base + 1);
		await expect(lock(base, 'lost', away)).rejects.toMatchObject({ status: 409 });
		await expect(force(base, 'lost')).rejects.toMatchObject({ status: 409 });
		expect(current().revision).toBe(base + 1);
		expect(ledger().filter((e) => e.command_payload?.cmdId === 'lost')).toHaveLength(1);
	});

	test('a simultaneous move wins the first CAS; retry reloads and applies both moves once', async () => {
		const base = current().revision;
		const commit = db.rpc.bind(db);
		vi.spyOn(db, 'rpc').mockImplementationOnce(async (name, args) => {
			await lock(base, 'their-move', away);
			return commit(name, args);
		});
		const response = await lock(base, 'my-move');
		expect((await response.json()).projection.revision).toBe(base + 2);
		for (const seat of seats) expect(current().public_state.navigation[seat].locked).toBe(true);
		expect(ledger().filter((e) => e.command_type === 'lockNavigation')).toHaveLength(2);
	});

	test('a late move sees the advanced phase, not the pre-deadline row', async () => {
		const base = current().revision;
		current().public_state.phaseDeadline = Date.now() - 1;
		await expect(lock(base, 'late')).rejects.toMatchObject({ status: 400 });
		expect(current().revision).toBe(base + 1);
		expect(ledger().filter((e) => e.command_type === 'enforceDeadline')).toHaveLength(1);
	});

	test('one manual advance at an expired deadline still advances exactly once', async () => {
		const base = current().revision;
		current().public_state.phaseDeadline = Date.now() - 1;
		await force(base, 'manual');
		expect(current().revision).toBe(base + 1);
		expect(ledger().some((e) => e.command_type === 'enforceDeadline')).toBe(false);
	});

	test('an in-flight retry never returns the pre-command state after finding its committed id', async () => {
		const base = current().revision;
		beforeQuery('play_game_session_events', 1, async () => {
			await force(base, 'advance');
		});
		const retry = await force(base, 'advance');
		expect(current().revision).toBe(base + 1);
		expect(retry.projection.revision).toBe(current().revision);
	});

	test('same-id retries succeed, but two tabs acting on one revision cannot skip two phases', async () => {
		const base = current().revision;
		const first = await force(base, 'one');
		const retry = await force(base, 'one');
		expect(retry.projection.revision).toBe(first.projection.revision);
		await expect(force(base, 'two')).rejects.toMatchObject({ status: 409 });
		expect(current().revision).toBe(first.projection.revision);
	});
});
