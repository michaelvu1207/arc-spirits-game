import { describe, expect, test } from 'vitest';
import type { PlayerProjection, SpectatorProjection } from '$lib/play/types';
import { infoContextFor } from './infoContext';

type Input = Parameters<typeof infoContextFor>[0];
const room = (over: Record<string, unknown>) =>
	({ status: 'active', phase: 'location', ...over }) as unknown as SpectatorProjection;
const player = (over: Record<string, unknown>) => ({ mats: [], ...over }) as unknown as PlayerProjection;
const base = (over: Partial<Input>): Input => ({
	room: room({}),
	mySeat: 'Red',
	myPlayer: player({}),
	viewedSeat: null,
	bagOpen: false,
	settingsOpen: false,
	sidePage: null,
	navView: 'realm',
	navOpen: false,
	confirmedDestination: null,
	activeAction: null,
	...over
});

describe('which page of the icon guide fits', () => {
	test('what is open over the board comes before what the stage shows', () => {
		expect(infoContextFor(base({ bagOpen: true, settingsOpen: true }))).toBe('bags');
		expect(infoContextFor(base({ settingsOpen: true }))).toBe('settings');
		expect(infoContextFor(base({ room: room({ status: 'finished' }), bagOpen: true }))).toBe('postgame');
	});

	test('someone with no seat gets the spectator page; a looked-at board its own', () => {
		expect(infoContextFor(base({ mySeat: null }))).toBe('spectator');
		expect(infoContextFor(base({ viewedSeat: 'Blue' }))).toBe('composition');
	});

	test('navigation: open, locked, reveal and the dive each have a page', () => {
		const nav = room({ phase: 'navigation' });
		expect(infoContextFor(base({ room: nav, navOpen: true, navView: 'browse' }))).toBe('navigation');
		expect(
			infoContextFor(base({ room: nav, navOpen: true, navView: 'confirm', confirmedDestination: 'Forest Region' }))
		).toBe('destinationLocked');
		expect(infoContextFor(base({ room: nav, navView: 'reveal' }))).toBe('destinationReveal');
		expect(infoContextFor(base({ room: nav, navView: 'enter' }))).toBe('realmEntry');
	});

	test('Pixia follows another seat, except when alone or watching the reveal', () => {
		const pixia = player({ selectedGuardian: 'Pixia' });
		const nav = room({ phase: 'navigation', players: { Red: pixia }, activeSeats: ['Red', 'Blue'] });
		const input = base({ room: nav, navOpen: true, navView: 'browse', myPlayer: pixia });
		expect(infoContextFor(input)).toBe('playerNavigation');
		expect(infoContextFor({ ...input, mySeat: null })).toBe('spectator');
		expect(infoContextFor({ ...input, navView: 'reveal' })).toBe('destinationReveal');
		expect(infoContextFor({ ...input, room: { ...nav, activeSeats: ['Red'] } })).toBe('navigation');
	});

	test('a forced discard comes before the location, but not during a fight', () => {
		const owing = player({ pendingCorruptionDiscard: { count: 1 } });
		expect(infoContextFor(base({ myPlayer: owing }))).toBe('corruptionDiscard');
		expect(infoContextFor(base({ myPlayer: owing, activeAction: 'combat' }))).toBe('combat');
	});

	test('the location step: draw, reward, result, the Abyss, waiting', () => {
		expect(infoContextFor(base({ myPlayer: player({ pendingDraw: {} }) }))).toBe('draw');
		expect(infoContextFor(base({ myPlayer: player({ pendingReward: {} }) }))).toBe('reward');
		expect(infoContextFor(base({ activeAction: 'rest' }))).toBe('actionResult');
		expect(infoContextFor(base({ myPlayer: player({ navigationDestination: 'Arcane Abyss' }) }))).toBe('abyssActions');
		expect(infoContextFor(base({ myPlayer: player({ phaseReady: true }) }))).toBe('waiting');
		expect(infoContextFor(base({}))).toBe('locationActions');
	});

	test('cleanup with more runes than carry over shows the rune page', () => {
		const cleanup = room({ phase: 'cleanup' });
		const runes = Array.from({ length: 9 }, (_, slotIndex) => ({ slotIndex, hasRune: true }));
		expect(infoContextFor(base({ room: cleanup, myPlayer: player({ mats: runes }) }))).toBe('runeCleanup');
		expect(infoContextFor(base({ room: cleanup }))).toBe('cleanup');
	});
});
