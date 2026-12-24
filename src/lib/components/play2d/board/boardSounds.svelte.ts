/** Audio-only observations of the board. No audio request gates an action or animation. */
import type { NavigationDestination, PlayerProjection, SpectatorProjection } from '$lib/play/types';
import { buildLocationInteractions, isMonsterFightRow } from '$lib/play/locationInteractions';
import {
	CLEANUP_MUSIC,
	NAVIGATION_MUSIC,
	combatMusicFor,
	worldMusicFor
} from '$lib/play/locations';
import { playSfx, primeSfx, setMusic } from '$lib/stores/gameAudio.svelte';

interface Scene {
	room: SpectatorProjection;
	inRealm: boolean;
	activeDestination: NavigationDestination | null;
	focusDestination: NavigationDestination | null;
	inCombat: boolean;
}

/** Retain the last visited realm through cleanup and navigation. A hover isn't a visit. */
export function sceneFor(
	{ room, inRealm, activeDestination, focusDestination, inCombat }: Scene,
	lastVisit: string | null
) {
	if (room.status !== 'active') return { music: null, visited: null };
	const visited = inRealm && activeDestination ? worldMusicFor(activeDestination) : lastVisit;
	if (room.phase === 'navigation') return { music: visited ?? NAVIGATION_MUSIC, visited };
	if (room.phase === 'encounter' || (room.phase === 'location' && inCombat))
		return { music: combatMusicFor(focusDestination), visited };
	if (room.phase === 'location') return { music: worldMusicFor(focusDestination), visited };
	return { music: visited ?? CLEANUP_MUSIC, visited };
}

const WARM = {
	navigation: ['nav-hover', 'nav-lock', 'nav-reveal', 'realm-enter'],
	location: ['ui-click', 'summon-draw', 'summon-impact', 'combat-start'],
	battle: ['dice-roll', 'combat-attack', 'combat-strike', 'combat-ward'],
	resolution: ['phase-advance', 'awaken', 'round-start']
};

export function watchSceneMusic(read: () => Scene) {
	let visited: string | null = null;
	let game: string | null = null;
	let primed: keyof typeof WARM | null = null;
	$effect(() => {
		const current = read();
		const { room, inCombat } = current;
		const next = sceneFor(current, game === room.gameId ? visited : null);
		visited = next.visited;
		game = room.gameId;
		setMusic(next.music);
		const section = !next.music
			? null
			: room.phase === 'navigation'
				? 'navigation'
				: room.phase === 'encounter' || inCombat
					? 'battle'
					: room.phase === 'location'
						? 'location'
						: 'resolution';
		if (section && primed !== section) primeSfx(WARM[section]);
		primed = section;
	});
}

/** Snapshot scalars, not mutable projection references. Reconnects can replace entire objects. */
export function soundFrame(room: SpectatorProjection, player: PlayerProjection | null) {
	return {
		game: room.gameId,
		status: room.status,
		round: room.round,
		phase: room.phase,
		revealed: room.revealedDestinations,
		seat: player ? room.viewer.seatColor : null,
		destination: player?.navigationDestination,
		actions: player?.actionsUsedThisRound?.length ?? 0,
		action: player?.actionsUsedThisRound?.at(-1),
		reward: player?.pendingReward?.monsterId,
		dice: (player?.attackDice?.length ?? 0) + (player?.spawnedDice?.length ?? 0),
		vp: player?.victoryPoints,
		statusLevel: player?.statusLevel,
		barrier: player?.barrier
	};
}

type Frame = ReturnType<typeof soundFrame>;

/** Prefer one meaningful cue per update over a burst of incidental stat changes. */
export function boardCue(before: Frame | undefined, now: Frame): string | null {
	if (!before || before.game !== now.game || before.status !== 'active') return null;
	if (now.status === 'finished') return 'victory';
	if (now.status !== 'active') return null;
	if (now.revealed && !before.revealed) return 'nav-reveal';
	if (now.round !== before.round) return 'round-start';
	if (now.phase !== before.phase) return 'phase-advance';
	if (!now.seat || now.seat !== before.seat) return null;
	if (now.reward && now.reward !== before.reward) return 'reward-reveal';
	if (now.actions === before.actions + 1 && now.action?.startsWith('row:') && now.destination) {
		// Use the same live region rules as the board, never labels or translated logs.
		const row = buildLocationInteractions(undefined, now.destination).find(
			(r) => now.action === `row:${r.rowIndex}`
		);
		if (row?.kind === 'trade' && !isMonsterFightRow(row)) return 'market-take';
		for (const gain of row?.gains ?? []) {
			if (gain.type === 'action' && (gain.action === 'rest' || gain.action === 'cultivate'))
				return gain.action;
		}
	}
	if ((now.vp ?? 0) > (before.vp ?? 0)) return 'vp-gain';
	if (now.statusLevel !== before.statusLevel) return 'status-change';
	if (now.dice > before.dice) return 'dice-spawn';
	if (now.barrier !== before.barrier) return 'potential-change';
	return null;
}

export function watchBoardSounds(
	read: () => {
		room: SpectatorProjection;
		myPlayer: PlayerProjection | null;
		actionError: string | null;
	},
	onReveal: () => void
) {
	let previous: Frame | undefined;
	let prevError: string | null = null;
	$effect(() => {
		const { room, myPlayer, actionError } = read();
		const now = soundFrame(room, myPlayer);
		const cue = boardCue(previous, now);
		// The reveal also drives a visual beat. It must not depend on sound being enabled.
		const reveal =
			previous &&
			previous.game === now.game &&
			previous.status === 'active' &&
			now.status === 'active' &&
			!previous.revealed &&
			now.revealed;
		previous = now;
		if (reveal) onReveal();
		if (actionError && actionError !== prevError) playSfx('error');
		else if (cue) playSfx(cue);
		prevError = actionError;
	});
}
