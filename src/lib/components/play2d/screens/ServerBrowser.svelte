<script lang="ts">
	import { browser, dev } from '$app/environment';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import {
		fetchOpenRooms,
		createPlayRoom,
		joinPlayRoom,
		createDebugPlayRoom,
		sendPlayCommand,
		postPlayJson
	} from '$lib/stores/playStore.svelte';
	import type { RoomSummary } from '$lib/play/types';
	import { NAVIGATION_TIMER_OPTIONS, DEFAULT_NAVIGATION_DURATION_MS } from '$lib/play/types';
	import { formatRelative } from '$lib/features/stats/format';
	import { playMenuSfx } from '$lib/stores/menuAudio.svelte';
	import { auth } from '$lib/auth/auth.svelte';
	import { readPreference, writePreference } from '$lib/preferences';
	import { apiUrl } from '$lib/play/apiBase';
	import GameIcon from '$lib/components/GameIcon.svelte';
	import { LIVE_AI_LABEL } from '$lib/play/bots/liveModel.mjs';
	import crest from '$lib/assets/table/crescent.svg';

	interface Props {
		backHref?: string;
		backLabel?: string;
	}
	let { backHref = '/play', backLabel = 'Menu' }: Props = $props();

	const NAME_KEY = 'arc-player-name';
	/** How often the list silently re-polls while visible. */
	const REFRESH_MS = 15_000;

	let rooms = $state<RoomSummary[]>([]);
	let ready = $state(false);
	let loading = $state(true);
	let error = $state<string | null>(null);
	let listError = $state<string | null>(null);
	let roomCode = $state('');
	const enteredCode = $derived(roomCode.trim().toUpperCase());
	// Fence for the list poll: a slow response landing after a NEWER one (or after
	// unmount) must not regress the list, resurrect a cleared error, or clear a
	// newer poll's loading state. Each refresh claims the next sequence number and
	// only the latest may write.
	let refreshSeq = 0;
	let destroyed = false;
	// Unmount cancellation for the room-entering lanes (create / debug / join): the
	// navigation fence in the store stops OLDER navigations from clobbering NEWER
	// ones, but only this signal stops a navigation whose component is simply GONE —
	// aborted, the store neither installs/connects the room nor rejects with a real
	// error, and the dead handler's goto/error writes below are skipped explicitly.
	const unmount = new AbortController();
	let name = $state('');
	/** Holds a roomCode or 'create' while that action is in flight. */
	let busy = $state<string | null>(null);
	let nameError = $state(false);

	// The host can set up a room without leaving the list of open seats.
	let timerMs = $state<number | null>(DEFAULT_NAVIGATION_DURATION_MS);
	let aiCount = $state(0);
	let aiPlayers = $state(false);
	let showInvite = $state(false);
	let privateRoom = $state(false);
	// A private room is entered only by an invitation link. Where the site serves no
	// invitations (`invitations` in /api/play/config) nobody could ever join one, so the
	// switch is not offered.
	let invitations = $state(false);
	let nameInput = $state<HTMLInputElement | null>(null);
	const MAX_AI_PLAYERS = 5;

	const openLobbies = $derived(
		rooms
			.filter((r) => r.status === 'lobby')
			.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
	);
	const liveGames = $derived(
		rooms
			.filter((r) => r.status === 'active')
			.sort(
				(a, b) => Date.parse(b.startedAt ?? b.createdAt) - Date.parse(a.startedAt ?? a.createdAt)
			)
	);

	const hover = () => playMenuSfx('ui-hover', { volume: 0.4 });

	// A PERMANENT account's name is authoritative — locked here so it can't be spoofed.
	// Guests (anonymous / not-yet-signed-in) can still type a name freely.
	const accountName = $derived(auth.isPermanent ? (auth.displayName ?? '') : null);

	// Keep the field showing the account name reactively while signed in (it updates if
	// they rename on /account, and reverts to the typed guest name on sign-out).
	$effect(() => {
		if (accountName) name = accountName;
	});

	// Both Join and Create use this one name; a missing name must not open
	// a create-room form when the player meant to join someone else.
	function requireName(): string | null {
		if (accountName) return accountName;
		const trimmed = name.trim();
		if (!trimmed) {
			nameError = true;
			nameInput?.focus();
			return null;
		}
		nameError = false;
		return trimmed;
	}

	async function refresh() {
		const seq = ++refreshSeq;
		const current = () => !destroyed && seq === refreshSeq;
		// Only show the blocking loading state on the first load — the background poll must
		// not flicker the list.
		if (rooms.length === 0 && listError) loading = true;
		try {
			const next = await fetchOpenRooms();
			if (!current()) return; // an older poll never overwrites a newer list
			rooms = next;
			listError = null;
		} catch (e) {
			console.error('Failed to load rooms:', e);
			if (current()) listError = e instanceof Error ? e.message : 'Failed to load rooms';
		} finally {
			if (current()) loading = false;
		}
	}

	async function create() {
		if (busy) return;
		const typed = requireName();
		if (typed === null) return;
		error = null;
		busy = 'create';
		playMenuSfx('game-start', { volume: 0.8 });
		try {
			// Anonymous-first: a first-time guest becomes a real (owned) guest account here.
			const player = await auth.resolvePlayIdentity(typed);
			if (unmount.signal.aborted) return; // left the page — never install/goto
			const view = await createPlayRoom(player, {
				signal: unmount.signal,
				visibility: privateRoom && invitations ? 'private' : 'public'
			});
			const code = view.projection.roomCode;
			// Apply the selected settings as host commands before entering the lobby.
			// Best-effort: a hiccup here still lands us in a working room.
			try {
				if (unmount.signal.aborted) return;
				if (timerMs !== DEFAULT_NAVIGATION_DURATION_MS) {
					await sendPlayCommand({ type: 'setNavigationTimer', durationMs: timerMs });
				}
				for (let i = 0; i < aiCount; i++) {
					if (unmount.signal.aborted) return;
					await postPlayJson(`/api/play/sessions/${encodeURIComponent(code)}/bots/add`, {
						difficulty: 'ai'
					});
				}
			} catch (configErr) {
				console.warn('Room created; applying lobby config failed:', configErr);
			}
			if (unmount.signal.aborted) return;
			await goto(`/play/${encodeURIComponent(code)}${showInvite ? '?invite=1' : ''}`);
		} catch (e) {
			if (unmount.signal.aborted) return; // cancelled — no error, no state writes
			error = e instanceof Error ? e.message : 'Failed to create room.';
			busy = null;
		}
	}

	// ── Dev-only: spawn straight into the Awakening phase to test ability UX ──────
	const DEBUG_CLASSES = [
		'Root Druid',
		'Mountain Goat',
		'Forest Fairy',
		'Hero Ivern',
		'Star Traveler',
		'Hero Ironmane',
		'Dark Mystic',
		'Mystic',
		'Forest Queen',
		'Blacksmith',
		'Hero Mintyheart',
		'Raged Berserker',
		'Star Aligner',
		'Cursed Spirit',
		'Aurelion',
		'The Corruptor'
	];
	let debugClass = $state(DEBUG_CLASSES[0]);

	async function spawnDebug() {
		if (busy) return;
		busy = 'debug';
		playMenuSfx('game-start', { volume: 0.8 });
		try {
			const view = await createDebugPlayRoom(debugClass, name.trim() || 'Debug Player', {
				signal: unmount.signal
			});
			if (unmount.signal.aborted) return;
			await goto(`/play/${encodeURIComponent(view.projection.roomCode)}`);
		} catch (e) {
			if (unmount.signal.aborted) return;
			error = e instanceof Error ? e.message : 'Failed to spawn debug room.';
			busy = null;
		}
	}

	async function join(code: string) {
		if (busy || !/^[A-Z0-9]{6}$/.test(code)) return;
		error = null;
		const typed = requireName();
		if (typed === null) return;
		busy = code;
		playMenuSfx('game-start', { volume: 0.8 });
		try {
			const player = await auth.resolvePlayIdentity(typed);
			if (unmount.signal.aborted) return;
			await joinPlayRoom(code, player, { signal: unmount.signal });
			if (unmount.signal.aborted) return;
			await goto(`/play/${encodeURIComponent(code)}`);
		} catch (e) {
			if (unmount.signal.aborted) return;
			error = e instanceof Error ? e.message : 'Failed to join room.';
			busy = null;
		}
	}

	async function spectate(room: RoomSummary) {
		if (busy) return;
		// Spectating an in-progress game needs no seat claim — the room route loads it
		// read-only for any non-member. Just navigate.
		busy = room.roomCode;
		playMenuSfx('ui-click');
		try {
			await goto(`/play/${encodeURIComponent(room.roomCode)}`);
		} catch (e) {
			error = e instanceof Error ? e.message : 'Failed to open game.';
			busy = null;
		}
	}

	onMount(() => {
		// Signed-in users get their account name (the $effect above sets it); guests
		// restore their last-typed name.
		if (!accountName) name = readPreference(NAME_KEY) ?? '';
		ready = true;
		void refresh();
		void fetch(apiUrl('/api/play/config'))
			.then((res) => (res.ok ? res.json() : null))
			.then((config: { invitations?: unknown; aiPlayers?: unknown } | null) => {
				invitations = config?.invitations === true;
				aiPlayers = config?.aiPlayers === true;
			})
			.catch(() => {});
		const onVisibility = () => {
			if (document.visibilityState === 'visible' && !busy) void refresh();
		};
		if (browser) document.addEventListener('visibilitychange', onVisibility);
		const timer = setInterval(() => {
			// Don't thrash the list mid-navigation or while backgrounded.
			if (!busy && (!browser || document.visibilityState === 'visible')) void refresh();
		}, REFRESH_MS);
		return () => {
			// Unmount fences every in-flight poll (state writes AND its finally) AND
			// aborts any room-entering navigation still in flight: the store neither
			// installs nor connects its room, and the dead handlers here never goto.
			unmount.abort();
			destroyed = true;
			refreshSeq += 1;
			clearInterval(timer);
			if (browser) document.removeEventListener('visibilitychange', onVisibility);
		};
	});

	$effect(() => {
		// Persist GUEST names only — never let an edit clobber the account name in
		// storage (the auth store owns that mirror for signed-in users).
		if (!auth.isSignedIn) writePreference(NAME_KEY, name);
	});
</script>

<a
	class="game-btn ghost back"
	href={backHref}
	onpointerenter={hover}
	onclick={() => playMenuSfx('ui-back')}
>
	<GameIcon name="back" size={17} />
	{backLabel}
</a>
<section class="browser" aria-labelledby="browser-heading" inert={!ready}>
	<header class="heading">
		<img src={crest} width="48" height="48" alt="" />
		<h1 id="browser-heading">Custom Lobby</h1>
	</header>
	<div class="options">
		<label class="identity" data-testid="playing-as">
			<span>Playing as</span>
			<input
				class="field"
				bind:this={nameInput}
				data-testid="player-name"
				bind:value={name}
				oninput={() => (nameError = false)}
				maxlength="40"
				autocomplete="nickname"
				placeholder="Your name"
				aria-label="Playing as"
				aria-invalid={nameError}
				readonly={!!accountName}
				disabled={busy !== null}
			/>
		</label>
		{#if accountName}
			<a class="edit" href="/account" data-testid="player-name-locked">Edit account</a>
		{/if}
	</div>
	{#if nameError || error}
		<p class="action-error" role="alert">{nameError ? 'Enter a name to play.' : error}</p>
	{/if}
	<div class="tables">
		<section class="setup">
			<h2>Host a game</h2>
			<fieldset aria-label="Host a game" disabled={busy !== null}>
				<div class="timer-setting">
					<span id="timer-label">Navigation timer</span>
					<select
						class="field timer-select"
						aria-label="Navigation timer per round"
						bind:value={timerMs}
					>
						{#each NAVIGATION_TIMER_OPTIONS as opt (opt.label)}
							<option value={opt.ms}>{opt.label}</option>
						{/each}
					</select>
					<div class="timers" role="group" aria-labelledby="timer-label">
						{#each NAVIGATION_TIMER_OPTIONS as opt (opt.label)}
							<button
								type="button"
								class="game-pill"
								aria-pressed={timerMs === opt.ms}
								onclick={() => {
									playMenuSfx('ui-click');
									timerMs = opt.ms;
								}}>{opt.label}</button
							>
						{/each}
					</div>
				</div>
				{#if aiPlayers}
					<div class="stepper">
						<span>{LIVE_AI_LABEL} opponents</span>
						<button
							class="game-close"
							type="button"
							aria-label="Fewer AI opponents"
							disabled={!aiCount}
							onclick={() => {
								playMenuSfx('ui-click');
								aiCount--;
							}}>−</button
						>
						<span data-testid="sheet-bots" aria-live="polite">{aiCount}</span>
						<button
							class="game-close"
							type="button"
							aria-label="More AI opponents"
							disabled={aiCount >= MAX_AI_PLAYERS}
							onclick={() => {
								playMenuSfx('ui-click');
								aiCount++;
							}}>+</button
						>
					</div>
				{/if}
				{#if invitations}
					<label class="toggle">
						<input
							class="game-check"
							type="checkbox"
							bind:checked={privateRoom}
							data-testid="create-private-room"
						/>
						Private room · invitation required
					</label>
				{/if}
				<label class="toggle"
					><input class="game-check" type="checkbox" bind:checked={showInvite} />Show invite link</label
				>
				<button
					class="game-btn amber create-btn"
					type="button"
					data-testid="create-room"
					onclick={create}
					onpointerenter={hover}
				>
					{busy === 'create' ? 'Creating…' : 'Create Room'}
				</button>
			</fieldset>
		</section>

		<section class="browse">
			<div class="browse-head">
				<h2>Join a game</h2>
				<button
					class="game-close"
					type="button"
					title="Refresh rooms"
					aria-label="Refresh rooms"
					onclick={refresh}
					disabled={loading || busy !== null}
				>
					<GameIcon name="refresh" size={19} />
				</button>
			</div>
			<form
				class="by-code"
				onsubmit={(event) => {
					event.preventDefault();
					void join(enteredCode);
				}}
			>
				<input
					class="field"
					bind:value={roomCode}
					aria-label="Room code"
					data-testid="join-room-code"
					maxlength="6"
					placeholder="Room code"
					autocapitalize="characters"
					spellcheck="false"
					autocomplete="off"
					disabled={busy !== null}
				/>
				<button
					class="game-btn ghost"
					type="submit"
					data-testid="join-room"
					disabled={busy !== null || !/^[A-Z0-9]{6}$/.test(enteredCode)}
				>
					{busy === enteredCode ? 'Joining…' : 'Join'}
				</button>
			</form>
			{#if listError}
				<p class="action-error" role="alert">{listError}</p>
			{/if}
			{#if loading && !rooms.length}
				<p class="empty" role="status">Looking for rooms…</p>
			{:else if !rooms.length && !listError}
				<p class="empty">No open rooms or live games right now.</p>
			{:else}
				<div class="room-list" data-scrolls>
					{#each [openLobbies, liveGames] as group, i (i)}
						{#if group.length > 0}
							<h3 class="game-eyebrow small amber">{i === 0 ? 'Open lobbies' : 'Live games'}</h3>
							{#each group as room (room.roomCode)}
								{@const live = room.status === 'active'}
								{@const full = !live && room.occupiedSeats >= room.totalSeats}
								<button
									type="button"
									class="room"
									disabled={busy !== null || full}
									data-testid="room-{room.roomCode}"
									onpointerenter={hover}
									onclick={() => (live ? spectate(room) : join(room.roomCode))}
								>
									<span class="host">
										<strong>{room.hostName}</strong>
										<small
											>{room.roomCode} · {live
												? 'Round ' + room.round
												: (room.scenarioName ?? 'Arcane Abyss')} · {formatRelative(
												room.startedAt ?? room.createdAt
											)}</small
										>
									</span>
									<span class="count">{room.occupiedSeats}/{room.totalSeats}</span>
									<span class="verb"
										>{busy === room.roomCode
											? 'Opening…'
											: live
												? 'Watch'
												: full
													? 'Full'
													: 'Join'}</span
									>
								</button>
							{/each}
						{/if}
					{/each}
				</div>
			{/if}
		</section>
	</div>
	{#if dev}
		<details class="debug" data-testid="debug-spawn">
			<summary>Developer tools</summary>
			<select class="field" bind:value={debugClass} aria-label="Debug class">
				{#each DEBUG_CLASSES as cls (cls)}<option value={cls}>{cls}</option>{/each}
			</select>
			<button
				class="game-btn ghost"
				type="button"
				onclick={spawnDebug}
				disabled={busy !== null}
				data-testid="debug-spawn-btn"
			>
				{busy === 'debug' ? 'Spawning…' : 'Spawn Test Game'}
			</button>
		</details>
	{/if}
</section>

<style>
	.back {
		position: absolute;
		left: calc(var(--menu-edge) + env(safe-area-inset-left));
		top: var(--menu-top);
		text-decoration: none;
		padding-inline: 14px;
	}
	.browser {
		width: min(100%, 1030px);
		min-width: 0;
		margin: auto;
		padding: var(--menu-clearance) max(5vw, env(safe-area-inset-right))
			max(24px, env(safe-area-inset-bottom)) max(5vw, env(safe-area-inset-left));
	}
	.heading,
	.options,
	.identity,
	.browse-head,
	.by-code,
	.stepper,
	.toggle {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.heading {
		justify-content: center;
		gap: 14px;
		margin-bottom: clamp(12px, 2dvh, 24px);
	}
	h1,
	h2 {
		margin: 0;
		color: var(--menu-cream);
		font: normal 1.6rem/1.1 var(--font-display);
		letter-spacing: 0.04em;
	}
	h1 {
		font-size: clamp(2rem, 3.5vw, 3.2rem);
	}
	.options {
		justify-content: center;
		flex-wrap: wrap;
		gap: 6px 12px;
	}
	.identity {
		min-width: 0;
		color: var(--color-parchment);
		font-size: 0.95rem;
	}
	.identity span {
		flex: none;
	}
	.identity .field {
		width: min(54vw, 260px);
	}
	.edit {
		color: var(--menu-gold);
		display: grid;
		align-items: center;
		min-height: 44px;
	}
	.field {
		min-height: 44px;
		border-radius: 9px;
		border: 1px solid var(--menu-border);
		padding: 0 13px;
		min-width: 0;
		width: 100%;
		background: rgb(5 3 16 / 55%);
		font-size: 1rem;
		color: white;
	}
	.field[aria-invalid='true'] {
		border-color: #ff978e;
	}
	.field:focus-visible {
		outline: 2px solid var(--menu-gold);
		outline-offset: 2px;
	}
	.tables {
		display: grid;
		grid-template-columns: 1fr 1fr;
		margin-top: clamp(16px, 4dvh, 44px);
		border-top: 1px solid var(--menu-border);
		padding-top: clamp(16px, 3dvh, 32px);
	}
	.setup,
	.browse {
		min-width: 0;
	}
	.setup {
		padding-right: clamp(20px, 3.5vw, 54px);
	}
	.browse {
		padding-left: clamp(20px, 3.5vw, 54px);
		border-left: 1px solid var(--menu-border);
	}
	.setup h2,
	.browse-head {
		display: flex;
		align-items: center;
		min-height: 44px;
		margin-bottom: 14px;
	}
	.browse-head {
		justify-content: space-between;
	}
	fieldset {
		border: 0;
		min-width: 0;
		margin: 0;
		padding: 0;
	}
	.timer-setting,
	.toggle,
	.stepper,
	.empty,
	.count {
		font-size: 0.93rem;
		color: var(--color-parchment);
	}
	.timer-select {
		display: none;
	}
	.timers {
		display: flex;
		flex-wrap: wrap;
		gap: 7px;
		margin: 10px 0 14px;
	}
	.timers button {
		--pill: var(--menu-gold);
		min-width: 44px;
		flex: auto;
		padding-inline: 9px;
		font-variant-numeric: tabular-nums;
	}
	.stepper {
		margin-bottom: 6px;
		font-variant-numeric: tabular-nums;
	}
	.stepper span:first-child {
		margin-right: auto;
	}
	.stepper button:disabled {
		opacity: 0.5;
	}
	.toggle {
		min-height: 44px;
		cursor: pointer;
	}
	.create-btn {
		margin-top: 16px;
		width: 100%;
		min-height: 50px;
	}
	.by-code input {
		text-transform: uppercase;
		letter-spacing: 0.12em;
	}
	.by-code input::placeholder {
		text-transform: none;
		letter-spacing: normal;
	}
	.empty,
	.action-error {
		margin: 20px 0 0;
		line-height: 1.5;
	}
	.action-error {
		color: #ffb5b0;
		text-align: center;
		overflow-wrap: anywhere;
	}
	.room-list {
		max-height: clamp(190px, 34dvh, 450px);
		overflow-y: auto;
		touch-action: pan-y;
		overscroll-behavior: contain;
		scrollbar-width: thin;
	}
	.room-list h3 {
		margin: 22px 0 4px;
	}
	.room {
		width: 100%;
		min-height: 64px;
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto auto;
		align-items: center;
		text-align: left;
		gap: 12px;
		border-bottom: 1px solid var(--menu-border);
		cursor: pointer;
		padding: 7px 3px;
	}
	.room:hover:not(:disabled),
	.room:focus-visible {
		background: rgb(255 255 255 / 7%);
	}
	.room:disabled {
		opacity: 0.55;
		cursor: default;
	}
	.host {
		display: grid;
		gap: 4px;
	}
	.host strong,
	.host small {
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.host small {
		color: var(--color-parchment);
		font-size: 0.78rem;
	}
	.verb {
		color: var(--menu-gold);
		font-family: var(--font-display);
		letter-spacing: 0.06em;
	}
	.debug {
		margin-top: 20px;
		color: var(--color-fog);
		font-size: 0.83rem;
	}
	.debug summary {
		cursor: pointer;
		min-height: 44px;
		padding: 12px 0;
	}
	.debug select {
		width: auto;
	}
	@media (max-width: 960px), (max-height: 540px) {
		.timers {
			display: none;
		}
		.timer-setting {
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: 8px;
			margin-bottom: 6px;
		}
		.timer-select {
			display: block;
			width: auto;
			flex: none;
			cursor: pointer;
		}
	}
	@media (max-width: 720px) and (min-height: 541px), (max-width: 560px) {
		.browser {
			max-width: 520px;
		}
		.tables {
			grid-template-columns: 1fr;
			gap: 22px;
		}
		.setup,
		.browse {
			padding: 0;
			border: 0;
		}
		.browse {
			padding-top: 15px;
			border-top: 1px solid var(--menu-border);
		}
		.room-list {
			max-height: none;
			overflow-y: visible;
		}
		.heading img {
			width: 34px;
			height: 34px;
		}
	}
	@media (max-height: 540px) {
		.browser {
			padding: calc(var(--menu-top) + 4px) max(16px, env(safe-area-inset-right)) 10px
				max(16px, env(safe-area-inset-left));
		}
		.setup h2,
		.browse-head h2 {
			font-size: 1.25rem;
		}
		.setup {
			padding-right: 14px;
		}
		.browse {
			padding-left: 14px;
		}
		.toggle,
		.stepper,
		.empty,
		.timer-setting {
			font-size: 0.83rem;
		}
		.debug {
			margin-top: 8px;
		}
		.heading {
			margin: 0 auto 12px;
		}
		.heading img {
			width: 34px;
			height: 34px;
		}
		h1 {
			font-size: 1.8rem;
		}
		.tables {
			margin-top: 10px;
			padding-top: 6px;
		}
		.setup h2,
		.browse-head {
			margin-bottom: 4px;
		}
		.stepper {
			margin-bottom: 0;
		}
		.create-btn {
			margin-top: 6px;
			min-height: 44px;
		}
	}
	@media (max-height: 540px) and (max-width: 560px) {
		.browser {
			padding-top: var(--menu-clearance);
		}
		.setup,
		.browse {
			padding-inline: 0;
		}
	}
	/* On a short landscape screen share the top row with Menu and Settings.
	   Preserve the heading for assistive tech and the full 44px touch targets. */
	@media (min-width: 561px) and (max-height: 374px) {
		.heading {
			position: absolute;
			clip-path: inset(50%);
			width: 1px;
			height: 1px;
			overflow: hidden;
		}
		.options {
			margin-inline: 104px;
			flex-wrap: nowrap;
		}
		.identity .field {
			width: min(100%, 260px);
		}
		.identity:has(+ .edit) span {
			display: none;
		}
		.tables {
			margin-top: 6px;
			padding-top: 3px;
		}
	}
</style>
