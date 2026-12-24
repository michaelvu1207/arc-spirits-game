<script lang="ts">
	import { goto } from '$app/navigation';
	import { auth } from '$lib/auth/auth.svelte';
	import {
		AccountAction,
		confirmGuestSignOut,
		SIGN_OUT_FAILED
	} from '$lib/auth/accountAction.svelte';
	import { playMenuSfx } from '$lib/stores/menuAudio.svelte';
	import GameIcon from '$lib/components/GameIcon.svelte';
	import MenuPopover from './MenuPopover.svelte';
	import MatchHistoryOverlay from './MatchHistoryOverlay.svelte';

	let open = $state(false);
	let trigger: HTMLButtonElement;
	let showHistory = $state(false);
	const action = new AccountAction();
	const waiting = $derived(auth.pending || auth.isQuarantined);
	const busy = $derived(action.busy || waiting);

	// Inline display-name editing.
	let editingName = $state(false);
	let nameDraft = $state('');

	const displayName = $derived(auth.displayName ?? 'Nameless Spirit');
	const initial = $derived((auth.displayName ?? '?').slice(0, 1).toUpperCase());
	const userId = $derived(auth.user?.id ?? null);

	let owner: string | null | undefined;
	$effect(() => {
		if (owner !== userId) {
			action.reset();
			nameDraft = '';
			editingName = showHistory = open = false;
			owner = userId;
		}
	});

	const hover = () => playMenuSfx('ui-hover', { volume: 0.4 });
	const click = () => playMenuSfx('ui-click');

	function toggle() {
		open = !open;
		playMenuSfx(open ? 'ui-click' : 'ui-back');
		if (!open) editingName = false;
	}

	function close() {
		if (open) {
			playMenuSfx('ui-back');
			trigger.focus();
		}
		open = false;
		editingName = false;
	}

	function startEdit() {
		nameDraft = auth.displayName ?? '';
		action.error = null;
		editingName = true;
		click();
	}

	function saveName(e: SubmitEvent) {
		e.preventDefault();
		if (busy) return;
		return action.run(async (isCurrent) => {
			await auth.updateDisplayName(nameDraft);
			if (isCurrent()) editingName = false;
		});
	}

	function signOut() {
		if (busy || !confirmGuestSignOut(auth.isAnonymous)) return;
		return action.run(
			async () => {
				await auth.signOut();
				if (!auth.isSignedIn) {
					close();
					if (auth.localSignOutOnly) await goto('/account');
				}
			},
			{ failure: SIGN_OUT_FAILED }
		);
	}

	function openHistory() {
		click();
		showHistory = true;
		open = false;
	}

	function goAccount() {
		click();
		goto('/account');
	}
</script>

<div class="dock">
	<button
		bind:this={trigger}
		class="chip game-btn ghost"
		class:active={open}
		type="button"
		onclick={toggle}
		onpointerenter={hover}
		aria-haspopup="dialog"
		aria-expanded={open}
		data-testid="profile-dock"
	>
		{#if waiting}
			<span class="chip-name">Checking account…</span>
		{:else if auth.isSignedIn}
			<span class="avatar" aria-hidden="true">{initial}</span>
			<span class="chip-text">
				<span class="chip-name">{displayName}</span>
				<span class="chip-sub">{auth.isAnonymous ? 'Guest' : 'Profile'}</span>
			</span>
		{:else}
			<span class="avatar ghost" aria-hidden="true"><GameIcon name="account" size={19} /></span>
			<span class="chip-text">
				<span class="chip-name">Sign In</span>
			</span>
		{/if}
		<span class="chip-chevron" class:up={open} aria-hidden="true">▾</span>
	</button>
	{#if open}
		<MenuPopover label="Your profile" dismiss={close}>
			{#if waiting}
				<p class="signed-out-lead" role="status">Checking your session…</p>
				<button class="game-btn amber block" type="button" onclick={goAccount}>Account</button>
			{:else if auth.isSignedIn}
				<header class="pop-head">
					<span class="avatar lg" aria-hidden="true">{initial}</span>
					<div class="who">
						<div class="game-eyebrow small eyebrow">
							{auth.isAnonymous ? 'Guest Spirit' : 'Spirit'}
						</div>
						{#if editingName}
							<form class="name-form" onsubmit={saveName}>
								<input
									bind:value={nameDraft}
									maxlength="40"
									placeholder="Display name"
									aria-label="Display name"
									disabled={busy}
								/>
								<div class="name-actions">
									<button class="game-btn amber" type="submit" disabled={busy}>Save</button>
									<button
										class="game-btn ghost"
										type="button"
										onclick={() => (editingName = false)}
										disabled={busy}
									>
										Cancel
									</button>
								</div>
							</form>
						{:else}
							<button
								class="name-btn"
								type="button"
								disabled={busy}
								onclick={startEdit}
								title="Edit display name"
							>
								<span class="name">{displayName}</span>
								<span class="pencil" aria-hidden="true">✎</span>
							</button>
							<div class="who-sub">
								{#if auth.isAnonymous}
									<span class="tag guest">Guest account</span>
								{:else}
									<span class="tag real">{auth.email ?? 'Account'}</span>
								{/if}
							</div>
						{/if}
					</div>
				</header>

				<!-- Rating and cosmetics (rank, credits) are dropped with the minimal database. -->

				<nav class="actions" aria-label="Profile actions">
					<button class="act" type="button" onclick={openHistory} onpointerenter={hover}>
						<span class="lbl">Past Games</span>
						<span class="go" aria-hidden="true">→</span>
					</button>
					<button class="act" type="button" onclick={goAccount} onpointerenter={hover}>
						<span class="lbl">{auth.isAnonymous ? 'Claim Account' : 'Account Settings'}</span>
						<span class="go" aria-hidden="true">→</span>
					</button>
					<button
						class="act danger"
						type="button"
						onclick={signOut}
						onpointerenter={hover}
						disabled={busy}
					>
						<span class="lbl">Sign Out</span>
						<span class="go" aria-hidden="true">→</span>
					</button>
				</nav>
				{#if action.error}<span class="name-err" role="alert">{action.error}</span>{/if}
			{:else}
				<header class="pop-head solo">
					<div class="who">
						<div class="game-eyebrow small eyebrow">Account</div>
						<div class="name">Not signed in</div>
					</div>
				</header>
				<p class="signed-out-lead">
					Play as a guest, or sign in to keep your games and replays across devices.
				</p>
				<button
					class="game-btn amber block"
					type="button"
					onclick={goAccount}
					onpointerenter={hover}
				>
					Sign in / Create account
				</button>
			{/if}
		</MenuPopover>
	{/if}
</div>

{#if showHistory && userId && !waiting}
	<MatchHistoryOverlay
		{userId}
		displayName={auth.displayName}
		onClose={() => (showHistory = false)}
	/>
{/if}

<style>
	.dock {
		position: fixed;
		left: calc(var(--menu-edge) + env(safe-area-inset-left));
		top: var(--menu-top);
		z-index: 4;
	}
	.chip {
		gap: 9px;
		max-width: min(
			280px,
			100vw - 2 * var(--menu-edge) - 114px - env(safe-area-inset-left) - env(safe-area-inset-right)
		);
		padding: 0 14px;
		letter-spacing: 0.08em;
	}
	.chip.active {
		border-color: var(--menu-gold);
	}
	.avatar {
		display: grid;
		place-items: center;
		flex: none;
		width: 29px;
		height: 29px;
		border: 1px solid var(--menu-border);
		border-radius: 50%;
		background: #33293a;
		color: var(--menu-gold);
		font-family: var(--font-display);
	}
	.avatar.ghost {
		width: 20px;
		border: 0;
		color: inherit;
		background: transparent;
	}
	.avatar.lg {
		width: 44px;
		height: 44px;
		font-size: 1.35rem;
	}
	.chip-text {
		display: grid;
		text-align: left;
		min-width: 0;
		gap: 3px;
	}
	.chip-name,
	.name,
	.tag {
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}
	.chip-sub {
		font-family: var(--font-body);
		color: var(--color-parchment);
		font-size: 0.67rem;
		letter-spacing: 0;
		text-transform: none;
	}
	.chip-chevron {
		font: 0.9rem var(--font-body);
		color: var(--menu-gold);
	}
	.chip-chevron.up {
		transform: rotate(180deg);
	}
	.pop-head,
	.name-actions {
		display: flex;
		gap: 10px;
		align-items: center;
	}
	.who {
		flex: 1;
		min-width: 0;
	}
	.eyebrow {
		color: var(--menu-gold);
		margin-bottom: 5px;
	}
	.name-btn {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		max-width: 100%;
		cursor: pointer;
	}
	.name {
		font: 1.25rem var(--font-display);
	}
	.pencil {
		color: var(--menu-gold);
	}
	.tag,
	.signed-out-lead {
		display: block;
		color: var(--color-parchment);
		font-size: 0.88rem;
	}
	.name-form {
		display: grid;
		gap: 10px;
	}
	.name-form input {
		width: 100%;
		min-width: 0;
		min-height: 44px;
		padding: 8px;
		border: 1px solid var(--menu-border);
		border-radius: 8px;
		background: #080611;
	}
	.name-actions .game-btn {
		padding-inline: 0.75rem;
	}
	.name-err,
	.danger {
		color: #ffadae;
	}
	.actions {
		display: grid;
		margin-top: 14px;
		border-top: 1px solid var(--menu-border);
		padding-top: 6px;
	}
	.act {
		display: flex;
		align-items: center;
		justify-content: space-between;
		min-height: 44px;
		cursor: pointer;
		font-size: 0.92rem;
	}
	.act:hover,
	.name-btn:hover {
		color: var(--menu-gold);
	}
	.act:disabled {
		opacity: 0.5;
	}
	.signed-out-lead {
		margin: 12px 0 18px;
		line-height: 1.45;
	}
	.block {
		width: 100%;
		white-space: normal;
	}
	@media (max-width: 420px) {
		.chip {
			padding: 0 9px;
			gap: 6px;
		}
	}
</style>
