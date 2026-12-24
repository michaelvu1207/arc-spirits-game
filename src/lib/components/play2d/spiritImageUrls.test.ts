import { describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ back: null as string | null }));
vi.mock('$lib/supabase', () => ({ ART_PRESIZED: true, STORAGE_BASE_URL: 'https://assets.example/game_assets' }));
vi.mock('$lib/stores/assetStore.svelte', () => ({
	getAssetState: () => ({ spiritAssets: new Map([['spirit-id', { back_side_export: state.back }]]) })
}));

import { spiritBackImageUrl, summonPreviewUrl } from './helpers';

describe('summon artwork', () => {
	const hero = { guid: 'draw', id: 'spirit-id', name: 'Hero Ivern' };
	const front = 'https://cdn.example/game-fit-v2/front.png';
	const fronts = new Map([[hero.id, front]]);

	it('shows the front of a Spirit World Hero in the tray and in flight', () => {
		state.back = 'https://cdn.example/back.png';
		expect(summonPreviewUrl({ ...hero, sourceBag: 'Spirit World Bag' }, fronts)).toBe(front);
		expect(summonPreviewUrl(hero, fronts, 'Spirit World Bag')).toBe(front);
	});

	it('still conceals Abyss spirits, including draws that only carry the bag on the pending action', () => {
		state.back = 'https://cdn.example/back.png';
		expect(summonPreviewUrl({ ...hero, sourceBag: 'Arcane Abyss Bag' }, fronts)).toBe(state.back);
		expect(summonPreviewUrl(hero, fronts, 'Arcane Abyss Bag')).toBe(state.back);
	});

	it('keeps the legacy front fallback and leaves reward tiles to the reward renderer', () => {
		expect(summonPreviewUrl(hero, new Map())).toBe('https://assets.example/game_assets/hex_spirits/spirit-id_game_print.png');
		expect(summonPreviewUrl({ ...hero, rewardId: 'r' }, fronts)).toBeNull();
		expect(summonPreviewUrl({ guid: 'empty' }, fronts)).toBeNull();
	});
});

describe('active spirit back artwork', () => {
	it('uses the selected versioned back instead of the old fixed filename', () => {
		state.back = 'hex_spirits/spirit-id/game-fit-v2/back.png';
		expect(spiritBackImageUrl('spirit-id')).toBe('https://assets.example/game_assets/hex_spirits/spirit-id/game-fit-v2/back.png');
	});
	it('preserves absolute asset URLs', () => {
		state.back = 'https://cdn.example/selected-back.png';
		expect(spiritBackImageUrl('spirit-id')).toBe(state.back);
	});
	it('supports older catalogs without a back-side field', () => {
		state.back = null;
		expect(spiritBackImageUrl('spirit-id')).toBe('https://assets.example/game_assets/hex_spirits/spirit-id/rework-2026-10-29-card-icons-v2/game-fit-v2/back.png');
	});
});
