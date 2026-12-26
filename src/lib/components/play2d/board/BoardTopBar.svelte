<script lang="ts">
	/**
	 * The bar across the top of the board: the round and phase in the middle (the full phase
	 * tracker on a wide screen, the compact banner on a narrow one) and the game's controls on
	 * the right (icon guide, chat, and the menu with bags, sound, background quality, the
	 * host's "force phase", the link to this game and the way out).
	 *
	 * On a phone held sideways the middle is hidden (PhaseRail shows the round instead) and
	 * the controls move beside the rail. The board owns what the buttons do; this only draws
	 * them and holds the menu.
	 */
	import type { SeatColor, SpectatorProjection } from '$lib/play/types';
	import { getGameAudio, toggleAudioMuted } from '$lib/stores/gameAudio.svelte';
	import SplatQualityControl from '../shell/SplatQualityControl.svelte';
	import PhaseBar from './PhaseBar.svelte';
	import RoundBanner from './RoundBanner.svelte';

	interface Props {
		room: SpectatorProjection;
		navRemainingMs: number | null;
		mySeat: SeatColor | null;
		isHost: boolean;
		busy?: boolean;
		/** Unread chat messages (the badge shows up to 9). */
		chatUnread?: number;
		/** The menu is open. The board reads it too (the scene input and the guide step aside). */
		settingsOpen?: boolean;
		/** The ranked concede was tapped once and waits for the second tap. */
		concedeArmed?: boolean;
		onInfo: () => void;
		onChat: () => void;
		onBags: () => void;
		onForceAdvance: () => void;
		onConcede: () => void;
		/** Copy the link that opens this game; true when copied. Absent where the room has no
		 *  link to give. */
		onCopyGameLink?: (() => Promise<boolean>) | null;
	}
	let {
		room,
		navRemainingMs,
		mySeat,
		isHost,
		busy = false,
		chatUnread = 0,
		settingsOpen = $bindable(false),
		concedeArmed = false,
		onInfo,
		onChat,
		onBags,
		onForceAdvance,
		onConcede,
		onCopyGameLink = null
	}: Props = $props();

	let settingsButton: HTMLButtonElement;
	function dismissSettings(event: KeyboardEvent) {
		if (!settingsOpen || event.key !== 'Escape') return;
		event.preventDefault();
		settingsOpen = false;
		settingsButton.focus();
	}

	const audioState = getGameAudio();
	/** null: not tried; then whether the last copy worked (the menu item says so for a moment). */
	let gameLinkCopied = $state<boolean | null>(null);
	async function copyGameLink() {
		gameLinkCopied = (await onCopyGameLink?.()) ?? false;
		setTimeout(() => (gameLinkCopied = null), 2500);
	}
</script>

<svelte:window onkeydown={dismissSettings} />

<header class="nav-bar">
	<div class="nav-center">
		<!-- Two versions of the top bar: the full phase tracker (round + all four
		     phases with the current one lit + the navigation timer) on desktop/large
		     screens; the compact banner on narrow/phone screens. -->
		<div class="nav-full">
			<PhaseBar
				phase={room.phase}
				round={room.round}
				{navRemainingMs}
			/>
		</div>
		<div class="nav-mini">
			<RoundBanner
				phase={room.phase}
				round={room.round}
				{navRemainingMs}
			/>
		</div>
	</div>
	<div class="nav-controls">
		<button
			type="button"
			class="game-btn ghost ghost-btn icon-btn"
			data-testid="toggle-info"
			aria-label="Icon guide"
			title="Icon guide — what the icons mean"
			onclick={() => onInfo()}
		>
			<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
				<circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="1.7" />
				<circle cx="12" cy="8" r="1.15" fill="currentColor" />
				<path d="M12 11.2v5.2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" />
			</svg>
		</button>
		<button
			type="button"
			class="game-btn ghost ghost-btn icon-btn chat-toggle"
			data-testid="toggle-chat"
			aria-label="Room chat"
			title="Room chat"
			onclick={() => onChat()}
		>
			<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
				<path
					d="M5 6.5h14v8H9l-4 3.5V6.5z"
					stroke="currentColor"
					stroke-width="1.7"
					stroke-linejoin="round"
				/>
				<path
					d="M8 10h8M8 12.8h5"
					stroke="currentColor"
					stroke-width="1.7"
					stroke-linecap="round"
				/>
			</svg>
			{#if chatUnread > 0}
				<span class="chat-badge" data-testid="chat-unread">{Math.min(chatUnread, 9)}</span>
			{/if}
		</button>
		<div class="settings-wrap">
			<button
				type="button"
				class="game-btn ghost ghost-btn icon-btn"
				bind:this={settingsButton}
				data-testid="toggle-settings"
				aria-haspopup="menu"
				aria-expanded={settingsOpen}
				aria-label="Settings"
				title="Settings"
				onclick={() => (settingsOpen = !settingsOpen)}
			>
				<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
					<path
						d="M4 7h8M16 7h4M4 12h4M12 12h8M4 17h11M19 17h1"
						stroke="currentColor"
						stroke-width="1.7"
						stroke-linecap="round"
					/>
					<circle cx="14" cy="7" r="2.1" stroke="currentColor" stroke-width="1.7" />
					<circle cx="10" cy="12" r="2.1" stroke="currentColor" stroke-width="1.7" />
					<circle cx="17" cy="17" r="2.1" stroke="currentColor" stroke-width="1.7" />
				</svg>
			</button>

			{#if settingsOpen}
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<button
					type="button"
					class="settings-backdrop"
					aria-label="Close settings"
					onclick={() => (settingsOpen = false)}
				></button>
				<div class="settings-panel" role="menu" data-testid="settings-panel">
					<span class="settings-title">Settings</span>
					<button
						type="button"
						class="settings-item"
						role="menuitem"
						data-testid="toggle-bags"
						onclick={() => {
							settingsOpen = false;
							onBags();
						}}
					>
						Spirit bags
					</button>
					<button
						type="button"
						class="settings-item"
						role="menuitem"
						onclick={() => toggleAudioMuted()}
					>
						{audioState.muted ? 'Unmute audio' : 'Mute audio'}
					</button>
					<div class="settings-control">
						<SplatQualityControl />
					</div>
					{#if isHost && room.status === 'active'}
						<button
							type="button"
							class="settings-item"
							role="menuitem"
							data-testid="force-phase"
							disabled={busy}
							onclick={() => {
								settingsOpen = false;
								onForceAdvance();
							}}
						>
							Force phase ▶
						</button>
					{/if}
					{#if room.mode === 'ranked' && room.status === 'active' && mySeat}
						<button
							type="button"
							class="settings-item danger"
							role="menuitem"
							data-testid="concede-ranked"
							disabled={busy}
							onclick={() => onConcede()}
						>
							{concedeArmed ? 'Confirm concede — irreversible' : 'Concede ranked seat'}
						</button>
					{/if}
					{#if onCopyGameLink && room.status === 'active'}
						<!-- For a friend who wants to watch, or a player who dropped and needs the way
						     back in (SeatTakeback). -->
						<button
							type="button"
							class="settings-item"
							role="menuitem"
							data-testid="copy-game-link"
							onclick={copyGameLink}
						>
							{gameLinkCopied === null
								? 'Copy link to this game'
								: gameLinkCopied
									? '✓ Link copied'
									: 'Could not copy the link'}
						</button>
					{/if}
					<a class="settings-item" href="/play" role="menuitem" data-testid="exit-game">Exit Game</a
					>
				</div>
			{/if}
		</div>
	</div>
</header>

<style>
	/* ── Nav bar: slim bounded bar across the top. RoundBanner centered, game
	   controls (bags + settings) to the right. ── */
	.nav-bar {
		position: absolute;
		inset: 0 0 auto;
		z-index: 20;
		display: flex;
		/* Top-align so the banner pill hangs flush from the very top edge (no gap). */
		align-items: flex-start;
		gap: 0.75rem;
		min-height: 52px;
		padding: 0 0.75rem 0.45rem;
		pointer-events: none;
		/* Ethereal: only the faintest top-edge wash so the bar fades into the board
		   rather than sitting on a heavy dark slab. */
		background: linear-gradient(180deg, rgba(10, 7, 20, 0.28), transparent);
	}
	/* The RoundBanner self-positions absolute by default (it's normally a free
	   floating element); inside the bar we host it inline, centered. */
	.nav-center {
		flex: 1 1 auto;
		display: flex;
		justify-content: center;
		min-width: 0;
	}
	/* Two top-bar versions. Phone/narrow shows the compact banner; desktop (the grid
	   layout, ≥601px) shows the full phase tracker instead. Both mount; only one shows. */
	.nav-full {
		display: none;
	}
	.nav-mini {
		display: flex;
		flex: 1;
		min-width: 0;
		justify-content: center;
	}
	@media (min-width: 601px) {
		.nav-full {
			display: flex;
			flex: 1;
			min-width: 0;
			justify-content: center;
		}
		.nav-mini {
			display: none;
		}
	}
	.nav-center :global(.banner) {
		position: static;
		transform: none;
		left: auto;
	}
	/* Re-anchor the banner's drop-in animation now that it isn't absolutely
	   centered (the keyframes translate -50%/-100% for the old anchor). */
	.nav-center :global(.banner),
	.nav-center :global(.banner.urgent) {
		animation: nav-banner-drop var(--m-scene) var(--ease-pop) both;
	}
	@keyframes nav-banner-drop {
		from {
			transform: translateY(-100%);
			opacity: 0;
		}
		to {
			transform: translateY(0);
			opacity: 1;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.nav-center :global(.banner),
		.nav-center :global(.banner.urgent) {
			animation: none;
		}
	}
	/* Controls float at the right edge, OUT of flow, so they never shrink the
	   centring region of the banner (which would shove it off-centre). */
	.nav-controls {
		position: absolute;
		top: 0;
		bottom: 0;
		right: 0.75rem;
		display: flex;
		align-items: center;
		gap: 0.75rem;
		z-index: 21;
		pointer-events: auto;
	}
	/* Ghost button — white hairline outline over faint glass, matching the
	   RoundBanner / leaderboard treatment (no brand-magenta chrome). */
	.ghost-btn {
		flex: 0 0 auto;
		text-decoration: none;
	}

	/* Settings menu (gear → dropdown holding Exit). */
	.settings-wrap {
		position: relative;
		flex: 0 0 auto;
	}
	.icon-btn {
		display: grid;
		place-items: center;
		width: 36px;
		height: 32px;
		padding: 0;
	}
	.chat-toggle {
		position: relative;
	}
	.chat-badge {
		position: absolute;
		top: -5px;
		right: -5px;
		display: grid;
		place-items: center;
		min-width: 17px;
		height: 17px;
		padding: 0 4px;
		border-radius: 999px;
		border: 1px solid rgba(5, 3, 16, 0.9);
		background: var(--brand-magenta, #ff2bc7);
		color: #fff;
		font-family: var(--font-display);
		font-size: 0.62rem;
		line-height: 1;
		font-variant-numeric: tabular-nums;
		box-shadow: 0 0 14px rgba(255, 43, 199, 0.5);
	}
	.icon-btn svg {
		width: 18px;
		height: 18px;
	}
	.settings-wrap > button[aria-expanded="true"] {
		position: relative;
		z-index: 31;
	}
	.settings-backdrop {
		position: fixed;
		inset: 0;
		z-index: 30;
		border: 0;
		padding: 0;
		margin: 0;
		background: transparent;
		cursor: default;
	}
	/* Settings dropdown — frosted glass card with a single white hairline,
	   echoing the RoundBanner strip. */
	.settings-panel {
		position: absolute;
		top: calc(100% + 8px);
		right: 0;
		z-index: 31;
		min-width: 184px;
		max-width: min(420px, calc(100vw - 24px));
		max-height: calc(100dvh - 88px - env(safe-area-inset-top) - env(safe-area-inset-bottom));
		overflow-y: auto;
		overscroll-behavior: contain;
		display: flex;
		flex-direction: column;
		gap: 7px;
		padding: 10px;
		border-radius: 8px;
		border: 1px solid rgba(255, 255, 255, 0.16);
		background: linear-gradient(180deg, rgba(10, 7, 20, 0.92), rgba(8, 5, 16, 0.88));
		backdrop-filter: blur(10px);
		-webkit-backdrop-filter: blur(10px);
		box-shadow: 0 18px 50px -20px rgba(0, 0, 0, 0.7);
	}
	.settings-title {
		font-family: var(--font-display);
		font-size: 0.8rem;
		letter-spacing: 0.3em;
		text-transform: uppercase;
		color: rgba(255, 255, 255, 0.5);
		padding: 2px 4px;
	}
	.settings-item {
		display: block;
		padding: 8px 10px;
		border-radius: 4px;
		border: 1px solid rgba(255, 255, 255, 0.12);
		background: transparent;
		color: rgba(255, 255, 255, 0.72);
		font-family: var(--font-display);
		font-size: 0.8rem;
		letter-spacing: 0.18em;
		text-transform: uppercase;
		text-decoration: none;
		text-align: center;
		cursor: pointer;
		transition:
			border-color 150ms ease,
			color 150ms ease;
	}
	.settings-item:hover {
		border-color: rgba(255, 255, 255, 0.4);
		color: #fff;
	}
	.settings-control {
		padding: 4px 2px 2px;
	}
	@media (max-width: 600px) {
		/* Notch clearance for the bar; its icon buttons grow to 44px taps. */
		.nav-bar {
			padding-top: env(safe-area-inset-top);
			padding-left: calc(0.75rem + env(safe-area-inset-left));
			padding-right: calc(0.75rem + env(safe-area-inset-right));
		}
		.icon-btn {
			width: 44px;
			height: 44px;
		}
		.ghost-btn,
		.icon-btn,
		.settings-item {
			padding: 12px 14px;
			min-height: 44px;
		}
	}
	@media (orientation: landscape) and (max-height: 520px) and (pointer: fine) {
		.nav-bar {
			position: relative;
			grid-area: 1 / 1;
			padding-bottom: 0;
			min-height: 44px;
		}
	}
	@media (orientation: landscape) and (max-width: 760px) and (pointer: fine) {
		/* Let the banner and the buttons negotiate width rather than overlap. */
		.nav-controls {
			position: static;
			flex-shrink: 0;
			gap: 0.3rem;
		}
		.nav-full, .nav-mini { justify-content: flex-start; }
	}

	/* A phone on its side: no middle (PhaseRail shows the round), the controls sit beside the rail. */
	@media (orientation: landscape) and (max-height: 520px) and (pointer: coarse) {
		.nav-bar {
			position: absolute;
			inset: 0 0 0 auto;
			width: calc(var(--hud-safe-r) + var(--hud-rail-content-w));
			min-height: 0;
			padding: 0;
			background: none;
			pointer-events: none;
			z-index: 24;
		}
		.nav-center {
			display: none;
		}
		.nav-controls {
			position: absolute;
			top: var(--hud-pad-y);
			left: auto;
			right: calc(var(--hud-safe-r) + var(--hud-rail-content-w) + var(--hud-gap));
			bottom: auto;
			transform: none;
			flex-direction: row;
			gap: 0.3rem;
			pointer-events: auto;
			z-index: 26;
		}
		.icon-btn {
			width: 30px;
			height: 30px;
			border-radius: 8px;
			background: rgba(10, 7, 20, 0.3);
		}
	}
</style>
