<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { MENU_MUSIC } from '$lib/play/locations';
	import GameIcon from '$lib/components/GameIcon.svelte';
	import MenuPopover from './MenuPopover.svelte';
	import SplatQualityControl from './SplatQualityControl.svelte';
	import {
		armMenuAudio,
		toggleMenuMute,
		getMenuAudio,
		playMenuSfx,
		primeMenuSfx
	} from '$lib/stores/menuAudio.svelte';

	interface Props {
		audioSrc?: string;
		showBrand?: boolean;
		titleScene?: boolean;
		children?: Snippet;
	}

	let { audioSrc = MENU_MUSIC, titleScene = false, children }: Props = $props();
	const audio = getMenuAudio();
	let controlsReady = $state(false);
	let settingsOpen = $state(false);
	let settingsButton: HTMLButtonElement;

	function dismissSettings() {
		settingsOpen = false;
		settingsButton.focus();
	}

	onMount(() => {
		controlsReady = true;
		armMenuAudio(audioSrc);
		primeMenuSfx(['ui-hover', 'ui-click', 'ui-back', 'game-start']);
	});
</script>

<div class="menu-shell" class:title-scene={titleScene}>
	<div class="stage" data-scrolls>
		{@render children?.()}
	</div>
	<div class="menu-controls">
		<button
			class="game-btn ghost ctrl"
			type="button"
			disabled={!controlsReady}
			onpointerenter={() => playMenuSfx('ui-hover', { volume: 0.45 })}
			onclick={() => {
				playMenuSfx('ui-click');
				toggleMenuMute();
			}}
			aria-label={audio.muted ? 'Unmute audio' : 'Mute audio'}
			title={audio.muted ? 'Unmute' : 'Mute'}
		>
			<GameIcon name={audio.muted ? 'mute' : 'volume'} size={21} />
		</button>
		<button
			bind:this={settingsButton}
			class="game-btn ghost ctrl"
			type="button"
			data-testid="menu-settings"
			disabled={!controlsReady}
			aria-haspopup="dialog"
			aria-expanded={settingsOpen}
			aria-label="Settings"
			title="Settings"
			onpointerenter={() => playMenuSfx('ui-hover', { volume: 0.45 })}
			onclick={() => {
				playMenuSfx('ui-click');
				settingsOpen = !settingsOpen;
			}}
		>
			<GameIcon name="settings" size={21} />
		</button>
		{#if settingsOpen}
			<MenuPopover label="Settings" end testId="menu-settings-panel" dismiss={dismissSettings}>
				<div class="settings-popover">
					<SplatQualityControl label="In-game background" />
				</div>
			</MenuPopover>
		{/if}
	</div>
</div>

<style>
	.menu-shell {
		--menu-gold: #f1cf8a;
		--menu-cream: #f7eedc;
		--menu-border: rgb(245 228 188 / 20%);
		--menu-edge: clamp(12px, 2vw, 30px);
		--menu-top: calc(clamp(10px, 2.2dvh, 24px) + env(safe-area-inset-top));
		--menu-clearance: calc(var(--menu-top) + 56px);
		position: fixed;
		inset: 0;
		z-index: 60;
		overflow: hidden;
		background: var(--color-void);
	}
	.menu-shell:not(.title-scene)::before {
		content: '';
		position: absolute;
		inset: 0;
		background:
			linear-gradient(rgb(7 6 19 / 24%), rgb(7 6 19 / 55%)),
			url('$lib/assets/table/sky.webp') center / 100% 100% no-repeat,
			var(--color-void);
		color: var(--color-bone);
	}
	/* The box painting and title occupy different parts of the same scene. Don't
	   boot a WebGL renderer (or download a world) to sit behind the menu. */
	.title-scene {
		background: #0c0b16;
	}
	.title-scene::before {
		content: '';
		position: absolute;
		inset: 0 0 0 32%;
		background: url('$lib/assets/table/bell-tower.webp') center 64% / cover no-repeat;
	}
	.title-scene::after {
		content: '';
		position: absolute;
		inset: 0;
		background:
			linear-gradient(90deg, #0c0b16 0%, #0c0b16 32%, rgb(12 11 22 / 83%) 39%, transparent 61%),
			linear-gradient(0deg, rgb(6 5 15 / 55%), transparent 23%, transparent 70%, rgb(6 5 15 / 40%));
	}
	@media (orientation: portrait) {
		.menu-shell:not(.title-scene)::before {
			width: 100dvh;
			height: 100vw;
			inset: 50% auto auto 50%;
			transform: translate(-50%, -50%) rotate(90deg);
		}
		.title-scene::before {
			inset: 0 0 41%;
			background-position: 50% 65%;
		}
		.title-scene::after {
			background: linear-gradient(
				180deg,
				rgb(6 5 15 / 38%),
				transparent 14%,
				transparent 40%,
				#0c0b16 59%
			);
		}
	}
	.stage {
		position: absolute;
		inset: 0;
		z-index: 1;
		display: flex;
		overflow: hidden auto;
		touch-action: pan-y;
		overscroll-behavior: contain;
		scrollbar-width: thin;
	}
	.menu-controls {
		position: absolute;
		top: var(--menu-top);
		right: calc(var(--menu-edge) + env(safe-area-inset-right));
		z-index: 2;
		display: flex;
		gap: 10px;
	}
	:global(body.guardian-picker-open) .menu-controls,
	:global(body.pregame-overlay-open) .menu-controls {
		display: none;
	}
	.ctrl {
		padding: 0;
		width: 44px;
	}
	.settings-popover {
		--brand-magenta: var(--menu-gold);
		--settings-active-ink: var(--color-void);
		display: grid;
		gap: 14px;
	}
</style>
