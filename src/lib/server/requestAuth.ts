import { error, type Handle, type RequestEvent } from '@sveltejs/kit';
import { createServerClient } from '@supabase/ssr';
import type { AuthError, SupabaseClient } from '@supabase/supabase-js';
import { env as publicEnv } from '$env/dynamic/public';
import { createRefreshGuard } from '$lib/auth/authTransport';
import { authCookieOptions } from '$lib/supabaseOrigin';

const VERIFY_MS = 6_000;
const TRANSPORT_MS = 12_000;

// Only a definite rejection of the credentials is equivalent to being signed out.
// In particular a failed /user MUST NOT turn a seated player into a spectator.
function rejectedCredentials(err: AuthError) {
	return err.status === 400 || err.status === 401 || err.status === 403 || err.status === 422;
}

async function verifiedUser(auth: SupabaseClient['auth'], token?: string) {
	const { data, error } = await auth.getUser(token);
	if (error) {
		if (rejectedCredentials(error)) return null;
		throw error;
	}
	if (typeof data.user?.id !== 'string' || !data.user.id.trim())
		throw new Error('Missing identity in Auth response');
	return data.user;
}

async function verify(event: RequestEvent) {
	const auth = event.locals.supabase.auth;
	const { data, error } = await auth.getSession();
	if (error && !rejectedCredentials(error)) throw error;
	if (!error && data.session) {
		// The cookie's user object is never authoritative. Only Auth identifies the user.
		const user = await verifiedUser(auth);
		if (user) return { session: { ...data.session, user }, user };
	}

	// A cookieless Capacitor request instead carries the access token in the header.
	const header = event.request.headers.get('authorization');
	const token = header?.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : null;
	return { session: null, user: token ? await verifiedUser(auth, token) : null };
}

function requestClient(event: RequestEvent, signal: AbortSignal) {
	const url = publicEnv.PUBLIC_SUPABASE_URL?.trim() || 'https://unconfigured.invalid';
	const key = publicEnv.PUBLIC_SUPABASE_ANON_KEY?.trim() || 'unconfigured-public-anon-key';
	const guard = createRefreshGuard();
	let privateHeadersSet = false;
	return createServerClient(url, key, {
		cookieOptions: authCookieOptions,
		global: {
			fetch: async (input, init) => {
				// The SDK can retry refreshes for another 30s. Do not send them after the
				// request has finished. PKCE and email callbacks also get a fetch deadline.
				if (signal.aborted) return new Response(null, { status: 503 });
				const blocked = guard.blocked(input);
				if (blocked) return blocked;
				const parent = init?.signal ?? (input instanceof Request ? input.signal : null);
				const signals = [signal, AbortSignal.timeout(TRANSPORT_MS)];
				if (parent) signals.push(parent);
				const response = await fetch(input, { ...init, signal: AbortSignal.any(signals) });
				return guard.response(input, response);
			}
		},
		cookies: {
			getAll: () => event.cookies.getAll(),
			setAll: (cookies, headers) => {
				if (signal.aborted) return;
				try {
					// A response rotating a session must not be cached, even on a redirect.
					if (!privateHeadersSet) {
						event.setHeaders(headers);
						privateHeadersSet = true;
					}
					for (const { name, value, options } of cookies) {
						// @supabase/ssr's browser client reads the shared session via document.cookie.
						event.cookies.set(name, value, { ...options, path: '/', httpOnly: false });
					}
				} catch {
					// A background SDK subscriber can outlive SvelteKit's ability to set headers.
					// Never let a late write become an unhandled rejection on the server.
				}
			}
		}
	});
}

/** Validate at most once per request, without caching identity across requests.
 *  Avoid creating an SDK client at all on public routes that never use it. */
export const supabaseHandle: Handle = async ({ event, resolve }) => {
	const lifetime = new AbortController();
	const signal = AbortSignal.any([event.request.signal, lifetime.signal]);
	let client: SupabaseClient | undefined;
	Object.defineProperty(event.locals, 'supabase', {
		get: () => (client ??= requestClient(event, signal))
	});

	async function checkSession() {
		// Bound the *whole* SDK operation: lock acquisition, refresh retries and /user.
		const timer = setTimeout(() => lifetime.abort(), VERIFY_MS);
		try {
			signal.throwIfAborted();
			const aborted = new Promise<never>((_, reject) => {
				signal.addEventListener('abort', () => reject(signal.reason), { once: true });
			});
			return await Promise.race([verify(event), aborted]);
		} catch {
			error(503, 'Sign-in is temporarily unavailable. Please try again.');
		} finally {
			clearTimeout(timer);
		}
	}
	let pending: ReturnType<typeof checkSession> | undefined;
	event.locals.safeGetSession = () => (pending ??= checkSession());

	try {
		return await resolve(event, {
			filterSerializedResponseHeaders: (name) =>
				name === 'content-range' || name === 'x-supabase-api-version'
		});
	} finally {
		lifetime.abort();
	}
};
