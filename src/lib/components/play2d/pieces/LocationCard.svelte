<script lang="ts">
	import { powerIconUrl } from '$lib/play/regionRules';
	import type { SeatColor, NavigationDestination } from '$lib/play/types';
	import { LOCATION_ACCENT, type LocationConfig } from '$lib/play/locations';
	import type { GameLocationAsset, IconPoolEntry, RewardIconToken } from '$lib/types';
	import { storageUrl, type SeatMark } from '../helpers';
	import { tipAttr, type HubIcon } from '../board/locationIconTips';

	interface Props {
		config: LocationConfig;
		location?: GameLocationAsset | null;
		iconPool?: Map<string, IconPoolEntry>;
		occupants?: SeatColor[];
		seatMarks?: Partial<Record<SeatColor, SeatMark>>;
		selectable?: boolean;
		selected?: boolean;
		/** Emphasised (hovered / locked pick / spectator follow). */
		focused?: boolean;
		/** Render as the circular compass hub (the Arcane Abyss core). */
		hub?: boolean;
		onHover?: (destination: NavigationDestination | null) => void;
		mySeat?: SeatColor | null;
		onSelect?: (destination: NavigationDestination) => void;
	}

	let {
		config,
		location = null,
		iconPool = new Map(),
		occupants = [],
		seatMarks = {},
		selectable = false,
		selected = false,
		focused = false,
		hub = false,
		onHover,
		mySeat = null,
		onSelect
	}: Props = $props();

	const accent = $derived(LOCATION_ACCENT[config.name] ?? '#8d8aa1');
	const rewardRows = $derived(location?.reward_rows ?? []);
	// Always surface the unconditional "Gain" action row(s) at the top of the list
	// (stable sort keeps every other row's relative order).
	const orderedRows = $derived(
		[...rewardRows].sort((a, b) => (a.type === 'gain' ? 0 : 1) - (b.type === 'gain' ? 0 : 1))
	);

	// Touch: tap the card to toggle the hover preview (pointer: coarse devices).
	let tapFocused = $state(false);
	function handlePointerEnter() {
		if (selectable) onHover?.(config.name);
	}
	function handlePointerLeave() {
		if (selectable) onHover?.(null);
	}
	function handleClick() {
		if (!selectable) return;
		// On touch devices also toggle the preview so the info is reachable without hover.
		if (typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches) {
			tapFocused = !tapFocused;
			onHover?.(tapFocused ? config.name : null);
		}
		onSelect?.(config.name);
	}

	// Hover-box keys (locationIconTips.ts); rows are keyed by their index in reward_rows.
	const iconTip = (row: (typeof rewardRows)[number], side: 'gain' | 'cost', token: number, option: number) =>
		tipAttr({ place: config.name, kind: 'icon', row: rewardRows.indexOf(row), side, token, option });

	// The Arcane Abyss hub's own icons: draw a monster card, then spend the battle action on a
	// fight or on the Arcane Abyss Summon. Draw and fight are free-form drawings in
	// static/icons (like the Power icons); the Summon is the game's own action icon.
	const ABYSS_SUMMON_ICON_ID = '12ff8ffe-20cb-4a86-a493-5e4ff8b9dc3e';
	const hubIconUrl = (icon: HubIcon) =>
		icon === 'draw'
			? '/icons/draw-monster-card.svg'
			: icon === 'fight'
				? '/icons/fight-monster.svg'
				: storageUrl(iconPool.get(ABYSS_SUMMON_ICON_ID)?.file_path ?? null);
	const hubTip = (icon: HubIcon) => tipAttr({ place: config.name, kind: 'hubIcon', icon });

	function tokenIcons(token: RewardIconToken): { id: string; url: string | null }[] {
		const ids = typeof token === 'string' ? [token] : token.icon_ids;
		return ids.map((id) => ({ id, url: powerIconUrl(id) ?? storageUrl(iconPool.get(id)?.file_path ?? null) }));
	}
</script>

<button
	type="button"
	class="loc"
	data-testid="location-{config.name}"
	class:selectable
	class:selected
	class:focused
	class:tap-focused={tapFocused}
	class:hub
	class:abyss={config.combatOnly}
	data-tip={config.combatOnly ? tipAttr({ place: config.name, kind: 'hub' }) : undefined}
	style="--accent: {accent}"
	disabled={!selectable}
	onclick={handleClick}
	onpointerenter={handlePointerEnter}
	onpointerleave={handlePointerLeave}
	onfocus={() => selectable && onHover?.(config.name)}
	onblur={() => selectable && onHover?.(null)}
>
	<span class="name">{config.name}</span>

	{#if config.combatOnly}
		<!-- Monster cards are private to each player, so the Abyss core only shows what you can
		     do there: draw a monster card; then fight it OR take the Arcane Abyss Summon (one
		     battle action). The words are for screen readers; the icons are clicks on the card. -->
		<span class="sr-only">Draw a monster card, then fight it or take the Arcane Abyss Summon</span>
		<ul class="rows abyss-rows" aria-hidden="true">
			<li class="row">
				<span class="icons">
					{@render hubIco('draw')}
				</span>
			</li>
			<li class="row">
				<span class="icons">
					{@render hubIco('fight')}
					<span class="or">/</span>
					{@render hubIco('summon')}
				</span>
			</li>
		</ul>
	{:else if orderedRows.length > 0}
		<ul class="rows">
			{#each orderedRows as row, i (i)}
				<li class="row">
					{#if row.type === 'text'}
						<span class="row-text">{row.text}</span>
					{:else if row.type === 'gain'}
						<span class="icons">
							{#each row.gain_icon_ids as token, ti (ti)}
								{#each tokenIcons(token) as ic, k (ic.id + k)}
									{#if k > 0}<span class="or">/</span>{/if}
									<span class="ico" data-tip={iconTip(row, 'gain', ti, k)}>{#if ic.url}<img src={ic.url} alt="" loading="lazy" />{:else}<span class="ico-fb" aria-hidden="true">✦</span>{/if}</span>
								{/each}
							{/each}
						</span>
					{:else}
						<span class="icons">
							{#each row.cost_icon_ids as token, ti (ti)}
								{#each tokenIcons(token) as ic, k (ic.id + k)}
									{#if k > 0}<span class="or">/</span>{/if}
									<span class="ico" data-tip={iconTip(row, 'cost', ti, k)}>{#if ic.url}<img src={ic.url} alt="" loading="lazy" />{:else}<span class="ico-fb" aria-hidden="true">✦</span>{/if}</span>
								{/each}
							{/each}
						</span>
						<!-- Trades are repeatable: the loop above the arrow marks "as often as you can pay". -->
						<span class="arrow-wrap" data-tip={tipAttr({ place: config.name, kind: 'arrow', row: rewardRows.indexOf(row) })}>
							<span class="repeat" aria-label="Repeatable">↻</span>
							<span class="arrow">→</span>
						</span>
						<span class="icons">
							{#each row.gain_icon_ids as token, ti (ti)}
								{#each tokenIcons(token) as ic, k (ic.id + k)}
									{#if k > 0}<span class="or">/</span>{/if}
									<span class="ico" data-tip={iconTip(row, 'gain', ti, k)}>{#if ic.url}<img src={ic.url} alt="" loading="lazy" />{:else}<span class="ico-fb" aria-hidden="true">✦</span>{/if}</span>
								{/each}
							{/each}
						</span>
					{/if}
				</li>
			{/each}
		</ul>
	{:else}
		<span class="empty">Choose this realm to act here.</span>
	{/if}

	{#if occupants.length}
		<span class="tokens">
			{#each occupants as seat (seat)}
				{@const mark = seatMarks[seat]}
				<span
					class="tok"
					class:mine={seat === mySeat}
					style="--ring: {mark?.ring ?? '#8d8aa1'}"
					title={mark?.name ?? 'Player'}
				>
					{#if mark?.icon}<img src={mark.icon} alt="" loading="lazy" />{:else}{(mark?.name ?? '?').slice(0, 1)}{/if}
				</span>
			{/each}
		</span>
	{/if}
</button>

{#snippet hubIco(icon: HubIcon)}
	{@const url = hubIconUrl(icon)}
	<span class="ico" data-tip={hubTip(icon)} data-hub-icon={icon}>
		{#if url}<img src={url} alt="" loading="lazy" />{:else}<span class="ico-fb">✦</span>{/if}
	</span>
{/snippet}

<style>
	/* A location node: name + reward rows. Used both as a compass arm (cardinal) and,
	   with .hub, as the round centre (the Arcane Abyss core). */
	.loc {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.5rem;
		padding: 0.5rem 0.6rem;
		border: none;
		background: none;
		color: inherit;
		font: inherit;
		cursor: default;
		text-align: center;
		transition: background 140ms ease, transform 140ms ease;
	}
	.loc.selectable {
		cursor: pointer;
	}
	/* No rectangle around cardinal cards — the quadrant wedge does the highlighting.
	   Hover/focus just lifts the name; the locked pick tints it. */
	@media (hover: hover) and (pointer: fine) {
		.loc.selectable:hover .name {
			text-shadow:
				0 1px 8px rgba(0, 0, 0, 0.85),
				0 0 16px color-mix(in srgb, var(--accent) 65%, transparent);
		}
	}
	.loc.focused .name,
	.loc.tap-focused .name {
		text-shadow:
			0 1px 8px rgba(0, 0, 0, 0.85),
			0 0 16px color-mix(in srgb, var(--accent) 65%, transparent);
	}
	.loc.selected .name {
		color: color-mix(in srgb, var(--accent) 75%, #fff);
	}
	.loc:focus-visible {
		outline: 2px solid #fff;
		outline-offset: 2px;
	}

	.name {
		font-family: var(--font-display);
		/* Cardinal titles read at the same weight as the Arcane Abyss hub title. */
		font-size: clamp(1.19rem, 1.88vw, 1.69rem);
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: #fff;
		line-height: 1.1;
		text-shadow: 0 1px 8px rgba(0, 0, 0, 0.85);
	}
	.rows {
		list-style: none;
		margin: 0.19rem 0 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0;
		width: 100%;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 9px;
		padding: 6px 11px;
	}
	/* A thin divider between rows instead of a filled background per row. */
	.row + .row {
		border-top: 1px solid rgba(255, 255, 255, 0.14);
	}
	.icons {
		display: inline-flex;
		align-items: center;
		gap: 8px;
	}
	.ico {
		width: 34px;
		height: 34px;
		display: grid;
		place-items: center;
	}
	.ico img {
		width: 100%;
		height: 100%;
		object-fit: contain;
	}
	/* Placeholder sigil for tokens with no art — a designed tile, not a hole. */
	.ico-fb {
		width: 100%;
		height: 100%;
		display: grid;
		place-items: center;
		border-radius: 22%;
		background: rgba(255, 255, 255, 0.05);
		box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.2);
		font-size: 0.9rem;
		color: color-mix(in srgb, var(--accent) 45%, #fff 35%);
	}
	.or {
		margin: 0 -5px;
		font-size: 0.98rem;
		font-weight: 700;
		color: var(--color-whisper, #8d8aa1);
	}
	.arrow-wrap {
		display: inline-flex;
		flex-direction: column;
		align-items: center;
		margin: 0 -9px;
		line-height: 1;
	}
	.repeat {
		color: var(--brand-amber, #ffba3d);
		font-size: 0.82rem;
		line-height: 1;
		opacity: 0.9;
	}
	.arrow {
		color: var(--brand-amber, #ffba3d);
		font-size: 1.38rem;
		line-height: 1;
	}
	.row-text {
		font-size: 1.13rem;
		color: var(--color-fog, #8d8aa1);
		line-height: 1.2;
	}

	/* Abyss core: what a player can do there, as icons (the words are visually hidden). */
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		padding: 0;
		overflow: hidden;
		clip: rect(0 0 0 0);
		white-space: nowrap;
		border: 0;
	}
	.abyss-rows {
		width: auto;
		margin: 0;
	}
	.abyss-rows .row {
		padding: 4px 8px;
	}
	/* Draw and fight are square drawings; the Abyss Summon is a landscape hexagon plate, so
	   its box is wider than tall. (.loc.abyss outweighs the carousel's 32px card icons in
	   SpiritWorldBoard.) */
	.loc.abyss .abyss-rows .ico {
		width: 44px;
		height: 44px;
	}
	.loc.abyss .abyss-rows .ico[data-hub-icon='summon'] {
		width: 58px;
		height: 40px;
	}
	.loc.abyss .abyss-rows .ico img {
		width: 100%;
		height: 100%;
	}
	/* In the round hub the icons scale with the hub (container units), so the core stays a
	   circle from 1280x720 up. */
	.loc.hub.abyss {
		container-type: inline-size;
		gap: 0.15rem;
		padding: 0.35rem 0.5rem;
	}
	.loc.hub .abyss-rows .row {
		padding: 1px 4px;
	}
	.loc.hub .abyss-rows .icons {
		gap: 4px;
	}
	.loc.hub .abyss-rows .or {
		margin: 0 -1px;
	}
	/* Name and icons are sized from the hub's own width, so a bigger core has bigger contents. */
	.loc.hub.abyss .name {
		/* One word per line, so the two-line title fits the round core at every size. */
		width: min-content;
		font-size: clamp(0.8rem, 16.5cqw, 2.8rem);
		line-height: 1.02;
	}
	.loc.hub.abyss .abyss-rows {
		margin-top: 1.5cqw;
	}
	.loc.hub.abyss .abyss-rows .ico {
		width: clamp(20px, 21cqw, 64px);
		height: clamp(20px, 21cqw, 64px);
	}
	.loc.hub.abyss .abyss-rows .ico[data-hub-icon='summon'] {
		width: clamp(26px, 28cqw, 84px);
		height: clamp(18px, 19cqw, 57px);
	}
	.empty {
		font-size: 1rem;
		color: var(--color-whisper, #6a6680);
		line-height: 1.2;
	}

	.tokens {
		display: flex;
		align-items: center;
		gap: 7px;
		justify-content: center;
		flex-wrap: wrap;
		margin-top: 2px;
	}
	/* A player here: their portrait in a ring of their status colour (yours is larger). */
	.tok {
		width: 22px;
		height: 22px;
		border-radius: 50%;
		overflow: hidden;
		display: grid;
		place-items: center;
		background: var(--color-crypt, #1a1029);
		color: #fff;
		font-family: var(--font-display);
		font-size: 0.7rem;
		line-height: 1;
		box-shadow:
			0 0 0 2px var(--ring),
			0 0 0 3px rgba(0, 0, 0, 0.6);
	}
	.tok img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.tok.mine {
		width: 27px;
		height: 27px;
	}
	.loc.hub .tokens {
		gap: 6px;
		margin-top: 1px;
	}
	.loc.hub .tok {
		width: clamp(14px, 13cqw, 24px);
		height: clamp(14px, 13cqw, 24px);
	}
	.loc.hub .tok.mine {
		width: clamp(17px, 16cqw, 29px);
		height: clamp(17px, 16cqw, 29px);
	}

	/* ── Hub: the circular Arcane Abyss core at the centre of the compass ─────── */
	.loc.hub {
		aspect-ratio: 1;
		width: 100%;
		justify-content: center;
		gap: 0.3rem;
		padding: 1rem;
		border-radius: 50%;
		background: radial-gradient(circle at 50% 38%, rgba(60, 8, 36, 0.65) 0%, #0a0714 72%);
		box-shadow:
			0 0 0 2px color-mix(in srgb, var(--accent) 55%, transparent),
			0 0 0 6px rgba(10, 7, 20, 0.9),
			0 0 0 7px color-mix(in srgb, var(--accent) 30%, transparent),
			0 0 34px color-mix(in srgb, var(--accent) 28%, transparent),
			inset 0 0 40px rgba(0, 0, 0, 0.6);
	}
	@media (hover: hover) and (pointer: fine) {
		.loc.hub.selectable:hover {
			background: radial-gradient(circle at 50% 38%, rgba(80, 10, 48, 0.7) 0%, #0a0714 72%);
			transform: scale(1.03);
		}
	}
	.loc.hub.focused,
	.loc.hub.tap-focused {
		background: radial-gradient(circle at 50% 38%, rgba(80, 10, 48, 0.7) 0%, #0a0714 72%);
		transform: scale(1.03);
	}
	.loc.hub.selected {
		box-shadow:
			0 0 0 3px var(--accent),
			0 0 0 7px rgba(10, 7, 20, 0.9),
			0 0 46px color-mix(in srgb, var(--accent) 50%, transparent),
			inset 0 0 40px rgba(0, 0, 0, 0.6);
	}
	/* ── Touch / tap-target hardening ──────────────────────────────────────── */
	.loc.selectable {
		touch-action: manipulation;
		-webkit-tap-highlight-color: transparent;
		user-select: none;
	}

	/* Icon hit areas: native size is 34px — boost to ≥44px on touch so fingers land. */
	@media (pointer: coarse) {
		.ico {
			width: 44px;
			height: 44px;
		}
		.ico img {
			width: 34px;
			height: 34px;
		}
		/* Give the card itself a comfortable minimum tap height. */
		.loc.selectable {
			min-height: 44px;
		}
	}
</style>
