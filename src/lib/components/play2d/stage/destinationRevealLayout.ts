import type { Realm } from '../board/astrolabe';

/** Below this diameter, put names and meetings in a separate roster. */
export const COMPACT_S = 480;

/**
 * Work in fractions of the actual painted dial, relative to its centre. The
 * vertical sectors have room for three across, the side sectors for two.
 * No searches, text measurements or priority depending on which seat arrives first.
 */
export function layoutSector(side: Realm['side'], count: number, size: number) {
	const vertical = side === 'north' || side === 'south';
	const sign = side === 'north' || side === 'west' ? -1 : 1;
	const columns = Math.min(count, vertical ? 3 : 2);
	const rows = Math.ceil(count / columns);
	const compact = size < COMPACT_S;
	const label = compact ? 0 : Math.min(14, Math.max(10, size * 0.021));
	const nameHeight = compact ? 0 : label * 1.35 + 4;
	const cw = size * (columns === 1 ? 0.18 : vertical ? 0.116 : 0.103);
	const rh = size * (rows === 1 ? 0.146 : vertical || rows === 3 ? 0.1 : 0.12);
	const d = Math.min(58, cw - 9, rh - nameHeight - 7, size * (count === 1 ? 0.11 : 0.086));
	const radius = size * 0.256;
	const x = vertical ? 0 : sign * radius;
	const y = vertical ? sign * radius : 0;
	const points = Array.from({ length: count }, (_, i) => {
		const row = Math.floor(i / columns);
		const inRow = Math.min(columns, count - row * columns);
		return {
			x: x + ((i % columns) - (inRow - 1) / 2) * cw,
			y: y + (row - (rows - 1) / 2) * rh - nameHeight / 2
		};
	});
	// Tuck the badge toward the hub for north/south and just above side groups.
	const badge = {
		x,
		y: vertical ? sign * size * 0.129 : -((rows * rh) / 2 + size * 0.025)
	};
	return { points, badge, metrics: { d, cw, rh, label } };
}

export function startPoints(count: number, size: number) {
	return Array.from({ length: count }, (_, i) => {
		const angle = (i * 2 * Math.PI) / count;
		const radius = count === 1 ? 0 : size * 0.084;
		return { x: Math.sin(angle) * radius, y: -Math.cos(angle) * radius };
	});
}
