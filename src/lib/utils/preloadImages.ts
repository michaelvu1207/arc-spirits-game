/**
 * Browser image cache warmer.
 *
 * Loads a set of image URLs ahead of time so that later `<img>` / SVG `<image>`
 * references resolve instantly from the HTTP cache. Used to gate the play board
 * behind a loading screen while art is fetched within a bounded time.
 */

export interface PreloadProgress {
	loaded: number;
	total: number;
}

export interface PreloadOptions {
	/** Max images fetched concurrently. Keeps us from saturating the connection. */
	concurrency?: number;
	/** Per-image ceiling (ms); a stalled request resolves anyway so the batch never hangs. */
	timeoutMs?: number;
	/** Overall budget (ms). Stop warming once it expires; unvisited URLs load on demand. */
	maxWaitMs?: number;
	/** Called after each image settles (success, error, or timeout). */
	onProgress?: (progress: PreloadProgress) => void;
	/** Abort the run early (e.g. on component unmount). */
	signal?: AbortSignal;
}

/**
 * Warm the browser cache until all URLs have settled, the budget expires or
 * the caller aborts. A broken asset never blocks the rest of the batch.
 * No-ops during SSR (returns immediately when there is no `window`).
 */
export async function preloadImages(
	urls: Iterable<string>,
	options: PreloadOptions = {}
): Promise<void> {
	const { concurrency = 8, timeoutMs = 15000, onProgress, signal } = options;

	if (typeof window === 'undefined') return;

	const queue = [...new Set(urls)].filter(Boolean);
	const deadline = performance.now() + (options.maxWaitMs ?? Infinity);
	const total = queue.length;
	let loaded = 0;
	let cursor = 0;

	onProgress?.({ loaded, total });
	if (total === 0) return;

	const loadOne = (url: string, remainingMs: number) =>
		new Promise<void>((resolve) => {
			const img = new Image();
			let settled = false;
			const finish = (cancel: boolean) => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				signal?.removeEventListener('abort', cancelLoad);
				img.onload = null;
				img.onerror = null;
				// Detaching handlers alone leaves a stalled request competing with
				// the next wave of images (and the live game) for a connection.
				if (cancel) img.removeAttribute('src');
				if (!signal?.aborted) {
					loaded += 1;
					onProgress?.({ loaded, total });
				}
				resolve();
			};
			const cancelLoad = () => finish(true);
			const timer = setTimeout(cancelLoad, Math.min(timeoutMs, Math.ceil(remainingMs)));
			signal?.addEventListener('abort', cancelLoad, { once: true });
			img.onload = img.onerror = () => finish(false);
			img.src = url;
		});

	async function worker() {
		while (cursor < queue.length) {
			const remainingMs = deadline - performance.now();
			if (signal?.aborted || remainingMs <= 0) return;
			const url = queue[cursor++];
			await loadOne(url, remainingMs);
		}
	}

	const workers = Array.from({ length: Math.min(concurrency, total) }, () => worker());
	await Promise.all(workers);
}
