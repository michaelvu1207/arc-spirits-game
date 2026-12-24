import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/environment', () => ({ browser: true }));

async function load(values: Record<string, string>, saveData = false) {
	vi.resetModules();
	vi.stubGlobal('navigator', { connection: { saveData } });
	vi.stubGlobal('localStorage', {
		getItem: (key: string) => values[key] ?? null,
		setItem: (key: string, value: string) => {
			values[key] = value;
		}
	});
	const game = await import('./gameAudio.svelte');
	const menu = await import('./menuAudio.svelte');
	return { game, menu };
}

describe('shared board/menu audio preference', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('carries either previous opt-out across menus, gameplay and reloads', async () => {
		const old = { 'asp:music': '"off"::v1', 'arc-audio': '{"muted":false,"music":0.42}' };
		const { game, menu } = await load(old);
		expect(game.getGameAudio().muted).toBe(true);
		expect(menu.getMenuAudio().muted).toBe(true);
		menu.toggleMenuMute();
		expect(game.getGameAudio().muted).toBe(false);
		expect(game.getGameAudio().music).toBe(0.42);
		const reloaded = await load(old);
		expect(reloaded.menu.getMenuAudio().muted).toBe(false);
		reloaded.game.toggleAudioMuted();
		expect(reloaded.menu.getMenuAudio().muted).toBe(true);
		const boardOff = await load({ 'asp:music': '"on"::v1', 'arc-audio': '{"muted":true}' });
		expect(boardOff.menu.getMenuAudio().muted).toBe(true);
	});

	it('defaults off on a metered connection, but respects an explicit opt-in', async () => {
		const values = { 'arc-audio': 'invalid' };
		const { game } = await load(values, true);
		expect(game.getGameAudio().muted).toBe(true);
		game.toggleAudioMuted();
		expect((await load(values, true)).game.getGameAudio().muted).toBe(false);
	});

	it('clamps malformed levels and tolerates storage write failures', async () => {
		const { game } = await load({ 'arc-audio': '{"master":-1,"sfx":25,"music":"loud"}' });
		const settings = game.getGameAudio();
		expect([settings.master, settings.music, settings.sfx]).toEqual([0, 0.5, 1]);
		vi.stubGlobal('localStorage', {
			setItem: () => {
				throw new Error('quota exceeded');
			}
		});
		game.setMusicVolume(NaN);
		game.setMasterVolume(0.44);
		game.setSfxVolume(2);
		expect([settings.master, settings.music, settings.sfx]).toEqual([0.44, 0.5, 1]);
	});
});
