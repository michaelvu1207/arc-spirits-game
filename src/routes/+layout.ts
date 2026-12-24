import { createBrowserClient, createServerClient, isBrowser } from '@supabase/ssr';
import { env as publicEnv } from '$env/dynamic/public';
import { authCookieOptions, supabaseUrl as resolveSupabaseUrl } from '$lib/supabaseOrigin';
import { browserAuthCookies } from '$lib/auth/authCookies';
import { browserAuthFetch } from '$lib/auth/authTransport';
import { readSessionSnapshot } from '$lib/auth/sessionSnapshot';
import type { LayoutLoad } from './$types';

const capacitorBuild = import.meta.env.VITE_BUILD_TARGET === 'capacitor';

export const ssr = !capacitorBuild;

type RootServerData = {
	cookies?: { name: string; value: string }[];
	profile?: { id: string; display_name: string; is_anonymous: boolean } | null;
	isAdmin?: boolean;
};

/**
 * Isomorphic Supabase auth client. On the browser it reads/writes the session
 * cookies directly (singleton-ish per load); during SSR it reuses the cookies the
 * server already parsed. `depends('supabase:auth')` lets `invalidate('supabase:auth')`
 * (fired on every auth state change) re-run this load so the session stays fresh.
 */
export const load: LayoutLoad = async ({ data, depends, fetch }) => {
	// EVERY build target re-runs this load on `invalidate('supabase:auth')` — the
	// Capacitor shell included. Skipping it there left `auth.session` null after an
	// in-app anonymous/email sign-in, so cross-origin play requests never carried
	// their Bearer token and 401'd until a full app restart.
	depends('supabase:auth');
	const serverData = data as unknown as RootServerData | undefined;
	const supabaseUrl = resolveSupabaseUrl();
	const supabaseAnonKey =
		publicEnv.PUBLIC_SUPABASE_ANON_KEY?.trim() || 'unconfigured-public-anon-key';

	const supabase = isBrowser()
		? createBrowserClient(supabaseUrl, supabaseAnonKey, {
				global: { fetch: browserAuthFetch(fetch) },
				// Web PKCE is exchanged by /auth/callback and /auth/confirm;
				// Capacitor handles deep links itself. Parsing callback fragments
				// a second time can erase the existing guest on provider cancellation.
				auth: { detectSessionInUrl: false },
				cookies: browserAuthCookies,
				cookieOptions: authCookieOptions
			})
		: createServerClient(supabaseUrl, supabaseAnonKey, {
				global: { fetch },
				cookieOptions: authCookieOptions,
				cookies: { getAll: () => serverData?.cookies ?? [] }
			});

	// Never trust a cookie's user object or pair it with another account's
	// profile. A slow/failed validation remains pending, not signed out.
	const snapshot = await readSessionSnapshot(supabase, serverData?.profile ?? null);
	return { supabase, ...snapshot, isAdmin: serverData?.isAdmin ?? false };
};
