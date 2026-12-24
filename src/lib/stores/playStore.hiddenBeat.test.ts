/**
 * The hidden-tab heartbeat of the play store.
 *
 * A browser slows the timers of a hidden tab, so the 3 second poll no longer tells the server
 * that the player is here, and after a minute the seat could be asked for by someone else
 * (seatPresence.ts). While the tab is hidden a worker ticks instead; these tests fake the worker
 * and check that a tick makes the store ask the server for the room, and only when it should.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('$app/environment', () => ({ browser: true, dev: false }));
vi.mock('$env/dynamic/public', () => ({ env: { PUBLIC_WS_SERVER_URL: '' } }));
vi.mock('$lib/supabase', () => ({
	supabase: {
		channel: () => {
			const ch = { on: () => ch, subscribe: () => ch, unsubscribe: () => {} };
			return ch;
		},
		removeChannel: () => {}
	}
}));
vi.mock('$lib/auth/auth.svelte', () => ({ auth: { session: null } }));

import { getPlayState, hydratePlayRoom } from './playStore.svelte';
import type { RoomView } from '$lib/play/server/service';

const listeners: Record<string, (() => void)[]> = {};
const fakeDocument = {
	visibilityState: 'visible' as 'visible' | 'hidden',
	addEventListener: (type: string, fn: () => void) => ((listeners[type] ??= []).push(fn))
};
(globalThis as Record<string, unknown>).window = { addEventListener: fakeDocument.addEventListener, location: { search: '' } };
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
	onerror: ((event: Event) => void) | null = null;
	terminate = vi.fn();
	constructor() {
		FakeWorker.instances.push(this);
	}
	postMessage(data: unknown) {
		this.posted.push(data);
	}
	tick() {
		this.onmessage?.({ data: 0 });
	}
}

const view = (revision: number) =>
	({
		projection: { roomCode: 'BEAT01', revision, status: 'active' },
		member: { id: 'm-self', role: 'host', seatColor: 'Red', displayName: 'Self' }
	}) as unknown as RoomView;

let viewCalls = 0;
function setVisibility(state: 'visible' | 'hidden') {
	fakeDocument.visibilityState = state;
	for (const fn of listeners.visibilitychange ?? []) fn();
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
	viewCalls = 0;
	FakeWorker.instances = [];
	fakeDocument.visibilityState = 'visible';
	vi.stubGlobal('Worker', FakeWorker);
	vi.stubGlobal('fetch', (input: string | URL) => {
		const url = String(input);
		if (url.includes('/view')) viewCalls += 1;
		const body = url.includes('/chat') ? { messages: [] } : view(1);
		return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(structuredClone(body)) });
	});
});

afterEach(() => {
	getPlayState().disconnect();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('a hidden tab keeps telling the server the player is here', () => {
	test('hiding the tab starts the worker; showing it again stops it', async () => {
		hydratePlayRoom(view(1));
		await flush();
		expect(FakeWorker.instances).toHaveLength(0);

		setVisibility('hidden');
		expect(FakeWorker.instances).toHaveLength(1);
		const worker = FakeWorker.instances[0];
		expect(worker.posted.at(-1)).toBeGreaterThan(0);

		setVisibility('visible');
		expect(worker.posted.at(-1)).toBe(0);
		setVisibility('hidden');
		expect(FakeWorker.instances).toHaveLength(1);
		getPlayState().disconnect();
		expect(worker.terminate).toHaveBeenCalledOnce();
	});

	test('pagehide followed by visibilitychange never starts a worker for a departing document', async () => {
		hydratePlayRoom(view(1));
		await flush();
		const before = viewCalls;
		for (const fn of listeners.pagehide) fn();
		setVisibility('hidden');
		expect(FakeWorker.instances).toHaveLength(0);
		setVisibility('visible');
		expect(viewCalls).toBe(before);
		for (const fn of listeners.pageshow) fn();
		await flush();
		expect(viewCalls).toBe(before + 1);
		setVisibility('hidden');
		expect(FakeWorker.instances).toHaveLength(1);
	});

	test('a failed worker retires once and a later hide can retry', async () => {
		hydratePlayRoom(view(1));
		await flush();
		setVisibility('hidden');
		const worker = FakeWorker.instances[0];
		const fail = worker.onerror!;
		fail(new Event('error'));
		expect(worker.terminate).toHaveBeenCalledOnce();
		expect(worker.onmessage).toBeNull();
		setVisibility('visible');
		setVisibility('hidden');
		expect(FakeWorker.instances).toHaveLength(2);
		fail(new Event('error'));
		expect(FakeWorker.instances[1].terminate).not.toHaveBeenCalled();
	});

	test('a tick asks the server for the room once the page’s own poll has fallen behind', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		hydratePlayRoom(view(1));
		await flush();
		setVisibility('hidden');
		const worker = FakeWorker.instances[0];

		// The page's poll answered a moment ago: the tick adds nothing.
		const before = viewCalls;
		worker.tick();
		await flush();
		expect(viewCalls).toBe(before);

		// The page's timer has been asleep for half a minute: the tick does the poll.
		vi.setSystemTime(Date.now() + 30_000);
		worker.tick();
		await flush();
		expect(viewCalls).toBe(before + 1);
	});

	test('a tick that arrives after the tab is shown again does nothing', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		hydratePlayRoom(view(1));
		await flush();
		setVisibility('hidden');
		const worker = FakeWorker.instances[0];
		fakeDocument.visibilityState = 'visible';
		vi.setSystemTime(Date.now() + 30_000);
		const before = viewCalls;
		worker.tick();
		await flush();
		expect(viewCalls).toBe(before);
	});
});
