<script lang="ts">
	import { tick } from 'svelte';
	import { getGuardianAsset } from '$lib/stores/assetStore.svelte';
	import { playMenuSfx } from '$lib/stores/menuAudio.svelte';
	import { guardianAbilityText, guardianStart } from '$lib/play/guardians';
	import InitiativeBolt from '../pieces/InitiativeBolt.svelte';
	import { statusBolt } from '$lib/play/initiativeDieFace';
	import { GUARDIAN_IDENTITY, GUARDIAN_START_RUNE } from '$lib/play/guardianArt';

	interface Props {
		open: boolean;
		title?: string;
		subtitle?: string;
		/** Guardian names to choose from (room.guardianPool). */
		guardians: string[];
		/** Guardian name → the name of the player who has it, for OTHER seats. */
		takenBy?: Map<string, string>;
		/** Currently selected guardian for this seat. */
		current?: string | null;
		/** Accent colour of the picker. */
		accent?: string;
		onPick: (name: string) => void;
		onClose: () => void;
	}

	let {
		open,
		title = 'Choose your Guardian',
		subtitle = '',
		guardians,
		takenBy = new Map<string, string>(),
		current = null,
		accent = '#ff2bc7',
		onPick,
		onClose
	}: Props = $props();

	// Staged selection: tapping a tile previews it in the detail pane; only
	// Confirm commits (mobile-game character select, not click-to-commit).
	let selected = $state<string | null>(null);
	$effect(() => {
		// A room poll rebuilds the taken-by map. Keep a valid preview instead
		// of snapping back to the first Guardian every time somebody joins.
		if (!open) selected = null;
		else if (!selected || !guardians.includes(selected) || takenBy.has(selected)) {
			selected =
				current && !takenBy.has(current)
					? current
					: (guardians.find((g) => !takenBy.has(g)) ?? null);
		}
	});

	const detail = $derived(selected ? getGuardianAsset(selected) : null);
	const selectedTaken = $derived(!!selected && takenBy.has(selected));

	function art(name: string): string | null {
		const g = getGuardianAsset(name);
		// Use the character icon (fall back to chibi/mat only if it's missing).
		return g?.iconUrl ?? g?.chibiUrl ?? g?.matUrl ?? null;
	}
	function detailArt(name: string): string | null {
		const g = getGuardianAsset(name);
		return g?.chibiUrl ?? g?.iconUrl ?? g?.matUrl ?? null;
	}
	/** The guardian's own colour (its screens), else its origin's, else the seat accent. */
	function originColor(name: string): string {
		return GUARDIAN_IDENTITY[name]?.color ?? getGuardianAsset(name)?.origin?.color ?? accent;
	}
	function portrait(name: string): string | null {
		return getGuardianAsset(name)?.matUrl ?? null;
	}
	const ability = $derived(guardianAbilityText(selected));
	const start = $derived(guardianStart(selected));
	/** The starting rune: the rune of the guardian's type, or one of the player's choice. */
	const startRune = $derived.by(() => {
		const rune = selected ? GUARDIAN_START_RUNE[selected] : null;
		return rune === 'None' ? 'None' : rune ? `${rune} Rune` : 'Rune of your choice';
	});

	function openPicker(node: HTMLDialogElement) {
		node.showModal();
		void tick().then(() => {
			if (node.open) node.querySelector<HTMLButtonElement>('.tile.selected')?.focus();
		});
		return { destroy: () => node.close() };
	}

	function moveFocus(event: KeyboardEvent) {
		const current = event.target as HTMLButtonElement;
		if (!current.matches('.tile') || event.altKey || event.ctrlKey || event.metaKey) return;
		const list = event.currentTarget as HTMLElement;
		const tiles = Array.from(list.querySelectorAll<HTMLButtonElement>('.tile'));
		const columns = getComputedStyle(list).gridTemplateColumns.split(' ').length;
		const steps: Record<string, number> = {
			ArrowLeft: -1,
			ArrowRight: 1,
			ArrowUp: -columns,
			ArrowDown: columns
		};
		const step = steps[event.key];
		if (step == null) return;
		event.preventDefault();
		for (let i = tiles.indexOf(current) + step; tiles[i]; i += step) {
			if (tiles[i].disabled) continue;
			tiles[i].focus();
			choose(tiles[i].value);
			break;
		}
	}

	function choose(name: string) {
		if (takenBy.has(name)) return;
		playMenuSfx('ui-click');
		selected = name;
	}
	function confirm() {
		if (!selected || selectedTaken) return;
		playMenuSfx('game-start', { volume: 0.7 });
		onPick(selected);
	}
	function close() {
		playMenuSfx('ui-back');
		onClose();
	}
</script>

{#if open}
	<dialog
		use:openPicker
		oncancel={close}
		class="select"
		style="--accent: {selected ? originColor(selected) : accent}"
		aria-label={title}
		data-testid="guardian-picker"
	>
		<!-- The chosen guardian's artwork fills the screen behind everything. -->
		{#if selected && portrait(selected)}
			{#key selected}
				<img class="backdrop" src={portrait(selected)} alt="" aria-hidden="true" />
			{/key}
		{/if}
		<div class="veil" aria-hidden="true"></div>

		<header class="shead">
			<div class="shead-text">
				<div class="game-eyebrow small amber seyebrow">Game lobby</div>
				<h2>{title}</h2>
				{#if subtitle}<p>{subtitle}</p>{/if}
			</div>
			<button
				class="game-close"
				type="button"
				onpointerenter={() => playMenuSfx('ui-hover', { volume: 0.4 })}
				onclick={close}
				aria-label="Close">✕</button
			>
		</header>

		<div class="body" data-scrolls>
			<!-- The roster: one round icon for each guardian. -->
			<div class="roster" role="listbox" tabindex="-1" aria-label="Guardians" onkeydown={moveFocus}>
				{#each guardians as name (name)}
					{@const src = art(name)}
					{@const takenSeat = takenBy.get(name)}
					{@const isTaken = !!takenSeat}
					{@const isSelected = name === selected}
					<button
						type="button"
						role="option"
						value={name}
						aria-selected={isSelected}
						tabindex={isSelected ? 0 : -1}
						class="tile"
						class:taken={isTaken}
						class:selected={isSelected}
						style="--oc: {originColor(name)}"
						data-testid="guardian-tile"
						disabled={isTaken}
						onpointerenter={() => !isTaken && playMenuSfx('ui-hover', { volume: 0.38 })}
						onclick={() => choose(name)}
					>
						<span class="face">
							{#if src}
								<img {src} alt="" loading="lazy" />
							{:else}
								<span class="sigil-ch" aria-hidden="true">{name.slice(0, 1)}</span>
							{/if}
						</span>
						<span class="tname">{name}</span>
						{#if isTaken}
							<span class="taken-chip">{takenSeat}</span>
						{:else if name === current}
							<span class="tick" title="Your current guardian">✓</span>
						{/if}
					</button>
				{/each}
			</div>

			{#if selected}
				{@const dsrc = detailArt(selected)}
				<!-- The guardian itself. -->
				<div class="hero" aria-live="polite">
					{#key selected}
						<div class="hero-art">
							<span class="hero-glow" aria-hidden="true"></span>
							{#if dsrc}
								<img src={dsrc} alt={selected} />
							{:else}
								<span class="sigil-ch big" aria-hidden="true">{selected.slice(0, 1)}</span>
							{/if}
						</div>
					{/key}
					<h3 class="dname">{selected}</h3>
					<span class="dtitle"
						>{GUARDIAN_IDENTITY[selected]?.title ?? detail?.origin?.name ?? 'Guardian'}</span
					>
					{#if selected === current}<span class="dstate">Bound to your seat</span>{/if}
					{#if selectedTaken}<span class="dstate taken">Taken by {takenBy.get(selected)}</span>{/if}
				</div>

				<!-- What it does and what it starts with, side by side with the art. -->
				<aside class="info">
					<section class="start">
						<span class="label">Starts with</span>
						<div class="stats">
							<div class="stat" class:special={start.barrier !== 4}>
								<b>{start.barrier}<small> / {start.barrier}</small></b>
								<span>Barrier</span>
							</div>
							<div class="stat" class:special={start.status !== 'Pure'}>
								<b>{start.status} <InitiativeBolt kind={statusBolt(start.status)} /></b>
								<span>Status</span>
							</div>
							<div class="stat" class:special={start.basicDice !== 1}>
								<b>{start.basicDice}</b>
								<span>Basic Attack Dice</span>
							</div>
							<div class="stat">
								<b class="rune"
									>{startRune.includes('choice')
										? 'Your choice'
										: startRune.replace(' Rune', '')}</b
								>
								<span>Rune</span>
							</div>
						</div>
					</section>
					<section class="ability" class:none={!ability} data-testid="guardian-ability">
						<span class="label">Ability</span>
						<p>{ability ?? 'No ability yet.'}</p>
					</section>
				</aside>
			{:else}
				<p class="dempty">Pick a guardian.</p>
			{/if}
		</div>

		<footer class="sfoot">
			<button class="game-btn ghost" type="button" onclick={close}>Cancel</button>
			<button
				class="game-btn amber"
				type="button"
				data-testid="guardian-confirm"
				disabled={!selected || selectedTaken}
				onclick={confirm}
			>
				{selected ? `Confirm ${selected}` : 'Confirm'}
			</button>
		</footer>
	</dialog>
{/if}

<style>
	.select {
		margin: 0;
		padding: 0;
		border: none;
		width: 100%;
		height: 100%;
		max-width: none;
		max-height: none;
		position: fixed;
		inset: 0;
		z-index: 60;
		display: grid;
		grid-template-rows: auto minmax(0, 1fr) auto;
		background: var(--color-void, #0c0717);
		color: var(--color-bone, #f5f0ff);
		overflow: hidden;
	}
	.backdrop {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
		opacity: 0.55;
		animation: fade 0.45s ease both;
	}
	.veil {
		position: absolute;
		inset: 0;
		background:
			linear-gradient(
				90deg,
				rgb(12 7 23 / 0.94) 0%,
				rgb(12 7 23 / 0.55) 42%,
				rgb(12 7 23 / 0.9) 100%
			),
			linear-gradient(180deg, rgb(12 7 23 / 0.7) 0%, transparent 30%, rgb(12 7 23 / 0.92) 100%);
	}
	.shead,
	.body,
	.sfoot {
		position: relative;
		z-index: 1;
	}
	.shead {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 1rem;
		padding: clamp(0.9rem, 2.4vw, 1.6rem) clamp(1rem, 3vw, 2.2rem) 0;
	}
	.shead h2 {
		margin: 0.15rem 0 0;
		font-family: var(--font-display);
		font-size: clamp(1.25rem, 2.6vw, 1.9rem);
		letter-spacing: 0.04em;
	}
	.shead p {
		margin: 0.2rem 0 0;
		font-size: 0.88rem;
		color: var(--color-fog, #9a8fb8);
	}
	.body {
		display: grid;
		grid-template-columns: minmax(0, 23%) minmax(0, 1fr) minmax(0, 40%);
		grid-auto-rows: minmax(min-content, 1fr);
		overflow-y: auto;
		overscroll-behavior: contain;
		touch-action: pan-y;
		gap: clamp(1rem, 2.5vw, 2.4rem);
		align-items: center;
		padding: clamp(0.8rem, 2vw, 1.6rem) clamp(1rem, 3vw, 2.2rem);
		min-height: 0;
	}

	/* Roster */
	.roster {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 0.7rem 0.5rem;
		align-content: center;
	}
	.tile {
		position: relative;
		min-width: 0;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		justify-items: center;
		gap: 0.3rem;
		padding: 0.3rem 0.1rem;
		border: 0;
		background: none;
		color: var(--color-parchment, #d8cfee);
		cursor: pointer;
	}
	.face {
		display: grid;
		place-items: center;
		width: min(100%, clamp(44px, 5.6vw, 4.8rem));
		aspect-ratio: 1;
		border-radius: 999px;
		overflow: hidden;
		border: 2px solid color-mix(in srgb, var(--oc) 45%, transparent);
		background: radial-gradient(
			circle at 50% 35%,
			color-mix(in srgb, var(--oc) 55%, #1a1230),
			#150d28 78%
		);
		transition:
			transform 0.16s ease,
			border-color 0.16s ease,
			box-shadow 0.16s ease;
	}
	.face img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.tile:hover:not(:disabled) .face {
		transform: translateY(-2px);
		border-color: var(--oc);
	}
	.tile.selected .face {
		border-color: var(--oc);
		box-shadow:
			0 0 0 3px color-mix(in srgb, var(--oc) 30%, transparent),
			0 0 22px color-mix(in srgb, var(--oc) 55%, transparent);
		transform: scale(1.06);
	}
	.tname {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-family: var(--font-display);
		font-size: 0.72rem;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}
	.tile.selected .tname {
		color: var(--oc);
	}
	.tile.taken {
		cursor: not-allowed;
	}
	.tile.taken .face {
		filter: grayscale(0.9) brightness(0.55);
	}
	.taken-chip,
	.tick {
		position: absolute;
		top: 0;
		right: 0.2rem;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		padding: 0.05rem 0.4rem;
		border-radius: 999px;
		font-size: 0.62rem;
		background: #1a1230;
		border: 1px solid var(--color-mist, #2e1d52);
		color: var(--color-fog, #9a8fb8);
	}
	.tick {
		color: var(--oc);
		border-color: var(--oc);
	}
	.sigil-ch {
		font-family: var(--font-display);
		font-size: 1.4rem;
		color: var(--oc, var(--accent));
	}
	.sigil-ch.big {
		font-size: 6rem;
	}

	/* The guardian */
	.hero {
		display: grid;
		justify-items: center;
		gap: 0.25rem;
		min-height: 0;
		text-align: center;
	}
	.hero-art {
		position: relative;
		display: grid;
		place-items: center;
		height: min(46dvh, 30vw, 28rem);
		aspect-ratio: 1;
		max-width: 100%;
		overflow: hidden;
		animation: rise 0.4s cubic-bezier(0.2, 0.8, 0.2, 1) both;
	}
	.hero-art img {
		position: relative;
		width: 100%;
		height: 100%;
		min-height: 0;
		object-fit: contain;
		filter: drop-shadow(0 18px 28px rgb(0 0 0 / 0.55));
	}
	.hero-glow {
		position: absolute;
		inset: 8%;
		border-radius: 999px;
		background: radial-gradient(
			circle,
			color-mix(in srgb, var(--accent) 45%, transparent),
			transparent 68%
		);
	}
	.dname {
		margin: 0;
		font-family: var(--font-display);
		font-size: clamp(2rem, 5vw, 3.6rem);
		line-height: 1;
		letter-spacing: 0.05em;
		text-shadow: 0 2px 18px rgb(0 0 0 / 0.7);
	}
	.dtitle {
		font-family: var(--font-display);
		font-size: clamp(0.72rem, 1.2vw, 0.9rem);
		letter-spacing: 0.22em;
		text-transform: uppercase;
		color: var(--accent);
	}
	.dstate {
		margin-top: 0.3rem;
		font-size: 0.75rem;
		color: var(--color-fog, #9a8fb8);
	}
	.dstate.taken {
		color: #e58a8a;
	}
	.dempty {
		grid-column: 2 / -1;
		color: var(--color-fog, #9a8fb8);
		text-align: center;
	}

	/* The status and ability read left to right, as on the player board. */
	.info {
		display: grid;
		grid-template-columns: minmax(0, 37%) minmax(0, 1fr);
		column-gap: clamp(0.6rem, 1.3vw, 1.25rem);
		align-items: start;
	}
	.start {
		container: starting-stats / inline-size;
	}
	.label {
		display: block;
		margin-bottom: 0.35rem;
		font-family: var(--font-display);
		font-size: 0.7rem;
		letter-spacing: 0.2em;
		text-transform: uppercase;
		color: var(--accent);
	}
	.ability {
		padding-left: clamp(0.55rem, 1.35vw, 1.25rem);
		border-left: 1px solid color-mix(in srgb, var(--accent) 55%, transparent);
		text-shadow: 0 1px 4px rgb(0 0 0 / 0.85);
	}
	.ability p {
		margin: 0;
		font-size: clamp(0.9rem, 1.18vw, 1.05rem);
		line-height: 1.5;
	}
	.ability.none {
		border-color: var(--color-mist, #2e1d52);
	}
	.ability.none p {
		color: var(--color-fog, #9a8fb8);
	}
	.stats {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0.45rem;
	}
	.stat {
		display: grid;
		gap: 0.15rem;
		align-content: start;
		padding: 0.55rem 0.1rem;
		text-align: center;
	}
	.stat b {
		font-family: var(--font-display);
		font-size: 1.15rem;
		line-height: 1.1;
	}
	.stat b.rune {
		font-size: 0.82rem;
		line-height: 1.45;
	}
	.stat small {
		font-size: 0.7rem;
		color: var(--color-fog, #9a8fb8);
	}
	.stat span {
		font-size: 0.72rem;
		letter-spacing: 0.04em;
		color: var(--color-fog, #9a8fb8);
	}
	.stat.special b {
		color: var(--accent);
	}

	.sfoot {
		display: flex;
		justify-content: flex-end;
		gap: 0.7rem;
		padding: 0 clamp(1rem, 3vw, 2.2rem) clamp(0.9rem, 2.4vw, 1.6rem);
	}
	@keyframes fade {
		from {
			opacity: 0;
		}
	}
	@keyframes rise {
		from {
			opacity: 0;
			transform: translateY(14px) scale(0.97);
		}
	}

	/* Do not let auto tracks shrink the roster underneath the ability panel. */
	.sfoot .game-btn {
		white-space: normal;
	}
	@media (max-width: 950px), (max-height: 560px) {
		.shead {
			padding: 10px 14px 0;
			align-items: center;
		}
		.shead p,
		.seyebrow {
			display: none;
		}
		.body {
			padding: 10px 14px;
			gap: 12px;
			grid-template-columns: minmax(0, 25%) minmax(0, 1fr) minmax(0, 47%);
		}
		.roster {
			gap: 3px;
		}
		.tile {
			gap: 3px;
			padding: 3px 0;
			min-height: 44px;
		}
		.tname {
			font-size: 0.63rem;
		}
		.face {
			width: min(100%, clamp(40px, 12dvh, 60px));
		}
		.hero-art {
			height: min(39dvh, 23vw);
		}
		.dname {
			font-size: clamp(1.35rem, 3.5vw, 2rem);
		}
		.dtitle {
			font-size: 0.68rem;
			letter-spacing: 0.09em;
		}
		.ability p {
			font-size: 0.87rem;
			line-height: 1.35;
		}
		.info {
			gap: 10px;
		}
		.stat {
			padding: 0.35rem 0.15rem;
		}
		.stat b {
			font-size: 0.97rem;
		}
		.stat b.rune,
		.stat span {
			font-size: 0.66rem;
		}
		.sfoot {
			padding: 0 14px max(10px, env(safe-area-inset-bottom));
		}
	}
	@media (max-width: 670px) and (orientation: landscape) {
		.body {
			grid-template-columns: minmax(0, 28%) minmax(0, 1fr) minmax(0, 46%);
		}
		.ability p {
			font-size: 0.78rem;
			line-height: 1.27;
		}
		.label {
			font-size: 0.62rem;
			letter-spacing: 0.12em;
		}
		.sigil-ch.big {
			font-size: 3rem;
		}
	}
	@media (orientation: portrait), (max-width: 530px) {
		.body {
			display: flex;
			flex-direction: column;
			gap: 16px;
		}
		.body > * {
			flex: none;
			width: 100%;
			max-width: 510px;
		}
		.roster {
			grid-template-columns: repeat(auto-fit, minmax(min(18%, 80px), 1fr));
			gap: 8px 4px;
		}
		.face {
			width: min(90%, 56px);
		}
		.hero-art {
			height: min(24dvh, 15rem);
		}
		.hero {
			min-height: max-content;
		}
		.sfoot {
			justify-content: center;
		}
		.sfoot .game-btn {
			padding-inline: 10px;
		}
		.veil {
			background: rgb(12 7 23 / 74%);
		}
	}
	@container starting-stats (max-width: 157px) {
		.stats {
			gap: 0.5rem 0.2rem;
		}
		.stat {
			padding: 0.12rem 0;
		}
		.stat b {
			font-size: 0.9rem;
		}
	}
	@container starting-stats (max-width: 134px) {
		.stats {
			grid-template-columns: 1fr;
			gap: 0.35rem;
		}
		.label, .stat {
			text-align: left;
		}
		.stat {
			gap: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.backdrop,
		.hero-art {
			animation: none;
		}
	}
</style>
