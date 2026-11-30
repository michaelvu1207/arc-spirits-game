<script lang="ts">
	import { onMount } from 'svelte';
	import type { getAssetState } from '$lib/stores/assetStore.svelte';
	import type { SpectatorProjection, SeatColor, NavigationDestination } from '$lib/play/types';
	import { SPIRIT_WORLD_ONLY } from '$lib/play/types';
	import { LOCATION_ACCENT } from '$lib/play/locations';
	import { compassDiameter, COMPASS_CAP, MIN_CIRCLE_EXIT, RING_OVERHANG } from '$lib/play/viewMode';
	import { playerRing, storageUrl } from '../helpers';
	import {
		CENTER_DEG,
		COMPACT_S,
		F_HUB,
		F_RIM_BAND,
		F_TITLE,
		badgeRect,
		layoutHub,
		layoutQuadrant,
		startPoints,
		type Cluster,
		type QuadPos
	} from './destinationRevealLayout';

	interface Props {
		room: SpectatorProjection;
		assets: ReturnType<typeof getAssetState>;
		onClose: () => void;
		/** Close by itself this long after the last traveller has landed (0: never). */
		autoCloseMs?: number;
		/** Occupancy frozen at the reveal instant. Falls back to the live room value so
		 *  the overlay shows who-went-where even if the room advances underneath it. */
		occupancy?: SpectatorProjection['locationOccupancy'];
		/** The local player's seat, marked so they find themselves at once. */
		mySeat?: SeatColor | null;
	}

	let { room, assets, onClose, autoCloseMs = 1300, occupancy, mySeat = null }: Props = $props();
	const occ = $derived(occupancy ?? room.locationOccupancy);

	// ── The compass: same quadrants as SpiritWorldBoard (tl, tr, bl, br around the hub) ──
	const ABYSS: NavigationDestination = 'Arcane Abyss';
	const s = SPIRIT_WORLD_ONLY;
	const ARMS: { pos: QuadPos; name: NavigationDestination }[] = [
		{ pos: 'tl', name: s[0] },
		{ pos: 'tr', name: s[1] },
		{ pos: 'bl', name: s[2] },
		{ pos: 'br', name: s[3] }
	];
	const WEDGE_BY_POS: Record<QuadPos, string> = { tr: '0deg', br: '90deg', bl: '180deg', tl: '270deg' };

	// ── Timing (ms from mount). Four players have all landed by ~1.2 s. ──
	const T_APPEAR = 60; // first bead pops onto the rim
	const T_APPEAR_STEP = 40;
	const T_DEPART = 300; // first traveller sets off
	const T_DEPART_STEP = 80;
	const T_TRAVEL = 560;
	const T_MEET_AFTER = 100; // meeting badge after the last arrival in that place
	const T_BADGE = 320; // the meeting badge landing

	// ── Size + position: sit exactly where the navigation compass sits ─────────────
	// The board centres a compassDiameter() box in MainStage's view body; measure that
	// cell so the reveal reads as the board answering. On phones (where the board shows
	// cards) or when the cell is not found, fit the ring to the window instead.
	let vw = $state(0);
	let vh = $state(0);
	let cell = $state<{ x: number; y: number; w: number; h: number } | null>(null);
	let board = $state<{ x: number; y: number; S: number } | null>(null);
	function measure() {
		vw = window.innerWidth;
		vh = window.innerHeight;
		// The live compass, when it is on screen: take its exact box.
		const c = document.querySelector('[data-testid="realm-compass"]')?.getBoundingClientRect();
		board = c && c.width > 0 ? { x: c.left + c.width / 2, y: c.top + c.height / 2, S: c.width } : null;
		const el = document.querySelector('[data-testid="main-stage"] .view-body');
		const r = el?.getBoundingClientRect();
		cell = r && r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
	}
	const geom = $derived.by(() => {
		if (!vw || !vh) return null;
		const none = { compact: false, roster: null };
		if (board && board.S * RING_OVERHANG <= Math.min(vw, vh))
			return { S: board.S, cx: board.x, cy: board.y, ...none };
		if (cell && Math.min(cell.w, cell.h) >= MIN_CIRCLE_EXIT) {
			const S = compassDiameter(cell.w, cell.h);
			return { S, cx: cell.x + cell.w / 2, cy: cell.y + cell.h / 2, ...none };
		}
		// Tall windows keep room for the title above the ring; short (landscape phone)
		// windows give the ring the full height and let the title sit on the rim's top gap.
		const header = vh >= 560 ? 56 : 0;
		const fitS = (w: number, h: number) => Math.max(150, Math.min(Math.min(w, h) / RING_OVERHANG, COMPASS_CAP));
		const S0 = fitS(vw - 16, vh - 12 - header * 2);
		if (S0 >= COMPACT_S) return { S: S0, cx: vw / 2, cy: vh / 2 + header / 3, ...none };
		// Small window: names move to a roster beside (landscape) or below (portrait) the ring.
		const rowH = 28;
		const rosterH = travelerCount * rowH + 10;
		if (vw > vh) {
			const rw = Math.min(240, Math.max(170, vw * 0.3));
			const S = fitS(vw - 16 - rw - 14, vh - 12);
			const ringD = S * RING_OVERHANG;
			const left = Math.max(8, (vw - ringD - 14 - rw) / 2);
			const cy = vh / 2;
			return {
				S,
				cx: left + ringD / 2,
				cy,
				compact: true,
				roster: { x: left + ringD + 14, y: Math.max(8, cy - rosterH / 2), w: rw }
			};
		}
		const S = fitS(vw - 16, vh - header - rosterH - 30);
		const ringD = S * RING_OVERHANG;
		const top = Math.max(header + 4, (vh - ringD - rosterH - 14) / 2);
		const rw = Math.min(vw - 24, 340);
		return {
			S,
			cx: vw / 2,
			cy: top + ringD / 2,
			compact: true,
			roster: { x: (vw - rw) / 2, y: top + ringD + 14, w: rw }
		};
	});
	const compact = $derived(geom?.compact ?? false);
	const travelerCount = $derived(
		Object.values(occ).reduce((a, seats) => a + (seats?.length ?? 0), 0)
	);

	let reduced = $state(false);
	onMount(() => {
		measure();
		reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
		window.addEventListener('resize', measure);
		return () => window.removeEventListener('resize', measure);
	});

	// ── Who went where, and where each token lands ─────────────────────────────────
	type Traveler = {
		seat: SeatColor;
		name: string;
		icon: string | null;
		accent: string;
		dest: NavigationDestination;
	};
	const travelers = $derived.by(() => {
		const list: Traveler[] = [];
		const seen = new Set<SeatColor>();
		for (const dest of [...s, ABYSS] as NavigationDestination[]) {
			for (const seat of (occ[dest] ?? []) as SeatColor[]) {
				if (seen.has(seat)) continue;
				seen.add(seat);
				const guardian =
					room.players[seat]?.selectedGuardian ?? room.seats[seat]?.selectedGuardian ?? '';
				list.push({
					seat,
					name: room.seats[seat]?.displayName ?? seat,
					icon: storageUrl(assets.guardianAssets.get(guardian)?.icon_image_path ?? null),
					accent: playerRing(room, seat),
					dest
				});
			}
		}
		// Set off in seat order (the table's order), not grouped by destination, so the
		// eye follows each player rather than a region at a time.
		const order = room.activeSeats ?? [];
		return list.sort((a, b) => order.indexOf(a.seat) - order.indexOf(b.seat));
	});

	const layout = $derived.by(() => {
		if (!geom) return null;
		const S = geom.S;
		const clusters = new Map<NavigationDestination, Cluster>();
		const obstacles: ReturnType<typeof badgeRect>[] = [];
		const inHub = travelers.filter((t) => t.dest === ABYSS);
		if (inHub.length) {
			const hub = layoutHub(inHub.length, S, !compact);
			clusters.set(ABYSS, hub);
			obstacles.push(hub.box);
			if (inHub.length > 1) obstacles.push(badgeRect(hub.badge, hub.metrics));
		}
		for (const arm of ARMS) {
			const n = travelers.filter((t) => t.dest === arm.name).length;
			if (n) clusters.set(arm.name, layoutQuadrant(n, arm.pos, S, obstacles, !compact));
		}
		return clusters;
	});

	type Token = Traveler & {
		x0: number;
		y0: number;
		x1: number;
		y1: number;
		d: number;
		cw: number;
		label: number;
		appear: number;
		depart: number;
		arrive: number;
	};
	const tokens = $derived.by((): Token[] => {
		if (!geom || !layout) return [];
		const slot = new Map<NavigationDestination, number>();
		const starts = startPoints(travelers.length, geom.S, Math.round(geom.S * 0.07));
		return travelers.map((t, i) => {
			const cluster = layout.get(t.dest)!;
			const k = slot.get(t.dest) ?? 0;
			slot.set(t.dest, k + 1);
			const end = cluster.points[k];
			const depart = T_DEPART + i * T_DEPART_STEP;
			return {
				...t,
				x0: starts[i].x,
				y0: starts[i].y,
				x1: end.x,
				y1: end.y,
				d: cluster.metrics.d,
				cw: cluster.metrics.cw,
				label: cluster.metrics.label,
				appear: T_APPEAR + i * T_APPEAR_STEP,
				depart,
				arrive: depart + T_TRAVEL
			};
		});
	});

	// Per destination: occupants, first arrival (wedge lights) and meeting moment.
	const places = $derived.by(() => {
		if (!layout) return [];
		return [...layout.entries()].map(([dest, cluster]) => {
			const here = tokens.filter((t) => t.dest === dest);
			const arm = ARMS.find((a) => a.name === dest) ?? null;
			return {
				dest,
				cluster,
				count: here.length,
				accent: LOCATION_ACCENT[dest] ?? '#8d8aa1',
				wedge: arm ? WEDGE_BY_POS[arm.pos] : null,
				firstArrive: Math.min(...here.map((t) => t.arrive)),
				meetAt: Math.max(...here.map((t) => t.arrive)) + T_MEET_AFTER,
				hasMe: here.some((t) => t.seat === mySeat)
			};
		});
	});
	// Roster order: grouped by place (compass order), so meetings read as blocks.
	const DEST_ORDER: NavigationDestination[] = [s[0], s[1], s[2], s[3], ABYSS];
	const rosterRows = $derived(
		[...tokens].sort((a, b) => DEST_ORDER.indexOf(a.dest) - DEST_ORDER.indexOf(b.dest))
	);
	const placeOf = (dest: NavigationDestination) => places.find((p) => p.dest === dest) ?? null;

	// Region names engraved along the rim, exactly as RewardArc draws them.
	const TITLE_HALF = 44;
	const RAD = Math.PI / 180;
	function arcPath(S: number, theta0: number, theta1: number, R: number, sweep = 1): string {
		const pt = (t: number) => [S / 2 + R * Math.sin(t * RAD), S / 2 - R * Math.cos(t * RAD)];
		const [x0, y0] = pt(theta0);
		const [x1, y1] = pt(theta1);
		return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${R.toFixed(2)} ${R.toFixed(2)} 0 0 ${sweep} ${x1.toFixed(2)} ${y1.toFixed(2)}`;
	}
	const titles = $derived.by(() => {
		if (!geom) return [];
		const S = geom.S;
		const R = F_TITLE * S;
		return ARMS.map((a, i) => {
			const c = CENTER_DEG[a.pos];
			const top = a.pos === 'tl' || a.pos === 'tr';
			return {
				...a,
				id: `dr-title-${i}`,
				d: top ? arcPath(S, c - TITLE_HALF, c + TITLE_HALF, R, 1) : arcPath(S, c + TITLE_HALF, c - TITLE_HALF, R, 0),
				accent: LOCATION_ACCENT[a.name] ?? '#8d8aa1'
			};
		});
	});

	// Close by itself once everybody has landed and there has been a moment to read it: the
	// wait follows the show, however many players there are. A tap closes it at once.
	const storyEndMs = $derived(Math.max(0, ...tokens.map((t) => t.arrive)) + T_MEET_AFTER + T_BADGE);
	$effect(() => {
		if (!autoCloseMs) return;
		const timer = setTimeout(onClose, storyEndMs + autoCloseMs);
		return () => clearTimeout(timer);
	});

	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape') onClose();
	}
	const ms = (v: number) => `${Math.round(v)}ms`;
	const px = (v: number) => `${v.toFixed(1)}px`;
</script>

<svelte:window on:keydown={onKey} />

<div
	class="scrim"
	class:reduced
	role="dialog"
	aria-label="Destinations revealed"
	data-testid="destination-reveal"
>
	<button type="button" class="backdrop" aria-label="Dismiss" onclick={() => onClose()}></button>
	{#if geom}
		{@const S = geom.S}
		{@const ringD = S * 1.2}
		{@const hubPlace = placeOf(ABYSS)}
		<!-- Title above the ring; beside-the-ring rosters (landscape phones) carry it instead,
		     so it never covers the region names on a short screen. -->
		{@const sideRoster = geom.roster && geom.roster.x > geom.cx}
		{@const headPos = sideRoster && geom.roster
			? { x: geom.roster.x + geom.roster.w / 2, y: Math.max(4, geom.roster.y - 40) }
			: { x: geom.cx, y: Math.max(4, geom.cy - ringD / 2 - 46) }}
		<header
			class="head"
			style="left: {px(headPos.x)}; top: {px(headPos.y)}; --fs: {px(Math.max(11, Math.min(15, S * 0.024)))}"
		>
			<span class="eyebrow">Destinations revealed</span>
		</header>

		<!-- The panel is the whole ring (1.2 × compass) so it stays inside the window. -->
		<div
			class="panel"
			data-testid="destination-reveal-panel"
			style="left: {px(geom.cx - ringD / 2)}; top: {px(geom.cy - ringD / 2)}; width: {px(ringD)}; height: {px(ringD)};"
		>
			<div
				class="compass"
				data-testid="destination-reveal-grid"
				style="width: {px(S)}; height: {px(S)}; --S: {px(S)};"
			>
				<!-- An opaque disc under the ring hides the live board (and its reward rows) below. -->
				<div class="disc" aria-hidden="true"></div>
				<div class="ring" style="border-width: {px(S * F_RIM_BAND)}" aria-hidden="true"></div>

				<!-- Each occupied region's quadrant lights in its colour as its first player lands;
				     a meeting place pulses again when the last one arrives. -->
				{#each places as p (p.dest)}
					{#if p.wedge}
						<div
							class="quadrant"
							class:meet={p.count > 1}
							style="--wedge: {p.wedge}; --accent: {p.accent}; --t: {ms(p.firstArrive - 80)}; --tm: {ms(p.meetAt)}"
							aria-hidden="true"
						></div>
					{/if}
				{/each}

				<svg class="spokes" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
					<line x1="50" y1="5" x2="50" y2="95" />
					<line x1="5" y1="50" x2="95" y2="50" />
				</svg>

				<svg class="titles" viewBox="0 0 {S} {S}" width={S} height={S} aria-hidden="true">
					<defs>
						{#each titles as t (t.id)}
							<path id={t.id} d={t.d} fill="none" />
						{/each}
					</defs>
					{#each titles as t (t.id)}
						{@const p = placeOf(t.name)}
						<text
							class="title"
							class:lit={!!p}
							font-size={Math.max(14, S * 0.042)}
							text-anchor="middle"
							dominant-baseline="middle"
							style="--accent: {t.accent}; --t: {ms((p?.firstArrive ?? 0) - 80)}"
						>
							<textPath href="#{t.id}" startOffset="50%">{t.name}</textPath>
						</text>
					{/each}
				</svg>

				<!-- The Arcane Abyss core, drawn like the board's hub (name only, no rules text). -->
				<div
					class="hub"
					class:lit={!!hubPlace}
					class:occupied={!!hubPlace}
					style="width: {px(S * F_HUB * 2)}; --accent: {LOCATION_ACCENT[ABYSS]}; --t: {ms((hubPlace?.firstArrive ?? 0) - 80)}"
				>
					<span class="hub-name" style="font-size: {px(Math.max(11, S * 0.034))}">Arcane Abyss</span>
				</div>

				<!-- Landing ripples + meeting badges, centred on the compass. -->
				<div class="layer" aria-hidden="true">
					{#each tokens as t (t.seat)}
						<span
							class="ripple"
							style="--x: {px(t.x1)}; --y: {px(t.y1)}; --d: {px(t.d)}; --accent: {LOCATION_ACCENT[t.dest]}; --t: {ms(t.arrive - 40)}"
						></span>
					{/each}
				</div>

				<div class="layer tokens">
					{#each tokens as t (t.seat)}
						<div
							class="trav"
							class:mine={t.seat === mySeat}
							style="--x0: {px(t.x0)}; --x1: {px(t.x1)}; --dep: {ms(t.depart)}; --dur: {ms(T_TRAVEL)}"
						>
							<div class="trav-y" style="--y0: {px(t.y0)}; --y1: {px(t.y1)}">
								<div
									class="tok"
									data-testid="reveal-token-{t.seat}"
									data-destination={t.dest}
									title="{t.name} → {t.dest}"
									style="--d: {px(t.d)}; --seat: {t.accent}; --app: {ms(t.appear)}; --arr: {ms(t.arrive)}"
								>
									<span class="avatar">
										{#if t.icon}
											<img src={t.icon} alt="" />
										{:else}
											<span class="fallback">{t.name.slice(0, 1)}</span>
										{/if}
									</span>
								</div>
								{#if !compact}<span
									class="tname"
									style="--w: {px(t.cw - 4)}; --fs: {px(t.label)}; --seat: {t.accent}; --top: {px(t.d / 2 + 3)}; --arr: {ms(t.arrive + 60)}"
									>{#if t.seat === mySeat}<b>You</b>{:else}{t.name}{/if}</span
								>{/if}
							</div>
						</div>
					{/each}
				</div>

				<div class="layer" aria-hidden="true">
					{#each places as p (p.dest)}
						{#if p.count > 1}
							<span
								class="badge"
								class:hub-badge={p.dest === ABYSS}
								style="--x: {px(p.cluster.badge.x)}; --y: {px(p.cluster.badge.y)}; --accent: {p.accent}; --fs: {px(Math.max(10, p.cluster.metrics.label))}; --t: {ms(p.meetAt)}"
							>
								<span class="swords">⚔</span>{p.count} meet
							</span>
						{/if}
					{/each}
				</div>
			</div>
		</div>

		{#if geom.roster}
			<!-- Small windows: who went where, as a list that fills in as each player lands. -->
			<ol
				class="roster"
				data-testid="destination-reveal-roster"
				style="left: {px(geom.roster.x)}; top: {px(geom.roster.y)}; width: {px(geom.roster.w)};"
			>
				{#each rosterRows as t (t.seat)}
					{@const p = placeOf(t.dest)}
					<li
						class:mine={t.seat === mySeat}
						style="--seat: {t.accent}; --accent: {LOCATION_ACCENT[t.dest]}; --arr: {ms(t.arrive)}"
					>
						<span class="r-ava">
							{#if t.icon}<img src={t.icon} alt="" />{:else}{t.name.slice(0, 1)}{/if}
						</span>
						<span class="r-name">{t.seat === mySeat ? `You · ${t.name}` : t.name}</span>
						<span class="r-dest">{#if (p?.count ?? 0) > 1}<span class="swords">⚔</span>{/if}{t.dest.replace(' Region', '')}</span>
					</li>
				{/each}
			</ol>
		{/if}
	{/if}
</div>

<style>
	.scrim {
		position: fixed;
		inset: 0;
		z-index: 60;
		overflow: hidden;
		background: radial-gradient(ellipse at center, rgba(5, 3, 16, 0.62), rgba(5, 3, 16, 0.9));
		backdrop-filter: blur(5px);
		-webkit-backdrop-filter: blur(5px);
		animation: fade-in 220ms ease-out both;
	}
	.backdrop {
		position: fixed;
		inset: 0;
		border: 0;
		background: none;
		cursor: pointer;
	}
	.head {
		position: absolute;
		transform: translateX(-50%);
		z-index: 2;
		pointer-events: none;
		padding: 0.3rem 0.85rem;
		border-radius: 999px;
		background: rgba(8, 5, 20, 0.78);
		box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.14);
		white-space: nowrap;
		animation: fade-in 260ms ease-out 60ms both;
	}
	.eyebrow {
		font-family: var(--font-display);
		font-size: var(--fs);
		letter-spacing: 0.3em;
		text-transform: uppercase;
		color: var(--brand-cyan, #24d4ff);
	}
	.panel {
		position: absolute;
		z-index: 1;
		display: grid;
		place-items: center;
		pointer-events: none;
	}
	.compass {
		position: relative;
		flex: none;
	}

	/* ── Compass graphic: same ring, spokes, quadrant glow and hub as SpiritWorldBoard ── */
	.disc {
		position: absolute;
		left: 50%;
		top: 50%;
		width: 120%;
		aspect-ratio: 1;
		transform: translate(-50%, -50%);
		border-radius: 50%;
		background: radial-gradient(circle, rgba(10, 7, 22, 0.94) 0%, rgba(7, 5, 16, 0.96) 70%, rgba(7, 5, 16, 0.9) 100%);
		box-shadow: 0 0 60px 10px rgba(5, 3, 16, 0.55);
	}
	.ring {
		position: absolute;
		left: 50%;
		top: 50%;
		width: 120%;
		aspect-ratio: 1;
		box-sizing: border-box;
		transform: translate(-50%, -50%);
		border-radius: 50%;
		border-style: solid;
		border-color: rgba(255, 255, 255, 0.05);
		box-shadow:
			0 0 0 1px rgba(255, 255, 255, 0.18),
			inset 0 0 0 1px rgba(255, 255, 255, 0.2);
	}
	.quadrant {
		position: absolute;
		left: 50%;
		top: 50%;
		width: 116%;
		aspect-ratio: 1;
		transform: translate(-50%, -50%);
		border-radius: 50%;
		background: conic-gradient(
			from var(--wedge) at 50% 50%,
			color-mix(in srgb, var(--accent) 30%, transparent) 0deg,
			color-mix(in srgb, var(--accent) 30%, transparent) 90deg,
			transparent 90deg,
			transparent 360deg
		);
		-webkit-mask: radial-gradient(closest-side, transparent 26%, #000 34%, #000 88%, transparent 100%);
		mask: radial-gradient(closest-side, transparent 26%, #000 34%, #000 88%, transparent 100%);
		animation: fade-in 360ms ease-out var(--t) both;
	}
	.quadrant.meet {
		animation:
			fade-in 360ms ease-out var(--t) both,
			wedge-pulse 480ms ease-out var(--tm) 1;
	}
	.spokes {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.spokes line {
		stroke: rgba(255, 255, 255, 0.22);
		stroke-width: 1;
		vector-effect: non-scaling-stroke;
	}
	.titles {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		overflow: visible;
	}
	.title {
		font-family: var(--font-display);
		fill: #fff;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		paint-order: stroke;
		stroke: rgba(0, 0, 0, 0.62);
		stroke-width: 3.4px;
		stroke-linejoin: round;
	}
	.title.lit {
		animation: title-lit 360ms ease-out var(--t) both;
	}
	.hub {
		position: absolute;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		aspect-ratio: 1;
		box-sizing: border-box;
		display: grid;
		place-items: center;
		padding: 0.6rem;
		border-radius: 50%;
		background: radial-gradient(circle at 50% 38%, rgba(60, 8, 36, 0.65) 0%, #0a0714 72%);
		box-shadow:
			0 0 0 2px color-mix(in srgb, var(--accent) 55%, transparent),
			0 0 0 6px rgba(10, 7, 20, 0.9),
			0 0 0 7px color-mix(in srgb, var(--accent) 30%, transparent),
			0 0 34px color-mix(in srgb, var(--accent) 28%, transparent),
			inset 0 0 40px rgba(0, 0, 0, 0.6);
	}
	.hub::after {
		/* The "lit" glow, faded in when the first player lands in the Abyss. */
		content: '';
		position: absolute;
		inset: 0;
		border-radius: 50%;
		opacity: 0;
		box-shadow:
			0 0 0 3px var(--accent),
			0 0 46px color-mix(in srgb, var(--accent) 55%, transparent);
	}
	.hub.lit::after {
		opacity: 1;
		animation: fade-in 360ms ease-out var(--t) both;
	}
	.hub-name {
		font-family: var(--font-display);
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: #fff;
		line-height: 1.1;
		text-align: center;
		text-shadow: 0 1px 8px rgba(0, 0, 0, 0.85);
	}
	/* Tokens sit on the hub when occupied: the name steps aside (the glow + badge say "Abyss"). */
	.hub.occupied .hub-name {
		opacity: 0;
		animation: hub-name-out 300ms ease-out var(--t) both;
	}

	/* ── Travellers ──────────────────────────────────────────────────────────── */
	.layer {
		position: absolute;
		left: 50%;
		top: 50%;
		width: 0;
		height: 0;
	}
	/* Curved flight: X and Y animate on nested boxes with different easings, so the path
	   bends (lift off the rim first, then swing across). Base styles are the landed spot,
	   so reduced motion simply shows everyone in place. */
	.trav {
		position: absolute;
		left: 0;
		top: 0;
		transform: translateX(var(--x1));
		animation: fly-x var(--dur) cubic-bezier(0.45, 0, 0.3, 1) var(--dep) both;
	}
	.trav-y {
		position: relative;
		transform: translateY(var(--y1));
		animation: fly-y var(--dur) cubic-bezier(0.2, 0.75, 0.35, 1) var(--dep) both;
	}
	.trav.mine {
		z-index: 2;
	}
	.tok {
		position: absolute;
		left: 0;
		top: 0;
		width: var(--d);
		height: var(--d);
		margin: calc(var(--d) / -2) 0 0 calc(var(--d) / -2);
		animation:
			pop-in 280ms cubic-bezier(0.3, 1.6, 0.5, 1) var(--app) both,
			land 320ms var(--ease-pop) var(--arr) both;
	}
	.avatar {
		display: grid;
		place-items: center;
		width: 100%;
		height: 100%;
		border-radius: 50%;
		overflow: hidden;
		background: var(--color-crypt, #1a0f2e);
		box-shadow:
			0 0 0 2px var(--seat),
			0 0 0 3.5px rgba(0, 0, 0, 0.7),
			0 4px 12px rgba(0, 0, 0, 0.55);
	}
	.mine .avatar {
		box-shadow:
			0 0 0 2px var(--seat),
			0 0 0 4px #fff,
			0 0 18px 4px color-mix(in srgb, var(--seat) 60%, #fff 10%),
			0 4px 12px rgba(0, 0, 0, 0.55);
	}
	.avatar img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.fallback {
		font-family: var(--font-display);
		color: #fff;
		font-size: calc(var(--d) * 0.45);
	}
	.tname {
		position: absolute;
		left: 0;
		top: var(--top);
		transform: translateX(-50%);
		max-width: var(--w);
		padding: 0 0.3em;
		border-radius: 4px;
		box-sizing: border-box;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-display);
		font-size: var(--fs);
		line-height: 1.35;
		letter-spacing: 0.02em;
		color: #fff;
		background: rgba(6, 4, 14, 0.78);
		box-shadow: inset 0 -1.5px 0 var(--seat);
		animation: fade-in 260ms ease-out var(--arr) both;
	}
	.mine .tname {
		color: #0b0716;
		background: #fff;
		box-shadow: inset 0 -2px 0 var(--seat);
	}
	.tname b {
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}
	.ripple {
		position: absolute;
		left: var(--x);
		top: var(--y);
		width: var(--d);
		height: var(--d);
		margin: calc(var(--d) / -2) 0 0 calc(var(--d) / -2);
		border-radius: 50%;
		border: 2px solid var(--accent);
		box-shadow: 0 0 14px var(--accent);
		opacity: 0;
		animation: ripple 620ms ease-out var(--t) 1 forwards;
	}
	.badge {
		position: absolute;
		left: var(--x);
		top: var(--y);
		transform: translate(-50%, -50%);
		display: inline-flex;
		align-items: center;
		gap: 0.3em;
		padding: 0.12em 0.55em 0.12em 0.4em;
		border-radius: 999px;
		white-space: nowrap;
		font-family: var(--font-display);
		font-size: var(--fs);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #fff;
		background: color-mix(in srgb, var(--accent) 38%, rgba(8, 5, 20, 0.92));
		box-shadow:
			0 0 0 1.5px var(--accent),
			0 0 16px color-mix(in srgb, var(--accent) 60%, transparent);
		animation: badge-in 320ms var(--ease-pop) var(--t) both;
	}
	.roster {
		position: absolute;
		z-index: 2;
		margin: 0;
		padding: 5px;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 2px;
		pointer-events: none;
		border-radius: 10px;
		background: rgba(8, 5, 20, 0.86);
		box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.12);
		box-sizing: border-box;
	}
	.roster li {
		display: grid;
		grid-template-columns: 20px minmax(0, 1fr) auto;
		align-items: center;
		gap: 7px;
		height: 26px;
		padding: 0 6px 0 3px;
		border-radius: 6px;
		font-family: var(--font-display);
		font-size: 12px;
		letter-spacing: 0.03em;
		color: #fff;
		box-shadow: inset 2px 0 0 var(--seat);
		animation: roster-in 280ms ease-out var(--arr) both;
	}
	.roster li.mine {
		background: rgba(255, 255, 255, 0.12);
	}
	.r-ava {
		width: 20px;
		height: 20px;
		border-radius: 50%;
		overflow: hidden;
		display: grid;
		place-items: center;
		font-size: 11px;
		background: var(--color-crypt, #1a0f2e);
		box-shadow: 0 0 0 1.5px var(--seat);
	}
	.r-ava img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.r-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.r-dest {
		display: inline-flex;
		gap: 0.3em;
		text-transform: uppercase;
		letter-spacing: 0.08em;
		font-size: 11px;
		color: color-mix(in srgb, var(--accent) 80%, #fff);
	}
	@keyframes roster-in {
		from {
			opacity: 0;
			transform: translateX(-6px);
		}
	}
	.swords {
		font-size: 1.15em;
		line-height: 1;
	}

	@keyframes fade-in {
		from {
			opacity: 0;
		}
	}
	@keyframes hub-name-out {
		from {
			opacity: 1;
		}
	}
	@keyframes title-lit {
		from {
			fill: #fff;
		}
		to {
			fill: color-mix(in srgb, var(--accent) 72%, #fff);
			filter: drop-shadow(0 0 8px color-mix(in srgb, var(--accent) 75%, transparent));
		}
	}
	@keyframes wedge-pulse {
		0% {
			filter: brightness(1);
		}
		35% {
			filter: brightness(2.1);
		}
		100% {
			filter: brightness(1);
		}
	}
	@keyframes fly-x {
		from {
			transform: translateX(var(--x0));
		}
	}
	@keyframes fly-y {
		from {
			transform: translateY(var(--y0));
		}
	}
	@keyframes pop-in {
		from {
			opacity: 0;
			scale: 0.2;
		}
		to {
			opacity: 1;
			scale: 1;
		}
	}
	@keyframes land {
		0% {
			transform: scale(1);
		}
		45% {
			transform: scale(1.2);
		}
		100% {
			transform: scale(1);
		}
	}
	@keyframes ripple {
		0% {
			opacity: 0.95;
			transform: scale(0.8);
		}
		100% {
			opacity: 0;
			transform: scale(2.5);
		}
	}
	@keyframes badge-in {
		from {
			opacity: 0;
			transform: translate(-50%, -50%) scale(0.4);
		}
	}

	/* Reduced motion: no flight, no pops; everyone is simply shown in place. */
	@media (prefers-reduced-motion: reduce) {
		.scrim,
		.head,
		.quadrant,
		.quadrant.meet,
		.title.lit,
		.hub.lit::after,
		.hub.occupied .hub-name,
		.trav,
		.trav-y,
		.tok,
		.tname,
		.badge,
		.roster li {
			animation: none;
		}
		.title.lit {
			fill: color-mix(in srgb, var(--accent) 72%, #fff);
		}
		.ripple {
			display: none;
		}
	}
</style>
