import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTION_ART, INITIATIVE_ART, MONSTER_BACK_ART } from './lib/play/boardArt';

const boardArt = [
	...Object.values(ACTION_ART),
	...Object.values(INITIATIVE_ART),
	...Object.values(MONSTER_BACK_ART)
];
vi.mock('$service-worker', () => ({
	build: ['/app.js'],
	files: [
		'/icon.png',
		'/splats/portal.spz',
		'/video/trailer.mp4',
		'/monster-cards/cards/face.webp',
		...boardArt.map((url) => url.split('?')[0])
	],
	version: 'new'
}));

const origin = 'https://game.invalid';
const cache = {
	match: vi.fn<(key: Request | string) => Promise<Response | undefined>>(),
	put: vi.fn<() => Promise<void>>(),
	addAll: vi.fn<() => Promise<void>>()
};
const storage = {
	open: vi.fn(async () => cache),
	keys: vi.fn(async () => ['arc-spirits-shell-old', 'arc-spirits-shell-new', 'other']),
	delete: vi.fn(async () => true)
};
const claim = vi.fn();
const enablePreload = vi.fn(async () => {});
const network = vi.fn(async () =>
	Object.defineProperty(new Response('online'), 'type', { value: 'basic' })
);
const pending: Promise<unknown>[] = [];
const waitUntil = (work: Promise<unknown>) => pending.push(work);
const handlers: Record<string, (event: Partial<FetchEvent>) => void> = {};

function intercepted(path: string, init?: RequestInit): Promise<Response> | undefined {
	let result: Promise<Response> | undefined;
	handlers.fetch({
		request: new Request(new URL(path, origin), init),
		respondWith: (response) => {
			result = Promise.resolve(response);
		},
		waitUntil
	});
	return result;
}

beforeEach(async () => {
	vi.resetModules();
	vi.resetAllMocks();
	pending.length = 0;
	vi.stubGlobal('caches', storage);
	vi.stubGlobal('location', new URL(origin + '/service-worker.js'));
	vi.stubGlobal('fetch', network);
	vi.stubGlobal('self', {
		clients: { claim },
		registration: { navigationPreload: { enable: enablePreload } },
		skipWaiting: vi.fn(),
		addEventListener: (name: string, fn: (typeof handlers)[string]) => {
			handlers[name] = fn;
		}
	});
	await import('./service-worker');
});

afterEach(async () => {
	await Promise.all(pending);
	vi.unstubAllGlobals();
});

describe('service worker cache failures', () => {
	function navigate(preloadResponse: Promise<Response | undefined>, path = '/game') {
		const request = Object.defineProperty(new Request(origin + path), 'mode', {
			value: 'navigate'
		});
		let result: Promise<Response> | undefined;
		handlers.fetch({
			request,
			preloadResponse,
			respondWith: (response) => {
				result = Promise.resolve(response);
			},
			waitUntil
		});
		return result;
	}

	it('uses the browser document request once to keep deployment and JS in sync', async () => {
		handlers.activate({ waitUntil });
		await Promise.all(pending);
		expect(enablePreload).toHaveBeenCalledOnce();
		expect(await (await navigate(Promise.resolve(new Response('new shell'))))?.text()).toBe(
			'new shell'
		);
		expect(network).not.toHaveBeenCalled();
	});

	it('still claims clients and forwards navigation without preload support', async () => {
		enablePreload.mockRejectedValueOnce(new Error('unsupported'));
		handlers.activate({ waitUntil });
		await Promise.all(pending);
		expect(claim).toHaveBeenCalledOnce();
		expect(await (await navigate(Promise.resolve(undefined)))?.text()).toBe('online');
		expect(network).toHaveBeenCalledOnce();
	});

	it('preserves offline navigation without replaying a failed preloaded request', async () => {
		cache.match.mockResolvedValueOnce(new Response('offline shell'));
		expect(await (await navigate(Promise.reject(new Error('offline'))))?.text()).toBe(
			'offline shell'
		);
		expect(network).not.toHaveBeenCalled();
	});

	it.each([
		'/auth/callback?code=fixture',
		'/auth/confirm?type=recovery&token_hash=fixture',
		'/account?recovery=fixture',
		'/account?notice=password_updated',
		'/account/__data.json'
	])(
		'never saves or replays %s, even with a successful preload and no cache headers',
		async (path) => {
			const page = Object.defineProperty(new Response('account'), 'type', { value: 'basic' });
			expect(await navigate(Promise.resolve(page), path)).toBe(page);
			await expect(navigate(Promise.reject(new Error('offline')), path)).rejects.toThrow('offline');
			expect(network).not.toHaveBeenCalled();
			expect(storage.open).not.toHaveBeenCalled();
			expect(pending).toHaveLength(0);
		}
	);

	it('never stores the target of a redirect as the offline copy of a different page', async () => {
		const target = Object.defineProperties(new Response('account'), {
			type: { value: 'basic' },
			redirected: { value: true }
		});
		expect(await navigate(Promise.resolve(target))).toBe(target);
		expect(storage.open).not.toHaveBeenCalled();
	});

	it('serves shell cache hits and the offline navigation fallback', async () => {
		cache.match.mockResolvedValueOnce(new Response('cached chunk'));
		expect(await (await intercepted('/app.js'))?.text()).toBe('cached chunk');
		expect(network).not.toHaveBeenCalled();
		network.mockRejectedValueOnce(new Error('offline'));
		cache.match.mockResolvedValueOnce(new Response('offline shell'));
		expect(await (await intercepted('/play'))?.text()).toBe('offline shell');
	});

	it.each(boardArt)('installs and reads the same version of %s offline', async (url) => {
		const bare = url.split('?')[0];
		cache.match.mockImplementation(async (key) => {
			if (key === bare) return new Response('stale');
			if (key === url) return new Response('current');
		});
		network.mockRejectedValueOnce(new Error('offline'));
		expect(await (await intercepted(url))?.text()).toBe('current');
		expect(network).not.toHaveBeenCalled();
	});

	it('does not substitute old shell art for a newer version requested by another tab', async () => {
		const bare = ACTION_ART.rest.split('?')[0];
		cache.match.mockImplementation(async (key) => {
			if (key === bare || key === ACTION_ART.rest) return new Response('stale');
		});
		const next = bare + '?v=next';
		expect(await (await intercepted(next))?.text()).toBe('online');
		await Promise.all(pending);
		expect(cache.put).toHaveBeenCalledWith(
			expect.objectContaining({ url: origin + next }),
			expect.any(Response)
		);
		network.mockRejectedValueOnce(new Error('offline'));
		await expect(intercepted(bare + '?v=unknown')).rejects.toThrow('offline');
	});

	it('retains the hashed build cache with deployment query parameters', async () => {
		cache.match.mockResolvedValueOnce(new Response('cached chunk'));
		expect(await (await intercepted('/app.js?dpl=deployment'))?.text()).toBe('cached chunk');
		expect(cache.match).toHaveBeenCalledWith('/app.js');
	});

	it('still loads shell chunks when the browser denies or loses cache access', async () => {
		storage.open.mockRejectedValueOnce(new DOMException('Blocked', 'SecurityError'));
		expect(await (await intercepted('/app.js'))?.text()).toBe('online');
		cache.match.mockRejectedValueOnce(new Error('read failed'));
		expect(await (await intercepted('/app.js'))?.text()).toBe('online');
		expect(network).toHaveBeenCalledTimes(2);
	});

	it('preserves the online response and settles quota failures without a detached rejection', async () => {
		cache.put.mockRejectedValueOnce(new DOMException('Full', 'QuotaExceededError'));
		const response = await intercepted('/play');
		expect(await response?.text()).toBe('online');
		expect(pending).toHaveLength(1);
		await Promise.all(pending);
		expect(cache.put).toHaveBeenCalledOnce();
	});

	it('preserves the original network error if both network and offline storage fail', async () => {
		network.mockRejectedValueOnce(new Error('offline'));
		storage.open.mockRejectedValueOnce(new Error('storage failed'));
		await expect(intercepted('/play')).rejects.toThrow('offline');
	});

	it('leaves API, cross-origin, non-GET, streaming and partial requests to the browser', () => {
		expect(intercepted('/api/play/config')).toBeUndefined();
		expect(intercepted('/auth/v1/user')).toBeUndefined();
		expect(intercepted('/rest/v1/profiles')).toBeUndefined();
		expect(intercepted('/account/__data.json')).toBeUndefined();
		expect(intercepted('/app.js', { headers: { Authorization: 'fixture' } })).toBeUndefined();
		expect(intercepted('https://assets.invalid/card.webp')).toBeUndefined();
		expect(intercepted('/play', { method: 'POST' })).toBeUndefined();
		expect(intercepted('/play', { cache: 'no-store' })).toBeUndefined();
		expect(intercepted('/video/trailer.mp4')).toBeUndefined();
		expect(intercepted('/splats/portal.spz')).toBeUndefined();
		expect(intercepted('/clip', { headers: { Range: 'bytes=0-42' } })).toBeUndefined();
		expect(storage.open).not.toHaveBeenCalled();
		expect(network).not.toHaveBeenCalled();
	});

	it('does not persist private session responses even if the network request succeeds', async () => {
		const response = Object.defineProperty(
			new Response('session', { headers: { 'Cache-Control': 'private, no-cache, no-store' } }),
			'type',
			{ value: 'basic' }
		);
		network.mockResolvedValueOnce(response);
		expect(await (await intercepted('/play'))?.text()).toBe('session');
		expect(pending).toHaveLength(0);
		expect(cache.put).not.toHaveBeenCalled();
	});

	it('precaches only the shell and trims only superseded Arc shell caches', async () => {
		handlers.install({ waitUntil });
		await Promise.all(pending);
		expect(cache.addAll).toHaveBeenCalledWith(['/app.js', '/icon.png', ...boardArt]);
		handlers.activate({ waitUntil });
		await Promise.all(pending);
		expect(storage.delete).toHaveBeenCalledExactlyOnceWith('arc-spirits-shell-old');
		expect(claim).toHaveBeenCalledOnce();
	});

	it('still claims clients if the cache directory cannot be read', async () => {
		storage.keys.mockRejectedValueOnce(new Error('storage failed'));
		handlers.activate({ waitUntil });
		await Promise.all(pending);
		expect(claim).toHaveBeenCalledOnce();
	});
});
