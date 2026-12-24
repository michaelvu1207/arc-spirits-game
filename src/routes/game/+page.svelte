<script lang="ts">
	import { onMount } from 'svelte';
	import PlayPage from '../play/+page.svelte';
	import { installTouchSurface } from '$lib/play/touchSurface';

	// /game bypasses the /play layout but is the very same title screen.
	onMount(() => installTouchSurface());
</script>

<PlayPage />
