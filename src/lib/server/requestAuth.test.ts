import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { supabaseHandle } from './requestAuth';

vi.mock('$env/dynamic/public', () => ({
	env: { PUBLIC_SUPABASE_URL: 'https://test.invalid', PUBLIC_SUPABASE_ANON_KEY: 'emulator' }
}));

// Exercise the installed Supabase SDK against an in-memory cookie jar and stubbed
// transport: HTTP errors often RESOLVE with {error}, not a rejected promise.
const fetchAuth = vi.fn<typeof fetch>();
const user = { id: 'player' };
const session = () => ({
	access_token: 'fixture',
	refresh_token: 'fixture',
	expires_in: 3600,
	expires_at: Math.floor(Date.now() / 1000) + 3600,
	user
});

function request(mode: 'absent' | 'active' | 'expired', bearer = false) {
	const data = { ...session(), user: { id: 'cached' } };
	if (mode === 'expired') data.expires_at = 1;
	const jar = new Map<string, string>();
	if (mode !== 'absent') jar.set('sb-test-auth-token', JSON.stringify(data));
	const getAll = vi.fn(() => Array.from(jar, ([name, value]) => ({ name, value })));
	const set = vi.fn((name: string, value: string) => {
		if (!value) jar.delete(name);
		else jar.set(name, value);
	});
	const setHeaders = vi.fn();
	const controller = new AbortController();
	const event = {
		locals: {},
		request: new Request('https://game.invalid/api/play/sessions/room/view', {
			headers: bearer ? { Authorization: 'Bearer fixture' } : {},
			signal: controller.signal
		}),
		cookies: { getAll, set },
		setHeaders
	} as unknown as RequestEvent;

	async function run(read = true) {
		let result: Awaited<ReturnType<App.Locals['safeGetSession']>> | undefined;
		await supabaseHandle({
			event,
			resolve: async ({ locals }) => {
				if (read) {
					const [first, second] = await Promise.all([
						locals.safeGetSession(),
						locals.safeGetSession()
					]);
					expect(first).toBe(second);
					result = first;
				}
				return new Response(null);
			}
		});
		return result;
	}
	function status() {
		return run().then(
			() => 200,
			(error) => error.status
		);
	}
	return { run, status, controller, getAll, set, setHeaders, jar };
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal('fetch', fetchAuth.mockReset());
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('server request identity', () => {
	test('a public route never invokes refresh, even when an expired cookie is present', async () => {
		const page = request('expired');
		await page.run(false);
		await vi.advanceTimersByTimeAsync(100);
		expect(page.getAll).not.toHaveBeenCalled();
		expect(fetchAuth).not.toHaveBeenCalled();
	});

	test('anonymous access stays anonymous; only Auth can provide an identity, once per request', async () => {
		await expect(request('absent').run()).resolves.toEqual({ session: null, user: null });
		expect(fetchAuth).not.toHaveBeenCalled();
		fetchAuth.mockResolvedValueOnce(Response.json(user));
		await expect(request('active').run()).resolves.toMatchObject({ user, session: { user } });
		expect(fetchAuth).toHaveBeenCalledTimes(1);
		fetchAuth.mockResolvedValueOnce(
			Response.json({ message: 'Invalid credentials' }, { status: 401 })
		);
		await expect(request('active').run()).resolves.toEqual({ user: null, session: null });
		expect(fetchAuth).toHaveBeenCalledTimes(2);
	});

	test.each([408, 429, 500, 503])(
		'temporary /user status %i does not downgrade the room view or try another identity',
		async (status) => {
			fetchAuth.mockResolvedValueOnce(Response.json({ message: 'Upstream details' }, { status }));
			const room = request('active', true);
			await expect(room.run()).rejects.toMatchObject({
				status: 503,
				body: { message: 'Sign-in is temporarily unavailable. Please try again.' }
			});
			expect(fetchAuth).toHaveBeenCalledTimes(1);
			expect(room.set).not.toHaveBeenCalled();
		}
	);

	test('a cookieless client verifies its bearer and also fails closed on an outage', async () => {
		fetchAuth.mockResolvedValueOnce(Response.json(user));
		await expect(request('absent', true).run()).resolves.toEqual({ user, session: null });
		fetchAuth.mockResolvedValueOnce(new Response(null, { status: 503 }));
		await expect(request('absent', true).run()).rejects.toMatchObject({ status: 503 });
	});

	test('missing user data during verification is never taken for a signed-out visitor', async () => {
		fetchAuth.mockResolvedValueOnce(Response.json({}));
		await expect(request('active').run()).rejects.toMatchObject({ status: 503 });
	});

	test('a transport failure is retryable on the next request without making a guest', async () => {
		// The installed Auth SDK logs the initial fetch exception before classifying it.
		vi.spyOn(console, 'error').mockImplementation(() => {});
		fetchAuth.mockRejectedValueOnce(new TypeError('Network unavailable'));
		const first = request('active');
		await expect(first.run()).rejects.toMatchObject({ status: 503 });
		expect(first.set).not.toHaveBeenCalled();
		fetchAuth.mockResolvedValueOnce(Response.json(user));
		await expect(request('active').run()).resolves.toMatchObject({ user });
	});

	test('a disconnected request cancels outstanding verification before its deadline', async () => {
		const room = request('active');
		fetchAuth.mockImplementationOnce(() => new Promise<Response>(() => {}));
		const status = room.status();
		await vi.advanceTimersByTimeAsync(1);
		room.controller.abort();
		expect(await status).toBe(503);
		expect(fetchAuth.mock.calls[0][1]?.signal?.aborted).toBe(true);
		expect(room.set).not.toHaveBeenCalled();
	});

	test('a stalled SDK call cannot hang the endpoint or write cookies after timeout', async () => {
		const room = request('active');
		let resume!: (response: Response) => void;
		fetchAuth.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					resume = resolve;
				})
		);
		const status = room.status();
		await vi.advanceTimersByTimeAsync(6_000);
		expect(await status).toBe(503);
		expect(fetchAuth.mock.calls[0][1]?.signal?.aborted).toBe(true);
		resume(Response.json({ error_code: 'session_not_found' }, { status: 401 }));
		await vi.advanceTimersByTimeAsync(1);
		expect(room.set).not.toHaveBeenCalled();
	});

	test('explicit session revocation still removes the cookie', async () => {
		const room = request('active');
		fetchAuth.mockResolvedValueOnce(
			Response.json({ error_code: 'session_not_found' }, { status: 401 })
		);
		await expect(room.run()).resolves.toEqual({ user: null, session: null });
		expect(room.jar.size).toBe(0);
	});

	test.each([429, 500])(
		'transient %i on refresh preserves the session, then rotates a private cookie',
		async (status) => {
			const room = request('expired');
			fetchAuth.mockImplementation(async (input) => {
				if (String(input).includes('/token')) return Response.json(session());
				return Response.json(user);
			});
			fetchAuth.mockResolvedValueOnce(
				Response.json({ message: 'Busy' }, { status, headers: { 'Retry-After': '1' } })
			);
			const done = expect(room.run()).resolves.toMatchObject({ user, session: { user } });
			await vi.advanceTimersByTimeAsync(999);
			expect(fetchAuth).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(1_001);
			await done;
			expect(room.set).toHaveBeenCalledWith(
				'sb-test-auth-token',
				expect.any(String),
				expect.objectContaining({ httpOnly: false, path: '/' })
			);
			expect(room.jar.size).toBe(1);
			expect(room.setHeaders).toHaveBeenCalledWith(
				expect.objectContaining({ 'Cache-Control': expect.stringContaining('no-store') })
			);
		}
	);

	test('a refresh rate limit suppresses upstream retries without delaying another player', async () => {
		const room = request('expired');
		fetchAuth.mockImplementation(async (input) => {
			if (String(input).includes('/token')) return Response.json(session());
			return Response.json(user);
		});
		fetchAuth.mockResolvedValueOnce(
			Response.json(
				{ message: 'Busy' },
				{
					status: 429,
					headers: { 'Retry-After': '30' }
				}
			)
		);
		const status = room.status();
		await vi.advanceTimersByTimeAsync(6_000);
		expect(await status).toBe(503);
		expect(fetchAuth).toHaveBeenCalledTimes(1);
		expect(room.set).not.toHaveBeenCalled();
		await expect(request('expired').run()).resolves.toMatchObject({ user });
	});

	test('persistent refresh outage: retryable by 6s; no more upstream requests or cookie writes after expiry', async () => {
		const room = request('expired');
		fetchAuth.mockImplementation(async () => new Response(null, { status: 503 }));
		const status = room.status();
		await vi.advanceTimersByTimeAsync(6_000);
		expect(await status).toBe(503);
		const count = fetchAuth.mock.calls.length;
		expect(count).toBeGreaterThan(0);
		// The SDK logs its final retry failure asynchronously.
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await vi.advanceTimersByTimeAsync(120_000);
		expect(fetchAuth).toHaveBeenCalledTimes(count);
		expect(room.set).not.toHaveBeenCalled();
	});
});
