import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const { fetchAssetsData, prefersReducedData } = vi.hoisted(() => ({
	fetchAssetsData: vi.fn(),
	prefersReducedData: vi.fn()
}));
vi.mock('$lib/supabase', () => ({
	fetchAssetsData,
	STORAGE_BASE_URL: 'https://assets.example/game_assets',
	ART_PRESIZED: true
}));
vi.mock('$lib/play/dataSaver', () => ({ prefersReducedData }));

// Even with no catalog rows the store includes the nine guardians' local artwork.
const assets = {
	spirits: [],
	mats: [],
	customDice: [],
	monsters: [],
	guardians: [],
	classes: [],
	origins: [],
	statusIcons: [],
	iconPool: [],
	gameLocations: []
};

class PendingImage {
	static requests: PendingImage[] = [];
	src = '';
	onload: (() => void) | null = null;
	onerror: (() => void) | null = null;

	constructor() {
		PendingImage.requests.push(this);
	}

	removeAttribute(name: string) {
		if (name === 'src') this.src = '';
	}
}

beforeEach(() => {
	vi.resetModules();
	vi.useFakeTimers();
	vi.stubGlobal('window', {});
	vi.stubGlobal('Image', PendingImage);
	PendingImage.requests = [];
	fetchAssetsData.mockReset().mockResolvedValue(assets);
	prefersReducedData.mockReset().mockReturnValue(false);
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

test('a room takes over pending solo art without restarting requests or the 10 second budget', async () => {
	const { warmSoloAssets, preloadAssetImages, getAssetState } = await import('./assetStore.svelte');
	const menu = new AbortController();
	const room = new AbortController();
	const setup = warmSoloAssets(menu.signal);
	await vi.advanceTimersByTimeAsync(0);
	PendingImage.requests[0].onload!();
	await vi.advanceTimersByTimeAsync(9500);
	const progress = { ...getAssetState().imageProgress };
	const requests = PendingImage.requests.map((img) => img.src);
	expect(progress.loaded).toBeGreaterThan(0);
	expect(requests.some(Boolean)).toBe(true);

	// Room onMount runs before the menu's awaited goto() settles.
	const joined = preloadAssetImages(room.signal);
	menu.abort();
	await vi.advanceTimersByTimeAsync(499);
	expect(PendingImage.requests.map((img) => img.src)).toEqual(requests);
	expect(getAssetState().imageProgress).toEqual(progress);
	expect(getAssetState().imagesReady).toBe(false);
	await vi.advanceTimersByTimeAsync(1);
	expect(getAssetState().imagesReady).toBe(true);
	await Promise.all([setup, joined]);
	expect(fetchAssetsData).toHaveBeenCalledOnce();
	expect(vi.getTimerCount()).toBe(0);
});

test('leaving the room immediately cancels its adopted solo batch, even if the menu is still settling', async () => {
	const { warmSoloAssets, preloadAssetImages, getAssetState } = await import('./assetStore.svelte');
	const menu = new AbortController();
	const room = new AbortController();
	const setup = warmSoloAssets(menu.signal);
	await vi.advanceTimersByTimeAsync(0);
	const joined = preloadAssetImages(room.signal);
	room.abort();
	await Promise.all([setup, joined]);
	expect(PendingImage.requests).toHaveLength(8);
	expect(PendingImage.requests.every((img) => !img.src && !img.onload && !img.onerror)).toBe(true);
	expect(getAssetState().imagesReady).toBe(false);
	expect(vi.getTimerCount()).toBe(0);
});

test('a failed solo attempt cancels art and a stale cleanup cannot cancel the next room', async () => {
	const { warmSoloAssets, preloadAssetImages, getAssetState } = await import('./assetStore.svelte');
	const menu = new AbortController();
	const setup = warmSoloAssets(menu.signal);
	await vi.advanceTimersByTimeAsync(0);
	menu.abort();
	const joined = preloadAssetImages();
	await vi.advanceTimersByTimeAsync(0);
	await setup;
	expect(PendingImage.requests.slice(0, 8).every((img) => !img.src)).toBe(true);
	expect(PendingImage.requests.slice(8).filter((img) => img.src)).toHaveLength(8);
	await vi.runAllTimersAsync();
	await joined;
	expect(getAssetState().imagesReady).toBe(true);
	expect(vi.getTimerCount()).toBe(0);
});

test('a room joining an unsuccessful speculative catalog load gets its own retry', async () => {
	const { warmSoloAssets, preloadAssetImages, getAssetState } = await import('./assetStore.svelte');
	vi.spyOn(console, 'error').mockImplementation(() => {});
	fetchAssetsData.mockRejectedValueOnce(new Error('offline'));
	const menu = new AbortController();
	const setup = warmSoloAssets(menu.signal);
	const joined = preloadAssetImages();
	menu.abort();
	await vi.advanceTimersByTimeAsync(0);
	expect(fetchAssetsData).toHaveBeenCalledTimes(2);
	expect(PendingImage.requests).toHaveLength(8);
	expect(getAssetState().error).toBeNull();
	await vi.runAllTimersAsync();
	await Promise.all([setup, joined]);
	expect(getAssetState().imagesReady).toBe(true);
});

test('a throwing image constructor cannot block the board or strand sibling requests', async () => {
	const { warmSoloAssets, preloadAssetImages, getAssetState } = await import('./assetStore.svelte');
	vi.stubGlobal(
		'Image',
		class extends PendingImage {
			constructor() {
				super();
				if (PendingImage.requests.length === 2) throw new Error('unavailable');
			}
		}
	);
	await warmSoloAssets(new AbortController().signal);
	expect(getAssetState().imagesReady).toBe(false);
	expect(PendingImage.requests.every((img) => !img.src)).toBe(true);
	expect(vi.getTimerCount()).toBe(0);
	vi.stubGlobal('Image', undefined);
	await preloadAssetImages();
	expect(getAssetState().imagesReady).toBe(true);
	expect(vi.getTimerCount()).toBe(0);
});

test('e2e skips speculative downloads and cancels an outstanding batch', async () => {
	const { warmSoloAssets, loadAssetDataSkipImages, getAssetState } =
		await import('./assetStore.svelte');
	vi.stubGlobal('window', { location: { search: '?e2e&ws=debug' } });
	const menu = new AbortController();
	await warmSoloAssets(menu.signal);
	expect(fetchAssetsData).not.toHaveBeenCalled();
	window.location.search = '';
	const setup = warmSoloAssets(menu.signal);
	await vi.advanceTimersByTimeAsync(0);
	expect(PendingImage.requests).toHaveLength(8);
	await loadAssetDataSkipImages();
	await setup;
	expect(PendingImage.requests.every((img) => !img.src)).toBe(true);
	expect(getAssetState().imagesReady).toBe(true);
	expect(getAssetState().imageProgress).toEqual({ loaded: 0, total: 0 });
	expect(vi.getTimerCount()).toBe(0);
});

test('solo warms once during setup; a ready room does not download the catalog or art again', async () => {
	const { warmSoloAssets, preloadAssetImages, getAssetState } = await import('./assetStore.svelte');
	const menu = new AbortController();
	const first = warmSoloAssets(menu.signal);
	await vi.advanceTimersByTimeAsync(0);
	expect(PendingImage.requests).toHaveLength(8);
	await vi.advanceTimersByTimeAsync(10_000);
	await first;
	menu.abort();
	const count = PendingImage.requests.length;
	await preloadAssetImages();
	expect(getAssetState().imagesReady).toBe(true);
	expect(fetchAssetsData).toHaveBeenCalledOnce();
	expect(PendingImage.requests).toHaveLength(count);
});

test('a slow connection or cancelled solo does not start speculative art requests', async () => {
	const { warmSoloAssets } = await import('./assetStore.svelte');
	const menu = new AbortController();
	prefersReducedData.mockReturnValue(true);
	await warmSoloAssets(menu.signal);
	prefersReducedData.mockReturnValue(false);
	menu.abort();
	await warmSoloAssets(menu.signal);
	expect(fetchAssetsData).not.toHaveBeenCalled();
	expect(PendingImage.requests).toHaveLength(0);
});

test('leaving mid-preload and immediately entering a room restarts the aborted batch', async () => {
	const { preloadAssetImages, getAssetState } = await import('./assetStore.svelte');
	const state = getAssetState();
	const route = new AbortController();
	const first = preloadAssetImages(route.signal);
	await vi.advanceTimersByTimeAsync(0);
	const old = PendingImage.requests.slice();
	expect(old.length).toBeGreaterThan(0);
	expect(state.imagesReady).toBe(false);
	route.abort();
	const second = preloadAssetImages();
	const concurrent = preloadAssetImages();
	await vi.advanceTimersByTimeAsync(0);

	expect(old.every((img) => !img.src && !img.onload && !img.onerror)).toBe(true);
	expect(state.imagesReady).toBe(false);
	const total = state.imageProgress.total;
	for (let i = 0; i < total; i++) {
		const image = PendingImage.requests[old.length + i];
		if (i === 0) image.onerror!();
		else image.onload!();
		await vi.advanceTimersByTimeAsync(0);
	}
	await Promise.all([first, second, concurrent]);
	await preloadAssetImages();
	expect(PendingImage.requests).toHaveLength(old.length + total);
	expect(state.imagesReady).toBe(true);
	expect(state.imageProgress).toEqual({ loaded: total, total });
	expect(fetchAssetsData).toHaveBeenCalledOnce();
	expect(vi.getTimerCount()).toBe(0);
});

test('entering during another screen’s catalog fetch does not mark an empty board ready', async () => {
	const { loadAssets, preloadAssetImages, getAssetState } = await import('./assetStore.svelte');
	let resolve!: (data: typeof assets) => void;
	fetchAssetsData.mockReturnValueOnce(
		new Promise<typeof assets>((done) => {
			resolve = done;
		})
	);
	const catalog = loadAssets();
	const room = preloadAssetImages();
	await vi.advanceTimersByTimeAsync(0);
	expect(getAssetState().imagesReady).toBe(false);
	resolve(assets);
	await vi.advanceTimersByTimeAsync(0);
	expect(fetchAssetsData).toHaveBeenCalledOnce();
	expect(PendingImage.requests.length).toBeGreaterThan(0);
	await vi.runAllTimersAsync();
	await Promise.all([catalog, room]);
	expect(getAssetState().imagesReady).toBe(true);
});

test.each([
	{ reducedData: false, concurrency: 8, timeout: 8000 },
	{ reducedData: true, concurrency: 3, timeout: 5000 }
])(
	'stalled optional art has one overall deadline (reducedData=$reducedData)',
	async ({ reducedData, concurrency, timeout }) => {
		prefersReducedData.mockReturnValue(reducedData);
		const { preloadAssetImages, getAssetState } = await import('./assetStore.svelte');
		const room = preloadAssetImages();
		await vi.advanceTimersByTimeAsync(timeout - 1);
		expect(PendingImage.requests).toHaveLength(concurrency);
		expect(getAssetState().imagesReady).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		expect(PendingImage.requests.slice(0, concurrency).every((img) => !img.src)).toBe(true);
		expect(PendingImage.requests).toHaveLength(2 * concurrency);
		await vi.advanceTimersByTimeAsync(10_000 - timeout);
		expect(getAssetState().imagesReady).toBe(true);
		expect(PendingImage.requests.length).toBeLessThan(getAssetState().imageProgress.total);
		expect(PendingImage.requests.every((img) => !img.src && !img.onload && !img.onerror)).toBe(
			true
		);
		expect(vi.getTimerCount()).toBe(0);
		await room;
	}
);

test('an aborted route does not start a batch after its catalog resolves', async () => {
	const { preloadAssetImages, getAssetState, loadAssetDataSkipImages } =
		await import('./assetStore.svelte');
	const route = new AbortController();
	const first = preloadAssetImages(route.signal);
	route.abort();
	await first;
	expect(getAssetState().imagesReady).toBe(false);
	expect(PendingImage.requests).toHaveLength(0);
	await loadAssetDataSkipImages();
	await preloadAssetImages();
	expect(getAssetState().imagesReady).toBe(true);
	expect(PendingImage.requests).toHaveLength(0);
});

test('warms real icon art but not the discontinued printed Spirit World map', async () => {
	fetchAssetsData.mockResolvedValueOnce({
		...assets,
		iconPool: [
			{ id: 'map', file_path: 'misc_assets/spirit_world_map/old.png' },
			{ id: 'rune', file_path: 'icon_pool/rune.png' }
		]
	});
	const { preloadAssetImages } = await import('./assetStore.svelte');
	const job = preloadAssetImages();
	await vi.advanceTimersByTimeAsync(0);
	const paths = new Set<string>();
	for (const image of PendingImage.requests) {
		paths.add(image.src);
		image.onload?.();
	}
	await vi.advanceTimersByTimeAsync(10_000);
	await job;
	expect([...paths].some((path) => path.includes('icon_pool/rune.png'))).toBe(true);
	expect([...paths].some((path) => path.includes('spirit_world_map'))).toBe(false);
});
