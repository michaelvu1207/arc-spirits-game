import { afterEach, describe, expect, test, vi } from 'vitest';
import { AuthRetryableFetchError } from '@supabase/supabase-js';
import { GET as callback } from './callback/+server';
import { GET as confirm } from './confirm/+server';

const exchange = vi.fn();
const verify = vi.fn();
const locals = { supabase: { auth: { exchangeCodeForSession: exchange, verifyOtp: verify } } };

function visit(path: string, query: Record<string, string>, location: string) {
	const url = new URL('/auth/' + path, 'https://arcspirits.test');
	url.search = new URLSearchParams(query).toString();
	const handler = path === 'callback' ? callback : confirm;
	return expect(handler({ url, locals } as never)).rejects.toMatchObject({ status: 303, location });
}

afterEach(() => {
	vi.resetAllMocks();
	vi.useRealTimers();
});

describe('web sign-in and confirmation handoff', () => {
	test('cancelled or incomplete callbacks never exchange codes or echo provider data', async () => {
		await visit(
			'callback',
			{ error: 'access_denied', error_description: 'cancelled', code: 'unused' },
			'/account?error=auth_cancelled'
		);
		await visit('callback', {}, '/account?error=auth_callback_failed');
		await visit('confirm', { type: 'signup' }, '/account?error=confirm_failed');
		expect(exchange).not.toHaveBeenCalled();
		expect(verify).not.toHaveBeenCalled();
	});

	test('a successful exchange returns to the intended local path', async () => {
		exchange.mockResolvedValue({ error: null });
		verify.mockResolvedValue({ error: null });
		await visit(
			'callback',
			{ code: 'fixture', next: '/play/ROOM?tab=chat#recent' },
			'/play/ROOM?tab=chat#recent'
		);
		await visit('confirm', { type: 'signup', token_hash: 'fixture' }, '/account');
		expect(exchange).toHaveBeenCalledWith('fixture');
		expect(verify).toHaveBeenCalledWith({ token_hash: 'fixture', type: 'signup' });
	});

	test.each([
		'https://external.example/',
		'//external.example/',
		'/\\external.example/',
		'/a/..//external.example/'
	])('normalizes non-local destinations to a safe default (%s)', async (next) => {
		exchange.mockResolvedValue({ error: null });
		verify.mockResolvedValue({ error: null });
		await visit('callback', { code: 'fixture', next }, '/game');
		await visit('confirm', { type: 'email', token_hash: 'fixture', next }, '/account');
	});

	test('temporary failures remain distinct from rejected links; never replay a one-time exchange', async () => {
		exchange.mockResolvedValueOnce({ error: new AuthRetryableFetchError('interrupted', 0) });
		await visit('callback', { code: 'fixture' }, '/account?error=auth_unavailable');
		expect(exchange).toHaveBeenCalledTimes(1);
		verify
			.mockRejectedValueOnce(new Error('offline'))
			.mockResolvedValueOnce({ error: { status: 403 } });
		const query = { type: 'signup', token_hash: 'fixture' };
		await visit('confirm', query, '/account?error=auth_unavailable');
		await visit('confirm', query, '/account?error=confirm_failed');
		expect(verify).toHaveBeenCalledTimes(2);
	});

	test('a hung SDK lock releases the page instead of leaving a pending navigation', async () => {
		vi.useFakeTimers();
		exchange.mockReturnValueOnce(new Promise(() => {}));
		const result = visit('callback', { code: 'fixture' }, '/account?error=auth_unavailable');
		await vi.advanceTimersByTimeAsync(15_000);
		await result;
		expect(exchange).toHaveBeenCalledTimes(1);
		expect(vi.getTimerCount()).toBe(0);
	});
});
