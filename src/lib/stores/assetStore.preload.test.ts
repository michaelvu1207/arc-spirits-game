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
