import type { Session, SupabaseClient, User } from '@supabase/supabase-js';
import { authCookiesBlocked } from './authCookies';
import type { Profile } from './auth.svelte';

type Snapshot = {
	session: Session | null;
	user: User | null;
	profile: Profile | null;
	authPending: boolean;
	profilePending: boolean;
};

const signedOut: Snapshot = {
	session: null,
	user: null,
	profile: null,
	authPending: false,
	profilePending: false
};
const unknown = { ...signedOut, authPending: true };

/** The UI must stay usable even if another tab is frozen while holding a Web Lock. */
export function withinAuthDeadline<T>(operation: Promise<T>, ms = 4_000): Promise<T | undefined> {
	return new Promise((resolve, reject) => {
		const timeout = setTimeout(() => resolve(undefined), ms);
		operation.then(
			(value) => {
				clearTimeout(timeout);
				resolve(value);
			},
			(error) => {
				clearTimeout(timeout);
				reject(error);
			}
		);
	});
}

type Check = {
	current: Snapshot;
	done: boolean;
	wait: Promise<void | undefined>;
};

type ClientState = { last: Snapshot; check?: Check; confirmSignOut?: boolean };
const clients = new WeakMap<SupabaseClient, ClientState>();
const refreshAfter = new WeakMap<SupabaseClient, number>();

/** Fence late reads on sign-out, account switch or a newly installed token. */
export function invalidateSessionSnapshot(client: SupabaseClient, session: Session | null) {
	const last = clients.get(client)?.last;
	clients.set(client, {
		last: last?.user && last.user.id === session?.user?.id ? last : signedOut,
		confirmSignOut: session === null
	});
}

async function verify(client: SupabaseClient, check: Check, provided: Profile | null) {
	// auth-js normally RESOLVES {data, error} on offline/5xx. Only an error-free
	// empty local session means "signed out"; a failed lookup never means "new guest".
	const stored = await client.auth.getSession();
	const state = clients.get(client);
	if (stored.error || authCookiesBlocked || state?.check !== check) return;
	const session = stored.data.session;
	if (state.confirmSignOut) {
		state.confirmSignOut = false;
		if (session) {
			// A Firefox tab can receive SIGNED_OUT before it sees the shared
			// cookie disappear. Don't send the stale token to /user: it can
			// still validate and resurrect the profile after the cookie is gone.
			// Recheck only on this conflict, within the existing single-flight
			// read. A newer auth event supersedes us; persistent ambiguity stays
			// pending until the layout's next independent verification.
			for (const delay of [25, 100, 300]) {
				await new Promise((resolve) => setTimeout(resolve, delay));
				if (clients.get(client)?.check !== check) return;
				const next = await client.auth.getSession();
				if (next.error || authCookiesBlocked || clients.get(client)?.check !== check) return;
				if (!next.data.session) {
					check.current = signedOut;
					return;
				}
			}
			return;
		}
	}
	if (!session) {
		check.current = signedOut;
		return;
	}
	if (check.current.user?.id !== session.user?.id) check.current = unknown;

	const { data, error } = await client.auth.getUser();
	if (clients.get(client)?.check !== check) return;
	if (error?.status === 401 || error?.code === 'bad_jwt') {
		// A clock-skewed tab can send a stale access token even before the
		// SDK's refresh window. Use the current stored refresh token (never a
		// captured one), then let the SDK event or retry tick re-verify. Avoid
		// a refresh event loop if the service keeps rejecting the new token.
		check.current = unknown;
		if (Date.now() >= (refreshAfter.get(client) ?? 0)) {
			refreshAfter.set(client, Date.now() + 60_000);
			await client.auth.refreshSession();
		}
		return;
	}
	if (error || !data.user?.id) return;
	const user = data.user;
	if (user.id !== session.user?.id) {
		// Another tab changed the account between the two reads.
		check.current = unknown;
		return;
	}

	refreshAfter.delete(client);
	const knownProfile = provided?.id === user.id ? provided : null;
	check.current = {
		session: { ...session, user },
		user,
		profile: knownProfile ?? (check.current.profile?.id === user.id ? check.current.profile : null),
		authPending: false,
		profilePending: !knownProfile
	};
	if (knownProfile) return;

	const result = await client
		.from('profiles')
		.select('id, display_name, is_anonymous')
		.eq('id', user.id)
		.maybeSingle();
	if (result.error || (result.data && result.data.id !== user.id)) return;
	const profile = result.data;
	check.current = {
		...check.current,
		profile: profile
			? {
					id: user.id,
					display_name: profile.display_name ?? 'Nameless Spirit',
					is_anonymous: profile.is_anonymous ?? false
				}
			: null,
		profilePending: false
	};
}

/**
 * One check per Supabase client (a browser singleton, or a fresh per-request
 * server client). A timeout releases the UI, NOT the underlying operation. Retry
 * ticks reuse that same wait instead of adding more work behind the SDK lock.
 * If a slow answer arrives after the deadline, the next tick can still use it.
 */
export async function readSessionSnapshot(
	client: SupabaseClient,
	provided: Profile | null = null
): Promise<Snapshot> {
	let state = clients.get(client);
	if (!state) {
		state = { last: signedOut };
		clients.set(client, state);
	}
	// If a timed-out operation subsequently FAILED, the next online/retry
	// signal should start a fresh read, not just replay the stale failure.
	if (
		state.check?.done &&
		(state.check.current.authPending || state.check.current.profilePending)
	) {
		state.last = state.check.current;
		state.check = undefined;
	}
	if (!state.check) {
		const check: Check = {
			current: { ...state.last, authPending: true },
			done: false,
			wait: Promise.resolve()
		};
		state.check = check;
		check.wait = withinAuthDeadline(
			verify(client, check, provided)
				.catch(() => {
					// A rejected SDK call is also indeterminate. Keep only the
					// last coherent snapshot, or the verified user if profile failed.
				})
				.finally(() => {
					check.done = true;
				})
		);
	}
	const check = state.check;
	await check.wait;
	if (clients.get(client) !== state) return unknown;
	if (check.done && state.check === check) state.check = undefined;
	state.last = check.current;
	return check.current;
}
