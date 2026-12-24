<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { page } from '$app/state';
	import { getPlayState } from '$lib/stores/playStore.svelte';
	import SplatBackground from '$lib/components/play2d/shell/SplatBackground.svelte';
	import { getGraphicsSettings } from '$lib/stores/graphicsSettings.svelte';
	import { installTouchSurface } from '$lib/play/touchSurface';

	let { children }: { children: Snippet } = $props();

	const graphics = getGraphicsSettings();

	// Never start the menu scene behind an opaque board, even while a direct
	// room link is still loading. A lobby, unlike the board, uses the menu art.
	const play = getPlayState();
	const menuVisible = $derived(!page.params.roomCode ||
		(play.room?.roomCode === page.params.roomCode.toUpperCase() && play.room.status === 'lobby'));
	const SPLAT_SRC = '/splats/abyssal-portal.spz';

	// Every /play screen is a touch surface: no long-press menu, no picture drag, no pinch
	// zoom. Installed once here, for all of them (the CSS half is in routes/layout.css).
	onMount(() => installTouchSurface());
</script>

<!-- Adjacent menu screens share the same scene. The board owns its own world. -->
<div class="play-bg" aria-hidden="true">
	{#if menuVisible && graphics.splatEnabled}
		<SplatBackground src={SPLAT_SRC} blur={0} push={0} />
	{/if}
</div>

{@render children()}

<!--
	NOTE: the "rotate your device" landscape gate used to live here, gating EVERY
	/play surface (menus included). Pre-game screens are now portrait-capable, so
	the gate moved to game entry only — see RotateGate.svelte, mounted next to the
	game board in routes/play/[roomCode]/+page.svelte.
-->

<style>
	.play-bg {
		position: fixed;
		inset: 0;
		z-index: 0;
		background: var(--color-void, #050310);
	}
</style>
