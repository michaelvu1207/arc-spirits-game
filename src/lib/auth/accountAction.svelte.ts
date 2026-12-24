/**
 * One account UI action at a time. Supabase's web OAuth calls resolve as soon as
 * they *start* navigation. A second click before unload would replace the first
 * request's PKCE verifier. Keep that guard through navigation, but release it on
 * Back (including bfcache) or a blocked redirect. Never retry a mutation for the user.
 */
export class AccountAction {
	busy = $state(false);
	error = $state<string | null>(null);
	notice = $state<string | null>(null);
	#version = 0;
	#navigationTimer: ReturnType<typeof setTimeout> | undefined;

	async run(
		action: (isCurrent: () => boolean) => Promise<string | void>,
		{ redirect = false, failure }: { redirect?: boolean; failure?: string } = {}
	) {
		if (this.busy) return;
		const version = this.#version;
		const isCurrent = () => version === this.#version;
		this.busy = true;
		this.error = null;
		this.notice = null;
		try {
			const notice = await action(isCurrent);
			if (!isCurrent()) return;
			this.notice = notice ?? null;
			if (redirect) {
				this.#navigationTimer = setTimeout(() => {
					this.reset();
					this.error = 'Sign-in did not open. Please try again.';
				}, 15_000);
			}
		} catch (error) {
			if (!isCurrent()) return;
			this.error = failure ?? (error instanceof Error ? error.message : 'Something went wrong.');
		} finally {
			if (isCurrent() && this.#navigationTimer === undefined) this.busy = false;
		}
	}

	/** Drop late results and any pending redirect when the owner changes or leaves. */
	reset() {
		this.#version++;
		clearTimeout(this.#navigationTimer);
		this.#navigationTimer = undefined;
		this.busy = false;
		this.error = null;
		this.notice = null;
	}

	resume() {
		if (this.#navigationTimer !== undefined) this.reset();
	}
}

export const SIGN_OUT_FAILED = 'Could not confirm sign-out. Check your connection and try again.';

/** Unlike a claimed account, a guest cannot sign back into this seat later. */
export function confirmGuestSignOut(guest: boolean) {
	return (
		!guest ||
		window.confirm(
			'Sign out of this guest account? You will lose access to its progress and seats. To keep them, cancel and claim your account first.'
		)
	);
}
