import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { GoTrueClient, type Session, type SupabaseClient, type User } from '@supabase/supabase-js';
import { browserAuthFetch, protectRefreshResponse } from './authTransport';
import { invalidateSessionSnapshot, readSessionSnapshot } from './sessionSnapshot';

const invalidate = vi.hoisted(() => vi.fn(async (_resource: string) => {}));
vi.mock('$app/environment', () => ({ browser: true, dev: false }));
vi.mock('$app/navigation', () => ({ invalidate }));
vi.mock('./nativeOAuth', () => ({
	isNativeShell: () => false,
	runNativeOAuth: vi.fn(),
	capacitorOAuthDeps: () => ({})
}));

const user = (id: string) => ({ id, is_anonymous: false }) as User;
const profile = (id: string) => ({ id, display_name: id, is_anonymous: false });
const session = (id: string) => ({ user: user(id) }) as Session;
const failed = { data: { user: null }, error: new Error('offline') };

function fixture() {
	const getSession = vi.fn(async () => ({
		data: { session: session('A') as Session | null },
		error: null as Error | null
	}));
	const getUser = vi.fn(async () => ({
		data: { user: user('A') as User | null },
		error: null as Error | null
	}));
	const maybeSingle = vi.fn(async () => ({ data: profile('A'), error: null as Error | null }));
	const refreshSession = vi.fn(async () => ({ data: { session: session('A') }, error: null }));
	const signInAnonymously = vi.fn(async () => ({
		data: { session: session('guest') },
		error: null
	}));
	const signOut = vi.fn(async (_options: { scope: string }) => ({ error: null as Error | null }));
	const client = {
		auth: { getSession, getUser, refreshSession, signInAnonymously, signOut },
		from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) })
	} as unknown as SupabaseClient;
	return { client, getSession, getUser, maybeSingle, refreshSession, signInAnonymously, signOut };
}

beforeEach(() => {
	vi.resetModules();
	invalidate.mockReset();
	vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
	vi.stubGlobal('navigator', {});
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('session recovery', () => {
	test('a real SDK /user 503 (resolved error) never turns a returning player into a new guest', async () => {
		const { auth } = await import('./auth.svelte');
		const stored = JSON.stringify({
			...session('A'),
			access_token: 'fixture',
			refresh_token: 'fixture',
			expires_at: Math.floor(Date.now() / 1000) + 3600
		});
		const sdk = new GoTrueClient({
			url: 'https://unused.invalid/auth/v1',
			storageKey: 'audit',
			autoRefreshToken: false,
			detectSessionInUrl: false,
			storage: {
				getItem: (key) => (key === 'audit' ? stored : null),
				setItem() {},
				removeItem() {}
			},
			fetch: async () => new Response(null, { status: 503 })
		});
		const create = vi.spyOn(sdk, 'signInAnonymously');
		const client = { auth: sdk } as unknown as SupabaseClient;
		const result = await readSessionSnapshot(client);
		expect(result).toMatchObject({ authPending: true, user: null, profile: null });
		auth.sync(client, result.session, result.user, result.profile, result.authPending);
		await expect(auth.resolvePlayIdentity('Player')).rejects.toMatchObject({
			name: 'GuestIdentityUnavailable'
		});
		expect(create).not.toHaveBeenCalled();
	});

	test('distinguishes retryable refresh failure, same-account fallback and definitive sign-out', async () => {
		const { client, getSession, getUser } = fixture();
		await readSessionSnapshot(client);
		getSession.mockResolvedValueOnce({ data: { session: null }, error: new Error('busy') });
		expect(await readSessionSnapshot(client)).toMatchObject({
			authPending: true,
			user: { id: 'A' }
		});
		getUser.mockResolvedValueOnce(failed);
		expect(await readSessionSnapshot(client)).toMatchObject({
			authPending: true,
			user: { id: 'A' }
		});
		getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
		expect(await readSessionSnapshot(client)).toMatchObject({
			authPending: false,
			session: null,
			user: null,
			profile: null
		});
		expect(getUser).toHaveBeenCalledTimes(2);
	});

	test('a stale access token prompts one SDK refresh, not a refresh-event loop', async () => {
		const { client, getUser, refreshSession } = fixture();
		const expired = {
			data: { user: null },
			error: Object.assign(new Error('expired'), { status: 401 })
		};
		getUser.mockResolvedValueOnce(expired).mockResolvedValueOnce(expired);
		for (let i = 0; i < 2; i++) {
			expect(await readSessionSnapshot(client)).toMatchObject({ user: null, authPending: true });
			invalidateSessionSnapshot(client, session('A'));
		}
		expect(refreshSession).toHaveBeenCalledTimes(1);
		expect(await readSessionSnapshot(client)).toMatchObject({
			user: { id: 'A' },
			authPending: false
		});
	});

	test('neither a slow account switch nor mismatched verification can pair A with B', async () => {
		const { client, getSession, getUser, maybeSingle } = fixture();
		await readSessionSnapshot(client);
		getSession.mockResolvedValue({ data: { session: session('B') }, error: null });
		getUser.mockResolvedValueOnce(failed);
		for (let i = 0; i < 2; i++) {
			expect(await readSessionSnapshot(client)).toMatchObject({
				authPending: true,
				session: null,
				user: null,
				profile: null
			});
		}
		getUser.mockResolvedValue({ data: { user: user('B') }, error: null });
		expect(await readSessionSnapshot(client, profile('A'))).toMatchObject({
			user: { id: 'B' },
			profile: null,
			authPending: false,
			profilePending: true
		});
		maybeSingle.mockResolvedValueOnce({ data: profile('B'), error: null });
		expect(await readSessionSnapshot(client)).toMatchObject({
			profile: { id: 'B' },
			profilePending: false
		});
	});

	test('an unanswered lock only queues one read; the UI returns at four seconds and recovers late success', async () => {
		vi.useFakeTimers();
		const { client, getUser, getSession } = fixture();
		let release!: () => void;
		getUser.mockImplementationOnce(
			() =>
				new Promise((done) => {
					release = () => done({ data: { user: user('A') }, error: null });
				})
		);
		const first = readSessionSnapshot(client);
		await vi.advanceTimersByTimeAsync(4_000);
		expect((await first).authPending).toBe(true);
		for (let n = 0; n < 5; n++) expect((await readSessionSnapshot(client)).authPending).toBe(true);
		expect(getSession).toHaveBeenCalledTimes(1);
		expect(getUser).toHaveBeenCalledTimes(1);
		release();
		await vi.advanceTimersByTimeAsync(0);
		expect(await readSessionSnapshot(client)).toMatchObject({
			user: { id: 'A' },
			authPending: false
		});
		expect(getSession).toHaveBeenCalledTimes(1);
	});

	test('a late profile read is fenced by sign-out', async () => {
		const { client, maybeSingle, getSession } = fixture();
		let release!: () => void;
		maybeSingle.mockImplementationOnce(
			() =>
				new Promise((done) => {
					release = () => done({ data: profile('A'), error: null });
				})
		);
		const stale = readSessionSnapshot(client);
		await vi.waitFor(() => expect(maybeSingle).toHaveBeenCalled());
		invalidateSessionSnapshot(client, null);
		getSession.mockResolvedValue({ data: { session: null }, error: null });
		expect((await readSessionSnapshot(client)).authPending).toBe(false);
		release();
		expect(await stale).toMatchObject({ user: null, session: null, profile: null });
	});

	test('a sign-out broadcast can beat cookie removal without restoring the previous user', async () => {
		vi.useFakeTimers();
		const { client, getSession, getUser } = fixture();
		await readSessionSnapshot(client);
		getUser.mockClear();
		invalidateSessionSnapshot(client, null);
		// Firefox can still see the old cookie on the receiving tab even though
		// the sending tab already removed it. A valid /user reply would be stale.
		const reads = [readSessionSnapshot(client), readSessionSnapshot(client)];
		await vi.advanceTimersByTimeAsync(60);
		getSession.mockResolvedValue({ data: { session: null }, error: null });
		await vi.advanceTimersByTimeAsync(1_000);
		for (const result of await Promise.all(reads)) {
			expect(result).toMatchObject({ authPending: false, user: null, session: null });
		}
		expect(getUser).not.toHaveBeenCalled();
	});

	test('a new login supersedes a sign-out check still waiting for cookie removal', async () => {
		vi.useFakeTimers();
		const { client, getSession, getUser } = fixture();
		await readSessionSnapshot(client);
		invalidateSessionSnapshot(client, null);
		const old = readSessionSnapshot(client);
		await vi.advanceTimersByTimeAsync(5);
		invalidateSessionSnapshot(client, session('B'));
		getSession.mockResolvedValue({ data: { session: session('B') }, error: null });
		getUser.mockResolvedValue({ data: { user: user('B') }, error: null });
		expect(await readSessionSnapshot(client, profile('B'))).toMatchObject({
			authPending: false,
			user: { id: 'B' }
		});
		await vi.advanceTimersByTimeAsync(1_000);
		expect(await old).toMatchObject({ user: null, session: null });
		expect(await readSessionSnapshot(client, profile('B'))).toMatchObject({ user: { id: 'B' } });
	});

	test('a conflicting cookie only gets bounded local checks, then a fresh verification', async () => {
		vi.useFakeTimers();
		const { client, getSession, getUser } = fixture();
		invalidateSessionSnapshot(client, null);
		const unresolved = readSessionSnapshot(client);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(await unresolved).toMatchObject({ authPending: true, user: null });
		expect(getSession.mock.calls.length).toBeLessThanOrEqual(4);
		expect(getUser).not.toHaveBeenCalled();
		// A missed subsequent login notification must not block this tab forever.
		getSession.mockResolvedValue({ data: { session: session('B') }, error: null });
		getUser.mockResolvedValue({ data: { user: user('B') }, error: null });
		expect(await readSessionSnapshot(client, profile('B'))).toMatchObject({
			authPending: false,
			user: { id: 'B' }
		});
	});
});

describe('account operations', () => {
	test('concurrent first visits share a single guest signup and verify it before proceeding', async () => {
		const { auth } = await import('./auth.svelte');
		const { client, getSession, signInAnonymously } = fixture();
		auth.sync(client, null, null, null);
		getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
		invalidate.mockImplementation(async () =>
			auth.sync(client, session('guest'), user('guest'), profile('guest'))
		);
		await expect(
			Promise.all([auth.resolvePlayIdentity('A'), auth.resolvePlayIdentity('A')])
		).resolves.toEqual(['guest', 'guest']);
		expect(signInAnonymously).toHaveBeenCalledTimes(1);
	});

	test('a session created by another tab is reused inside the guest lock', async () => {
		const { auth } = await import('./auth.svelte');
		const { client, signInAnonymously } = fixture();
		auth.sync(client, null, null, null);
		vi.stubGlobal('navigator', {
			locks: { request: (_name: string, _opts: unknown, task: () => void) => task() }
		});
		invalidate.mockImplementation(async () =>
			auth.sync(client, session('A'), user('A'), profile('A'))
		);
		await expect(auth.resolvePlayIdentity('B')).resolves.toBe('A');
		expect(signInAnonymously).not.toHaveBeenCalled();
	});

	test('a cross-tab signup broadcast while waiting for the lock revalidates the stored ID', async () => {
		const { auth } = await import('./auth.svelte');
		const { client, signInAnonymously } = fixture();
		auth.sync(client, null, null, null);
		vi.stubGlobal('navigator', {
			locks: {
				request: (_name: string, _opts: unknown, task: () => Promise<string>) => {
					// The layout clears the old identity synchronously on SIGNED_IN.
					auth.sync(client, null, null, null, true);
					return task();
				}
			}
		});
		invalidate.mockImplementation(async () =>
			auth.sync(client, session('A'), user('A'), profile('A'))
		);
		await expect(auth.resolvePlayIdentity('B')).resolves.toBe('A');
		expect(invalidate).toHaveBeenCalledWith('supabase:auth');
		expect(signInAnonymously).not.toHaveBeenCalled();
	});

	test.each(['missing', 'unverified', 'changed'] as const)(
		'pending while waiting for a guest lock: reject a %s session without creating an account',
		async (reason) => {
			const { auth } = await import('./auth.svelte');
			const { client, getSession, signInAnonymously } = fixture();
			auth.sync(client, null, null, null);
			getSession.mockImplementationOnce(async () => {
				auth.sync(client, null, null, null, true);
				return { data: { session: reason === 'missing' ? null : session('A') }, error: null };
			});
			if (reason === 'changed') {
				invalidate.mockImplementation(async () =>
					auth.sync(client, session('B'), user('B'), profile('B'))
				);
			}
			await expect(auth.resolvePlayIdentity('Player')).rejects.toMatchObject({
				name: 'GuestIdentityUnavailable'
			});
			expect(signInAnonymously).not.toHaveBeenCalled();
		}
	);

	test('denied cookie persistence cannot advance a play action with an unverified session', async () => {
		const { auth } = await import('./auth.svelte');
		const { client, getSession } = fixture();
		auth.sync(client, null, null, null);
		getSession.mockResolvedValueOnce({ data: { session: null }, error: null });
		await expect(auth.resolvePlayIdentity('A')).rejects.toThrow('cookies');
	});

	test('storage quota cannot interrupt a new identity sync; a failed logout never reports success', async () => {
		const { auth } = await import('./auth.svelte');
		const { client, signOut } = fixture();
		vi.stubGlobal('localStorage', {
			setItem() {
				throw new DOMException('quota', 'QuotaExceededError');
			}
		});
		auth.sync(client, session('A'), user('A'), profile('A'));
		signOut.mockResolvedValueOnce({ error: new Error('network') });
		await expect(auth.signOut()).rejects.toThrow('network');
		expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
		expect(auth.displayName).toBe('A');
		await auth.signOutEverywhere();
		expect(signOut).toHaveBeenLastCalledWith({ scope: 'global' });
		expect(auth.user).toBeNull();
	});

	test('local sign-out can succeed on the device even when server revocation is unavailable', async () => {
		const { auth } = await import('./auth.svelte');
		const { client, signOut, getSession } = fixture();
		auth.sync(client, session('A'), user('A'), profile('A'));
		signOut.mockResolvedValue({ error: new Error('offline') });
		getSession.mockResolvedValue({ data: { session: null }, error: null });
		await auth.signOut();
		expect(auth.user).toBeNull();
		expect(auth.localSignOutOnly).toBe(true);
		auth.sync(client, session('B'), user('B'), profile('B'));
		expect(auth.localSignOutOnly).toBe(false);
		await expect(auth.signOutEverywhere()).rejects.toThrow('offline');
		expect(auth.user?.id).toBe('B');
	});

	test('a late sign-out result cannot wipe a newly verified account', async () => {
		const { auth } = await import('./auth.svelte');
		const { client, signOut } = fixture();
		auth.sync(client, session('A'), user('A'), profile('A'));
		const result = Promise.withResolvers<{ error: null }>();
		signOut.mockReturnValueOnce(result.promise);
		const signingOut = auth.signOut();
		auth.sync(client, session('B'), user('B'), profile('B'));
		result.resolve({ error: null });
		await signingOut;
		expect(auth.user?.id).toBe('B');
	});

	test('a pending empty snapshot cannot lift identity quarantine or create a guest', async () => {
		const { auth } = await import('./auth.svelte');
		const { client, signOut, signInAnonymously } = fixture();
		signOut.mockResolvedValue({ error: new Error('offline') });
		auth.sync(client, session('A'), user('A'), profile('A'));
		await auth.enterAuthQuarantine();
		auth.sync(client, null, null, null, true);
		expect(auth.isQuarantined).toBe(true);
		await expect(auth.resolvePlayIdentity('A')).rejects.toThrow();
		expect(signInAnonymously).not.toHaveBeenCalled();
	});
});

describe('auth transport', () => {
	const endpoint = 'https://unused.invalid/auth/v1/token?grant_type=refresh_token';
	test('only retryable refresh responses become SDK-retryable; genuine rejections stay intact', () => {
		for (const status of [408, 429, 500, 501, 505]) {
			expect(protectRefreshResponse(endpoint, new Response(null, { status })).status).toBe(503);
			expect(
				protectRefreshResponse('/auth/v1/token?grant_type=password', new Response(null, { status }))
					.status
			).toBe(status);
		}
		for (const status of [200, 400, 401, 403, 502, 503, 504]) {
			const response = new Response(null, { status });
			expect(protectRefreshResponse(endpoint, response)).toBe(response);
		}
	});
	test('rate limits suppress only refresh retries for this client and expire as specified', async () => {
		vi.useFakeTimers();
		const raw = vi.fn(
			async () => new Response(null, { status: 429, headers: { 'Retry-After': '12' } })
		);
		const fetcher = browserAuthFetch(raw);
		expect((await fetcher(endpoint)).status).toBe(503);
		expect((await fetcher(endpoint)).status).toBe(503);
		expect(raw).toHaveBeenCalledTimes(1);
		expect((await fetcher('/auth/v1/token?grant_type=password')).status).toBe(429);
		await browserAuthFetch(raw)(endpoint);
		expect(raw).toHaveBeenCalledTimes(3);
		await vi.advanceTimersByTimeAsync(12_000);
		await fetcher(endpoint);
		expect(raw).toHaveBeenCalledTimes(4);
	});
	test('the installed SDK keeps its session across a transient refresh 500 and succeeds on retry', async () => {
		vi.useFakeTimers();
		const expired = {
			...session('A'),
			access_token: 'fixture',
			refresh_token: 'fixture',
			expires_at: 1
		};
		const renewed = {
			...expired,
			expires_at: Math.floor(Date.now() / 1000) + 3600,
			expires_in: 3600
		};
		let stored = JSON.stringify(expired);
		const remove = vi.fn();
		const transport = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(new Response(null, { status: 500 }))
			.mockResolvedValueOnce(Response.json(renewed));
		const sdk = new GoTrueClient({
			url: 'https://unused.invalid/auth/v1',
			storageKey: 'audit',
			autoRefreshToken: false,
			detectSessionInUrl: false,
			storage: {
				getItem: (key) => (key === 'audit' ? stored : null),
				setItem: (key, value) => {
					if (key === 'audit') stored = value;
				},
				removeItem: remove
			},
			fetch: browserAuthFetch(transport)
		});
		const result = sdk.getSession();
		await vi.advanceTimersByTimeAsync(1_000);
		expect((await result).data.session?.user.id).toBe('A');
		expect(transport).toHaveBeenCalledTimes(2);
		expect(remove).not.toHaveBeenCalledWith('audit');
	});
	test('an auth fetch retains both a deadline and caller cancellation', async () => {
		const controller = new AbortController();
		let signal: AbortSignal | null | undefined;
		const wrapped = browserAuthFetch(async (_input, init) => {
			signal = init?.signal;
			return new Response(null);
		});
		await wrapped(endpoint, { signal: controller.signal });
		expect(signal).not.toBe(controller.signal);
		expect(signal?.aborted).toBe(false);
		controller.abort();
		expect(signal?.aborted).toBe(true);
	});
});
