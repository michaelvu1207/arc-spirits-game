import { redirect } from '@sveltejs/kit';
import { RECOVERY_RETURN, stageRecovery } from '../recovery.server';
import { finishAuthLink } from '../redirect';
import type { RequestHandler } from './$types';

/** OAuth / PKCE callback. The server client writes the session to cookies. */
export const GET: RequestHandler = async ({ url, locals, cookies }) => {
	const code = url.searchParams.get('code');
	const error = url.searchParams.get('error');
	if (error === 'access_denied') redirect(303, '/account?error=auth_cancelled');
	if (error || !code) redirect(303, '/account?error=auth_callback_failed');
	if (url.searchParams.get('next') === RECOVERY_RETURN) stageRecovery(cookies, url, 'pkce', code);
	return finishAuthLink(url, 'callback', async () =>
		locals.supabase.auth.exchangeCodeForSession(code)
	);
};
