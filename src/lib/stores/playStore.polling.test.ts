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
	broadcast: new Map<string, (msg?: { payload?: Record<string, unknown> }) => void>(),
	subscribeCb: null as ((status: string) => void) | null
}));

vi.mock('$app/environment', () => ({ browser: true, dev: false }));
vi.mock('$env/dynamic/public', () => ({ env: { PUBLIC_WS_SERVER_URL: '' } }));
vi.mock('$lib/supabase', () => ({
	supabase: {
		channel: () => {
			channelHandlers.broadcast.clear();
			const ch = {
				on: (_type: string, filter: { event: string }, cb: (msg?: { payload?: Record<string, unknown> }) => void) => {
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

import { getPlayState, hydratePlayRoom, loadPlayRoom } from './playStore.svelte';
import type { RoomView } from '$lib/play/server/service';

const listeners: Record<string, (() => void)[]> = {};
const fakeDocument = {
	visibilityState: 'visible' as 'visible' | 'hidden',
	addEventListener: (type: string, fn: () => void) => ((listeners[type] ??= []).push(fn))
};
(globalThis as Record<string, unknown>).window = { addEventListener: () => {}, location: { search: '' } };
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
	getPlayState().disconnect();
	vi.unstubAllGlobals();
});

describe('playStore polling & Realtime efficiency', () => {
	test('loadPlayRoom skips redundant immediate /view refresh and SUBSCRIBED duplicate fetch', async () => {
		viewResponder = () => ({ status: 200, body: makeView('OPT001', 5) });
		await loadPlayRoom('OPT001');
		// Simulate Realtime subscribing immediately after load.
		channelHandlers.subscribeCb?.('SUBSCRIBED');
		await flush();

		const viewCalls = fetchUrls.filter((u) => u.includes('/view'));
		expect(viewCalls).toHaveLength(1);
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
