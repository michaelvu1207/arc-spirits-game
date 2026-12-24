<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { page } from '$app/stores';
	import { goto, invalidate } from '$app/navigation';
	import { auth, type OAuthProvider } from '$lib/auth/auth.svelte';
	import { isNativeShell } from '$lib/auth/nativeOAuth';
	import { AccountAction, confirmGuestSignOut, SIGN_OUT_FAILED } from '$lib/auth/accountAction.svelte';

	type Mode = 'signin' | 'signup';
	let mode = $state<Mode>('signin');
	let switchingGuest = $state(false);
	let email = $state('');
	let password = $state('');
	let displayName = $state('');
	let newPassword = $state('');
	let newEmail = $state('');
	let currentPassword = $state('');
	let confirmation = $state('');
	let resetting = $state(false);
	const recovery = $derived($page.url.searchParams.get('recovery'));

	const action = new AccountAction();
	const waiting = $derived(auth.pending || auth.isQuarantined);
	const busy = $derived(action.busy || waiting);
	let disposed = false;
	onDestroy(() => {
		disposed = true;
		action.reset();
	});

	// Never carry another tab's previous account drafts or password fields into
	// the next session. A token refresh for the same player keeps edits intact.
	let owner: string | null | undefined;
	let savedName = '';
	$effect(() => {
		const userId = auth.user?.id ?? null;
		const nextName = auth.displayName ?? '';
		if (owner !== userId || untrack(() => displayName) === savedName) displayName = nextName;
		savedName = nextName;
		if (owner !== undefined && owner !== userId) {
			action.reset();
			email = password = newPassword = currentPassword = confirmation = newEmail = '';
			mode = 'signin';
			switchingGuest = false;
		}
		owner = userId;
	});

	// Only show known callback outcomes, never provider-supplied descriptions.
	const outcome = $derived($page.url.searchParams.get('error'));
	$effect(() => {
		if ($page.url.searchParams.get('notice') === 'password_updated')
			action.notice = 'Password updated.';
		if (outcome === 'recovery_failed')
			action.error =
				'We could not confirm the reset. Try signing in with the new password, or request a fresh link and open it in the same browser.';
		else if (outcome === 'auth_callback_failed')
			action.error = 'Sign-in could not be completed. Please try again.';
		else if (outcome === 'confirm_failed')
			action.error = 'That confirmation link is invalid or expired.';
		else if (outcome === 'auth_cancelled') action.notice = 'Sign-in cancelled.';
		else if (outcome === 'auth_unavailable') {
			action.error =
				'The sign-in service did not respond. Please try again or request a new email link.';
		}
	});

	// Signing OUT first would strand the guest even if provider sign-in failed.
	// Switching is explicit and never reuses a draft from the claim form.
	function showExistingAccount(show: boolean) {
		if (busy) return;
		action.reset();
		mode = 'signin';
		email = password = '';
		switchingGuest = show;
	}

	function submitCredentials(e: SubmitEvent) {
		e.preventDefault();
		if (busy) return;
		return action.run(async (isCurrent) => {
			if (mode === 'signin') {
				await auth.signInEmail(email, password);
			} else {
				const address = email.trim();
				const result = await auth.signUpEmail(address, password, displayName || 'Nameless Spirit');
				if (!result.session) {
					if (isCurrent()) password = '';
					return `Check ${address} for a confirmation link to finish creating your account.`;
				}
			}
			// The store only resolves after confirming the expected signed-in user.
			if (!disposed && !waiting && auth.isPermanent) await goto('/play');
		});
	}

	function claimAccount(e: SubmitEvent) {
		e.preventDefault();
		if (busy) return;
		return action.run(async (isCurrent) => {
			await auth.linkEmailPassword(email, password);
			if (isCurrent()) password = '';
			return 'Check your inbox to confirm your email — then your account is permanent.';
		});
	}

	// Claiming a guest links to its current UID, never a separate sign-in.
	function oauth(provider: OAuthProvider, claim = false) {
		if (busy) return;
		return action.run(
			() => (claim ? auth.linkOAuthProvider(provider) : auth.signInWithProvider(provider)),
			{ redirect: !isNativeShell() }
		);
	}

	function saveName(e: SubmitEvent) {
		e.preventDefault();
		if (busy) return;
		return action.run(async () => {
			await auth.updateDisplayName(displayName);
			return 'Display name updated.';
		});
	}

	function resetPassword() {
		if (busy) return;
		return action.run(async () => {
			const address = email.trim();
			if (!address) throw new Error('Enter your email above first.');
			await auth.sendPasswordReset(address);
			// Do not confirm whether the address has an account.
			return `If an account exists for ${address}, a password reset link is on its way. Open it in this browser.`;
		});
	}

	function doSignOut(everywhere = false) {
		if (busy || !confirmGuestSignOut(auth.isAnonymous)) return;
		return action.run(
			async () => {
				if (everywhere) await auth.signOutEverywhere();
				else await auth.signOut();
				if (auth.localSignOutOnly) return;
				return everywhere ? 'Signed out on all devices.' : 'Signed out.';
			},
			{ failure: SIGN_OUT_FAILED }
		);
	}

	// Password step-up stays mandatory. Don't continue a multi-step operation
	// if the authenticated account switched or the page went away mid-request.
	function changePassword(e: SubmitEvent) {
		e.preventDefault();
		if (busy) return;
		return action.run(async (isCurrent) => {
			const replacement = newPassword;
			await auth.reauthenticate(currentPassword);
			if (!isCurrent() || waiting) return;
			await auth.changePassword(replacement);
			if (isCurrent()) newPassword = currentPassword = '';
			return 'Password updated.';
		});
	}

	function changeEmail(e: SubmitEvent) {
		e.preventDefault();
		if (busy) return;
		return action.run(async (isCurrent) => {
			const address = newEmail.trim();
			await auth.changeEmail(address);
			if (isCurrent()) newEmail = '';
			return `Confirmation sent. Check ${address} (and your current inbox) to finish the change.`;
		});
	}

	function deleteAccount() {
		if (busy) return;
		if (!currentPassword) {
			action.notice = null;
			action.error = 'Enter your current password to confirm account deletion.';
			return;
		}
		if (
			!confirm(
				'Permanently delete your account? This cannot be undone. Your game history is kept but anonymized.'
			)
		)
			return;
		return action.run(async (isCurrent) => {
			await auth.reauthenticate(currentPassword);
			if (!isCurrent() || waiting) return;
			await auth.deleteAccount();
			if (!disposed && !auth.isSignedIn) await goto('/play');
		});
	}

	const initial = $derived((auth.displayName ?? '?').slice(0, 1).toUpperCase());
</script>

<svelte:window
	onpageshow={() => {
		action.resume();
		resetting = false;
	}}
/>

<svelte:head><title>Account | Arc Spirits</title></svelte:head>

<main class="auth">
	<a class="back" href="/play">← Play</a>

	<div class="shell">
		<header class="brand">
			<div class="eyebrow">Arc Spirits</div>
			<h1 class="title brand-flame-text">
				{auth.isSignedIn && !switchingGuest && !recovery ? 'Profile' : 'Account'}
			</h1>
		</header>

		{#if auth.localSignOutOnly && !auth.isSignedIn}
			<p class="msg notice" role="status" data-testid="local-signout">
				Signed out on this device. The server did not confirm session revocation.
			</p>
		{/if}
		{#if action.error}
			<p class="msg error" role="alert" data-testid="auth-error">{action.error}</p>
		{/if}
		{#if action.notice}
			<p class="msg notice" role="status" data-testid="auth-notice">{action.notice}</p>
		{/if}

		{#if recovery}
			<section class="card" data-testid="password-recovery">
				<h2>Choose a new password</h2>
				<p class="lead">
					Use at least 8 characters. Finish within five minutes of opening your email link.
				</p>
				<form
					class="stack"
					method="post"
					action="/auth/recover"
					onsubmit={(event) => {
						if (resetting || newPassword !== confirmation) event.preventDefault();
						else resetting = true;
					}}
				>
					<input type="hidden" name="recovery" value={recovery} />
					<input
						class="input"
						type="password"
						name="password"
						autocomplete="new-password"
						bind:value={newPassword}
						minlength="8"
						required
						placeholder="New password"
						aria-label="New password"
					/>
					<input
						class="input"
						type="password"
						name="confirm"
						autocomplete="new-password"
						bind:value={confirmation}
						minlength="8"
						required
						placeholder="Confirm password"
						aria-label="Confirm password"
					/>
					{#if confirmation && newPassword !== confirmation}
						<p class="msg error" role="alert">The two passwords don’t match.</p>
					{/if}
					<button
						class="btn-primary"
						type="submit"
						disabled={resetting || newPassword.length < 8 || newPassword !== confirmation}
						>{resetting ? 'Updating…' : 'Set password'}</button
					>
					<a class="link" href="/account">Cancel</a>
				</form>
			</section>
		{:else if waiting}
			<section class="card" data-testid="account-checking">
				<p class="lead" role="status">
					{auth.isQuarantined
						? 'Sign-out could not be verified. Reconnect and try again.'
						: 'Checking your session. We’ll retry automatically.'}
				</p>
				<button
					class="btn-ghost"
					type="button"
					disabled={action.busy}
					onclick={() => action.run(() => invalidate('supabase:auth'))}>Retry now</button
				>
			</section>
		{:else if auth.isSignedIn && !(auth.isAnonymous && switchingGuest)}
			<!-- ───────────── Signed in ───────────── -->
			<section class="card" data-testid="account-signed-in">
				<div class="who">
					<span class="avatar">{initial}</span>
					<div class="who-text">
						<div class="who-name" data-testid="account-displayname">
							{auth.displayName ?? 'Nameless Spirit'}
						</div>
						{#if auth.isAnonymous}
							<span class="badge guest">Guest account</span>
						{:else}
							<span class="badge real">{auth.email ?? 'Account'}</span>
						{/if}
					</div>
				</div>

				<form class="row" onsubmit={saveName}>
					<input
						class="input"
						disabled={busy}
						bind:value={displayName}
						maxlength="40"
						placeholder="Display name"
						aria-label="Display name"
						data-testid="displayname-input"
					/>
					<button class="btn-ghost" type="submit" disabled={busy} data-testid="displayname-save"
						>Save</button
					>
				</form>
			</section>
			<!-- Cosmetic loadout (shop / progression) is dropped with the minimal database. -->

			{#if auth.isAnonymous}
				<!-- Claim flow: attach a real identity to the same uid → keep all progress. -->
				<section class="card" data-testid="claim-card">
					<h2>Claim your account</h2>
					<p class="lead">
						Add an email + password (or a provider) to make your guest account permanent and keep
						your stats across devices.
					</p>
					<form class="stack" onsubmit={claimAccount}>
						<input
							class="input"
							disabled={busy}
							bind:value={email}
							type="email"
							placeholder="you@email.com"
							autocomplete="email"
							data-testid="claim-email"
							required
						/>
						<input
							class="input"
							disabled={busy}
							bind:value={password}
							type="password"
							placeholder="Password (min 8 chars)"
							autocomplete="new-password"
							minlength="8"
							data-testid="claim-password"
							required
						/>
						<button class="btn-primary" type="submit" disabled={busy} data-testid="claim-submit"
							>{busy ? 'Linking…' : 'Claim account'}</button
						>
					</form>
					<div class="oauth">
						<button
							class="oauth-btn"
							disabled={busy}
							type="button"
							onclick={() => oauth('google', true)}
							data-testid="oauth-google">Google</button
						>
						<button
							class="oauth-btn"
							disabled={busy}
							type="button"
							onclick={() => oauth('apple', true)}
							data-testid="oauth-apple">Apple</button
						>
						<button
							class="oauth-btn"
							disabled={busy}
							type="button"
							onclick={() => oauth('discord', true)}
							data-testid="oauth-discord">Discord</button
						>
					</div>
					<button
						class="link"
						type="button"
						disabled={busy}
						onclick={() => showExistingAccount(true)}
						data-testid="guest-existing-account">I already have an account</button
					>
				</section>
			{/if}

			{#if auth.isPermanent}
				<!-- Advanced security tucked into a disclosure so the page stays simple. -->
				<details class="manage" data-testid="manage-card">
					<summary>Manage account</summary>
					<div class="manage-body">
						<input
							class="input"
							disabled={busy}
							bind:value={currentPassword}
							type="password"
							placeholder="Current password (required below)"
							autocomplete="current-password"
							data-testid="current-password"
						/>
						<form class="row" onsubmit={changePassword}>
							<input
								class="input"
								disabled={busy}
								bind:value={newPassword}
								type="password"
								placeholder="New password"
								autocomplete="new-password"
								minlength="8"
								data-testid="new-password"
							/>
							<button
								class="btn-ghost"
								type="submit"
								disabled={busy || newPassword.length < 8 || !currentPassword}
								data-testid="change-password">Update</button
							>
						</form>
						<form class="row" onsubmit={changeEmail}>
							<input
								class="input"
								disabled={busy}
								bind:value={newEmail}
								type="email"
								placeholder="New email"
								autocomplete="email"
								data-testid="new-email"
							/>
							<button
								class="btn-ghost"
								type="submit"
								disabled={busy || !newEmail}
								data-testid="change-email">Send</button
							>
						</form>
						<div class="manage-actions">
							<button
								class="link"
								type="button"
								onclick={() => doSignOut(true)}
								disabled={busy}
								data-testid="signout-everywhere">Sign out everywhere</button
							>
							<button
								class="link danger"
								type="button"
								onclick={deleteAccount}
								disabled={busy}
								data-testid="delete-account">Delete account</button
							>
						</div>
					</div>
				</details>
			{/if}

			<button
				class="btn-primary block"
				type="button"
				onclick={() => doSignOut()}
				disabled={busy}
				data-testid="signout">Sign out</button
			>
		{:else}
			<section class="card">
				{#if auth.isAnonymous && switchingGuest}
					<h2>Sign in to an existing account</h2>
					<p class="lead" data-testid="guest-switch-warning">
						Signing in replaces this guest on this device. Guest progress and seats won’t transfer.
						To keep them, go back and claim the guest account instead.
					</p>
					<button
						class="link"
						type="button"
						disabled={busy}
						onclick={() => showExistingAccount(false)}
						data-testid="keep-guest">Go back to my guest account</button
					>
				{:else}
					<div class="seg" role="tablist">
						<button
							class="seg-btn"
							disabled={busy}
							class:active={mode === 'signin'}
							role="tab"
							aria-selected={mode === 'signin'}
							type="button"
							onclick={() => (mode = 'signin')}
							data-testid="tab-signin">Sign in</button
						>
						<button
							class="seg-btn"
							disabled={busy}
							class:active={mode === 'signup'}
							role="tab"
							aria-selected={mode === 'signup'}
							type="button"
							onclick={() => (mode = 'signup')}
							data-testid="tab-signup">Create account</button
						>
					</div>
				{/if}
				<form class="stack" onsubmit={submitCredentials}>
					{#if mode === 'signup'}
						<input
							class="input"
							disabled={busy}
							bind:value={displayName}
							maxlength="40"
							placeholder="Display name"
							autocomplete="nickname"
							data-testid="signup-name"
						/>
					{/if}
					<input
						class="input"
						disabled={busy}
						bind:value={email}
						type="email"
						placeholder="you@email.com"
						autocomplete="email"
						data-testid="auth-email"
						required
					/>
					<input
						class="input"
						disabled={busy}
						bind:value={password}
						type="password"
						placeholder="Password"
						autocomplete={mode === 'signup' ? 'new-password' : 'current-password'}
						minlength="8"
						data-testid="auth-password"
						required
					/>
					<button class="btn-primary" type="submit" disabled={busy} data-testid="auth-submit">
						{busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : 'Create account'}
					</button>
				</form>

				{#if mode === 'signin'}
					<button
						class="link"
						type="button"
						onclick={resetPassword}
						disabled={busy}
						data-testid="forgot">Forgot password?</button
					>
				{/if}

				<div class="divider"><span>or</span></div>

				<div class="oauth">
					<button
						class="oauth-btn"
						disabled={busy}
						type="button"
						onclick={() => oauth('google')}
						data-testid="oauth-google">Google</button
					>
					<button
						class="oauth-btn"
						disabled={busy}
						type="button"
						onclick={() => oauth('apple')}
						data-testid="oauth-apple">Apple</button
					>
					<button
						class="oauth-btn"
						disabled={busy}
						type="button"
						onclick={() => oauth('discord')}
						data-testid="oauth-discord">Discord</button
					>
				</div>
			</section>

			{#if !switchingGuest}
				<p class="foot">
					No account needed to play — head to <a href="/play">Play</a> and jump in as a guest. Create
					an account anytime to save your stats.
				</p>
			{/if}
		{/if}
	</div>
</main>

<style>
	.auth {
		min-height: 100vh;
		min-height: 100dvh;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		padding: clamp(56px, 9vh, 96px) 20px clamp(40px, 7vh, 72px);
		position: relative;
	}

	.back {
		position: absolute;
		top: clamp(18px, 4vh, 32px);
		left: clamp(16px, 4vw, 36px);
		font-family: var(--font-display);
		font-size: 0.78rem;
		letter-spacing: 0.22em;
		text-transform: uppercase;
		color: var(--color-fog);
		text-decoration: none;
		transition:
			color 180ms ease,
			transform 180ms ease;
	}
	.back:hover {
		color: var(--color-bone);
		transform: translateX(-3px);
	}

	.shell {
		width: 100%;
		max-width: 400px;
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	/* ── Brand header ─────────────────────────────────────── */
	.brand {
		text-align: center;
		margin-bottom: 4px;
	}
	.eyebrow {
		font-family: var(--font-display);
		font-size: 0.66rem;
		letter-spacing: 0.34em;
		text-transform: uppercase;
		color: var(--brand-cyan);
		margin-bottom: 8px;
	}
	.title {
		font-family: var(--font-display);
		font-size: clamp(2.2rem, 8vw, 3rem);
		line-height: 0.9;
		letter-spacing: 0.03em;
		text-transform: uppercase;
		margin: 0;
		filter: drop-shadow(0 6px 30px rgba(123, 29, 255, 0.45));
	}

	/* ── Card ─────────────────────────────────────────────── */
	.card {
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: 22px;
		border-radius: 16px;
		border: 1px solid var(--color-aether);
		background: linear-gradient(180deg, rgba(20, 12, 36, 0.92), rgba(10, 6, 20, 0.94));
		box-shadow: 0 30px 80px -32px rgba(0, 0, 0, 0.85);
	}
	h2 {
		font-family: var(--font-display);
		font-size: 1rem;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--color-bone);
		margin: 0;
	}
	.lead {
		color: var(--color-fog);
		font-size: 0.84rem;
		line-height: 1.55;
		margin: 0;
	}

	/* ── Segmented mode toggle ────────────────────────────── */
	.seg {
		display: flex;
		gap: 4px;
		padding: 4px;
		border-radius: 11px;
		border: 1px solid var(--color-mist);
		background: rgba(8, 5, 16, 0.6);
	}
	.seg-btn {
		flex: 1;
		padding: 9px 8px;
		border: none;
		border-radius: 8px;
		background: transparent;
		color: var(--color-fog);
		font-family: var(--font-display);
		font-size: 0.74rem;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		cursor: pointer;
		transition:
			color 160ms ease,
			background 160ms ease;
	}
	.seg-btn.active {
		background: var(--gradient-flame);
		color: #fff;
	}

	/* ── Inputs & rows ────────────────────────────────────── */
	.stack {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.row {
		display: flex;
		gap: 10px;
	}
	.row .input {
		flex: 1;
	}
	.input {
		width: 100%;
		padding: 12px 14px;
		border-radius: 10px;
		border: 1px solid var(--color-mist);
		background: rgba(8, 5, 16, 0.6);
		color: var(--color-bone);
		font: inherit;
		font-size: 0.92rem;
		transition: border-color 160ms ease;
	}
	.input::placeholder {
		color: var(--color-whisper);
	}
	.input:focus {
		outline: none;
		border-color: var(--brand-magenta);
	}

	/* Global .btn-primary / .btn-ghost are used directly; these add layout helpers. */
	.btn-ghost {
		flex: none;
		white-space: nowrap;
	}
	.block {
		width: 100%;
		justify-content: center;
	}

	/* ── Divider + OAuth ──────────────────────────────────── */
	.divider {
		display: flex;
		align-items: center;
		gap: 12px;
		color: var(--color-whisper);
		font-size: 0.72rem;
		letter-spacing: 0.2em;
		text-transform: uppercase;
	}
	.divider::before,
	.divider::after {
		content: '';
		flex: 1;
		height: 1px;
		background: var(--color-mist);
	}
	.oauth {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 8px;
	}
	.oauth-btn {
		padding: 11px 6px;
		border-radius: 9px;
		border: 1px solid var(--color-mist);
		background: rgba(8, 5, 16, 0.4);
		color: var(--color-parchment);
		font-family: var(--font-display);
		font-size: 0.74rem;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		cursor: pointer;
		transition:
			border-color 160ms ease,
			color 160ms ease;
	}
	.oauth-btn:disabled,
	.seg-btn:disabled {
		opacity: 0.55;
		cursor: progress;
	}
	.oauth-btn:hover:not(:disabled) {
		border-color: var(--brand-magenta);
		color: var(--brand-magenta-soft);
	}

	/* ── Who (signed in) ──────────────────────────────────── */
	.who {
		display: flex;
		align-items: center;
		gap: 14px;
	}
	.avatar {
		display: grid;
		place-items: center;
		width: 52px;
		height: 52px;
		flex: none;
		border-radius: 50%;
		background: var(--gradient-flame);
		color: #fff;
		font-family: var(--font-display);
		font-size: 1.4rem;
		box-shadow: 0 0 16px -2px rgba(255, 43, 199, 0.55);
	}
	.who-text {
		min-width: 0;
	}
	.who-name {
		font-family: var(--font-display);
		font-size: 1.3rem;
		letter-spacing: 0.02em;
		color: var(--color-bone);
		line-height: 1.1;
	}
	.badge {
		display: inline-block;
		margin-top: 6px;
		font-family: var(--font-mono);
		font-size: 0.72rem;
		padding: 2px 8px;
		border-radius: 4px;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.badge.guest {
		background: rgba(36, 212, 255, 0.16);
		color: var(--brand-cyan);
	}
	.badge.real {
		background: rgba(32, 224, 193, 0.14);
		color: var(--brand-teal);
	}

	/* ── Manage disclosure ────────────────────────────────── */
	.manage {
		border-radius: 16px;
		border: 1px solid var(--color-mist);
		background: rgba(10, 6, 20, 0.5);
		overflow: hidden;
	}
	.manage summary {
		list-style: none;
		cursor: pointer;
		padding: 15px 20px;
		font-family: var(--font-display);
		font-size: 0.8rem;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: var(--color-fog);
		display: flex;
		align-items: center;
		justify-content: space-between;
		transition: color 160ms ease;
	}
	.manage summary::-webkit-details-marker {
		display: none;
	}
	.manage summary::after {
		content: '+';
		font-size: 1.1rem;
		color: var(--brand-magenta-soft);
	}
	.manage[open] summary::after {
		content: '−';
	}
	.manage summary:hover {
		color: var(--color-bone);
	}
	.manage-body {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 4px 20px 20px;
	}
	.manage-actions {
		display: flex;
		justify-content: space-between;
		gap: 12px;
		margin-top: 6px;
		padding-top: 12px;
		border-top: 1px solid var(--color-mist);
	}

	/* ── Links & messages ─────────────────────────────────── */
	.link {
		align-self: flex-start;
		background: none;
		border: none;
		padding: 0;
		color: var(--brand-magenta-soft);
		font-family: var(--font-body);
		font-size: 0.82rem;
		cursor: pointer;
	}
	.link:hover {
		color: var(--brand-magenta);
	}
	.link.danger {
		color: var(--color-blood, #c41a3d);
	}
	.link:disabled {
		opacity: 0.5;
		cursor: progress;
	}

	.foot {
		text-align: center;
		color: var(--color-fog);
		font-size: 0.82rem;
		line-height: 1.55;
		margin: 0;
	}
	.foot a {
		color: var(--brand-magenta-soft);
	}

	.msg {
		padding: 11px 14px;
		border-radius: 10px;
		font-size: 0.85rem;
		margin: 0;
	}
	.msg.error {
		border-left: 3px solid var(--color-blood, #c41a3d);
		background: rgba(196, 26, 61, 0.18);
		color: var(--color-bone);
	}
	.msg.notice {
		border-left: 3px solid var(--brand-teal);
		background: rgba(32, 224, 193, 0.12);
		color: var(--color-bone);
	}

	/* Sign-in as a full graphic poster: sharp fields, no centered app card. */
	.auth {
		display: grid;
		grid-template-columns: minmax(420px, 560px) minmax(240px, 1fr);
		align-items: center;
		justify-content: stretch;
		padding: clamp(72px, 9vh, 110px) clamp(32px, 7vw, 112px) clamp(40px, 6vh, 72px);
		background: #050310;
		overflow-x: hidden;
		overflow-y: auto;
	}
	.auth::before,
	.auth::after {
		content: '';
		position: absolute;
		pointer-events: none;
	}
	.auth::before {
		right: -12vw;
		top: -8vh;
		width: 54vw;
		height: 116vh;
		background: #24104d;
		clip-path: polygon(42% 0, 100% 0, 100% 100%, 8% 88%, 30% 48%);
	}
	.auth::after {
		right: 3vw;
		bottom: 5vh;
		width: 25vw;
		height: 19vh;
		background: #24d4ff;
		opacity: 0.38;
		clip-path: polygon(12% 0, 100% 20%, 80% 100%, 0 72%);
	}
	.back,
	.shell {
		position: relative;
		z-index: 1;
	}
	.back {
		position: absolute;
		top: max(24px, env(safe-area-inset-top));
		left: max(24px, env(safe-area-inset-left));
		width: max-content;
		padding: 8px 34px 8px 12px;
		background: #20104a;
		color: #fff;
		clip-path: polygon(0 0, 90% 0, 100% 50%, 90% 100%, 0 100%);
	}
	.back:hover {
		transform: none;
		background: #24d4ff;
		color: #080311;
	}
	.shell {
		grid-column: 1;
		width: 100%;
		max-width: 520px;
		gap: 12px;
	}
	.brand {
		text-align: left;
	}
	.title {
		font-size: clamp(3rem, 6vw, 5rem);
		color: #ff2bc7;
		background: none;
		-webkit-text-fill-color: currentColor;
		filter: none;
		text-shadow: none;
	}
	.card {
		gap: 12px;
		padding: 18px;
		border: 0;
		border-radius: 0;
		background: #100725;
		box-shadow: none;
		clip-path: polygon(0 0, 94% 0, 100% 7%, 100% 93%, 92% 100%, 0 100%);
	}
	.seg {
		gap: 2px;
		padding: 0;
		border: 0;
		border-radius: 0;
		background: transparent;
	}
	.seg-btn,
	.seg-btn.active {
		border-radius: 0;
		background: #28115b;
		clip-path: polygon(0 0, 92% 0, 100% 50%, 92% 100%, 0 100%);
	}
	.seg-btn.active {
		background: #d515aa;
	}
	.input {
		border: 0;
		border-bottom: 3px solid #24d4ff;
		border-radius: 0;
		background: #090416;
	}
	.oauth-btn,
	.btn-ghost,
	.btn-primary {
		border-radius: 0;
		clip-path: polygon(0 0, 91% 0, 100% 50%, 91% 100%, 0 100%);
	}
	.avatar {
		border-radius: 0;
		background: #d515aa;
		box-shadow: none;
		clip-path: polygon(25% 5%, 75% 5%, 100% 50%, 75% 95%, 25% 95%, 0 50%);
	}
	.badge {
		border-radius: 0;
		background: #28115b;
	}
	.msg {
		border-radius: 0;
	}

	@media (orientation: landscape) and (max-height: 650px) {
		.auth {
			grid-template-columns: minmax(360px, 520px) minmax(180px, 1fr);
			align-items: start;
			padding: 52px 7vw 24px;
		}
		.title {
			font-size: clamp(2.5rem, 10vh, 3.6rem);
		}
		.eyebrow {
			margin-bottom: 4px;
		}
		.card {
			gap: 9px;
			padding: 14px 16px;
		}
		.seg-btn {
			padding-block: 7px;
		}
		.input {
			padding-block: 10px;
		}
		.oauth-btn {
			padding-block: 9px;
		}
		.foot {
			font-size: 0.74rem;
			line-height: 1.35;
		}
	}

	@media (max-width: 760px) and (orientation: portrait) {
		.auth {
			display: flex;
			align-items: stretch;
			padding: 76px 20px 36px;
		}
		.shell {
			margin-inline: auto;
		}
	}
</style>
