import { redirect } from '@sveltejs/kit';
import type { EmailOtpType } from '@supabase/supabase-js';
import { stageRecovery } from '../recovery.server';
import { finishAuthLink } from '../redirect';
import type { RequestHandler } from './$types';

/** Email link verification (signup confirmation, magic link, email change, recovery). */
export const GET: RequestHandler = async ({ url, locals, cookies }) => {
	const token_hash = url.searchParams.get('token_hash');
	const type = url.searchParams.get('type') as EmailOtpType | null;
	if (!token_hash || !type || url.searchParams.has('error')) {
		redirect(303, '/account?error=confirm_failed');
	}
	if (type === 'recovery') stageRecovery(cookies, url, 'otp', token_hash);
	return finishAuthLink(url, 'confirm', async () =>
		locals.supabase.auth.verifyOtp({ token_hash, type })
	);
};
