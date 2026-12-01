/**
 * What the board sounds like: the music of the scene and the sound effects of state changes.
 *
 * Both are watchers the board starts once while it is set up. Each takes a `read` function
 * that returns what the board sees now; the effects re-run when any of it changes. Nothing
 * here changes the game: it only listens.
 */
import type { NavigationDestination, PlayerProjection, SpectatorProjection } from '$lib/play/types';
import {
	CLEANUP_MUSIC,
	NAVIGATION_MUSIC,
	combatMusicFor,
	worldMusicFor
} from '$lib/play/locations';
import { playSfx, setMusic } from '$lib/stores/gameAudio.svelte';

/**
 * Scene music. Per-location ambience in the location step and combat themes in an encounter
 * or a monster fight; the track maps are the single source of truth in locations.ts.
 *
 * Continuity: a world's theme keeps playing once the player has VISITED that location, through
 * the cleanup that follows and the next navigation step, until they step into their NEXT
 * location. Before any location is visited (round 1) the navigation and cleanup themes play.
 */
export function watchSceneMusic(
	read: () => {
		room: SpectatorProjection;
		/** The local player is inside the realm they committed to. */
		inRealm: boolean;
		/** The destination the local player locked or committed to. */
		activeDestination: NavigationDestination | null;
		/** The world the view is on (inside the realm: the committed one). */
		focusDestination: NavigationDestination | null;
		/** A fight is on the stage. */
		inCombat: boolean;
	}
) {
	let lastVisitedWorldMusic = $state<string | null>(null);
	$effect(() => {
		const { room, inRealm, activeDestination } = read();
		if (inRealm && activeDestination) {
			// Recorded the moment the local player is inside their committed realm.
			lastVisitedWorldMusic = worldMusicFor(activeDestination);
		} else if (room.status !== 'active') {
			lastVisitedWorldMusic = null; // reset on game end / leave
		}
	});
	const sceneMusic = $derived.by<string | null>(() => {
		const { room, focusDestination: dest, inCombat } = read();
		if (room.status !== 'active') return null;
		if (room.phase === 'navigation') return lastVisitedWorldMusic ?? NAVIGATION_MUSIC;
		if (room.phase === 'benefits' || room.phase === 'awakening' || room.phase === 'cleanup')
			return lastVisitedWorldMusic ?? CLEANUP_MUSIC;
		if (room.phase === 'encounter') return combatMusicFor(dest);
		if (room.phase === 'location') return inCombat ? combatMusicFor(dest) : worldMusicFor(dest);
		return null;
	});
	$effect(() => {
		setMusic(sceneMusic);
	});
}

/**
 * Sound effects of state changes: a new round, a new phase, the reveal of destinations, a
 * point gained, an error, a change of status or Barrier, the end of the game.
 *
 * The guards start from sentinels and are primed on the first active frame, so nothing fires
 * on mount. `onReveal` runs at the instant destinations are revealed (the board starts its
 * reveal beat there).
 */
export function watchBoardSounds(
	read: () => {
		room: SpectatorProjection;
		myPlayer: PlayerProjection | null;
		actionError: string | null;
	},
	onReveal: () => void
) {
	let prevPhase = '';
	let prevRound = -1;
	let prevReveal = false;
	let prevVp = -1;
	let prevError: string | null = null;
	$effect(() => {
		const { room, myPlayer } = read();
		if (room.status !== 'active') return;
		if (prevRound < 0) {
			prevRound = room.round;
			prevPhase = room.phase;
			prevReveal = room.revealedDestinations;
			prevVp = myPlayer?.victoryPoints ?? 0;
			return;
		}
		if (room.round !== prevRound) {
			prevRound = room.round;
			prevPhase = room.phase;
			playSfx('round-start');
		} else if (room.phase !== prevPhase) {
			prevPhase = room.phase;
			playSfx('phase-advance');
		}
		if (room.revealedDestinations && !prevReveal) {
			playSfx('nav-reveal');
			onReveal();
		}
		prevReveal = room.revealedDestinations;
		const vp = myPlayer?.victoryPoints ?? 0;
		if (vp > prevVp) playSfx('vp-gain');
		prevVp = vp;
	});
	$effect(() => {
		const { actionError } = read();
		if (actionError && actionError !== prevError) playSfx('error');
		prevError = actionError;
	});
	let prevStatus = -1;
	let prevBarrier = -1;
	let announcedWin = false;
	$effect(() => {
		const { room, myPlayer } = read();
		if (room.status === 'finished') {
			if (!announcedWin) {
				announcedWin = true;
				playSfx('victory');
			}
			return;
		}
		announcedWin = false;
		if (room.status !== 'active') return;
		const st = myPlayer?.statusLevel ?? 0;
		const bar = myPlayer?.barrier ?? 0;
		if (prevStatus < 0) {
			prevStatus = st;
			prevBarrier = bar;
			return;
		}
		if (st !== prevStatus) {
			prevStatus = st;
			playSfx('status-change');
		}
		if (bar !== prevBarrier) {
			prevBarrier = bar;
			playSfx('potential-change');
		}
	});
}
