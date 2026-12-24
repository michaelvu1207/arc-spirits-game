import { error, redirect } from '@sveltejs/kit';
import { withinAuthDeadline } from '$lib/auth/sessionSnapshot';
import { INVALID_RECOVERY, takeRecovery } from '../recovery.server';
import type { RequestHandler } from './$types';

/** This is deliberately not a general-purpose change-password endpoint. A
 * normal signed-in account still has to provide the current password. */
export const POST: RequestHandler = async ({ request, url, cookies, locals }) => {
	if (request.headers.get('origin') !== url.origin) error(403, 'Invalid request origin.');
	const form = await request.formData();
	const password = form.get('password');
	if (typeof password !== 'string' || password.length < 8 || password !== form.get('confirm'))
		redirect(303, INVALID_RECOVERY);
	const link = takeRecovery(cookies, form.get('recovery'));
	if (!link) redirect(303, INVALID_RECOVERY);

	// Use only the Auth SDK on this request. Never a service role, submitted
	// user id, existing login or a query flag as a substitute for verification.
	const reset = async () => {
		const auth = locals.supabase.auth;
		const { data, error } =
			link.kind === 'otp'
				? await auth.verifyOtp({ token_hash: link.value, type: 'recovery' })
				: await auth.exchangeCodeForSession(link.value);
		if (error || !data.user || data.user.is_anonymous || !data.session) return false;
		if (link.kind === 'pkce') {
			// The current SDK stores "recovery"; links requested before the
			// upgrade can still carry the old PASSWORD_RECOVERY verifier suffix.
			const kind = 'redirectType' in data ? data.redirectType : null;
			if (kind !== 'recovery' && kind !== 'PASSWORD_RECOVERY') return false;
		}
		const installed = await auth.getSession();
		if (installed.error || installed.data.session?.access_token !== data.session.access_token)
			return false;
		const result = await auth.updateUser({ password });
		return !result.error && result.data.user?.id === data.user.id;
	};
	// A lost acknowledgment is ambiguous. Do not retry a consumed link or
	// apply a password to whichever session happens to exist on a later request.
	const complete = await withinAuthDeadline(reset(), 20_000).catch(() => false);
	redirect(303, complete ? '/account?notice=password_updated' : INVALID_RECOVERY);
};
