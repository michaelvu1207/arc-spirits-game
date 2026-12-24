<script lang="ts">
	/** The rune row and trait list for the player currently in view. */
	import type { PlayerProjection } from '$lib/play/types';
	import type { getAssetState } from '$lib/stores/assetStore.svelte';
	import MatSlots from './MatSlots.svelte';
	import TraitTracker from './TraitTracker.svelte';

	interface Props {
		/** The player the column describes (mine, or the one being looked at). */
		player: PlayerProjection | null;
		assets: ReturnType<typeof getAssetState>;
	}
	let { player, assets }: Props = $props();
</script>

<div class="trait-center">
	{#if player}
		<div class="rune-row" data-testid="player-runes">
			<MatSlots {player} {assets} orientation="row" />
		</div>
	{/if}
	<div class="trait-host"><TraitTracker {player} {assets} /></div>
</div>

<style>
	/* Rune slots + trait list, centred vertically on the left as one group.
	   margin-block:auto centres them when there's spare height yet collapses to 0
	   so the trait list scrolls from the top if the group outgrows the viewport. */
	.trait-center {
		margin-block: auto;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		min-height: 0;
		max-height: 100%;
		overflow: hidden;
	}
	/* Rune carry slots as a row directly above the trait list. */
	.rune-row {
		flex: 0 0 auto;
		pointer-events: auto;
	}
	/* Trait list sizes to its content (so the group can centre), but this host is
	   the scroll boundary for the list. The rune row above it never moves. */
	.trait-host {
		flex: 1 1 auto;
		min-height: 0;
		display: flex;
		overflow: hidden;
		pointer-events: none;
		overscroll-behavior: contain;
	}
	.trait-host :global(.traits) {
		/* Only as wide as the longest trait row; rows then stretch to that shared width. */
		width: max-content;
		max-width: 100%;
		pointer-events: auto;
		overscroll-behavior: contain;
		-webkit-overflow-scrolling: touch;
		touch-action: pan-y;
	}
	@media (orientation: landscape) and (max-height: 520px) and (pointer: coarse) {
		.trait-center {
			max-width: 100%;
		}
		.trait-host :global(.traits) {
			padding: 0.375rem 0.5rem 0.5rem 0;
		}
		.trait-host :global(.state-label) {
			padding-left: 4px;
		}
	}
</style>
