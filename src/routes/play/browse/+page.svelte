<script lang="ts">
	import { onMount } from 'svelte';
	import MenuShell from '$lib/components/play2d/shell/MenuShell.svelte';
	import ServerBrowser from '$lib/components/play2d/screens/ServerBrowser.svelte';

	onMount(() => {
		// Match the play menu's immersive full-screen (hides global chrome, locks scroll).
		document.documentElement.classList.add('immersive-play');
		document.body.classList.add('immersive-play');
		return () => {
			document.documentElement.classList.remove('immersive-play');
			document.body.classList.remove('immersive-play');
		};
	});
</script>

<svelte:head>
	<title>Custom Lobby | Arc Spirits</title>
</svelte:head>

<MenuShell>
	<ServerBrowser />
</MenuShell>
