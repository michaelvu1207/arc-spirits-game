import type { NavigationDestination } from '$lib/play/types';

// Clockwise from north on the tabletop astrolabe. Keep the state keys:
// the name on each rim is supplied by locationLabel, not the origin.
export const REALMS = [
	{ name: 'Arcane Abyss', side: 'north', angle: 0, key: 'ArrowUp' },
	{ name: 'Forest Region', side: 'east', angle: 90, key: 'ArrowRight' },
	{ name: 'Water Region', side: 'south', angle: 180, key: 'ArrowDown' },
	{ name: 'Fire Region', side: 'west', angle: 270, key: 'ArrowLeft' }
] as const satisfies readonly {
	name: NavigationDestination;
	side: string;
	angle: number;
	key: string;
}[];
export type Realm = (typeof REALMS)[number];

export const MAX_DIAL_DIAMETER = 880;
export function dialDiameter(width: number, height: number) {
	return Math.max(0, Math.min(width, height, MAX_DIAL_DIAMETER));
}

// Everything is laid out on the same 1000-unit dial, clockwise from north.
// A resize only scales the drawing; it never needs to measure an icon in the DOM.
const RAD = Math.PI / 180;
export function point(angle: number, radius: number) {
	return { x: 500 + radius * Math.sin(angle * RAD), y: 500 - radius * Math.cos(angle * RAD) };
}

export function arc(angle: number, radius: number, half: number, reverse = false) {
	const start = point(angle + (reverse ? half : -half), radius);
	const end = point(angle + (reverse ? -half : half), radius);
	return `M${start.x} ${start.y} A${radius} ${radius} 0 0 ${reverse ? 0 : 1} ${end.x} ${end.y}`;
}

export type Mark = 'icon' | 'trade' | 'or' | 'text' | 'player';
const widths: Record<Mark, number> = { icon: 1, trade: 0.65, or: 0.32, text: 3.3, player: 1 };

/** One lane per action. The free action sits near the hub; the longer trade
 * follows the rim. Keep tokens upright, including the ones on the side arcs.
 * Costs read left to right above/below, top to bottom at the sides. */
export function placeMarks(
	side: Realm['angle'],
	marks: readonly Mark[],
	lane: number,
	lanes: number
) {
	const pitch = 280 / lanes;
	const radius = 106 + pitch * (lane + 0.5);
	const gap = 0.12;
	const span = marks.reduce((n, m) => n + widths[m] + gap, -gap);
	const size = Math.min(
		marks.includes('trade') ? 94 : 122,
		pitch * 0.82,
		(radius * 74 * RAD) / Math.max(1, span)
	);
	const direction = side === 0 || side === 90 ? 1 : -1;
	let start = -span / 2;
	return marks.map((m) => {
		const width = widths[m];
		const angle = side + (direction * (start + width / 2) * size) / radius / RAD;
		start += width + gap;
		return {
			...point(angle, radius),
			size,
			width: size * width,
			turn: angle + (direction === -1 ? 180 : 0)
		};
	});
}
