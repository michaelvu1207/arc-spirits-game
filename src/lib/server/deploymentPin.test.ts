import { describe, expect, it } from 'vitest';
import { pinWorkerNavigation } from './deploymentPin';

describe('deployment pin for legacy service workers', () => {
	function load({
		deployment = 'dpl_example' as string | null,
		mode = 'navigate',
		dest = 'empty',
		method = 'GET',
		type = 'text/html; charset=utf-8',
		status = 200
	} = {}) {
		const request = new Request('https://game.invalid/game', {
			method,
			headers: { 'Sec-Fetch-Mode': mode, 'Sec-Fetch-Dest': dest }
		});
		const response = new Response(null, {
			status,
			headers: { 'Content-Type': type, 'Set-Cookie': 'other=unchanged; Path=/' }
		});
		pinWorkerNavigation(request, response, deployment);
		return response.headers;
	}

	it('repins just the HTML response and retains unrelated cookies', () => {
		const headers = load();
		expect(headers.getSetCookie()).toEqual([
			'other=unchanged; Path=/',
			'__vdpl=dpl_example; Path=/; SameSite=Strict; Secure; HttpOnly'
		]);
		expect(headers.get('cache-control')).toBe('private, no-store');
	});

	it.each([
		{ deployment: null },
		{ deployment: 'dpl_invalid; path=/other' },
		{ mode: 'cors' },
		{ dest: 'document' },
		{ dest: 'iframe' },
		{ type: 'application/json' },
		{ method: 'POST' },
		{ status: 302 },
		{ status: 503 }
	])('does not interfere with %j', (options) => {
		const headers = load(options);
		expect(headers.getSetCookie()).toEqual(['other=unchanged; Path=/']);
		expect(headers.has('cache-control')).toBe(false);
	});
});
