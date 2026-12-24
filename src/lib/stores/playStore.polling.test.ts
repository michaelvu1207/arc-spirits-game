/**
 * Verifies the Vercel-compute optimizations in playStore.svelte.ts:
 *  - Realtime `sync` broadcasts with `revision <= current` are ignored (no self-echo /view).
 *  - Realtime `sync` broadcasts with `revision > current` trigger a full /view refresh.
 *  - Realtime `chat` broadcasts trigger an incremental /chat fetch.
 *  - Conditional `?sinceRevision=N` polls handle `304 Not Modified` without JSON parse.
 *  - Finished and closed rooms stop polling and never run the hidden-tab worker.
 *  - Spectators never run the hidden-tab worker.
 *  - HTTP 402 backs off instead of hammering the server.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const channelHandlers = vi.hoisted(() => ({
	disconnecting: false,
	blocked: false,
	broadcast: new Map<string, (msg?: { payload?: Record<string, unknown> }) => void>(),
	subscribeCb: null as ((status: string) => void) | null
}));

vi.mock('$app/environment', () => ({ browser: true, dev: false }));
vi.mock('$env/dynamic/public', () => ({ env: { PUBLIC_WS_SERVER_URL: '' } }));
vi.mock('$lib/supabase', () => ({
	supabase: {
		realtime: { isDisconnecting: () => channelHandlers.disconnecting },
		channel: () => {
			if (channelHandlers.blocked) throw new Error('Socket unavailable');
			channelHandlers.broadcast.clear();
			const ch = {
				on: (
					_type: string,
					filter: { event: string },
					cb: (msg?: { payload?: Record<string, unknown> }) => void
				) => {
					channelHandlers.broadcast.set(filter.event, cb);
					return ch;
				},
				subscribe: (cb: (status: string) => void) => {
					channelHandlers.subscribeCb = cb;
					return ch;
				},
				unsubscribe: () => {}
			};
			return ch;
		},
		removeChannel: () => {
			channelHandlers.subscribeCb = null;
		}
	}
}));
vi.mock('$lib/auth/auth.svelte', () => ({ auth: { session: null } }));

import {
	applyOptimistic,
	applyTickRoomView,
	getPlayState,
	hydratePlayRoom,
	loadPlayRoom,
	loadRoomChat,
	resetPlayIdentityState,
	resumePlayAfterAuth,
	retargetPlayRoom,
	seatTakeback,
	sendPlayCommand
} from './playStore.svelte';
import type { RoomView } from '$lib/play/server/service';

const listeners: Record<string, (() => void)[]> = {};
const fakeDocument = {
	visibilityState: 'visible' as 'visible' | 'hidden',
	addEventListener: (type: string, fn: () => void) => (listeners[type] ??= []).push(fn)
};
(globalThis as Record<string, unknown>).window = {
	addEventListener: fakeDocument.addEventListener,
	location: { search: '' }
};
(globalThis as Record<string, unknown>).document = fakeDocument;
(globalThis as Record<string, unknown>).localStorage = {
	length: 0,
	key: () => null,
	getItem: () => null,
	setItem: () => {},
	removeItem: () => {}
};

class FakeWorker {
	static instances: FakeWorker[] = [];
	terminate = vi.fn();
	posted: unknown[] = [];
	onmessage: ((event: { data: unknown }) => void) | null = null;
	constructor() {
		FakeWorker.instances.push(this);
	}
	postMessage(data: unknown) {
		this.posted.push(data);
	}
}

const makeView = (
	roomCode: string,
	revision: number,
	status: 'lobby' | 'active' | 'finished' | 'closed' = 'active',
	role: 'host' | 'player' | 'spectator' = 'host',
	seatColor: 'Red' | null = 'Red'
) =>
	({
		projection: {
			roomCode,
			revision,
			status,
			gameId: 'test-game',
			round: 1,
			phase: 'location',
			navigation: { Red: { locked: false } },
			seats: {
				Red: { memberId: 'm-1', displayName: 'Host', isBot: false },
				Blue: { memberId: 'm-2', displayName: 'P2', isBot: false }
			}
		},
		member: { id: role === 'spectator' ? null : 'm-1', role, seatColor, displayName: 'Self' }
	}) as unknown as RoomView;

const flush = () => new Promise((resolve) => setTimeout(resolve, 120));

let fetchUrls: string[] = [];
let viewResponder: (url: string) => { status: number; body?: unknown };

beforeEach(() => {
	fetchUrls = [];
	fakeDocument.visibilityState = 'visible';
	FakeWorker.instances = [];
	vi.stubGlobal('Worker', FakeWorker);
	vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:opt' }));
	viewResponder = (url) => ({
		status: url.includes('sinceRevision=') ? 304 : 200,
		body: makeView('OPT001', 5)
	});
	vi.stubGlobal('fetch', (input: string | URL) => {
		const url = String(input);
		fetchUrls.push(url);
		if (url.includes('/chat')) {
			return Promise.resolve({
				ok: true,
				status: 200,
				json: () => Promise.resolve({ messages: [] })
			});
		}
		const r = viewResponder(url);
		return Promise.resolve({
			ok: r.status >= 200 && r.status < 300,
			status: r.status,
			json: () =>
				r.status === 304
					? Promise.reject(new Error('should not parse JSON on 304'))
					: Promise.resolve(structuredClone(r.body))
		});
	});
});

afterEach(() => {
	channelHandlers.disconnecting = channelHandlers.blocked = false;
	getPlayState().disconnect();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('playStore polling & Realtime efficiency', () => {
	test('a fast room change waits for socket teardown without delaying the board', async () => {
		vi.useFakeTimers();
		channelHandlers.disconnecting = true;
		await loadPlayRoom('OPT001');
		expect(getPlayState().room?.roomCode).toBe('OPT001');
		expect(channelHandlers.subscribeCb).toBeNull();
		await vi.advanceTimersByTimeAsync(100);
		channelHandlers.disconnecting = false;
		await vi.advanceTimersByTimeAsync(25);
		expect(channelHandlers.subscribeCb).toBeTypeOf('function');
	});

	test('leaving during socket teardown cancels the delayed subscription', async () => {
		vi.useFakeTimers();
		channelHandlers.disconnecting = true;
		await loadPlayRoom('OPT001');
		getPlayState().disconnect();
		channelHandlers.disconnecting = false;
		await vi.advanceTimersByTimeAsync(500);
		expect(channelHandlers.subscribeCb).toBeNull();
	});

	test('an unavailable WebSocket does not break room entry or HTTP delivery', async () => {
		vi.useFakeTimers();
		channelHandlers.blocked = true;
		viewResponder = () => ({ status: 200, body: makeView('NOSOCK', 5) });
		await loadPlayRoom('NOSOCK');
		viewResponder = () => ({ status: 200, body: makeView('NOSOCK', 7) });
		await vi.advanceTimersByTimeAsync(5100);
		expect(getPlayState().room?.revision).toBe(7);
	});

	test('one conditional catch-up covers a move during even a fast Realtime join', async () => {
		viewResponder = () => ({ status: 200, body: makeView('OPT001', 5) });
		await loadPlayRoom('OPT001');
		// A commit in the gap before the server starts delivering broadcasts.
		viewResponder = () => ({ status: 200, body: makeView('OPT001', 6) });
		channelHandlers.subscribeCb?.('SUBSCRIBED');
		channelHandlers.subscribeCb?.('SUBSCRIBED');
		await flush();

		const viewCalls = fetchUrls.filter((u) => u.includes('/view'));
		expect(viewCalls).toHaveLength(2);
		expect(viewCalls[1]).toContain('?sinceRevision=5');
		expect(getPlayState().room?.revision).toBe(6);
	});

	test('ignores self-echo sync broadcasts (revision <= current) and refetches on newer revisions', async () => {
		viewResponder = () => ({ status: 200, body: makeView('OPT002', 5) });
		await loadPlayRoom('OPT002');
		fetchUrls = [];

		// Self-echo for revision 5 (or stale revision 4): must NOT fetch /view.
		channelHandlers.broadcast.get('sync')?.({ payload: { revision: 5 } });
		channelHandlers.broadcast.get('sync')?.({ payload: { revision: 4 } });
		await flush();
		expect(fetchUrls.filter((u) => u.includes('/view'))).toHaveLength(0);

		// Newer revision 6: triggers exactly one full /view fetch (no sinceRevision).
		viewResponder = () => ({ status: 200, body: makeView('OPT002', 6) });
		channelHandlers.broadcast.get('sync')?.({ payload: { revision: 6 } });
		await flush();
		const viewCalls = fetchUrls.filter((u) => u.includes('/view'));
		expect(viewCalls).toHaveLength(1);
		expect(viewCalls[0]).not.toContain('sinceRevision=');
		expect(getPlayState().room?.revision).toBe(6);
	});

	test('chat broadcast triggers an incremental /chat load', async () => {
		viewResponder = () => ({ status: 200, body: makeView('OPT003', 3) });
		await loadPlayRoom('OPT003');
		await flush(); // let connect()'s initial chat load settle
		fetchUrls = [];

		channelHandlers.broadcast.get('chat')?.({ payload: { id: 'msg-1' } });
		await flush();
		expect(fetchUrls.filter((u) => u.includes('/chat'))).toHaveLength(1);
	});

	test('hydratePlayRoom sends conditional ?sinceRevision=N and handles 304 Not Modified cleanly', async () => {
		hydratePlayRoom(makeView('OPT004', 7));
		await flush();
		const viewCalls = fetchUrls.filter((u) => u.includes('/view'));
		expect(viewCalls).toHaveLength(1);
		expect(viewCalls[0]).toContain('sinceRevision=7');
		expect(getPlayState().isConnected).toBe(true);
		expect(getPlayState().room?.revision).toBe(7);
	});

	test('finished rooms and spectators do not activate the hidden-tab worker', async () => {
		// Spectator in active game: hidden tab must NOT start the worker.
		hydratePlayRoom(makeView('OPT005', 4, 'active', 'spectator', null));
		await flush();
		fakeDocument.visibilityState = 'hidden';
		for (const fn of listeners.visibilitychange ?? []) fn();
		expect(FakeWorker.instances).toHaveLength(0);

		// Finished room even as seated host: must NOT fetch /view or start worker.
		getPlayState().disconnect();
		fetchUrls = [];
		fakeDocument.visibilityState = 'visible';
		hydratePlayRoom(makeView('OPT006', 10, 'finished', 'host', 'Red'));
		await flush();
		expect(fetchUrls.filter((u) => u.includes('/view'))).toHaveLength(0);
		fakeDocument.visibilityState = 'hidden';
		for (const fn of listeners.visibilitychange ?? []) fn();
		expect(FakeWorker.instances).toHaveLength(0);
	});
});

// Keep the real Svelte store, polling timers, fetch/JSON boundaries and lifecycle callbacks.
// A deliberately uncooperative fetch or body reader can resolve long after its signal aborts.
describe('room recovery under stalled or interrupted requests', () => {
	const fire = (event: string) => listeners[event]?.forEach((listener) => listener());
	const advance = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
	const broadcast = (revision: number) =>
		channelHandlers.broadcast.get('sync')?.({ payload: { revision } });
	const notModified = () => new Response(null, { status: 304 });
	const game = (revision = 5) => makeView('SYNC01', revision);
	const state = getPlayState();
	const fetchRoom = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
	const views = () => fetchRoom.mock.calls.filter(([url]) => url.includes('/view'));

	beforeEach(async () => {
		vi.useFakeTimers();
		viewResponder = () => ({ status: 200, body: game() });
		await retargetPlayRoom('SYNC01');
		channelHandlers.subscribeCb?.('SUBSCRIBED');
		await advance();
		fetchRoom.mockReset();
		vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
			url.includes('/chat')
				? Promise.resolve(Response.json({ messages: [] }))
				: fetchRoom(url, init)
		);
	});

	test.each(['headers', 'body'])(
		'hung move (%s) releases newer views without a second POST',
		async (part) => {
			const headers = Promise.withResolvers<Response>();
			const body = Promise.withResolvers<RoomView>();
			const answer = Response.json({});
			answer.json = () => body.promise;
			fetchRoom.mockImplementation(async (url) => {
				if (url.endsWith('/commands')) return part === 'headers' ? headers.promise : answer;
				return Response.json(game(9));
			});
			const outcome = sendPlayCommand({ type: 'unlockNavigation' }).catch(
				(err: Error) => err.message
			);
			broadcast(9);
			await advance(100);
			expect(state.room?.revision).toBe(5); // held until the move is resolved
			await advance(20_000);
			expect(await outcome).toMatch(/not confirmed/i);
			expect(state.room?.revision).toBe(9);
			const posts = fetchRoom.mock.calls.filter(([url]) => url.endsWith('/commands'));
			expect(posts).toHaveLength(1);
			expect(posts[0][1].signal?.aborted).toBe(true);
			expect(views().at(-1)?.[0]).toMatch(/\/view$/);
			headers.resolve(Response.json(game(99)));
			body.resolve(game(99));
			await advance();
			expect(state.room?.revision).toBe(9);
		}
	);

	test('failed optimistic lock demands a body even across an in-flight 304 and a failed full read', async () => {
		const first = Promise.withResolvers<Response>();
		fetchRoom.mockReturnValueOnce(first.promise);
		await advance(25_000);
		expect(views()[0][0]).toContain('?sinceRevision=5');
		expect(views()[0][1].headers).toMatchObject({ 'X-Arc-Viewer': 'm-1' });
		applyOptimistic((room) => {
			room.navigation.Red!.locked = true;
		});
		fetchRoom.mockResolvedValueOnce(Response.json({ message: 'Not accepted.' }, { status: 409 }));
		await expect(
			sendPlayCommand({ type: 'lockNavigation', destination: 'Forest Region' })
		).rejects.toThrow(/not accepted/i);
		fetchRoom.mockRejectedValueOnce(new TypeError('network error'));
		first.resolve(notModified());
		await advance();
		expect(views()).toHaveLength(2);
		expect(views()[1][0]).toMatch(/\/view$/);
		fetchRoom.mockResolvedValueOnce(Response.json(game()));
		await advance(10_000);
		expect(views()[2][0]).toMatch(/\/view$/);
		expect(state.room?.navigation.Red?.locked).toBe(false);
	});

	test('without human intervention a hung poll times out and the next poll succeeds', async () => {
		const late = Promise.withResolvers<Response>();
		fetchRoom.mockReturnValueOnce(late.promise).mockResolvedValueOnce(Response.json(game(6)));
		await advance(25_000);
		await advance(12_000);
		expect(views()[0][1].signal?.aborted).toBe(true);
		await advance(10_000);
		expect(state.room?.revision).toBe(6);
		late.resolve(Response.json(game(90)));
		await advance();
		expect(state.room?.revision).toBe(6);
	});

	test('offline, online, and Retry replace a blocked read; only a successful read clears the banner', async () => {
		const old = Promise.withResolvers<Response>();
		const online = Promise.withResolvers<Response>();
		const retry = Promise.withResolvers<Response>();
		fetchRoom
			.mockReturnValueOnce(old.promise)
			.mockReturnValueOnce(online.promise)
			.mockReturnValueOnce(retry.promise);
		await advance(25_000);
		fire('offline');
		expect(state.isConnected).toBe(false);
		expect(views()[0][1].signal?.aborted).toBe(true);
		fire('online');
		expect(views()[1][0]).toMatch(/\/view$/);
		state.connect();
		expect(views()[1][1].signal?.aborted).toBe(true);
		expect(views()[2][0]).toMatch(/\/view$/);
		old.resolve(Response.json(game(77)));
		online.resolve(Response.json(game(88)));
		await advance();
		expect(state.room?.revision).toBe(5);
		expect(state.isReconnecting).toBe(true);
		expect(state.isConnected).toBe(false);
		retry.resolve(Response.json(game(6)));
		await advance();
		expect(state.room?.revision).toBe(6);
		expect(state.isConnected).toBe(true);
	});

	test('room A refresh and late move never block room B or release its held state', async () => {
		const oldRead = Promise.withResolvers<Response>();
		const oldMove = Promise.withResolvers<Response>();
		const newMove = Promise.withResolvers<Response>();
		fetchRoom.mockReturnValueOnce(oldRead.promise).mockReturnValueOnce(oldMove.promise);
		await advance(25_000);
		const oldResult = sendPlayCommand({ type: 'unlockNavigation' }).catch(
			(err: Error) => err.message
		);
		fetchRoom.mockResolvedValueOnce(Response.json(makeView('SYNC02', 1)));
		await retargetPlayRoom('SYNC02');
		expect(views()[0][1].signal?.aborted).toBe(true);
		fetchRoom
			.mockReturnValueOnce(newMove.promise)
			.mockResolvedValueOnce(Response.json(makeView('SYNC02', 3)));
		const pending = sendPlayCommand({ type: 'unlockNavigation' });
		broadcast(3);
		await advance(100);
		oldRead.resolve(Response.json(game(99)));
		oldMove.resolve(Response.json(game(6)));
		expect(await oldResult).toMatch(/superseded/i);
		expect(state.room?.revision).toBe(1);
		newMove.resolve(Response.json(makeView('SYNC02', 2)));
		await pending;
		expect(state.room?.roomCode).toBe('SYNC02');
		expect(state.room?.revision).toBe(3);
	});

	test('a blocked worker still gets a seated heartbeat, but leaving the page suppresses all wakes', async () => {
		vi.stubGlobal('Worker', undefined);
		fakeDocument.visibilityState = 'hidden';
		fire('visibilitychange');
		fetchRoom.mockResolvedValueOnce(notModified());
		await advance(25_000);
		expect(views()).toHaveLength(1);
		state.disconnect();
		fakeDocument.visibilityState = 'visible';
		fire('visibilitychange');
		fire('online');
		await advance(90_000);
		expect(state.isConnected).toBe(false);
		expect(views()).toHaveLength(1);
	});

	test.each(['away', 'request'])(
		'clears stale %s state even if the revision never changes',
		async (kind) => {
			const away = game();
			if (kind === 'away') away.projection.seats.Blue.away = true;
			else
				away.projection.seatRequests = {
					Blue: { displayName: 'Visitor', mine: false, requestId: 'req1' }
				};
			fetchRoom
				.mockResolvedValueOnce(Response.json(away))
				.mockResolvedValueOnce(Response.json(game()))
				.mockResolvedValueOnce(notModified());
			await advance(75_000);
			expect(views().map(([url]) => url.split('/').at(-1))).toEqual([
				'view?sinceRevision=5',
				'view',
				'view?sinceRevision=5'
			]);
			expect(state.room?.seatRequests).toBeUndefined();
			expect(state.room?.seats.Blue.away).toBeUndefined();
		}
	);

	test('answers name the exact seat request shown by the server', async () => {
		const pending = game();
		pending.projection.seatRequests = {
			Blue: { displayName: 'Visitor', mine: false, requestId: 'req1' }
		};
		fetchRoom.mockResolvedValueOnce(Response.json(pending));
		await advance(25_000);
		fetchRoom.mockResolvedValueOnce(Response.json({ status: 'refused', view: game(6) }));
		await seatTakeback('Blue', false);
		expect(JSON.parse(String(fetchRoom.mock.calls.at(-1)?.[1].body))).toEqual({
			seat: 'Blue',
			allow: false,
			requestId: 'req1'
		});
	});

	test('the watchdog and frequent broadcasts cannot bypass a 429 backoff', async () => {
		fetchRoom
			.mockResolvedValueOnce(new Response(null, { status: 429 }))
			.mockResolvedValueOnce(Response.json(game(7)));
		await advance(25_000);
		for (let i = 0; i < 11; i++) {
			broadcast(7);
			await advance(5_000);
		}
		expect(views()).toHaveLength(1);
		await advance(5_000);
		expect(views()).toHaveLength(2);
		expect(state.room?.revision).toBe(7);
	});

	test('a reconnect acknowledgement catches up behind an already pending poll', async () => {
		const pending = Promise.withResolvers<Response>();
		fetchRoom.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(Response.json(game(6)));
		await advance(25_000);
		channelHandlers.subscribeCb?.('CHANNEL_ERROR');
		channelHandlers.subscribeCb?.('SUBSCRIBED');
		channelHandlers.subscribeCb?.('SUBSCRIBED');
		await advance();
		expect(views()).toHaveLength(1);
		pending.resolve(notModified());
		await advance();
		expect(views()).toHaveLength(2);
		expect(views()[1][0]).toContain('?sinceRevision=5');
		expect(state.room?.revision).toBe(6);
	});

	const navigation = (revision: number, deadline: number | null) => {
		const view = game(revision);
		view.projection.phase = 'navigation';
		view.projection.phaseDeadline = deadline;
		view.projection.navigationDeadline = deadline;
		return view;
	};

	test.each([-90_000, 0, 90_000])(
		'navigation grace triggers only one full GET at server expiry (skew: %i ms)',
		async (skew) => {
			const serverTime = Math.floor((Date.now() + skew) / 1_000) * 1_000;
			const grace = navigation(6, serverTime + 5_000);
			fetchRoom.mockResolvedValueOnce(
				Response.json(grace, { headers: { Date: new Date(serverTime).toUTCString() } })
			);
			await retargetPlayRoom('SYNC01');
			fetchRoom.mockResolvedValueOnce(notModified());
			channelHandlers.subscribeCb?.('SUBSCRIBED');
			await advance();
			fetchRoom.mockClear();
			// A stale replica or slow clock can answer with the same deadline. Never spin.
			fetchRoom.mockImplementation(async () => Response.json(grace));
			// The clock used for input and for both HUDs must not inherit a
			// PC's clock skew, or extend the grace to the next whole second.
			expect(state.serverNow()).toBe(skew === 0 ? Date.now() : serverTime);
			expect(state.serverNow()).toBeLessThan(grace.projection.navigationDeadline!);
			await advance(5_000);
			expect(state.serverNow()).toBeGreaterThanOrEqual(grace.projection.navigationDeadline!);
			expect(fetchRoom).not.toHaveBeenCalled();
			await advance(500);
			expect(fetchRoom).toHaveBeenCalledTimes(1);
			expect(views()[0][0]).toMatch(/\/view$/);
			expect(views()[0][1].method ?? 'GET').toBe('GET');
			await advance(15_000);
			expect(fetchRoom).toHaveBeenCalledTimes(1);
		}
	);

	test.each([7, 8])(
		'a pending deadline read only refetches a genuinely newer broadcast (%i)',
		async (revision) => {
			const pending = Promise.withResolvers<Response>();
			fetchRoom.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(Response.json(game(8)));
			applyTickRoomView(navigation(6, Date.now() + 5_000));
			await advance(5_200);
			broadcast(revision);
			await advance(100);
			pending.resolve(Response.json(game(7)));
			await advance(100);
			expect(views()).toHaveLength(revision === 7 ? 1 : 2);
			expect(state.room?.revision).toBe(revision);
		}
	);

	test('unlock cancels the short grace, and leaving the room cancels the replacement timer', async () => {
		applyTickRoomView(navigation(6, Date.now() + 5_000));
		await advance(1_000);
		applyTickRoomView(navigation(7, null));
		await advance(5_000);
		expect(fetchRoom).not.toHaveBeenCalled();
		applyTickRoomView(navigation(8, Date.now() + 5_000));
		state.disconnect();
		await advance(7_000);
		expect(fetchRoom).not.toHaveBeenCalled();
	});

	test('a phase deadline does not bypass a 429 or send a phase command', async () => {
		applyTickRoomView(navigation(6, Date.now() + 5_000));
		fetchRoom
			.mockResolvedValueOnce(new Response(null, { status: 429 }))
			.mockResolvedValueOnce(Response.json(game(7)));
		broadcast(7);
		await advance(59_000);
		expect(fetchRoom).toHaveBeenCalledTimes(1);
		await advance(2_000);
		expect(views()).toHaveLength(2);
		expect(views()[1][0]).toMatch(/\/view$/);
		expect(state.room?.revision).toBe(7);
	});

	test('an identity reset clears the old board at once, times out into a retryable error, and recovers', async () => {
		const blocked = Promise.withResolvers<Response>();
		fetchRoom.mockReturnValueOnce(blocked.promise);
		resetPlayIdentityState();
		expect(state.room).toBeNull();
		expect(state.member).toBeNull();
		await advance(12_000);
		expect(state.error).toMatch(/did not answer/i);
		expect(state.isLoading).toBe(false);
		expect(views()[0][1].signal?.aborted).toBe(true);
		fetchRoom.mockResolvedValueOnce(Response.json(game(6)));
		await loadPlayRoom('SYNC01');
		expect(state.error).toBeNull();
		expect(state.room?.revision).toBe(6);
		blocked.resolve(Response.json(game(99)));
		await advance();
		expect(state.room?.revision).toBe(6);
	});

	test('cross-tab logout detaches immediately without reading the old cookie back into the room', async () => {
		resetPlayIdentityState({ waitForAuth: true });
		expect(state.room).toBeNull();
		expect(state.member).toBeNull();
		expect(state.isConnected).toBe(false);
		expect(state.isLoading).toBe(true);
		fire('online');
		await advance(30_000);
		expect(fetchRoom).not.toHaveBeenCalled();
		fetchRoom.mockResolvedValueOnce(
			Response.json(makeView('SYNC01', 6, 'active', 'spectator', null))
		);
		resumePlayAfterAuth();
		resumePlayAfterAuth();
		await advance();
		expect(views()).toHaveLength(1);
		expect(state.room?.revision).toBe(6);
		expect(state.member?.seatColor).toBeNull();
		expect(state.isLoading).toBe(false);
	});

	test('late account confirmation after leaving never reopens the previous room', async () => {
		resetPlayIdentityState({ waitForAuth: true });
		state.disconnect();
		resumePlayAfterAuth();
		await advance(30_000);
		expect(fetchRoom).not.toHaveBeenCalled();
		expect(state.isLoading).toBe(false);
		expect(state.room).toBeNull();
	});

	test('a second identity change during reentry supersedes the read but keeps the route', async () => {
		const blocked = Promise.withResolvers<Response>();
		fetchRoom.mockReturnValueOnce(blocked.promise).mockResolvedValueOnce(Response.json(game(6)));
		resetPlayIdentityState();
		resetPlayIdentityState();
		await advance();
		expect(views()[0][1].signal?.aborted).toBe(true);
		expect(views()[1][0]).toBe(views()[0][0]);
		expect(state.room?.revision).toBe(6);
		expect(state.isLoading).toBe(false);
	});

	const trade = () =>
		sendPlayCommand({
			type: 'resolveLocationInteraction',
			rowIndex: 1,
			choices: [],
			costChoices: []
		});
	const commandIds = () =>
		fetchRoom.mock.calls
			.filter(([url]) => url.endsWith('/commands'))
			.map(([, init]) => JSON.parse(String(init.body)).cmdId as string);

	test('only a manual, identical trade on an unconfirmed unchanged board reuses the ledger key', async () => {
		fetchRoom
			.mockRejectedValueOnce(new TypeError('lost response'))
			.mockResolvedValueOnce(Response.json(game()));
		await expect(trade()).rejects.toThrow(/lost response/);
		await advance();
		expect(commandIds()).toHaveLength(1);
		fetchRoom
			.mockResolvedValueOnce(Response.json(game(6)))
			.mockResolvedValueOnce(Response.json(game(7)));
		// Same payload with different property insertion order is the same intent.
		await sendPlayCommand({
			type: 'resolveLocationInteraction',
			choices: [],
			costChoices: [],
			rowIndex: 1
		});
		await trade();
		const ids = commandIds();
		expect(ids[1]).toBe(ids[0]);
		expect(ids[2]).not.toBe(ids[0]);
	});

	test.each(['revision', 'actor', 'phase', 'game', 'rejected', 'different command'])(
		'a new ledger key after %s',
		async (change) => {
			const update = game(change === 'revision' ? 6 : 5);
			if (change === 'actor') update.member.id = 'changed-player';
			if (change === 'phase') update.projection.phase = 'awakening';
			if (change === 'game') update.projection.gameId = 'new-game';
			const status = change === 'rejected' ? 409 : 503;
			fetchRoom
				.mockResolvedValueOnce(new Response(null, { status }))
				.mockResolvedValueOnce(Response.json(update));
			await expect(trade()).rejects.toThrow();
			await advance();
			fetchRoom.mockResolvedValueOnce(Response.json(game(7)));
			if (change === 'different command') await sendPlayCommand({ type: 'unlockNavigation' });
			else await trade();
			expect(new Set(commandIds()).size).toBe(2);
		}
	);

	test('a burst of chat notices during a read schedules exactly one fresh pull after it', async () => {
		const first = Promise.withResolvers<Response>();
		const message = { id: 'new', memberId: 'm-2', body: 'hello', createdAt: new Date().toISOString() };
		const chat = vi.fn().mockReturnValueOnce(first.promise)
			.mockResolvedValueOnce(Response.json({ messages: [message] }));
		vi.stubGlobal('fetch', (url: string) =>
			url.includes('/chat') ? chat() : Promise.resolve(notModified())
		);
		const pending = loadRoomChat();
		for (let n = 0; n < 5; n++) channelHandlers.broadcast.get('chat')?.();
		expect(chat).toHaveBeenCalledTimes(1);
		first.resolve(Response.json({ messages: [] }));
		await pending;
		await advance();
		expect(chat).toHaveBeenCalledTimes(2);
		expect(state.chatMessages).toMatchObject([message]);
	});

	test('a queued chat notice cannot fetch after leaving the room', async () => {
		const first = Promise.withResolvers<Response>();
		const chat = vi.fn().mockReturnValue(first.promise);
		vi.stubGlobal('fetch', chat);
		const pending = loadRoomChat();
		channelHandlers.broadcast.get('chat')?.();
		state.disconnect();
		first.resolve(Response.json({ messages: [] }));
		await pending;
		await advance();
		expect(chat).toHaveBeenCalledTimes(1);
	});

	test('a hung chat body does not block the next drawer load', async () => {
		await advance();
		const stalled = Response.json({});
		stalled.json = () => new Promise(() => {});
		const chat = vi
			.fn()
			.mockResolvedValueOnce(stalled)
			.mockResolvedValueOnce(Response.json({ messages: [] }));
		vi.stubGlobal('fetch', (url: string) =>
			url.includes('/chat') ? chat() : Promise.resolve(notModified())
		);
		const pending = loadRoomChat();
		await advance(12_000);
		expect(await pending).toEqual([]);
		expect(state.chatLoading).toBe(false);
		await loadRoomChat();
		expect(chat).toHaveBeenCalledTimes(2);
		expect(state.chatError).toBeNull();
	});
});
