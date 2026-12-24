import { afterEach, describe, expect, test, vi } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { GoTrueClient } from '@supabase/supabase-js';
import { supabaseHandle } from '$lib/server/requestAuth';
import { GET as confirm } from '../confirm/+server';
import { GET as callback } from '../callback/+server';
import { POST } from './+server';

vi.mock('$env/dynamic/public', () => ({
	env: { PUBLIC_SUPABASE_URL: 'https://test.invalid', PUBLIC_SUPABASE_ANON_KEY: 'emulator' }
}));

const origin = 'https://game.invalid';
const failure = '/account?error=recovery_failed';
const signedIn = {
	access_token: 'emulated-access',
	refresh_token: 'emulated-refresh',
	expires_in: 3600,
	user: { id: 'player', is_anonymous: false }
};

function browser() {
	const jar = new Map<string, string>();
	const cookies = {
		get: (key: string) => jar.get(key),
		getAll: () => Array.from(jar, ([name, value]) => ({ name, value })),
		set: vi.fn((name: string, value: string, options: object) => {
			if (value) jar.set(name, value);
			else jar.delete(name);
		}),
		delete: (key: string) => jar.delete(key)
	};
	async function stage(kind: 'otp' | 'pkce') {
		const endpoint = kind === 'otp' ? confirm : callback;
		const url = new URL(
			kind === 'otp'
				? '/auth/confirm?type=recovery&token_hash=email-fixture'
				: '/auth/callback?next=/account/recover&code=email-fixture',
			origin
		);
		const redirected = await Promise.resolve()
			.then(() => endpoint({ cookies, url } as never))
			.catch((e) => e);
		expect(redirected.status).toBe(303);
		expect(redirected.location).toMatch(/^\/account\?recovery=[\da-f-]+$/);
		expect(cookies.set).toHaveBeenLastCalledWith('arc-recovery', expect.any(String), {
			secure: true,
			httpOnly: true,
			sameSite: 'strict',
			path: '/auth/recover',
			maxAge: 300
		});
		return new URL(redirected.location, origin).searchParams.get('recovery')!;
	}
	function submit(id: string, from = origin, repeat = 'test input') {
		const url = new URL('/auth/recover', origin);
		const event = {
			url,
			cookies,
			locals: {},
			setHeaders: vi.fn(),
			request: new Request(url, {
				method: 'POST',
				headers: { origin: from },
				body: new URLSearchParams({ recovery: id, password: 'test input', confirm: repeat })
			})
		} as unknown as RequestEvent;
		return supabaseHandle({
			event,
			resolve: async () => POST(event as never)
		});
	}
	return { jar, stage, submit };
}

afterEach(() => vi.unstubAllGlobals());

describe('web password recovery with the installed Supabase SDK', () => {
	test.each(['otp', 'pkce', 'legacy-pkce'] as const)(
		'requires an explicit submission and exchanges %s exactly once',
		async (kind) => {
			const page = browser();
			const upstream = vi
				.fn<typeof fetch>()
				.mockResolvedValueOnce(Response.json(signedIn))
				.mockResolvedValueOnce(Response.json(signedIn.user));
			vi.stubGlobal('fetch', upstream);
			if (kind === 'pkce') {
				// Generate the verifier with the installed SDK. A fixture-only test missed
				// the change in recovery suffix between auth-js releases.
				const client = new GoTrueClient({
					url: 'https://test.invalid/auth/v1',
					storageKey: 'sb-test-auth-token',
					flowType: 'pkce',
					autoRefreshToken: false,
					detectSessionInUrl: false,
					storage: {
						getItem: (key) => page.jar.get(key) ?? null,
						setItem(key, value) {
							page.jar.set(key, value);
						},
						removeItem(key) {
							page.jar.delete(key);
						}
					},
					fetch: async () => Response.json({})
				});
				const reset = await client.resetPasswordForEmail('player@example.invalid');
				expect(reset.error).toBeNull();
			} else if (kind === 'legacy-pkce') {
				page.jar.set(
					'sb-test-auth-token-code-verifier',
					JSON.stringify('fixture/PASSWORD_RECOVERY')
				);
			}
			const id = await page.stage(kind === 'otp' ? 'otp' : 'pkce');
			expect(upstream).not.toHaveBeenCalled();
			await expect(page.submit(id)).rejects.toMatchObject({
				status: 303,
				location: '/account?notice=password_updated'
			});
			expect(String(upstream.mock.calls[0][0])).toContain(
				kind === 'otp' ? '/verify' : '/token?grant_type=pkce'
			);
			expect(String(upstream.mock.calls[1][0])).toContain('/user');
			expect(upstream.mock.calls[1][1]?.method).toBe('PUT');
			await expect(page.submit(id)).rejects.toMatchObject({ location: failure });
			expect(upstream).toHaveBeenCalledTimes(2);
		}
	);
	test('no query flag, replaced link, mismatched input or cross-origin form can change an existing login', async () => {
		const page = browser();
		const upstream = vi.fn<typeof fetch>();
		vi.stubGlobal('fetch', upstream);
		page.jar.set(
			'sb-test-auth-token',
			JSON.stringify({ ...signedIn, expires_at: Date.now() / 1000 + 3600 })
		);
		await expect(page.submit('made-up')).rejects.toMatchObject({ location: failure });
		const old = await page.stage('otp');
		const current = await page.stage('otp');
		await expect(page.submit(old)).rejects.toMatchObject({ location: failure });
		await expect(page.submit(current, 'https://elsewhere.invalid')).rejects.toMatchObject({
			status: 403
		});
		await expect(page.submit(current, origin, 'different')).rejects.toMatchObject({
			location: failure
		});
		expect(upstream).not.toHaveBeenCalled();
	});
	test('a regular PKCE exchange does not authorize password changes', async () => {
		const page = browser();
		const upstream = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(signedIn));
		vi.stubGlobal('fetch', upstream);
		page.jar.set('sb-test-auth-token-code-verifier', JSON.stringify('fixture'));
		await expect(page.submit(await page.stage('pkce'))).rejects.toMatchObject({
			location: failure
		});
		expect(upstream).toHaveBeenCalledTimes(1);
	});
	test.each([403, 503])(
		'does not retry a failed link or use an existing session after %i',
		async (status) => {
			const page = browser();
			const upstream = vi
				.fn<typeof fetch>()
				.mockResolvedValueOnce(Response.json({ message: 'no' }, { status }));
			vi.stubGlobal('fetch', upstream);
			await expect(page.submit(await page.stage('otp'))).rejects.toMatchObject({
				location: failure
			});
			expect(upstream).toHaveBeenCalledTimes(1);
		}
	);
});
