/**
 * Player-controlled graphics settings, persisted to localStorage.
 *
 * The Gaussian-splat background (Spark + three.js) is by far the heaviest thing
 * the client renders — a full WebGL scene drawn every frame. On phones that means
 * heat, battery drain and thermal throttling that drags the whole UI down. This
 * store lets the player cap or disable it: Off / 30 FPS / 60 FPS.
 *
 * SplatBackground reads `splatFps` to throttle its render loop; the menu + in-game
 * shells read `splatEnabled` to skip mounting the renderer entirely when Off.
 */
import { persistedState } from '$lib/persistedState.svelte';
import { prefersReducedData } from '$lib/play/dataSaver';

export type SplatQuality = 'off' | '30' | '60';
export type VisualQuality = 'off' | 'battery' | 'balanced' | 'high';

export const SPLAT_QUALITY_OPTIONS: { value: SplatQuality; label: string }[] = [
	{ value: 'off', label: 'Off' },
	{ value: '30', label: '30 FPS' },
	{ value: '60', label: '60 FPS' }
];

export const VISUAL_QUALITY_OPTIONS: { value: VisualQuality; label: string }[] = [
	{ value: 'off', label: 'Off' },
	{ value: 'battery', label: 'Battery Saver' },
	{ value: 'balanced', label: 'Balanced' },
	{ value: 'high', label: 'High' }
];

/** A wallpaper should not consume the foreground UI's entire frame budget.
 * Keep 60 available as an opt-in and preserve any explicit saved choice. */
const splatQuality = persistedState<SplatQuality>(
	'asp:splat-quality',
	prefersReducedData() ? 'off' : '30',
	{ deserialize: (raw) => validatedQuality(raw, SPLAT_QUALITY_OPTIONS) }
);

function validatedQuality<T extends string>(raw: string, options: { value: T }[]): T {
	const value: unknown = JSON.parse(raw);
	const option = options.find((entry) => entry.value === value);
	if (!option) throw new Error('Unknown graphics setting');
	return option.value;
}

function defaultVisualQuality(): VisualQuality {
	if (typeof window === 'undefined') return 'balanced';
	if (prefersReducedData()) return 'battery';
	const isPhone =
		window.matchMedia('(pointer: coarse)').matches ||
		window.matchMedia('(max-width: 600px)').matches;
	return isPhone ? 'battery' : 'balanced';
}

const visualQuality = persistedState<VisualQuality>('asp:visual-quality', defaultVisualQuality(), {
	deserialize: (raw) => validatedQuality(raw, VISUAL_QUALITY_OPTIONS)
});

// After a driver reset or a tab discard, don't immediately recreate the
// expensive world on the next room or reload. Keep the preference intact;
// this is a per-tab safety latch, never a permanent hardware blacklist.
const RESET_KEY = 'asp:graphics-reset';
function restoredAfterReset() {
	if (typeof document === 'undefined') return false;
	if ((document as Document & { wasDiscarded?: boolean }).wasDiscarded) return true;
	try {
		return sessionStorage.getItem(RESET_KEY) === '1';
	} catch {
		return false;
	}
}
let safeGraphics = $state(restoredAfterReset());

export function markGraphicsReset() {
	safeGraphics = true;
	try {
		sessionStorage.setItem(RESET_KEY, '1');
	} catch {
		// The in-memory latch still protects in-app navigation.
	}
}

/** Reactive view of the graphics settings (read inside components/effects). */
export function getGraphicsSettings() {
	return {
		get safeGraphics() {
			return safeGraphics;
		},
		get splatQuality() {
			return splatQuality.value;
		},
		/** Target frames-per-second for the splat render loop; 0 when disabled. */
		get splatFps() {
			return splatQuality.value === 'off' ? 0 : splatQuality.value === '30' ? 30 : 60;
		},
		/** Whether the full-screen splat background should mount at all. */
		get splatEnabled() {
			return splatQuality.value !== 'off';
		},
		/** Shared Three.js/Godot-style showcase quality. Essential state never depends on it. */
		get visualQuality() {
			return visualQuality.value;
		},
		/** OS reduced-motion is authoritative for decorative motion on the web. */
		get reducedMotion() {
			return (
				typeof window !== 'undefined' &&
				window.matchMedia('(prefers-reduced-motion: reduce)').matches
			);
		}
	};
}

export function setSplatQuality(value: SplatQuality) {
	// Turning the background off and back on is an explicit retry.
	if (safeGraphics && (value === 'off' || splatQuality.value === 'off')) {
		safeGraphics = false;
		try {
			sessionStorage.removeItem(RESET_KEY);
		} catch {
			// Storage is optional.
		}
	}
	splatQuality.value = value;
}

export function setVisualQuality(value: VisualQuality) {
	visualQuality.value = value;
}
