/**
 * Once a destination is locked, use a round preview if it fits the stage,
 * otherwise just the confirmation panel. The initial four-way selector
 * has its own layout in board/astrolabe.ts.
 */
export type NavViewMode = 'compass' | 'cards';

/** The confirmation ring extends past the circular poster. */
export const RING_OVERHANG = 1.22;
export const COMPASS_MARGIN = 1;
export const MIN_CIRCLE_ENTER = 480;
export const MIN_CIRCLE_EXIT = 440;
export const COMPASS_CAP = 900;

/** Separate enter/exit thresholds keep resizing near the boundary stable. */
export function decideNavMode(width: number, height: number, prev: NavViewMode): NavViewMode {
	if (!width || !height) return prev;
	const fitSquare = Math.min(width, height);
	if (prev === 'compass') {
		return fitSquare < MIN_CIRCLE_EXIT ? 'cards' : 'compass';
	}
	return fitSquare >= MIN_CIRCLE_ENTER ? 'compass' : 'cards';
}

export function compassDiameter(width: number, height: number): number {
	const cell = Math.min(width || COMPASS_CAP, height || COMPASS_CAP);
	const box = (cell * COMPASS_MARGIN) / RING_OVERHANG;
	return Math.min(box, COMPASS_CAP);
}
