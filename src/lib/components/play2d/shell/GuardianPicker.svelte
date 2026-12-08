<script lang="ts">
	import { getGuardianAsset } from '$lib/stores/assetStore.svelte';
	import { playMenuSfx } from '$lib/stores/menuAudio.svelte';
	import { guardianAbilityText, guardianStart } from '$lib/play/guardians';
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
		if (open) selected = current ?? guardians.find((g) => !takenBy.has(g)) ?? null;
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
		return rune ? `${rune} Rune` : 'Rune of your choice';
	});

	function onKey(e: KeyboardEvent) {
		if (open && e.key === 'Escape') {
			playMenuSfx('ui-back');
			onClose();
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

<svelte:window onkeydown={onKey} />

{#if open}
	<div
		class="select"
		style="--accent: {selected ? originColor(selected) : accent}"
		role="dialog"
		aria-modal="true"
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
				<div class="game-eyebrow small seyebrow">Character Select</div>
				<h2>{title}</h2>
				{#if subtitle}<p>{subtitle}</p>{/if}
			</div>
			<button
				class="close"
				type="button"
				onpointerenter={() => playMenuSfx('ui-hover', { volume: 0.4 })}
				onclick={close}
				aria-label="Close">✕</button
			>
		</header>

		<div class="body">
			<!-- The roster: one round icon for each guardian. -->
			<div class="roster" role="listbox" aria-label="Guardians">
				{#each guardians as name (name)}
					{@const src = art(name)}
					{@const takenSeat = takenBy.get(name)}
					{@const isTaken = !!takenSeat}
					{@const isSelected = name === selected}
					<button
						type="button"
						role="option"
						aria-selected={isSelected}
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
								<img src={src} alt="" loading="lazy" />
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
					<span class="dtitle">{GUARDIAN_IDENTITY[selected]?.title ?? detail?.origin?.name ?? 'Guardian'}</span>
					{#if selected === current}<span class="dstate">Bound to your seat</span>{/if}
					{#if selectedTaken}<span class="dstate taken">Taken by {takenBy.get(selected)}</span>{/if}
				</div>

				<!-- What it does and what it starts with, side by side with the art. -->
				<aside class="info">
					<section class="ability" class:none={!ability} data-testid="guardian-ability">
						<span class="label">Ability</span>
						<p>{ability ?? 'No ability yet.'}</p>
					</section>
					<section class="start">
						<span class="label">Starts with</span>
						<div class="stats">
							<div class="stat" class:special={start.barrier !== 4}>
								<b>{start.barrier}<small> / {start.barrier}</small></b>
								<span>Barrier</span>
							</div>
							<div class="stat" class:special={start.status !== 'Pure'}>
								<b>{start.status}</b>
								<span>Status</span>
							</div>
							<div class="stat">
								<b>{start.basicDice}</b>
								<span>Basic Attack Dice</span>
							</div>
							<div class="stat">
								<b class="rune">{startRune.includes('choice') ? 'Your choice' : startRune.replace(' Rune', '')}</b>
								<span>Rune</span>
							</div>
						</div>
					</section>
				</aside>
			{:else}
				<p class="dempty">Pick a guardian.</p>
			{/if}
		</div>

		<footer class="sfoot">
			<button class="cancel" type="button" onclick={close}>Cancel</button>
			<button
				class="confirm"
				type="button"
				data-testid="guardian-confirm"
				disabled={!selected || selectedTaken}
				onclick={confirm}
			>
				{selected ? `Confirm ${selected}` : 'Confirm'}
			</button>
		</footer>
	</div>
{/if}

<style>
	.select {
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
			linear-gradient(90deg, rgb(12 7 23 / 0.94) 0%, rgb(12 7 23 / 0.55) 42%, rgb(12 7 23 / 0.9) 100%),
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
	.close {
		width: 2.4rem;
		height: 2.4rem;
		border-radius: 999px;
		border: 1px solid var(--color-mist, #2e1d52);
		background: rgb(12 7 23 / 0.6);
		color: var(--color-parchment, #d8cfee);
		cursor: pointer;
	}
	.close:hover {
		border-color: var(--accent);
		color: var(--color-bone, #f5f0ff);
	}

	.body {
		display: grid;
		grid-template-columns: minmax(15rem, 20rem) minmax(0, 1fr) minmax(17rem, 24rem);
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
		display: grid;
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
		width: clamp(3.4rem, 5.6vw, 4.8rem);
		aspect-ratio: 1;
		border-radius: 999px;
		overflow: hidden;
		border: 2px solid color-mix(in srgb, var(--oc) 45%, transparent);
		background: radial-gradient(circle at 50% 35%, color-mix(in srgb, var(--oc) 55%, #1a1230), #150d28 78%);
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
		height: min(50vh, 28rem);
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
		background: radial-gradient(circle, color-mix(in srgb, var(--accent) 45%, transparent), transparent 68%);
		filter: blur(18px);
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

	/* Ability and start */
	.info {
		display: grid;
		gap: 1rem;
		align-content: center;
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
		padding: 1rem 1.1rem;
		border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent);
		border-left-width: 3px;
		border-radius: 0.6rem;
		background: rgb(12 7 23 / 0.72);
		backdrop-filter: blur(6px);
	}
	.ability p {
		margin: 0;
		font-size: clamp(0.95rem, 1.35vw, 1.1rem);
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
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 0.45rem;
	}
	.stat {
		display: grid;
		gap: 0.15rem;
		align-content: start;
		padding: 0.55rem 0.4rem;
		border-radius: 0.5rem;
		border: 1px solid var(--color-mist, #2e1d52);
		background: rgb(12 7 23 / 0.72);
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
		font-size: 0.64rem;
		letter-spacing: 0.04em;
		color: var(--color-fog, #9a8fb8);
	}
	.stat.special {
		border-color: var(--accent);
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
	.cancel,
	.confirm {
		padding: 0.7rem 1.3rem;
		border-radius: 0.55rem;
		font-family: var(--font-display);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		font-size: 0.82rem;
		cursor: pointer;
	}
	.cancel {
		border: 1px solid var(--color-aether, #3a2670);
		background: rgb(12 7 23 / 0.6);
		color: var(--color-parchment, #d8cfee);
	}
	.confirm {
		min-width: 12rem;
		border: 1px solid var(--accent);
		background: var(--accent);
		color: #120a22;
		font-weight: 700;
	}
	.confirm:disabled {
		opacity: 0.4;
		cursor: not-allowed;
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

	/* Phone and narrow windows: the roster becomes a strip, then the guardian, then its text. */
	@media (max-width: 900px) {
		.body {
			grid-template-columns: minmax(0, 1fr);
			align-items: start;
			overflow-y: auto;
			gap: 0.8rem;
		}
		.roster {
			display: flex;
			gap: 0.5rem;
			overflow-x: auto;
			padding-bottom: 0.3rem;
		}
		.tile {
			flex: 0 0 auto;
		}
		.hero-art {
			height: min(30vh, 15rem);
		}
		.veil {
			background: linear-gradient(180deg, rgb(12 7 23 / 0.8) 0%, rgb(12 7 23 / 0.6) 40%, rgb(12 7 23 / 0.94) 100%);
		}
		.dempty {
			grid-column: auto;
		}
		.confirm {
			flex: 1;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.backdrop,
		.hero-art {
			animation: none;
		}
	}
</style>
