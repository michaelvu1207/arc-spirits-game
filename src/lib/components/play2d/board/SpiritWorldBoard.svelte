<script lang="ts">
	import type { SpectatorProjection, SeatColor, NavigationDestination } from '$lib/play/types';
	import { LOCATION_ACCENT, locationLabel } from '$lib/play/locations';
	import type { GameLocationAsset, IconPoolEntry } from '$lib/types';
	import { locationDisplayRows, playerRing, storageUrl } from '../helpers';
	import Astrolabe from './Astrolabe.svelte';
	import { MAX_DIAL_DIAMETER, REALMS } from './astrolabe';
	import RealmActions from './RealmActions.svelte';
	import LocationIconTip from './LocationIconTip.svelte';
	import { parseTipAttr, resolveTip, rowSummary } from './locationIconTips';

	interface Props {
		room: SpectatorProjection;
		mySeat?: SeatColor | null;
		selectable?: boolean;
		selectedDestination?: NavigationDestination | null;
		focusedDestination?: NavigationDestination | null;
		onHover?: (destination: NavigationDestination | null) => void;
		onSelect?: (destination: NavigationDestination) => void;
		gameLocations?: Map<string, GameLocationAsset>;
		iconPool?: Map<string, IconPoolEntry>;
		guardianAssets?: Map<string, { icon_image_path?: string | null }>;
	}

	let {
		room,
		mySeat = null,
		selectable = false,
		selectedDestination = null,
		focusedDestination = null,
		onHover,
		onSelect,
		gameLocations = new Map(),
		iconPool = new Map(),
		guardianAssets = new Map()
	}: Props = $props();

	const prefix = $props.id();
	let width = $state(0);
	let height = $state(0);
	// A very short split window can't fit readable curved words. It still
	// has all four choices and their icons, never a horizontally hidden slide.
	const flat = $derived(width > 0 && height > 0 && Math.min(width, height) < 208);
	const active = $derived(focusedDestination ?? selectedDestination);

	const realms = $derived(
		REALMS.map((realm) => {
			const { name, side } = realm;
			const rows = locationDisplayRows(name, gameLocations.get(name)?.reward_rows);
			const description =
				name === 'Arcane Abyss'
					? 'Draw a monster card. Use your battle action to fight or summon.'
					: rows.map((row) => rowSummary(row, iconPool)).join(' ');
			const players = (room.locationOccupancy[name] ?? []).map((seat) => {
				const guardian =
					room.players[seat]?.selectedGuardian ?? room.seats[seat]?.selectedGuardian ?? '';
				return {
					src: storageUrl(guardianAssets.get(guardian)?.icon_image_path ?? null),
					text: room.seats[seat]?.displayName ?? seat,
					ring: playerRing(room, seat),
					mine: seat === mySeat
				};
			});
			return {
				...realm,
				id: prefix + side,
				label: locationLabel(name),
				rows,
				description,
				players
			};
		})
	);

	function navigate(event: KeyboardEvent) {
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		const next = realms.find((r) => r.key === event.key);
		if (!next) return;
		event.preventDefault();
		document.getElementById(next.id)?.focus({ preventScroll: true });
	}

	let tipKey = $state<string | null>(null);
	function showTip(event: PointerEvent) {
		tipKey =
			(event.pointerType === 'mouse' || event.pointerType === 'pen') &&
			event.target instanceof Element
				? (event.target.closest('[data-tip]')?.getAttribute('data-tip') ?? null)
				: null;
	}
	const tip = $derived.by(() => {
		const key = parseTipAttr(tipKey);
		return key ? resolveTip(key, realms.find((r) => r.name === key.place)?.rows ?? [], iconPool) : null;
	});

	function hover(name: NavigationDestination | null) {
		if (selectable) onHover?.(name);
	}
</script>

{#snippet choices()}
	{#each realms as realm (realm.name)}
		<button
			class={realm.side}
			class:active={active === realm.name}
			class:sector={!flat}
			class:key={flat}
			id={realm.id}
			type="button"
			data-no-press
			aria-label={realm.label}
			aria-describedby={realm.id + '-summary'}
			data-testid="location-{realm.name}"
			disabled={!selectable}
			onclick={() => selectable && onSelect?.(realm.name)}
			onkeydown={navigate}
			onpointerenter={(e) => e.pointerType !== 'touch' && hover(realm.name)}
			onpointerleave={() => hover(null)}
			onfocus={() => hover(realm.name)}
			onblur={() => hover(null)}
		>
			{#if flat}<span class="name">{realm.label}</span>{/if}
			<span class="face">
				<RealmActions {realm} rows={realm.rows} {iconPool} {flat} players={realm.players} />
			</span>
			<span id="{realm.id}-summary" hidden>
				{realm.description}
				{#if realm.players.length}Players here: {realm.players.map((p) => p.text).join(', ')}.{/if}
			</span>
		</button>
	{/each}
{/snippet}

<div
	class="board"
	bind:clientWidth={width}
	bind:clientHeight={height}
	role="group"
	aria-label="Choose a destination"
	data-testid="realm-navigator"
	onpointermove={showTip}
	onpointerdown={() => (tipKey = null)}
	onpointerleave={() => (tipKey = null)}
	onpointercancel={() => (tipKey = null)}
>
	{#if flat}
		<div class="keys" class:list={width < 284 && height >= 176}>
			{@render choices()}
		</div>
	{:else}
		<div class="wheel" style:--diameter-limit="{MAX_DIAL_DIAMETER}px" data-testid="realm-compass">
			<Astrolabe {active}>{@render choices()}</Astrolabe>
		</div>
	{/if}
</div>
<LocationIconTip
	{tip}
	accent={tip ? LOCATION_ACCENT[tip.place as NavigationDestination] : undefined}
/>

<style>
	.board {
		position: relative;
		display: grid;
		place-items: center;
		width: 100%;
		height: 100%;
		min-height: 0;
		flex: 1 1 auto;
		color: #fff3dc;
	}
	.wheel {
		/* Fit in the same layout pass as the HUD. Waiting for a ResizeObserver
		   to rewrite the width can leave the bottom marks offscreen for a frame. */
		position: absolute;
		inset: 0;
		margin: auto;
		max-width: min(100%, var(--diameter-limit));
		max-height: min(100%, var(--diameter-limit));
		aspect-ratio: 1;
	}
	button {
		background: none;
		padding: 0;
		border: 0;
		border-radius: 0;
		color: inherit;
	}
	button:enabled {
		cursor: pointer;
	}
	/* Four clipped native buttons. The rectangular focus centre of each
	   one lands inside its own wedge. Its child face spans the entire dial:
	   every icon, arrow, and engraved name belongs to the same hit area. */
	.sector {
		position: absolute;
		outline: 0;
	}
	.sector .face {
		position: absolute;
		inset: 0;
	}
	.sector.north {
		inset: 0 0 50%;
		clip-path: polygon(0 0, 100% 0, 50% 100%);
	}
	.sector.north .face {
		bottom: -100%;
	}
	.sector.east {
		inset: 0 0 0 50%;
		clip-path: polygon(100% 0, 100% 100%, 0 50%);
	}
	.sector.east .face {
		left: -100%;
	}
	.sector.south {
		inset: 50% 0 0;
		clip-path: polygon(0 100%, 100% 100%, 50% 0);
	}
	.sector.south .face {
		top: -100%;
	}
	.sector.west {
		inset: 0 50% 0 0;
		clip-path: polygon(0 0, 0 100%, 100% 50%);
	}
	.sector.west .face {
		right: -100%;
	}
	.sector .face::before {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: 50%;
		background: radial-gradient(closest-side, transparent 18%, #ffe0a112 75%, #ffd88626 99%);
		box-shadow: inset 0 0 0 4px #ffd686;
		opacity: 0;
		transition: opacity var(--m-quick) var(--ease-out);
	}
	.sector.active .face::before,
	.sector:focus-visible .face::before {
		opacity: 1;
	}
	.sector:focus-visible .face::before {
		box-shadow:
			inset 0 0 0 5px white,
			inset 0 0 0 8px #25182b;
	}
	.sector:active:enabled .face {
		transform: scale(0.985);
	}
	.keys {
		display: grid;
		grid-template-columns: 1fr 1fr;
		grid-auto-rows: 1fr;
		width: min(100%, 560px);
		height: min(100%, 168px);
		container-type: inline-size;
	}
	.keys.list {
		grid-template-columns: 1fr;
		height: min(100%, 260px);
	}
	.key {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		min-width: 0;
		gap: 4px;
		--cell: 50cqw;
		--icon-size: min(26px, calc(var(--cell) * 0.118));
	}
	.key .face {
		display: flex;
	}
	.list .key {
		--cell: 100cqw;
	}
	.key + .key {
		border-left: 1px solid #f5e4bc40;
	}
	.list .key + .key,
	.keys:not(.list) .key:nth-child(odd) {
		border-left: none;
		border-top: 1px solid #f5e4bc40;
	}
	.name {
		font: normal min(1rem, calc(var(--cell) * 0.1))/1.1 var(--font-display);
		letter-spacing: 0.045em;
		text-transform: uppercase;
	}
	.key.active .name {
		color: #ffcf77;
	}
	.key:focus-visible {
		outline: 2px solid #ffda87;
		outline-offset: -2px;
	}
	@media (prefers-reduced-motion: reduce) {
		.sector .face::before {
			transition: none;
		}
	}
</style>
