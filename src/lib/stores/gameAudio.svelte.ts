/** One preference and one audio graph for the title, lobby and board. */
import { untrack } from 'svelte';
import { prefersReducedData } from '$lib/play/dataSaver';
import { readPreference, writePreference } from '$lib/preferences';
import { AudioMixer, type Levels } from './audioMixer';

const clamp = (v: unknown, fallback: number) =>
	typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fallback;

function restore(): Levels {
	let old: Partial<Levels> & { version?: number } = {};
	try {
		old = JSON.parse(readPreference('arc-audio') ?? '{}') ?? {};
	} catch {
		// A malformed prior value must not keep the sound toggle from working.
	}
	// Before v2 menu and board had independent mute controls. Respect either opt-out.
	const legacy = old.version === 2 ? null : readPreference('asp:music');
	const muted =
		legacy === '"off"::v1' ||
		(typeof old.muted === 'boolean' ? old.muted : legacy !== '"on"::v1' && prefersReducedData());
	return {
		master: clamp(old.master, 0.8),
		music: clamp(old.music, 0.5),
		sfx: clamp(old.sfx, 0.7),
		muted
	};
}

const initial = restore();
let levels = $state<Levels>(initial);
let entered = $state(false);
const player =
	typeof window === 'undefined'
		? null
		: new AudioMixer(initial, () => {
				entered = true;
			});

function update(change: Partial<Levels>, gesture = false) {
	const next = { ...levels, ...change };
	levels = next;
	writePreference('arc-audio', JSON.stringify({ ...next, version: 2 }));
	player?.configure(next, gesture);
}

export function setMusic(url: string | null, fadeMs = 1500) {
	untrack(() => player?.scene('board', url, fadeMs));
}

export function stopMusic(fadeMs = 500) {
	player?.leave('board', fadeMs);
}

export function armMenuAudio(src: string) {
	player?.scene('menu', src);
}

export function stopMenu() {
	player?.leave('menu');
}

export function primeSfx(names: string[]) {
	player?.prime(names);
}

export function playSfx(name: string, opts: { volume?: number } = {}) {
	player?.play(name, opts.volume ?? 1);
}

export function setMasterVolume(v: number) {
	update({ master: clamp(v, levels.master) });
}
export function setMusicVolume(v: number) {
	update({ music: clamp(v, levels.music) });
}
export function setSfxVolume(v: number) {
	update({ sfx: clamp(v, levels.sfx) });
}
export function toggleAudioMuted() {
	update({ muted: !levels.muted }, true);
}

export function getGameAudio() {
	return {
		get master() {
			return levels.master;
		},
		get music() {
			return levels.music;
		},
		get sfx() {
			return levels.sfx;
		},
		get muted() {
			return levels.muted;
		},
		get entered() {
			return entered;
		}
	};
}
