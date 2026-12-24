<script lang="ts">
	import { beforeNavigate, goto, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { playMenuSfx } from '$lib/stores/menuAudio.svelte';
	import { createSoloPlayRoom, getPlayState } from '$lib/stores/playStore.svelte';
	import { LIVE_PACKAGE_VERSION } from '$lib/packages';
	import logo from '$lib/assets/table/arc-spirits.png';
	import { auth } from '$lib/auth/auth.svelte';
	import { readPreference } from '$lib/preferences';
	import { prefersReducedData } from '$lib/play/dataSaver';
	import { isE2eHarness } from '$lib/play/e2eHarness';
	import { matchedRoomUrl } from '$lib/play/matchedRoomNav';
	import MenuShell from '$lib/components/play2d/shell/MenuShell.svelte';
	import ProfileDock from '$lib/components/play2d/shell/ProfileDock.svelte';
	import GameIcon from '$lib/components/GameIcon.svelte';

	const hover = () => playMenuSfx('ui-hover', { volume: 0.45 });

	const NAME_KEY = 'arc-player-name';
	let mounted = $state(false);
	let soloStarting = $state(false);
	let soloSeconds = $state(0);
	let soloError = $state<string | null>(null);
	let soloAttempt: AbortController | null = null;
	let soloRoomCode: string | null = null;

	beforeNavigate((nav) => {
		// A competing navigation wins immediately, even if its page takes
		// longer to load than the pending solo request.
		if (
			soloAttempt &&
			(!soloRoomCode || nav.to?.url.pathname !== `/play/${encodeURIComponent(soloRoomCode)}`)
		) {
			endSoloAttempt({ abandoned: true });
		}
	});

	function endSoloAttempt({ abandoned = false } = {}) {
		soloAttempt?.abort();
		// Creation connects before goto. If that navigation loses, there is
		// no mounted room to shut down its polls and realtime subscription.
		if (abandoned && soloRoomCode) {
			const play = getPlayState();
			if (play.room?.roomCode === soloRoomCode) play.disconnect();
		}
		soloAttempt = null;
		soloRoomCode = null;
		if (mounted) soloStarting = false;
	}

	$effect(() => {
		if (!soloStarting) return;
		const began = performance.now();
		const timer = setInterval(() => {
			soloSeconds = Math.floor((performance.now() - began) / 1000);
		}, 1000);
		return () => clearInterval(timer);
	});

	async function startSolo() {
		if (soloAttempt) return;
		const attempt = new AbortController();
		soloAttempt = attempt;
		const { signal } = attempt;
		soloSeconds = 0;
		soloStarting = true;
		soloError = null;
		playMenuSfx('ui-click');
		try {
			// A pre-hydration link can start Solo before the layout initializes auth.
			if (!(await auth.whenInitialized())) {
				throw new Error('Sign-in could not initialize — check your connection and try again.');
			}
			if (signal.aborted) return;
			const typed = readPreference(NAME_KEY) ?? '';
			const displayName = await auth.resolvePlayIdentity(typed);
			if (signal.aborted) return;
			// Send the room request first. Optional art can fill the wait instead
			// of adding a second serial loading screen after table setup.
			const entry = createSoloPlayRoom(displayName, { signal });
			if (!isE2eHarness() && !prefersReducedData()) {
				void import('$lib/stores/assetStore.svelte')
					.then(({ warmSoloAssets }) => warmSoloAssets(signal))
					.catch(() => {}); // The board owns the normal load/retry path.
			}
			const view = await entry;
			if (signal.aborted) return;
			playMenuSfx('game-start', { volume: 0.8 });
			// Same harness-param carry as the matched navigation: solo room entry
			// must not drop the e2e/ws posture either.
			soloRoomCode = view.projection.roomCode;
			await goto(matchedRoomUrl(soloRoomCode, window.location.search));
		} catch (e) {
			if (signal.aborted || !mounted) return;
			endSoloAttempt({ abandoned: true });
			soloError = e instanceof Error ? e.message : 'Could not start solo play.';
		} finally {
			if (soloAttempt === attempt) endSoloAttempt();
		}
	}

	// A native click before hydration must preserve harness and transport settings.
	function actionHref(action: string): string {
		const params = new URLSearchParams();
		for (const key of ['e2e', 'ws']) {
			const value = page.url.searchParams.get(key);
			if (value !== null) params.set(key, value);
		}
		params.set('action', action);
		return `/play?${params.toString()}`;
	}
	const soloHref = $derived(actionHref('solo'));

	onMount(() => {
		mounted = true;
		// A native click reloads with ?action=solo. A hydrated click starts it in place.
		const params = new URLSearchParams(window.location.search);
		const action = params.get('action');
		if (action) {
			if (action === 'solo') void startSolo();
			// Strip ?action so refresh/back doesn't re-trigger it. On the initial
			// (post-reload) mount SvelteKit's router isn't initialized yet and its
			// replaceState throws — fall back to the native call, preserving
			// history.state so the router's own entry survives.
			params.delete('action');
			const qs = params.toString();
			const url = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
			try {
				replaceState(url, {});
			} catch {
				window.history.replaceState(window.history.state, '', url);
			}
		}
		// Immersive full-screen: hide global chrome + lock scroll while on the menu.
		document.documentElement.classList.add('immersive-play');
		document.body.classList.add('immersive-play');
		return () => {
			document.documentElement.classList.remove('immersive-play');
			document.body.classList.remove('immersive-play');
			mounted = false;
			// For our own goto the menu unmounts before the room mounts. Keep
			// the batch alive until goto settles so the room can claim it.
			if (!soloRoomCode) endSoloAttempt();
		};
	});
</script>

<svelte:head>
	<title>Play Arc Spirits | Fight for the Arcane Abyss</title>
</svelte:head>

<MenuShell titleScene>
	<div class="home" data-testid="play-home" data-hydrated={mounted ? 'true' : 'false'}>
		<div class="title-block">
			<h1>
				<img
					src={logo}
					alt="Arc Spirits — Fight for the Arcane Abyss"
					width="1749"
					height="709"
					fetchpriority="high"
				/>
			</h1>
			<nav aria-label="Main menu">
				<a
					class="game-btn amber"
					data-testid="solo-play"
					href={soloHref}
					onclick={(event) => {
						event.preventDefault();
						void startSolo();
					}}
					onpointerenter={hover}
					aria-disabled={soloStarting}
					aria-busy={soloStarting}
				>
					<GameIcon name="solo" size={22} />
					{soloStarting ? 'Starting…' : 'Solo Play'}
					{#if soloStarting && soloSeconds > 0}<span class="elapsed">{soloSeconds}s</span>{/if}
				</a>
				<a
					class="game-btn ghost"
					data-testid="play-open"
					href="/play/browse"
					onpointerenter={hover}
					onclick={() => playMenuSfx('ui-click')}
				>
					<GameIcon name="lobby" size={22} />
					Custom Lobby
				</a>
				{#if soloError}
					<p class="menu-error" role="alert" data-testid="solo-play-error">{soloError}</p>
				{/if}
			</nav>
		</div>
		<a
			class="versions"
			data-testid="play-versions"
			href="/versions"
			onpointerenter={hover}
			onclick={() => playMenuSfx('ui-click')}
		>
			<GameIcon name="history" size={17} /> Game Versions <span>v{LIVE_PACKAGE_VERSION}</span>
		</a>
	</div>
	<ProfileDock />
</MenuShell>

<style>
	.home {
		flex: 1;
		min-width: 0;
		display: grid;
		grid-template-rows: 1fr auto;
		justify-items: center;
		align-items: center;
		padding: var(--menu-clearance) 50% max(12px, env(safe-area-inset-bottom))
			env(safe-area-inset-left);
	}
	.title-block {
		width: min(44vw, 68dvh, 640px);
		display: grid;
		justify-items: center;
		gap: clamp(10px, 2.6dvh, 32px);
		animation: arrive var(--m-scene) var(--ease-out) both;
	}
	h1 {
		margin: 0;
		width: 100%;
	}
	h1 img {
		display: block;
		width: 100%;
		height: auto;
	}
	nav {
		display: grid;
		width: min(68%, 340px);
		min-width: min(15rem, 100%);
		gap: clamp(8px, 1.6dvh, 16px);
	}
	nav a {
		position: relative;
		min-height: clamp(44px, 6.4dvh, 60px);
		font-size: clamp(0.88rem, 1.2vw, 1.04rem);
		text-decoration: none;
	}
	nav a[aria-busy='true'] {
		cursor: progress;
		opacity: 0.8;
	}
	.elapsed {
		font-variant-numeric: tabular-nums;
		font-family: var(--font-body);
	}
	.menu-error {
		color: #ffcdbe;
		font-size: 0.9rem;
		line-height: 1.4;
		text-align: center;
		overflow-wrap: anywhere;
	}
	.versions {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		color: var(--color-parchment);
		font-size: 0.84rem;
		text-decoration: none;
	}
	.versions span {
		color: var(--menu-gold);
		font-variant-numeric: tabular-nums;
	}
	.versions:hover,
	.versions:focus-visible {
		color: white;
		text-decoration: underline;
	}
	@keyframes arrive {
		from {
			opacity: 0;
			transform: translateY(8px);
		}
	}
	@media (orientation: portrait) {
		.home {
			padding-inline: max(12px, env(safe-area-inset-left)) max(12px, env(safe-area-inset-right));
			padding-top: 47dvh;
		}
		.title-block {
			width: min(92vw, 54dvh, 590px);
			gap: clamp(4px, 0.9dvh, 12px);
		}
		nav {
			width: min(78%, 340px);
		}
	}
	@media (orientation: portrait) and (max-height: 700px) {
		.home {
			padding-top: 42dvh;
			padding-bottom: env(safe-area-inset-bottom);
		}
	}
	@media (orientation: landscape) and (max-height: 520px) {
		.home {
			padding-bottom: env(safe-area-inset-bottom);
		}
		.title-block {
			width: min(44vw, 69dvh);
			gap: 4px;
		}
		nav {
			width: min(100%, 245px);
		}
		nav a {
			font-size: 0.82rem;
			min-height: 44px;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.title-block {
			animation: none;
		}
	}
</style>
