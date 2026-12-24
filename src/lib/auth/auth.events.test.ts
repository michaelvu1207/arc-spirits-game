import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { GoTrueClient, type Session, type SupabaseClient, type User } from '@supabase/supabase-js';
import { readSessionSnapshot } from './sessionSnapshot';

vi.mock('$app/environment', () => ({ browser: true, dev: false }));
vi.mock('$env/dynamic/public', () => ({
	env: { PUBLIC_SUPABASE_URL: 'https://auth-test.invalid', PUBLIC_SUPABASE_ANON_KEY: 'emulator' }
}));
vi.mock('$app/navigation', () => ({ invalidate: vi.fn(async () => {}) }));
vi.mock('./nativeOAuth', () => ({ isNativeShell: () => false }));

const player = { id: 'player', is_anonymous: true, updated_at: 'unchanged' } as User;
const fresh = (n: number): Session => ({
	user: player,
	expires_at: Math.floor(Date.now() / 1000) + 3600,
	expires_in: 3600,
	access_token: 'fixture-' + n,
	refresh_token: 'fixture-' + n,
	token_type: 'bearer'
});
beforeEach(() => {
	vi.resetModules();
	vi.stubGlobal('navigator', {});
	vi.stubGlobal('BroadcastChannel', undefined);
	vi.stubGlobal('localStorage', { getItem: () => null, setItem() {}, removeItem() {} });
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

test('the real layout recovers blocked cookie access and preserves a guest on a canceled OAuth fragment', async () => {
	const cookie = 'sb-auth-test-auth-token=' + encodeURIComponent(JSON.stringify(fresh(1)));
	let blocked = false;
	let stored = cookie;
	const doc = {
		visibilityState: 'hidden',
		get cookie() {
			if (blocked) throw new DOMException('Cookie access denied', 'SecurityError');
			return stored;
		},
		set cookie(value: string) {
			stored = value;
		}
	};
	vi.stubGlobal('document', doc);
	vi.stubGlobal('window', {
		document: doc,
		addEventListener() {},
		removeEventListener() {},
		location: {
			href: 'https://game.invalid/account?error=auth_cancelled#error=access_denied&error_description=cancelled'
		}
	});
	const fetcher = vi.fn<typeof fetch>(async (input) => {
		if (String(input).includes('/auth/v1/user')) return Response.json(player);
		if (String(input).includes('/rest/v1/profiles')) return Response.json([]);
		throw new Error('Unexpected request');
	});
	vi.stubGlobal('fetch', fetcher);
	const { load } = await import('../../routes/+layout');
	const event = { data: null, depends() {}, fetch: fetcher } as unknown as Parameters<
		typeof load
	>[0];
	const initial = (await load(event)) as { supabase: SupabaseClient };
	expect(initial).toMatchObject({ user: { id: 'player' }, authPending: false });
	expect(doc.cookie).toBe(cookie);

	// auth-js emits INITIAL_SESSION outside the caller's try/catch.
	blocked = true;
	fetcher.mockClear();
	const onSession = vi.fn();
	const {
		data: { subscription }
	} = initial.supabase.auth.onAuthStateChange(onSession);
	try {
		expect(await load(event)).toMatchObject({ authPending: true });
		await vi.waitFor(() => expect(onSession).toHaveBeenCalledWith('INITIAL_SESSION', null));
		expect(fetcher).not.toHaveBeenCalled();
	} finally {
		subscription.unsubscribe();
	}
	blocked = false;
	expect(await load(event)).toMatchObject({ user: { id: 'player' }, authPending: false });
	expect(doc.cookie).toBe(cookie);
});

test('a two-hour fast clock cannot create a refresh → invalidate → refresh feedback loop', async () => {
	vi.useFakeTimers();
	const { auth } = await import('./auth.svelte');
	let refreshes = 0;
	const issued = () => ({
		...fresh(++refreshes),
		expires_at: Math.floor(Date.now() / 1000) - 3600
	});
	const initial = issued();
	let stored = JSON.stringify(initial);
	const sdk = new GoTrueClient({
		url: 'https://auth-test.invalid/auth/v1',
		storageKey: 'clock',
		autoRefreshToken: true,
		detectSessionInUrl: false,
		storage: {
			getItem: (key) => (key === 'clock' ? stored : null),
			setItem: (key, value) => {
				if (key === 'clock') stored = value;
			},
			removeItem() {}
		},
		fetch: async (input) => {
			if (String(input).includes('grant_type=refresh_token')) return Response.json(issued());
			if (String(input).includes('/auth/v1/user')) return Response.json(player);
			throw new Error('Unexpected request');
		}
	});
	const client = { auth: sdk } as unknown as SupabaseClient;
	const profile = { id: player.id, display_name: 'Player', is_anonymous: true };
	auth.sync(client, initial, player, profile);
	let reloads = 0;
	const {
		data: { subscription }
	} = sdk.onAuthStateChange((event, next) => {
		if (!auth.needsRevalidation(event, next)) return;
		reloads++;
		// Bound the negative case too: a regression must not hang the suite.
		if (reloads <= 10) void readSessionSnapshot(client, profile);
	});
	try {
		await vi.advanceTimersByTimeAsync(45_000);
		expect(refreshes).toBeGreaterThan(1);
		expect(refreshes).toBeLessThan(12);
		expect(reloads).toBe(0);
		expect(auth.user?.id).toBe(player.id);
		expect(auth.session?.access_token).not.toEqual(initial.access_token);
	} finally {
		subscription.unsubscribe();
		await sdk.stopAutoRefresh();
	}
});

test('same-account focus does not re-run layout, but account switches, profile updates and logout always do', async () => {
	const { auth } = await import('./auth.svelte');
	const client = {} as SupabaseClient;
	const session = fresh(1);
	auth.sync(client, session, player, null);
	for (let n = 0; n < 20; n++) expect(auth.needsRevalidation('SIGNED_IN', session)).toBe(false);
	expect(
		auth.needsRevalidation('SIGNED_IN', { ...session, user: { ...player, id: 'other' } })
	).toBe(true);
	expect(auth.needsRevalidation('USER_UPDATED', session)).toBe(true);
	expect(auth.needsRevalidation('SIGNED_OUT', null)).toBe(true);
	auth.sync(client, null, null, null, true);
	expect(auth.needsRevalidation('TOKEN_REFRESHED', session)).toBe(false);
	expect(auth.user).toBeNull();
	expect(auth.needsRevalidation('SIGNED_OUT', null)).toBe(true);
});
