/** Full HTTP handler → room service → reducer → atomic fake store, including
 * the projection returned directly by startGame instead of another host read. */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { loadFrozenCatalog } from '../agents/catalog';
import { SEAT_COLORS } from '../types';
import { FakePlayDb } from './fakePlayDb';
import type { RoomView } from './service';

const holder = vi.hoisted(() => ({ db: null as FakePlayDb | null }));
vi.mock('$lib/server/supabaseAdmin', () => ({ getSupabaseAdmin: () => holder.db }));
vi.mock('./catalog', () => ({ loadPlayCatalog: async () => catalog }));
// No policy or remote inference server should be needed for setup or a locked table.
vi.mock('../ml/neuralBot', () => ({ getNeuralPolicy: vi.fn() }));
vi.mock('../ml/remoteV2', () => ({ getRemoteV2Fleet: vi.fn() }));

const catalog = loadFrozenCatalog();
const owner = 'account-1';
const opId = 'peo_' + 'x'.repeat(43);
let db: FakePlayDb;
beforeEach(() => {
	holder.db = db = new FakePlayDb({ rpc: true });
	vi.resetModules();
	vi.stubEnv('ARC_AI_WORKER_KEY', undefined);
	vi.spyOn(Math, 'random').mockReturnValue(0.25);
});
afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
});

async function setup(enabled: boolean) {
	vi.stubEnv('VITE_ARC_LOCAL_BOTS', '1');
	vi.stubEnv('ARC_AI_WORKER_KEY', enabled ? 'test-worker' : undefined);
	expect((await import('../botAvailability')).BOTS_ENABLED).toBe(false);
	const runtime = await import('../runtime');
	const apply = runtime.applyGameCommand;
	// The ordinary opening has no hidden actions. Seed distinct private
	// markers in the actual committed game so a leaked bot view is detectable.
	vi.spyOn(runtime, 'applyGameCommand').mockImplementation((...args) => {
		const result = apply(...args);
		if (args[2].type === 'startGame' && result.ok) {
			for (const seat of result.state.activeSeats) {
				result.state.players[seat]!.lastAction = { key: 'debug', label: 'private-' + seat, log: [] };
			}
		}
		return result;
	});
	const { POST: postSolo } = await import('../../../routes/api/play/solo/+server');
	const { POST: postTick } = await import('../../../routes/api/play/sessions/[roomCode]/bots/tick/+server');
	const { loadRoomView } = await import('./service');
	const locals = (id: string | null) => ({
		safeGetSession: async () => ({ user: id ? { id } : null })
	});
	const solo = async (mode: string, id: string | null = owner) => {
		const url = new URL('https://example.test/api/play/solo');
		const response = await postSolo({
			url,
			request: new Request(url, {
				method: 'POST',
				body: JSON.stringify({ displayName: '🤖 Kai', mode, opId, targetSeats: 6, userId: 'spoof' })
			}),
			locals: locals(id),
			getClientAddress: () => '127.0.0.1',
			cookies: { getAll: () => [], set: vi.fn(), delete: vi.fn() }
		} as unknown as Parameters<typeof postSolo>[0]);
		expect(response.status).toBe(200);
		return (await response.json()) as RoomView;
	};
	const tick = (roomCode: string, id: string | null) =>
		postTick({ params: { roomCode }, locals: locals(id) } as unknown as Parameters<typeof postTick>[0]);
	return { solo, tick, loadRoomView };
}

describe('/solo and /bots/tick', () => {
	test.each([
		{ enabled: true, mode: 'solo', count: 4 },
		{ enabled: true, mode: 'heads-up', count: 2 },
		{ enabled:true, mode:'malformed', count:4 }
	])('returns the authenticated host’s view for $mode (bots enabled: $enabled)', async ({ enabled, mode, count }) => {
		const { solo, loadRoomView } = await setup(enabled);
		const view = await solo(mode);
		const { roomCode, seats, players, activeSeats } = view.projection;
		const session = db.getSession(roomCode)!;
		const members = db.rowsFor('play_session_members');
		const host = members.find((m) => m.user_id === owner)!;
		const [first] = SEAT_COLORS;
		expect(members).toHaveLength(count);
		expect(host).toMatchObject({ role: 'host', is_bot: false, seat_color: first });
		expect(view.member).toMatchObject({ id: host.id, role: 'host', seatColor: first });
		expect(view.projection.viewer).toMatchObject({ role: 'host', seatColor: first });
		expect(view.projection.status).toBe('active');
		expect(Object.keys(view.affordances ?? {})).toEqual([first]);
		expect(activeSeats).toEqual(SEAT_COLORS.slice(0, count));
		expect(seats[first].isBot).toBe(false);
		expect(players[first]?.lastAction?.label).toBe('private-' + first);
		expect(new Set(activeSeats.map((s) => seats[s].selectedGuardian)).size).toBe(count);
		for (const seat of activeSeats.slice(1)) {
			const bot = members.find((m) => m.id === seats[seat].memberId);
			expect(bot).toMatchObject({ role: 'player', seat_color: seat, is_bot: true, user_id: null });
			expect(seats[seat]).toMatchObject({isBot:true,isAi:true,displayName:'Opus 5.6'});
			expect(bot?.bot_profile).toBe('ai:opus');
			expect(session.public_state.players[seat].lastAction.label).toBe('private-' + seat);
			expect(players[seat]?.lastAction).toBeNull();
			expect(JSON.stringify(view)).not.toContain('private-' + seat);
		}
		const canonical = await loadRoomView(roomCode, { userId: owner }, { includeAffordances: true });
		expect(view).toEqual(JSON.parse(JSON.stringify(canonical)));
	});

	test('missing worker configuration fails before creating any one-seat or neural room', async()=>{
		const {solo}=await setup(false);
		await expect(solo('solo')).rejects.toMatchObject({status:503});
		expect(db.rowsFor('play_game_sessions')).toHaveLength(0);
	});

	test('unauthenticated solo requests cannot create a room or acquire a seat', async () => {
		const { solo } = await setup(true);
		await expect(solo('solo', null)).rejects.toMatchObject({ status: 401 });
		expect(db.rowsFor('play_game_sessions')).toHaveLength(0);
		expect(db.rowsFor('play_session_members')).toHaveLength(0);
	});

	test('only the host receives an idle tick; a human with a robot prefix is never driven', async () => {
		const { solo, tick } = await setup(true);
		const host = await solo('heads-up');
		const { roomCode } = host.projection;
		const session = db.getSession(roomCode)!;
		session.public_state.navigation.Blue.locked = true;
		db.seedMember({ session_id: session.id, user_id: 'watcher', role: 'spectator' });
		await expect(tick(roomCode, null)).rejects.toMatchObject({ status: 401 });
		await expect(tick(roomCode, 'watcher')).rejects.toMatchObject({ status: 403 });
		const response = await tick(roomCode, owner);
		expect(await response.json()).toMatchObject({ member: host.member, idle: true, commandsIssued: 0 });
		expect((await import('../ml/neuralBot')).getNeuralPolicy).not.toHaveBeenCalled();
		expect((await import('../ml/remoteV2')).getRemoteV2Fleet).not.toHaveBeenCalled();
	});

	test('a lost solo response can be retried by its owner without replaying start or reallocating bots', async () => {
		const { solo } = await setup(true);
		const first = await solo('heads-up');
		await expect(solo('heads-up', 'other-account')).rejects.toMatchObject({ status: 409 });
		// Even a different table-size hint must not affect an existing operation.
		const retry = await solo('solo');
		expect(retry).toEqual(first);
		expect(db.rowsFor('play_game_sessions')).toHaveLength(1);
		expect(db.rowsFor('play_session_members')).toHaveLength(2);
		expect(db.rowsFor('play_game_session_events').filter((e) => e.command_type === 'startGame')).toHaveLength(1);
	});

	test('a replay returns the latest finished game, not another start or the original opening', async () => {
		const { solo } = await setup(true);
		const first = await solo('heads-up');
		const session = db.getSession(first.projection.roomCode)!;
		session.status = session.public_state.status = 'finished';
		session.public_state.winnerSeat = 'Blue';
		session.public_state.revision = ++session.revision;
		const latest = await solo('heads-up');
		expect(latest.member).toEqual(first.member);
		expect(latest.projection).toMatchObject({
			status: 'finished', winnerSeat: 'Blue', revision: first.projection.revision + 1
		});
		expect(latest.affordances).toEqual({});
		expect(db.rowsFor('play_session_members')).toHaveLength(2);
	});

	test('an in-progress lobby cannot be seeded a second time, even by its owner', async () => {
		const { solo } = await setup(true);
		const { createRoom, runRoomCommand } = await import('./service');
		const { roomCode, memberId } = await createRoom('Host', owner, 'casual', { originOp: opId });
		await runRoomCommand({
			roomCode, trustedMemberId: memberId, expectedRevision: null,
			command: { type: 'claimSeat', seatColor: 'Red' }
		});
		const before = structuredClone(db.getSession(roomCode));
		await expect(solo('solo')).rejects.toMatchObject({ status: 409 });
		expect(db.getSession(roomCode)).toEqual(before);
		expect(db.rowsFor('play_session_members')).toHaveLength(1);
	});

	test('an abandoned or closed game never resumes, nor does a spectator inherit its entry op', async () => {
		const { solo } = await setup(true);
		const { abandonEntryOp, leaveRoomAsUser } = await import('./service');
		const first = await solo('heads-up');
		const session = db.getSession(first.projection.roomCode)!;
		const spectator = db.seedMember({ session_id: session.id, user_id: 'watcher', role: 'spectator' });
		await expect(solo('heads-up', 'watcher')).rejects.toMatchObject({ status: 409 });
		// The extra human prevents a close, but the tombstone still wins.
		await abandonEntryOp(opId, owner);
		expect(session.status).toBe('active');
		await expect(solo('heads-up')).rejects.toMatchObject({ status: 410 });
		await db.from('play_session_members').delete().eq('id', spectator.id);
		await leaveRoomAsUser(session.room_code, owner);
		expect(session.status).toBe('closed');
		await expect(solo('heads-up')).rejects.toMatchObject({ status: 410 });
		expect(db.rowsFor('play_game_sessions')).toHaveLength(1);
	});
});
