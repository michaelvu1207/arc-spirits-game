<script lang="ts">
	/**
	 * The lightning bolt of a player status, or of the monsters. Decorative: it stands beside the
	 * status name, or on a die face that carries the accessible name itself. Nothing is drawn for
	 * an unknown status.
	 */
	import { INITIATIVE_ART } from '$lib/play/boardArt';
	import type { InitiativeBoltKind } from '$lib/play/initiativeDieFace';

	let { kind, size = '1.1em' }: { kind: InitiativeBoltKind | null; size?: string } = $props();
</script>

{#if kind}<img
		class="initiative-bolt"
		src={INITIATIVE_ART[kind]}
		alt=""
		aria-hidden="true"
		style:width={size}
		style:height={size}
	/>{/if}

<style>
	.initiative-bolt {
		display: inline-block;
		flex: 0 0 auto;
		max-width: none;
		vertical-align: -0.18em;
		object-fit: contain;
	}
</style>
