/// <reference types="@sveltejs/kit" />
/// <reference no-default-lib="true"/>
/// <reference lib="esnext" />
/// <reference lib="webworker" />

import { build, files, version } from '$service-worker';
import { isAccountRoute } from './lib/auth/accountRoute';
import { ACTION_ART, INITIATIVE_ART, MONSTER_BACK_ART } from './lib/play/boardArt';

// `self` is the ServiceWorkerGlobalScope in this context.
const sw = self as unknown as ServiceWorkerGlobalScope;

const CACHE_PREFIX = 'arc-spirits-shell-';
const CACHE = `${CACHE_PREFIX}${version}`;

// Heavy media must NEVER be precached or cached: iOS PWA storage is ~50MB and
// would be evicted, and these stream fine from the network on demand. The printed
// monster cards (~7 MB, 108 files) load one card at a time when a card is dealt.
const HEAVY = /^\/(music|splats|sfx|video|monster-cards\/cards)\//;

// SvelteKit supplies bare paths. Install the exact URLs used on the board:
// the browser may still have last week's images under the unversioned paths.
const boardArt = new Map(
	[
		...Object.values(ACTION_ART),
		...Object.values(INITIATIVE_ART),
		...Object.values(MONSTER_BACK_ART)
	].map((url) => [url.split('?')[0], url])
);
const SHELL = [
	...build,
	...files.filter((path) => !HEAVY.test(path)).map((path) => boardArt.get(path) ?? path)
];

sw.addEventListener('install', (event) => {
	event.waitUntil(
		caches
			.open(CACHE)
			.then((cache) => cache.addAll(SHELL))
			.then(() => sw.skipWaiting())
	);
});

async function activate() {
	// A native document request updates Vercel's deployment pin before the
	// browser loads the new page's chunks. Forwarding via fetch(request)
	// changes Sec-Fetch-Dest to "empty" in Chromium. The server also handles
	// older workers and engines that don't support navigation preload.
	try {
		await sw.registration.navigationPreload?.enable();
	} catch {
		// Preload can be disabled by the browser. Keep the offline path.
	}
	try {
		const keys = await caches.keys();
		const old = keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE);
		await Promise.all(old.map((key) => caches.delete(key)));
	} catch {
		// A storage failure must not keep the new worker from serving online clients.
	}
	await sw.clients.claim();
}

sw.addEventListener('activate', (event) => event.waitUntil(activate()));

const PRECACHED = new Set(SHELL);

// A worker can remain active after browser policy or available storage changes.
// Treat a failed cache read as a miss, not a failed navigation or module load.
async function cachedResponse(key: Request | string) {
	try {
		const cache = await caches.open(CACHE);
		return await cache.match(key);
	} catch {
		return undefined;
	}
}

async function rememberResponse(request: Request, response: Response) {
	try {
		// Clone before yielding: the page can start consuming the original immediately.
		const copy = response.clone();
		const cache = await caches.open(CACHE);
		await cache.put(request, copy);
	} catch {
		// Quota, policy or a non-cacheable response: keep the network result.
	}
}

sw.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method !== 'GET' || request.cache === 'no-store') return;

	const url = new URL(request.url);

	// Only handle same-origin requests; let the API (realtime/view polling) and the
	// heavy media (and any cross-origin asset) go straight to the network untouched.
	if (url.origin !== location.origin) return;
	if (url.pathname.startsWith('/api/')) return;
	if (HEAVY.test(url.pathname) || request.headers.has('range')) return;

	// Account URLs can contain single-use codes or a previous reset's outcome.
	// Keep them and authenticated data out of both sides of the offline cache.
	// Still consume a navigation preload exactly once (including on redirects).
	const privateRequest =
		isAccountRoute(url.pathname) ||
		url.pathname.startsWith('/rest/v1/') ||
		request.headers.has('authorization');
	if (privateRequest && request.mode !== 'navigate') return;

	event.respondWith(
		(async () => {
			// A new tab may request a different art version before its worker takes
			// control. Never match that request to an earlier drawing by path alone.
			const key = url.searchParams.has('v') ? url.pathname + url.search : url.pathname;
			if (!privateRequest && PRECACHED.has(key)) {
				const cached = await cachedResponse(key);
				if (cached) return cached;
			}

			// Everything else (HTML navigations, dynamic requests) → network-first,
			// falling back to cache when offline.
			let response: Response;
			try {
				const document = request.mode === 'navigate' ? await event.preloadResponse : undefined;
				response = document ?? (await fetch(request));
			} catch (err) {
				if (privateRequest) throw err;
				const cached = await cachedResponse(request);
				if (cached) return cached;
				throw err;
			}
			// CacheStorage doesn't enforce HTTP cache directives. In particular, never
			// save the private response to an auth refresh as an offline fallback.
			const restricted =
				privateRequest ||
				response.redirected ||
				/\b(no-store|private)\b/i.test(response.headers.get('cache-control') ?? '');
			if (response.ok && response.type === 'basic' && response.status !== 206 && !restricted) {
				event.waitUntil(rememberResponse(request, response));
			}
			return response;
		})()
	);
});
