import { describe, expect, it } from 'vitest';
import { ALL_DESTINATIONS } from '$lib/play/types';
import { locationLabel } from '$lib/play/locations';
import { dialDiameter, REALMS, placeMarks, type Mark } from './astrolabe';
import { COMPACT_S, layoutSector, startPoints } from '../stage/destinationRevealLayout';

describe('four-way astrolabe', () => {
	it('matches the painted rim without renaming a game-state key', () => {
		expect(REALMS.map((r) => r.name).sort()).toEqual([...ALL_DESTINATIONS].sort());
		expect(REALMS.map((r) => [r.side, r.angle, locationLabel(r.name)])).toEqual([
			['north', 0, 'Arcane Abyss'],
			['east', 90, 'Great Plains'],
			['south', 180, 'Spirit Sanctuary'],
			['west', 270, 'Mystical Forest']
		]);
	});

	it.each([
		[1200, 960],
		[970, 748],
		[810, 568],
		[534, 616],
		[477, 305],
		[411, 275],
		[350, 290],
		[251, 235],
		[294, 154]
	])('fits the entire navigator within a %i × %i stage cell', (w, h) => {
		const diameter = dialDiameter(w, h);
		expect(diameter).toBe(Math.min(w, h, 880));
	});

	for (const { side, angle } of REALMS) {
		it('keeps the ' + side + ' actions and trades in their own tracks, in reading order', () => {
			const full: Mark[] = ['icon', 'trade', 'icon', 'or', 'icon', 'or', 'icon'];
			for (const marks of [['icon'], ['icon', 'icon', 'trade', 'icon', 'icon'], full] as Mark[][]) {
				const at = placeMarks(angle, marks, 1, 2);
				for (const [i, p] of at.entries()) {
					const x = p.x - 500,
						y = p.y - 500;
					const along =
						x * Math.sin((angle * Math.PI) / 180) - y * Math.cos((angle * Math.PI) / 180);
					const across =
						x * Math.cos((angle * Math.PI) / 180) + y * Math.sin((angle * Math.PI) / 180);
					expect(along - Math.abs(across)).toBeGreaterThan(p.size * 0.8);
					expect(Math.hypot(x, y) + p.size / 2).toBeLessThan(395);
					expect(Math.hypot(x, y) - p.size / 2).toBeGreaterThan(246);
					if (i) {
						const prev = at[i - 1];
						expect(angle % 180 ? p.y : p.x).toBeGreaterThan(angle % 180 ? prev.y : prev.x);
						expect(Math.hypot(prev.x - p.x, prev.y - p.y)).toBeGreaterThan(
							(prev.width + p.width) / 2
						);
					}
				}
			}
		});
		it(
			'lands up to six travellers in the ' +
				side +
				' painting, clear of other names, portraits and the meeting badge',
			() => {
				for (const size of [280, 374, COMPACT_S - 1, COMPACT_S, 645, 840]) {
					for (let count = 1; count <= 6; count++) {
						const {
							points,
							metrics: { d, cw, label },
							badge
						} = layoutSector(side, count, size);
						expect(points).toHaveLength(count);
						expect(startPoints(count, size)).toHaveLength(count);
						const theta = (angle * Math.PI) / 180;
						const h = d + (label ? 4 + label * 1.35 : 0) + 4;
						expect(d).toBeGreaterThan(18);
						for (const [i, p] of points.entries()) {
							// The gold diagonals bound the +/-45° sector around the painting.
							const along = p.x * Math.sin(theta) - p.y * Math.cos(theta);
							const across = p.x * Math.cos(theta) + p.y * Math.sin(theta);
							expect(along).toBeGreaterThan(Math.abs(across));
							expect(Math.hypot(p.x, p.y) + d / 2).toBeLessThan(size * 0.39);
							for (const q of points.slice(0, i)) {
								expect(Math.abs(p.x - q.x) >= cw - 1 || Math.abs(p.y - q.y) >= h).toBe(true);
							}
							if (label && count > 1) {
								const top = p.y - d / 2 - 3;
								expect(badge.y + label < top || badge.y - label > top + h).toBe(true);
							}
						}
					}
				}
			}
		);
	}
});
