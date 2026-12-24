import { describe, expect, it } from 'vitest';
import { readdirSync, statSync } from 'node:fs';
import {
	CLEANUP_MUSIC,
	COMBAT_MUSIC,
	DEFAULT_WORLD_MUSIC,
	MENU_MUSIC,
	NAVIGATION_MUSIC,
	WORLD_MUSIC
} from '$lib/play/locations';
import type { NavigationDestination, PlayerProjection, SpectatorProjection } from '$lib/play/types';
import { boardCue, sceneFor, soundFrame } from './boardSounds.svelte';

const active = {
	status: 'active',
	phase: 'location',
	gameId: 'one',
	round: 1,
	revealedDestinations: true,
	viewer: { seatColor: 'Red' }
} as SpectatorProjection;
const player = {
	actionsUsedThisRound: [],
	attackDice: [],
	spawnedDice: [],
	victoryPoints: 1,
	statusLevel: 0,
	barrier: 5,
	navigationDestination: 'Forest Region'
} as unknown as PlayerProjection;

describe('board score and one-shots', () => {
	it('contains exactly the twelve mapped cues and the complete, bounded effect bank', () => {
		const cues = [
			MENU_MUSIC,
			NAVIGATION_MUSIC,
			CLEANUP_MUSIC,
			DEFAULT_WORLD_MUSIC,
			...Object.values(WORLD_MUSIC),
			...Object.values(COMBAT_MUSIC)
		];
		expect(new Set(cues).size).toBe(12);
		expect(cues.sort()).toEqual(
			readdirSync('static/music/lantern')
				.filter((f) => f.endsWith('.mp3'))
				.map((f) => '/music/lantern/' + f)
				.sort()
		);
		for (const cue of cues) {
			const size = statSync('static' + cue).size;
			expect(size).toBeGreaterThan(1_000_000);
			expect(size).toBeLessThan(1_500_000);
		}
		const effects = readdirSync('static/sfx/lantern').filter((f) => f.endsWith('.mp3'));
		expect(effects).toHaveLength(38);
		expect(effects.reduce((n, f) => n + statSync('static/sfx/lantern/' + f).size, 0)).toBeLessThan(
			800_000
		);
	});

	it('keeps a visited world alive through cleanup and map browsing, but switches for battle', () => {
		for (const dest of Object.keys(WORLD_MUSIC) as NavigationDestination[]) {
			const here = {
				room: active,
				activeDestination: dest,
				inRealm: true,
				focusDestination: dest,
				inCombat: false
			};
			const { music, visited } = sceneFor(here, null);
			expect(music).toBe(WORLD_MUSIC[dest]);
			expect(sceneFor({ ...here, inCombat: true }, visited).music).toBe(COMBAT_MUSIC[dest]);
			expect(sceneFor({ ...here, room: { ...active, phase: 'encounter' } }, visited).music).toBe(
				COMBAT_MUSIC[dest]
			);
			const map = { ...here, inRealm: false, activeDestination: null, focusDestination: null };
			expect(sceneFor({ ...map, room: { ...active, phase: 'navigation' } }, visited).music).toBe(
				music
			);
			expect(sceneFor({ ...map, room: { ...active, phase: 'navigation' } }, null).music).toBe(
				NAVIGATION_MUSIC
			);
			expect(sceneFor({ ...map, room: { ...active, phase: 'cleanup' } }, visited).music).toBe(
				music
			);
			expect(sceneFor({ ...map, room: { ...active, phase: 'benefits' } }, null).music).toBe(
				CLEANUP_MUSIC
			);
			expect(sceneFor({ ...here, room: { ...active, status: 'finished' } }, visited)).toEqual({
				music: null,
				visited: null
			});
		}
	});

	it('does not replay achievements on joining, identity changes, refreshes or finished snapshots', () => {
		const base = soundFrame(active, player);
		expect(boardCue(undefined, base)).toBeNull();
		expect(boardCue(base, { ...base })).toBeNull();
		expect(boardCue(base, { ...base, game: 'two', round: 2, vp: 8 })).toBeNull();
		expect(boardCue(base, { ...base, seat: 'Blue', vp: 8 })).toBeNull();
		expect(boardCue(base, { ...base, status: 'finished' })).toBe('victory');
		const end = soundFrame({ ...active, status: 'finished' }, player);
		expect(boardCue(undefined, end)).toBeNull();
		expect(boardCue(end, end)).toBeNull();
	});

	it('uses resolved action rows and favors one meaningful signal over stacked stat cues', () => {
		const base = soundFrame(active, player);
		const gain = { ...base, barrier: 8, actions: 1, action: 'row:0' };
		expect(boardCue(base, gain)).toBe('rest');
		expect(boardCue(base, { ...gain, destination: 'Fire Region' })).toBe('cultivate');
		expect(boardCue(base, { ...gain, destination: 'Water Region', action: 'row:1' })).toBe(
			'market-take'
		);
		expect(boardCue(base, { ...base, reward: 'monster', statusLevel: 2 })).toBe('reward-reveal');
		expect(boardCue(base, { ...base, dice: 1 })).toBe('dice-spawn');
		expect(boardCue({ ...base, revealed: false, phase: 'navigation' }, base)).toBe('nav-reveal');
		expect(boardCue(base, { ...base, vp: 3, barrier: 2 })).toBe('vp-gain');
	});
});
