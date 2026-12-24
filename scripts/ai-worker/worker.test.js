import { createServer } from 'node:http';
import { afterEach, describe, expect, test } from 'vitest';
import { callGateway, createWorker, loadConfig, pickAction, proxySession } from './worker.mjs';

/** A tiny local HTTP stub: `routes[method path](body, req)` → [status, json]. */
async function stub(routes) {
	const calls = [];
	const server = createServer(async (req, res) => {
		let raw = '';
		for await (const chunk of req) raw += chunk;
		const body = raw ? JSON.parse(raw) : null;
		const key = `${req.method} ${req.url}`;
		calls.push({ key, body, headers: req.headers });
		const handler = routes[key];
		const [status, json] = handler ? await handler(body, req) : [404, { error: 'no route' }];
		res.writeHead(status, { 'content-type': 'application/json' });
		res.end(JSON.stringify(json));
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	const url = `http://127.0.0.1:${server.address().port}`;
	return { url, calls, close: () => new Promise((resolve) => server.close(resolve)) };
}

const MODEL = 'claude-opus-5-6';
const ITEM = {
	model: MODEL,
	roomCode: 'ROOM01',
	seat: 'Blue',
	revision: 12,
	system: 'RULES BRIEF',
	prompt: 'DECISION … LEGAL ACTIONS: a1 a2',
	actions: [
		{ id: 'a1', label: 'Go to the Mountain' },
		{ id: 'a2', label: 'Go to the Sea' }
	],
	waitingMs: 1000
};

const servers = [];
afterEach(async () => {
	while (servers.length) await servers.pop().close();
});

async function setup({ answers, pendingItems = [ITEM], actStatus = 200, cfg: extra = {} }) {
	const gateway = await stub({
		'POST /v1/chat/completions': () => {
			const text = answers.shift() ?? '';
			return [200, { model: MODEL, choices: [{ message: { role: 'assistant', content: text } }] }];
		}
	});
	const site = await stub({
		'GET /api/ai/pending': () => [200, { items: pendingItems }],
		'POST /api/ai/act': () => [
			actStatus,
			actStatus === 200 ? { ok: true, revision: 13 } : { message: 'bad id' }
		]
	});
	servers.push(gateway, site);
	const cfg = {
		site: site.url,
		key: 'worker-key',
		gatewayUrl: `${gateway.url}/v1`,
		token: 'gateway-token',
		model: 'anthropic/claude-opus-5-6',
		effort: 'medium',
		...extra
	};
	const lines = [];
	const worker = createWorker(cfg, { log: (line) => lines.push(line) });
	return { gateway, site, worker, lines };
}

describe('ai worker', () => {
	test('asks the gateway in the harness chat shape and posts the chosen action', async () => {
		const { gateway, site, worker, lines } = await setup({
			answers: ['Thinking… {"action": "a2", "reason": "The sea is open."}']
		});
		const { started } = await worker.poll();
		await Promise.all(started);

		const [call] = gateway.calls;
		expect(call.headers.authorization).toBe('Bearer gateway-token');
		expect(call.body).toEqual({
			model: 'anthropic/claude-opus-5-6',
			messages: [
				{ role: 'system', content: 'RULES BRIEF' },
				{ role: 'user', content: ITEM.prompt }
			],
			reasoning_effort: 'medium'
		});
		const act = site.calls.find((c) => c.key === 'POST /api/ai/act');
		expect(act.headers['x-arc-ai-key']).toBe('worker-key');
		expect(act.body).toEqual({
			roomCode: 'ROOM01',
			seat: 'Blue',
			revision: 12,
			actionId: 'a2',
			model: MODEL,
			reason: 'The sea is open.'
		});
		expect(lines.join('\n')).toContain('Blue claude-opus-5-6 committed r13');
		expect(lines.join('\n')).not.toContain('ROOM01');
		expect(lines.join('\n')).not.toContain('Go to the Sea');
		expect(lines.join('\n')).not.toContain('gateway-token');

		// The same revision is never asked twice.
		await Promise.all((await worker.poll()).started);
		expect(gateway.calls).toHaveLength(1);
	});

	test('a bad answer is repaired once, then the same decision backs off', async () => {
		const { gateway, site, worker } = await setup({
			answers: ['no idea', 'still {"action":"a9"}']
		});
		await Promise.all((await worker.poll()).started);
		expect(gateway.calls).toHaveLength(2);
		const repair = gateway.calls[1].body.messages.at(-1);
		expect(repair.role).toBe('user');
		expect(repair.content).toContain('Your answer could not be used');
		expect(site.calls.some((c) => c.key === 'POST /api/ai/act')).toBe(false);
	});

	test('a single legal action is posted without a model call', async () => {
		const forced = { ...ITEM, actions: [{ id: 'a1', label: 'End your turn' }] };
		const { gateway, site, worker } = await setup({ answers: [], pendingItems: [forced] });
		await Promise.all((await worker.poll()).started);
		expect(gateway.calls).toHaveLength(0);
		expect(site.calls.find((c) => c.key === 'POST /api/ai/act').body.actionId).toBe('a1');
	});

	test('config: the model proxy by default, its key from a command; model and production origin pinned', () => {
		const read = () => 'tok';
		const run = () => '{"key": "proxy-key", "url": "https://example.invalid:8317"}\n';
		expect(() => loadConfig({}, read, run)).toThrow('ARC_AI_WORKER_KEY');
		expect(loadConfig({ ARC_AI_WORKER_KEY: 'k' }, read, run)).toMatchObject({
			site: 'https://arc-spirits-spectate.vercel.app',
			gatewayUrl: 'http://127.0.0.1:8317/v1',
			model: 'anthropic/claude-opus-5-6',
			effort: 'medium',
			token: 'proxy-key',
			proxy: true
		});
		// A stale model override cannot downgrade the worker.
		expect(
			loadConfig(
				{ ARC_AI_WORKER_KEY: 'k', ARC_AI_MODEL: 'anthropic/claude-fable-5-2' },
				read,
				() => 'bare-key\n'
			)
		).toMatchObject({
			model: 'anthropic/claude-opus-5-6',
			token: 'bare-key'
		});
		expect(() =>
			loadConfig({ ARC_AI_WORKER_KEY: 'k' }, read, () => {
				throw new Error('no ccc');
			})
		).toThrow('proxy key command failed');
		expect(() => loadConfig({ ARC_AI_WORKER_KEY: 'k' }, read, () => '')).toThrow('no key');
	});

	test('config: ARC_AI_PROXY=0 keeps the gateway with a token file', () => {
		expect(
			loadConfig(
				{ ARC_AI_WORKER_KEY: 'k', ARC_AI_PROXY: '0' },
				() => 'tok',
				() => {
					throw new Error('not called');
				}
			)
		).toMatchObject({
			gatewayUrl: 'http://127.0.0.1:4620/v1',
			token: 'tok',
			proxy: false
		});
	});

	test('three seats send separate stable sessions and the exact model, even with legacy hints', async () => {
		const { gateway, site, worker } = await setup({
			answers: ['a1', 'a2', 'a1'],
			pendingItems: [
				ITEM,
				{ ...ITEM, seat: 'Green', model: 'claude-opus-5-5' },
				{ ...ITEM, seat: 'Orange', model: undefined }
			],
			cfg: { proxy: true, model: 'anthropic/claude-opus-5-5' }
		});
		await Promise.all((await worker.poll()).started);
		expect(gateway.calls).toHaveLength(3);
		expect(new Set(gateway.calls.map((c) => c.headers['x-session-id']))).toEqual(
			new Set(['Blue', 'Green', 'Orange'].map((seat) => proxySession('ROOM01', seat)))
		);
		for (const call of gateway.calls) {
			expect(call.body.model).toBe(MODEL);
			expect(call.body.prompt_cache_key).toBe(call.headers['x-session-id']);
			expect(call.headers.authorization).toBe('Bearer gateway-token');
		}
		const applied = site.calls.filter((c) => c.key === 'POST /api/ai/act');
		expect(applied).toHaveLength(3);
		expect(applied.every((c) => c.body.model === MODEL)).toBe(true);
	});

	test('a wrong or unconfirmed gateway model never plays a move', async () => {
		for (const model of ['claude-opus-5-5', undefined]) {
			const gateway = await stub({
				'POST /v1/chat/completions': () => [
					200,
					{ model, choices: [{ message: { content: 'a2' } }] }
				]
			});
			servers.push(gateway);
			await expect(
				callGateway(
					{ gatewayUrl: gateway.url + '/v1', proxy: true, token: 't' },
					[],
					fetch,
					'probe'
				)
			).rejects.toThrow('did not confirm');
		}
	});

	test.each([429, 502, 503, 400])(
		'gateway %i backs off without substituting a policy; same revision recovers',
		async (status) => {
			let clock = 1000;
			const lines = [];
			const gateway = await stub({
				'POST /v1/chat/completions': () =>
					clock === 1000
						? [status, { error: { message: 'do not expose provider body' } }]
						: [200, { model: MODEL, choices: [{ message: { content: 'a1' } }] }]
			});
			const site = await stub({
				'GET /api/ai/pending': () => [200, { items: [ITEM] }],
				'POST /api/ai/act': () => [200, { ok: true, revision: 13 }]
			});
			servers.push(gateway, site);
			const w = createWorker(
				{ site: site.url, key: 'k', token: 't', gatewayUrl: gateway.url + '/v1', proxy: true },
				{ now: () => clock, log: (x) => lines.push(x) }
			);
			await Promise.all((await w.poll()).started);
			expect(lines.join(' ')).not.toContain('do not expose');
			const delay = status === 400 ? 2000 : 60000;
			clock += delay - 1;
			expect((await w.poll()).started).toHaveLength(0);
			expect(gateway.calls).toHaveLength(1);
			expect(site.calls.some((c) => c.key.startsWith('POST'))).toBe(false);
			clock++;
			await Promise.all((await w.poll()).started);
			expect(gateway.calls).toHaveLength(2);
			expect(site.calls.filter((c) => c.key.startsWith('POST'))).toHaveLength(1);
		}
	);

	test('pickAction accepts only offered ids', () => {
		expect(pickAction('```json\n{"action":"A1","reason":"x"}\n```', ITEM.actions)).toEqual({
			id: 'a1',
			reason: 'x'
		});
		expect(pickAction('{"action": 2}', ITEM.actions)?.id).toBe('a2');
		expect(pickAction('{"action":"a7"}', ITEM.actions)).toBeNull();
		expect(pickAction('a2', ITEM.actions)?.id).toBe('a2');
	});

	test('sends x-arc-ai-skip for in-flight decisions and backs off on 402 / deep idle', async () => {
		let releaseGateway;
		let holdNext = true;
		const gateway = await stub({
			'POST /v1/chat/completions': async () => {
				if (holdNext) {
					holdNext = false;
					await new Promise((r) => (releaseGateway = r));
				}
				return [
					200,
					{
						model: MODEL,
						choices: [{ message: { role: 'assistant', content: '{"action":"a1"}' } }]
					}
				];
			}
		});
		let pendingStatus = 200;
		const site = await stub({
			'GET /api/ai/pending': () =>
				pendingStatus === 200 ? [200, { items: [ITEM] }] : [pendingStatus, { error: 'disabled' }],
			'POST /api/ai/act': () => [200, { ok: true, revision: 13 }]
		});
		servers.push(gateway, site);
		let fakeNow = 1_000_000;
		const worker = createWorker(
			{
				site: site.url,
				key: 'worker-key',
				gatewayUrl: `${gateway.url}/v1`,
				token: 'tok',
				model: 'anthropic/claude-opus-5-6',
				effort: 'medium'
			},
			{ log: () => {}, now: () => fakeNow }
		);

		// First poll starts Blue at rev 12; while it is in-flight, the next poll sends x-arc-ai-skip.
		const first = await worker.poll();
		expect(first.started).toHaveLength(1);
		expect(worker.nextDelay()).toBe(2_500);

		await worker.poll();
		const pendingCalls = site.calls.filter((c) => c.key === 'GET /api/ai/pending');
		expect(pendingCalls[0].headers['x-arc-ai-skip']).toBeUndefined();
		expect(pendingCalls[1].headers['x-arc-ai-skip']).toBe('ROOM01:Blue:12');

		while (!releaseGateway) await new Promise((r) => setTimeout(r, 5));
		releaseGateway();
		await Promise.all(first.started);

		// Idle progression: Bounded first-response delay even after long idle.
		expect(worker.nextDelay()).toBe(1_500);
		fakeNow += 65_000;
		expect(worker.nextDelay()).toBe(5_000);
		fakeNow += 10 * 60_000;
		expect(worker.nextDelay()).toBe(5_000);

		// 402 backoff capped at 60 seconds, reset on 200.
		pendingStatus = 402;
		await expect(worker.poll()).rejects.toThrow('pending 402');
		expect(worker.nextDelay()).toBe(60_000);
		await expect(worker.poll()).rejects.toThrow('pending 402');
		expect(worker.nextDelay()).toBe(60_000);
		await expect(worker.poll()).rejects.toThrow('pending 402');
		expect(worker.nextDelay()).toBe(60_000);
		await expect(worker.poll()).rejects.toThrow('pending 402');
		expect(worker.nextDelay()).toBe(60_000);

		pendingStatus = 200;
		const recovered = await worker.poll();
		expect(worker.nextDelay()).toBe(2_500); // reset backoff & picked up ITEM into inFlight
		await Promise.all(recovered.started);
		expect(worker.nextDelay()).toBe(1_500);
	});
});
