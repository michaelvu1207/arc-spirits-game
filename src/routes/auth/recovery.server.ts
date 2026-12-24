import { redirect, type Cookies } from '@sveltejs/kit';

const path = '/auth/recover';
const cookie = 'arc-recovery';
export const RECOVERY_RETURN = '/account/recover';
export const INVALID_RECOVERY = '/account?error=recovery_failed';

/**
 * Don't sign in a mail scanner, or consume an email link on a GET. Keep the
 * single-use credential out of page data, browser JS and the next URL. The
 * random form id only prevents a second tab's link replacing the first one's
 * target. Neither the id, the cookie nor an ordinary login authorizes a reset:
 * Auth must exchange the link successfully on that very POST.
 */
export function stageRecovery(
	cookies: Cookies,
	url: URL,
	kind: 'pkce' | 'otp',
	value: string
): never {
	if (!value || value.length > 1024 || !/^[a-zA-Z0-9._~-]+$/.test(value))
		redirect(303, INVALID_RECOVERY);
	const id = crypto.randomUUID();
	cookies.set(cookie, JSON.stringify({ id, kind, value }), {
		path,
		maxAge: 300,
		httpOnly: true,
		sameSite: 'strict',
		secure: url.protocol === 'https:'
	});
	redirect(303, '/account?recovery=' + id);
}

export function takeRecovery(cookies: Cookies, formId: FormDataEntryValue | null) {
	if (typeof formId !== 'string' || !formId) return null;
	try {
		const item = JSON.parse(cookies.get(cookie) ?? 'null');
		if (
			item?.id !== formId ||
			(item.kind !== 'pkce' && item.kind !== 'otp') ||
			typeof item.value !== 'string' ||
			!item.value
		)
			return null;
		cookies.delete(cookie, { path });
		return { kind: item.kind as 'pkce' | 'otp', value: item.value as string };
	} catch {
		return null;
	}
}
