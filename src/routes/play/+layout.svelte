<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { installTouchSurface } from '$lib/play/touchSurface';

	let { children }: { children: Snippet } = $props();
	onMount(() => installTouchSurface());
</script>

<!-- Pre-game screens use the printed artwork. Only the live board needs a 3D world. -->
{@render children()}
