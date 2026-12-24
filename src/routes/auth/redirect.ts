import { redirect } from '@sveltejs/kit';
import { withinAuthDeadline } from '$lib/auth/sessionSnapshot';
import { isAuthRetryableFetchError } from '@supabase/supabase-js';

/** Never forward provider messages, codes, or hashes to the account URL. */
export async function finishAuthLink(
	url: URL,
	kind: 'callback' | 'confirm',
	exchange: () => Promise<{ error: { status?: number } | null }>
): Promise<never> {
	const failure = kind === 'callback' ? 'auth_callback_failed' : 'confirm_failed';
	const unavailable = '/account?error=auth_unavailable';
	// Bound the *whole* operation (including time behind an SDK refresh), not
	// just its fetch. requestAuth aborts the per-request client on return.
	const result = await withinAuthDeadline(exchange(), 15_000).catch(() => undefined);
	if (!result) {
		// An interrupted exchange may already have consumed its single-use code.
		// Do not blindly replay it or expose the thrown error.
		redirect(303, unavailable);
	}
	const { error } = result;
	if (error) {
		const temporary =
			isAuthRetryableFetchError(error) ||
			(error.status ?? 0) >= 500 ||
			error.status === 408 ||
			error.status === 429;
		redirect(303, temporary ? unavailable : '/account?error=' + failure);
	}

	const fallback = kind === 'callback' ? '/game' : '/account';
	const next = url.searchParams.get('next');
	if (
		!next?.startsWith('/') ||
		next.startsWith('//') ||
		next.includes('\\') ||
		!URL.canParse(next, url)
	) {
		redirect(303, fallback);
	}
	// The browser normalizes paths before navigating. Only hand it a local,
	// normalized path (including local query/hash for the intended destination).
	const target = new URL(next, url);
	if (target.origin !== url.origin || target.pathname.startsWith('//')) redirect(303, fallback);
	redirect(303, target.pathname + target.search + target.hash);
}
