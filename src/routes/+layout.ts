import { createBrowserClient, createServerClient, isBrowser } from '@supabase/ssr';
import { env as publicEnv } from '$env/dynamic/public';
import { authCookieOptions, supabaseUrl as resolveSupabaseUrl } from '$lib/supabaseOrigin';
import type { Session, User } from '@supabase/supabase-js';
import type { LayoutLoad } from './$types';

const capacitorBuild = import.meta.env.VITE_BUILD_TARGET === 'capacitor';

export const ssr = !capacitorBuild;

type RootServerData = {
	cookies?: { name: string; value: string }[];
	profile?: { id: string; display_name: string; is_anonymous: boolean } | null;
	isAdmin?: boolean;
};

/** How long the browser waits for Supabase before it shows the app anyway. */
const AUTH_WAIT_MS = 4_000;
const NO_ANSWER = Symbol('no answer');

/** The promise's value, or NO_ANSWER when it fails or takes longer than `ms`. */
function answerWithin<T>(promise: PromiseLike<T>, ms: number): Promise<T | typeof NO_ANSWER> {
	return new Promise((resolve) => {
		const timer = setTimeout(() => resolve(NO_ANSWER), ms);
		Promise.resolve(promise).then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			() => {
				clearTimeout(timer);
				resolve(NO_ANSWER);
			}
		);
	});
}

/** What this browser last knew about who is signed in (kept while Supabase does not answer). */
let lastKnown: { session: Session | null; user: User | null; profile: NonNullable<RootServerData['profile']> | null } = {
	session: null,
	user: null,
	profile: null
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
	const supabaseAnonKey = publicEnv.PUBLIC_SUPABASE_ANON_KEY?.trim() || 'unconfigured-public-anon-key';

	const supabase = isBrowser()
		? createBrowserClient(supabaseUrl, supabaseAnonKey, {
				global: { fetch },
				cookieOptions: authCookieOptions
			})
		: createServerClient(supabaseUrl, supabaseAnonKey, {
				global: { fetch },
				cookieOptions: authCookieOptions,
				cookies: { getAll: () => serverData?.cookies ?? [] }
			});

	// In a browser these calls can wait for ever (a stale auth lock left by a frozen tab, or a
	// connection that dropped mid-request), and while they wait the whole app stays dead: the
	// page is drawn but nothing answers a tap (Michael, 2026-11-29: "the game wouldn't open from
	// his browser again"). So the browser gives each a few seconds and then carries on with what
	// it last knew: the session cookie is still there and the server still knows who this is.
	// `authPending` says the answer is still owed; +layout.svelte asks again until it comes, and
	// nothing makes a new guest identity while it is owed (auth.svelte.ts).
	let session: Session | null;
	let user: User | null;
	let profile = serverData?.profile ?? null;
	let authPending = false;
	if (isBrowser()) {
		const sessionAnswer = await answerWithin(
			supabase.auth.getSession().then((r) => r.data.session),
			AUTH_WAIT_MS
		);
		const userAnswer =
			sessionAnswer === NO_ANSWER
				? NO_ANSWER
				: await answerWithin(
						supabase.auth.getUser().then((r) => r.data.user),
						AUTH_WAIT_MS
					);
		if (sessionAnswer === NO_ANSWER || userAnswer === NO_ANSWER) {
			authPending = true;
			session = sessionAnswer === NO_ANSWER ? lastKnown.session : sessionAnswer;
			user = lastKnown.user ?? session?.user ?? null;
			profile = profile ?? lastKnown.profile;
		} else {
			session = sessionAnswer;
			user = userAnswer;
		}
	} else {
		session = (await supabase.auth.getSession()).data.session;
		user = (await supabase.auth.getUser()).data.user;
	}

	if (!profile && user) {
		const profileQuery = supabase
			.from('profiles')
			.select('id, display_name, is_anonymous')
			.eq('id', user.id)
			.maybeSingle()
			.then((r) => r.data);
		const profileData = isBrowser() ? await answerWithin(profileQuery, AUTH_WAIT_MS) : await profileQuery;
		if (profileData === NO_ANSWER) {
			profile = lastKnown.profile?.id === user.id ? lastKnown.profile : null;
		} else {
			profile = profileData
				? {
						id: profileData.id,
						display_name: profileData.display_name ?? 'Nameless Spirit',
						is_anonymous: profileData.is_anonymous ?? false
					}
				: null;
		}
	}
	if (isBrowser() && !authPending) lastKnown = { session, user, profile };

	// Fetch the profile from the same Supabase client that restored the session.
	// This keeps the web build SSR-capable while also working in the Capacitor
	// shell, where there is no local SvelteKit server for root layout data.
	return {
		supabase,
		session,
		user,
		profile,
		/** True when Supabase did not answer in time and the values above are the last known ones. */
		authPending,
		isAdmin: serverData?.isAdmin ?? false
	};
};
