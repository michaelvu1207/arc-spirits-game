/**
 * Geometry for the Destination Reveal compass (DestinationReveal.svelte).
 *
 * The reveal redraws the Spirit World compass (SpiritWorldBoard.svelte) without its
 * reward rows and moves each player's token into the inner area of the region it
 * chose. This file decides WHERE every token lands, in px relative to the compass
 * centre, so that up to 6 tokens (with their name labels) fit in one region without
 * overlapping each other, the Abyss hub, the dividing spokes or the rim.
 *
 * Compass proportions mirror SpiritWorldBoard / RewardArc (keep in sync):
 *   ring outer diameter 1.2·S, band thickness 0.085·S  → inner disc radius 0.515·S
 *   hub (Arcane Abyss) diameter 0.32·S                 → hub radius 0.16·S
 *   region title along the band at 0.557·S; occupant marks at 0.49·S
 */
import type { NavigationDestination } from '$lib/play/types';

export type QuadPos = 'tl' | 'tr' | 'bl' | 'br';
export type Pt = { x: number; y: number };
export type Rect = { x0: number; y0: number; x1: number; y1: number };

/** Wedge centre angle, degrees clockwise from straight up (RewardArc CENTER_DEG). */
export const CENTER_DEG: Record<QuadPos, number> = { tl: 315, tr: 45, bl: 225, br: 135 };
const SIGN: Record<QuadPos, { sx: number; sy: number }> = {
	tl: { sx: -1, sy: -1 },
	tr: { sx: 1, sy: -1 },
	bl: { sx: -1, sy: 1 },
	br: { sx: 1, sy: 1 }
};

export const F_RING_OUTER = 0.6; // ring outer radius / S
export const F_HUB = 0.16; // hub radius / S
export const F_RIM_BAND = 0.085; // rim band thickness / S (the region names ride in it)
export const F_TITLE = 0.557; // engraved region name radius / S
export const F_BADGE = 0.488; // meeting badge radius / S (where the board puts occupant pips)
const F_CLUSTER_MAX = 0.5; // tokens + labels stay inside this radius (just inside the rim)
const RAD = Math.PI / 180;

export interface TokenMetrics {
	/** token (icon) diameter, px */
	d: number;
	/** name label font size, px */
	label: number;
	/** cell width: token + name label, px */
	cw: number;
	/** cell height: token + gap + label, px */
	rh: number;
}

/** Below this compass size the names move to a roster beside the ring (tokens only). */
export const COMPACT_S = 340;

export function baseMetrics(S: number, scale = 1, labels = true): TokenMetrics {
	if (!labels) {
		// Compact: icon-only cells, so tokens can stay big enough to recognise.
		const d = Math.round(clamp(S * 0.105, 24, 40) * scale);
		return { d, label: 0, cw: d + 6, rh: d + 8 };
	}
	const d = Math.round(clamp(S * 0.076, 26, 46) * scale);
	const label = Math.max(8, Math.round(clamp(S * 0.021, 10, 13) * Math.min(1, scale + 0.08)));
	const cw = Math.round(Math.max(d + 12, S * 0.13) * scale);
	const rh = Math.round(d + 3 + label * 1.45);
	return { d, label, cw, rh };
}

/** Screen rect a token occupies (icon on top, name below), given its icon centre. */
export function cellRect(p: Pt, m: TokenMetrics): Rect {
	const top = p.y - m.d / 2 - 2;
	return { x0: p.x - m.cw / 2, x1: p.x + m.cw / 2, y0: top, y1: top + m.rh };
}

function overlaps(a: Rect, b: Rect, gap = 2): boolean {
	return a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.y0 < b.y1 + gap && b.y0 < a.y1 + gap;
}

/** Map a rect into the positive (bottom-right) quadrant frame for the containment checks. */
function toPositive(r: Rect, pos: QuadPos): Rect {
	const { sx, sy } = SIGN[pos];
	const [x0, x1] = sx > 0 ? [r.x0, r.x1] : [-r.x1, -r.x0];
	const [y0, y1] = sy > 0 ? [r.y0, r.y1] : [-r.y1, -r.y0];
	return { x0, x1, y0, y1 };
}

function insideQuadrant(r: Rect, pos: QuadPos, S: number): boolean {
	const p = toPositive(r, pos);
	const spoke = 4; // keep a clear channel along the dividing spokes
	if (p.x0 < spoke || p.y0 < spoke) return false;
	if (Math.hypot(p.x0, p.y0) < F_HUB * S + 9) return false; // hub + its glow ring
	if (Math.hypot(p.x1, p.y1) > F_CLUSTER_MAX * S) return false;
	return true;
}

export interface Cluster {
	points: Pt[];
	metrics: TokenMetrics;
	/** bounding box of all cells */
	box: Rect;
	/** centre of the meeting badge (only drawn for 2+ tokens) */
	badge: Pt;
}

function bbox(rects: Rect[]): Rect {
	return {
		x0: Math.min(...rects.map((r) => r.x0)),
		y0: Math.min(...rects.map((r) => r.y0)),
		x1: Math.max(...rects.map((r) => r.x1)),
		y1: Math.max(...rects.map((r) => r.y1))
	};
}

/**
 * Place n tokens in a region's quadrant. Cells (token + name label, axis-aligned so the
 * names stay level) sit on a lattice; for each lattice offset we keep the cells that fit
 * the quadrant's inner area (clear of the spokes, the hub and the rim) and take the n
 * nearest the region's visual centre, so a group packs into a compact huddle whatever
 * the quadrant's curved shape. Larger tokens are tried first.
 */
export function layoutQuadrant(
	n: number,
	pos: QuadPos,
	S: number,
	obstacles: Rect[] = [],
	labels = true
): Cluster {
	const c = CENTER_DEG[pos];
	let badge = polar(c, F_BADGE * S);
	const target = polar(c, 0.3 * S);
	let fallback: Cluster | null = null;
	for (const scale of [1, 0.94, 0.88, 0.82, 0.76, 0.7, 0.64, 0.58, 0.52, 0.46, 0.4]) {
		const m = baseMetrics(S, scale, labels);
		// Keep the badge (corners included, on the diagonal) inside the ring's inner edge,
		// clear of the engraved region name.
		const bh = Math.max(10, m.label) * 1.9;
		badge = polar(c, Math.min(F_BADGE * S, 0.515 * S - bh * 1.2 - 4));
		const sx = m.cw + 3;
		const sy = m.rh + 2;
		// A group of 2+ gets a meeting badge near the rim: keep the tokens clear of it.
		const blocked = n > 1 ? [...obstacles, badgeRect(badge, m)] : obstacles;
		let best: { points: Pt[]; score: number } | null = null;
		for (let ox = 0; ox < sx; ox += 4) {
			for (let oy = 0; oy < sy; oy += 4) {
				const cand: { p: Pt; dist: number }[] = [];
				for (let x = -S / 2 + ox; x < S / 2; x += sx) {
					for (let y = -S / 2 + oy; y < S / 2; y += sy) {
						const p = { x, y };
						const r = cellRect(p, m);
						if (!insideQuadrant(r, pos, S)) continue;
						if (blocked.some((o) => overlaps(r, o, 4))) continue;
						const cx = (r.x0 + r.x1) / 2;
						const cy = (r.y0 + r.y1) / 2;
						cand.push({ p, dist: Math.hypot(cx - target.x, cy - target.y) });
					}
				}
				if (cand.length < n) continue;
				cand.sort((a, b) => a.dist - b.dist);
				const pick = cand.slice(0, n);
				// Compact (sum of distances to the centre) and balanced (group centred on it).
				const gx = pick.reduce((a, k) => a + k.p.x, 0) / n;
				const gy = pick.reduce((a, k) => a + k.p.y + (m.rh - m.d) / 2, 0) / n;
				const score =
					pick.reduce((acc, k) => acc + k.dist, 0) + n * 1.5 * Math.hypot(gx - target.x, gy - target.y);
				if (!best || score < best.score) best = { points: pick.map((k) => k.p), score };
			}
		}
		if (best) {
			const points = orderReading(best.points);
			return { points, metrics: m, box: bbox(points.map((p) => cellRect(p, m))), badge };
		}
		if (!fallback) {
			const points = Array.from({ length: n }, (_, i) => polar(c + (i - (n - 1) / 2) * 12, 0.3 * S));
			fallback = { points, metrics: m, box: bbox(points.map((p) => cellRect(p, m))), badge };
		}
	}
	return fallback!;
}

/** Top-to-bottom, then left-to-right, so seat order reads naturally inside a group. */
function orderReading(points: Pt[]): Pt[] {
	return [...points].sort((a, b) => (Math.abs(a.y - b.y) > 4 ? a.y - b.y : a.x - b.x));
}

/**
 * Place n tokens on the Arcane Abyss hub: straight rows centred on the hub (the hub
 * is small, so 4+ tokens spill past its edge; the quadrant layouts avoid these cells).
 */
export function layoutHub(n: number, S: number, labels = true): Cluster {
	const perRow = n <= 3 ? [n] : [Math.ceil(n / 2), Math.floor(n / 2)];
	let m = baseMetrics(S, 1, labels);
	for (const scale of [1, 0.92, 0.84, 0.76, 0.7]) {
		m = baseMetrics(S, scale, labels);
		if (Math.max(...perRow) * m.cw <= 0.56 * S) break;
	}
	const points: Pt[] = [];
	const top = -((perRow.length - 1) * m.rh) / 2 - (m.rh - m.d) / 2 + 4;
	perRow.forEach((k, ri) => {
		for (let j = 0; j < k; j++) points.push({ x: (j - (k - 1) / 2) * m.cw, y: top + ri * m.rh });
	});
	const box = bbox(points.map((p) => cellRect(p, m)));
	return { points, metrics: m, box, badge: { x: 0, y: box.y0 - Math.max(10, m.label) * 1.1 - 4 } };
}

export function polar(thetaDeg: number, R: number): Pt {
	return { x: R * Math.sin(thetaDeg * RAD), y: -R * Math.cos(thetaDeg * RAD) };
}

/** Rough rect of a meeting badge, so the quadrant layouts can steer clear of the Abyss one. */
export function badgeRect(p: Pt, m: TokenMetrics): Rect {
	const fs = Math.max(10, m.label);
	const w = fs * 9;
	const h = fs * 1.9;
	return { x0: p.x - w / 2, x1: p.x + w / 2, y0: p.y - h / 2, y1: p.y + h / 2 };
}

/**
 * Where each traveller starts: beads on the bottom of the compass rim (the gap
 * between the two bottom region names), in the order they will set off.
 */
export function startPoints(count: number, S: number, d: number): Pt[] {
	const R = F_TITLE * S;
	const step = Math.min(((d + 6) / R) / RAD, count > 1 ? 40 / (count - 1) : 0);
	return Array.from({ length: count }, (_, i) => polar(180 - (i - (count - 1) / 2) * step, R));
}

export type DestinationLayout = Record<NavigationDestination, Cluster | null>;

function clamp(v: number, lo: number, hi: number) {
	return Math.max(lo, Math.min(hi, v));
}
