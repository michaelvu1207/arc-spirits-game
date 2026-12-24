import { describe, expect, it, vi } from 'vitest';
// Exercise the original, full-size bucket explicitly. The active web
// package already contains resized images and must not be transformed twice.
vi.mock('$lib/supabase', () => ({
	ART_PRESIZED: false,
	STORAGE_BASE_URL: 'https://assets.example/storage/v1/object/public/game_assets'
}));
import { STORAGE_BASE_URL } from '$lib/supabase';
import { gameImageUrl, originalImageUrl } from './storageImages';

describe('gameImageUrl', () => {
	it('serves raster art through the resize endpoint, sized by art type', () => {
		const spirit = gameImageUrl('hex_spirits/a/front.png')!;
		expect(spirit).toContain('/storage/v1/render/image/public/game_assets/hex_spirits/a/front.png?');
		expect(spirit).toContain('width=1024&height=1024&resize=contain');
		expect(gameImageUrl('game_locations/x.png')).toContain('width=1600');
		expect(gameImageUrl('card_images/monsters_v2/v/a.png')).toContain('width=1024');
		expect(gameImageUrl('icons/uploaded/a.png')).toContain('width=512');
	});

	it('rewrites absolute bucket URLs and leaves other URLs and non-raster files alone', () => {
		expect(gameImageUrl(`${STORAGE_BASE_URL}/hex_spirits/a/front.png`)).toBe(
			gameImageUrl('hex_spirits/a/front.png')
		);
		expect(gameImageUrl('https://example.com/a.png')).toBe('https://example.com/a.png');
		expect(gameImageUrl('class_icons/a/icon.svg+xml')).toBe(`${STORAGE_BASE_URL}/class_icons/a/icon.svg+xml`);
		expect(gameImageUrl(null)).toBeNull();
	});

	it('maps a display URL back to its original for the error fallback', () => {
		expect(originalImageUrl(gameImageUrl('hex_spirits/a/front.png')!)).toBe(
			`${STORAGE_BASE_URL}/hex_spirits/a/front.png`
		);
		expect(originalImageUrl(`${STORAGE_BASE_URL}/x.png`)).toBeNull();
	});
});

it('uses versioned, pre-sized art directly without requesting another transform', async () => {
	const base = 'https://assets.example/storage/v1/object/public/game_assets/art/set-id';
	vi.resetModules();
	vi.doMock('$lib/supabase', () => ({ ART_PRESIZED: true, STORAGE_BASE_URL: base }));
	try {
		const packed = await import('./storageImages');
		const url = packed.gameImageUrl('hex_spirits/a/front.png')!;
		expect(url).toBe(base + '/hex_spirits/a/front.png');
		expect(packed.originalImageUrl(url)).toBeNull();
	} finally {
		vi.doUnmock('$lib/supabase');
	}
});
