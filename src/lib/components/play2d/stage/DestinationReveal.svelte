<script lang="ts">
	import { onMount } from 'svelte';
	import type { getAssetState } from '$lib/stores/assetStore.svelte';
	import type { SpectatorProjection, SeatColor, NavigationDestination } from '$lib/play/types';
	import { LOCATION_ACCENT, locationLabel } from '$lib/play/locations';
	import { playerRing, storageUrl } from '../helpers';
	import Astrolabe from '../board/Astrolabe.svelte';
	import { REALMS, dialDiameter } from '../board/astrolabe';
	import { COMPACT_S, layoutSector, startPoints } from './destinationRevealLayout';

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

	// ── Timing (ms from mount). Four players have all landed by ~1.2 s. ──
	const T_APPEAR = 60; // first portrait appears at the centre
	const T_APPEAR_STEP = 40;
	const T_DEPART = 300; // first traveller sets off
	const T_DEPART_STEP = 80;
	const T_TRAVEL = 560;
	const T_MEET_AFTER = 100; // meeting badge after the last arrival in that place
	const T_BADGE = 320; // the meeting badge landing

	// Keep the reveal over the selection dial, even if the confirmation or location
	// stage has replaced it. At phone sizes the reveal uses the whole screen so
	// there is space to read the players' names alongside the dial.
	let vw = $state(0);
	let vh = $state(0);
	let cell = $state<{ x: number; y: number; w: number; h: number } | null>(null);
	function measure() {
		vw = window.innerWidth;
		vh = window.innerHeight;
		const el = document.querySelector('[data-testid="main-stage"] .view-body');
		if (!el) {
			cell = null;
			return;
		}
		const box = el.getBoundingClientRect();
		const top = parseFloat(getComputedStyle(el).paddingTop) || 0;
		cell = { x: box.left, y: box.top + top, w: box.width, h: box.height - top };
	}
	const geom = $derived.by(() => {
		if (!vw || !vh) return null;
		if (cell) {
			const diameter = dialDiameter(cell.w, cell.h);
			if (diameter >= COMPACT_S) {
				const cy = cell.y + cell.h / 2;
				return { S: diameter, cx: cell.x + cell.w / 2, cy, roster: null };
			}
		}
		// If the board is narrow but the window isn't, an unobstructed dial fits.
		const size = Math.min(vw - 24, vh - 84, 780);
		if (size >= COMPACT_S) return { S: size, cx: vw / 2, cy: vh / 2 + 18, roster: null };
		const rosterH = travelers.length * 28 + 10;
		if (vw > vh) {
			const rw = Math.min(272, Math.max(208, vw * 0.34));
			const S = Math.min(vw - 42 - rw, vh - 16, COMPACT_S - 1);
			const left = (vw - S - 18 - rw) / 2;
			return {
				S,
				cx: left + S / 2,
				cy: vh / 2,
				roster: { x: left + S + 18, y: (vh - rosterH) / 2 + 16, w: rw }
			};
		}
		const S = Math.min(vw - 16, vh - 82 - rosterH, COMPACT_S - 1);
		const top = (vh - S - rosterH - 14) / 2 + 20;
		const rw = Math.min(vw - 24, 340);
		return {
			S,
			cx: vw / 2,
			cy: top + S / 2,
			roster: { x: (vw - rw) / 2, y: top + S + 14, w: rw }
		};
	});
	const compact = $derived(!!geom?.roster);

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
		for (const { name: dest } of REALMS) {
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
		const clusters = new Map<NavigationDestination, ReturnType<typeof layoutSector>>();
		for (const { name, side } of REALMS) {
			const n = travelers.filter((t) => t.dest === name).length;
			if (n) clusters.set(name, layoutSector(side, n, geom.S));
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
		const starts = startPoints(travelers.length, geom.S);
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
			const realm = REALMS.find((r) => r.name === dest)!;
			return {
				dest,
				cluster,
				count: here.length,
				accent: LOCATION_ACCENT[dest] ?? '#8d8aa1',
				wedge: realm.angle - 45,
				firstArrive: Math.min(...here.map((t) => t.arrive)),
				meetAt: Math.max(...here.map((t) => t.arrive)) + T_MEET_AFTER
			};
		});
	});
	// Roster order: grouped by place (compass order), so meetings read as blocks.
	const DEST_ORDER = REALMS.map((r) => r.name);
	const rosterRows = $derived(
		[...tokens].sort((a, b) => DEST_ORDER.indexOf(a.dest) - DEST_ORDER.indexOf(b.dest))
	);
	const placeOf = (dest: NavigationDestination) => places.find((p) => p.dest === dest) ?? null;

	// Close by itself once everybody has landed and there has been a moment to read it: the
	// wait follows the show, however many players there are. A tap closes it at once.
	const storyEndMs = $derived(Math.max(0, ...tokens.map((t) => t.arrive)) + T_MEET_AFTER + T_BADGE);
	$effect(() => {
		if (!autoCloseMs) return;
		const timer = setTimeout(onClose, (reduced ? 0 : storyEndMs) + autoCloseMs);
		return () => clearTimeout(timer);
	});

	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape') onClose();
	}
	const ms = (v: number) => `${Math.round(v)}ms`;
	const px = (v: number) => `${v.toFixed(1)}px`;
</script>

<svelte:window onkeydown={onKey} />

<div
	class="scrim"
	role="dialog"
	aria-label="Destinations revealed"
	data-testid="destination-reveal"
>
	<button type="button" class="backdrop" aria-label="Dismiss" onclick={() => onClose()}></button>
	{#if geom}
		{@const S = geom.S}
		<!-- Title above the ring; beside-the-ring rosters (landscape phones) carry it instead,
		     so it never covers the region names on a short screen. -->
		{@const sideRoster = geom.roster && geom.roster.x > geom.cx}
		{@const headPos =
			sideRoster && geom.roster
				? { x: geom.roster.x + geom.roster.w / 2, y: Math.max(4, geom.roster.y - 40) }
				: { x: geom.cx, y: Math.max(4, geom.cy - S / 2 - 46) }}
		<header
			class="head"
			style="left: {px(headPos.x)}; top: {px(headPos.y)}; --fs: {px(
				Math.max(11, Math.min(15, S * 0.024))
			)}"
		>
			<span class="game-eyebrow amber eyebrow">Destinations revealed</span>
		</header>

		<div
			class="panel"
			data-testid="destination-reveal-panel"
			style="left: {px(geom.cx - S / 2)}; top: {px(geom.cy - S / 2)}; width: {px(S)}; height: {px(
				S
			)};"
		>
			<div class="compass" data-testid="destination-reveal-grid">
				<Astrolabe />
				{#each places as p (p.dest)}
					<div
						class="quadrant"
						class:meet={p.count > 1}
						style="--wedge: {p.wedge}deg; --accent: {p.accent}; --t: {ms(
							p.firstArrive - 80
						)}; --tm: {ms(p.meetAt)}"
						aria-hidden="true"
					></div>
				{/each}

				<!-- Landing ripples + meeting badges, centred on the compass. -->
				<div class="layer" aria-hidden="true">
					{#each tokens as t (t.seat)}
						<span
							class="ripple"
							style="--x: {px(t.x1)}; --y: {px(t.y1)}; --d: {px(t.d)}; --accent: {LOCATION_ACCENT[
								t.dest
							]}; --t: {ms(t.arrive - 40)}"
						></span>
					{/each}
				</div>

				<div class="layer tokens">
					{#each tokens as t (t.seat)}
						<div
							class="trav"
							aria-label="{t.name} → {locationLabel(t.dest)}"
							role="img"
							class:mine={t.seat === mySeat}
							style="--x0: {px(t.x0)}; --x1: {px(t.x1)}; --dep: {ms(t.depart)}; --dur: {ms(
								T_TRAVEL
							)}"
						>
							<div class="trav-y" style="--y0: {px(t.y0)}; --y1: {px(t.y1)}">
								<div
									class="tok"
									data-testid="reveal-token-{t.seat}"
									data-destination={t.dest}
									title="{t.name} → {locationLabel(t.dest)}"
									style="--d: {px(t.d)}; --seat: {t.accent}; --app: {ms(t.appear)}; --arr: {ms(
										t.arrive
									)}"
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
										style="--w: {px(t.cw - 4)}; --fs: {px(t.label)}; --seat: {t.accent}; --top: {px(
											t.d / 2 + 3
										)}; --arr: {ms(t.arrive + 60)}"
										>{#if t.seat === mySeat}<b>You</b>{:else}{t.name}{/if}</span
									>{/if}
							</div>
						</div>
					{/each}
				</div>

				<div class="layer" aria-hidden="true">
					{#each places as p (p.dest)}
						{#if p.count > 1 && !compact}
							<span
								class="badge"
								style="--x: {px(p.cluster.badge.x)}; --y: {px(
									p.cluster.badge.y
								)}; --accent: {p.accent}; --fs: {px(
									Math.max(10, p.cluster.metrics.label)
								)}; --t: {ms(p.meetAt)}"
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
						<span class="r-dest"
							>{#if (p?.count ?? 0) > 1}<span class="swords">⚔</span>{/if}{locationLabel(
								t.dest
							)}</span
						>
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
		background: radial-gradient(ellipse at center, rgba(5, 3, 16, 0.91), rgba(5, 3, 16, 0.95));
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
		font-size: var(--fs);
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
		width: 100%;
		height: 100%;
	}
	.quadrant {
		position: absolute;
		inset: 0;
		border-radius: 50%;
		opacity: 0.64;
		background: conic-gradient(
			from var(--wedge) at 50% 50%,
			color-mix(in srgb, var(--accent) 30%, transparent) 0deg,
			color-mix(in srgb, var(--accent) 30%, transparent) 90deg,
			transparent 90deg,
			transparent 360deg
		);
		-webkit-mask: radial-gradient(
			closest-side,
			transparent 26%,
			#000 34%,
			#000 88%,
			transparent 100%
		);
		mask: radial-gradient(closest-side, transparent 26%, #000 34%, #000 88%, transparent 100%);
		animation: fade-in 360ms ease-out var(--t) both;
	}
	.quadrant.meet {
		animation:
			fade-in 360ms ease-out var(--t) both,
			wedge-pulse 480ms ease-out var(--tm) 1;
	}
	/* ── Travellers ──────────────────────────────────────────────────────────── */
	.layer {
		position: absolute;
		left: 50%;
		top: 50%;
		z-index: 2;
		width: 0;
		height: 0;
	}
	/* Curved flight: X and Y animate on nested boxes with different easings, so the path
	   bends (leave the centre first, then swing across). Base styles are the landed spot,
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
	@keyframes wedge-pulse {
		0%,
		100% {
			opacity: 0.64;
		}
		35% {
			opacity: 1;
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
			transform: scale(0.2);
		}
		to {
			opacity: 1;
			transform: scale(1);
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
		.trav,
		.trav-y,
		.tok,
		.tname,
		.badge,
		.roster li {
			animation: none;
		}
		.ripple {
			display: none;
		}
	}
</style>
