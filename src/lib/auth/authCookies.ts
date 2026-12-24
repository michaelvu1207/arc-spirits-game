import { parseCookieHeader, serializeCookieHeader, type CookieMethodsBrowser } from '@supabase/ssr';

// Only the browser singleton uses these accessors. auth-js emits INITIAL_SESSION
// in a detached promise, so a SecurityError reading document.cookie otherwise
// becomes an unhandled rejection. Keep "unreadable" distinct from "signed out".
// The SDK still owns encoding, chunking, expiry, attributes and all session data.
export let authCookiesBlocked = false;

export const browserAuthCookies: CookieMethodsBrowser = {
	getAll() {
		let header: string;
		try {
			header = document.cookie;
		} catch {
			authCookiesBlocked = true;
			return [];
		}
		authCookiesBlocked = !header && navigator.cookieEnabled === false;
		return parseCookieHeader(header).map(({ name, value }) => ({ name, value: value ?? '' }));
	},
	setAll(cookies) {
		for (const { name, value, options } of cookies) {
			document.cookie = serializeCookieHeader(name, value, options);
		}
	}
};
