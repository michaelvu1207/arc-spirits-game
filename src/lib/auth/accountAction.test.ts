import { afterEach, describe, expect, test, vi } from 'vitest';
import { AccountAction, SIGN_OUT_FAILED } from './accountAction.svelte';

afterEach(() => {
	vi.useRealTimers();
});

describe('account request lifecycle', () => {
	test('a pending request excludes every other submission and a failed logout is retryable', async () => {
		const request = new AccountAction();
		const pending = Promise.withResolvers<void>();
		const submit = vi.fn(async () => 'Signed out.');
		const first = request.run(() => pending.promise, { failure: SIGN_OUT_FAILED });
		await request.run(submit);
		expect(submit).not.toHaveBeenCalled();
		expect(request.busy).toBe(true);
		pending.reject(new Error('interrupted'));
		await first;
		expect(request.busy).toBe(false);
		expect(request.error).toBe(SIGN_OUT_FAILED);
		expect(request.notice).toBeNull();
		await request.run(submit);
		expect(request.notice).toBe('Signed out.');
		expect(request.error).toBeNull();
	});

	test('the PKCE verifier stays protected between browser redirect and Back', async () => {
		vi.useFakeTimers();
		const request = new AccountAction();
		const redirect = vi.fn(async () => {});
		await request.run(redirect, { redirect: true });
		await request.run(redirect, { redirect: true });
		expect(redirect).toHaveBeenCalledTimes(1);
		expect(request.busy).toBe(true);
		request.resume();
		expect(request.busy).toBe(false);
		expect(vi.getTimerCount()).toBe(0);
		await request.run(redirect, { redirect: true });
		await vi.advanceTimersByTimeAsync(15_000);
		expect(request.busy).toBe(false);
		expect(request.error).toContain('Please try again');
		expect(redirect).toHaveBeenCalledTimes(2);
	});

	test('an interrupted provider request unlocks immediately, without scheduling a redirect', async () => {
		vi.useFakeTimers();
		const request = new AccountAction();
		await request.run(
			async () => {
				throw new Error('cancelled');
			},
			{ redirect: true }
		);
		expect(request.error).toBe('cancelled');
		expect(request.busy).toBe(false);
		expect(vi.getTimerCount()).toBe(0);
	});

	test('a late completion from the prior account cannot unlock or label a new request', async () => {
		const request = new AccountAction();
		const old = Promise.withResolvers<string>();
		const current = Promise.withResolvers<string>();
		const stale = request.run(() => old.promise, { redirect: true });
		request.reset();
		const live = request.run(() => current.promise);
		old.resolve('Prior account');
		await stale;
		expect(request.busy).toBe(true);
		expect(request.notice).toBeNull();
		current.resolve('Current account');
		await live;
		expect(request.busy).toBe(false);
		expect(request.notice).toBe('Current account');
	});
});
