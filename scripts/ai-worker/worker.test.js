import { createServer } from 'node:http';
import { afterEach, describe, expect, test } from 'vitest';
import { callGateway, createWorker, loadConfig, modelName, pickAction, proxyModel, proxySession, seatModel } from './worker.mjs';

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

const ITEM = {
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
			return [200, { choices: [{ message: { role: 'assistant', content: text } }] }];
		}
	});
	const site = await stub({
		'GET /api/ai/pending': () => [200, { items: pendingItems }],
		'POST /api/ai/act': () => [actStatus, actStatus === 200 ? { ok: true, revision: 13 } : { message: 'bad id' }]
	});
	servers.push(gateway, site);
	const cfg = {
		site: site.url,
		key: 'worker-key',
		gatewayUrl: `${gateway.url}/v1`,
		token: 'gateway-token',
		model: 'anthropic/claude-opus-5-5',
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
			model: 'anthropic/claude-opus-5-5',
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
			reason: 'The sea is open.'
		});
		expect(lines.join('\n')).toContain('ROOM01 Blue → Go to the Sea');
		expect(lines.join('\n')).not.toContain('gateway-token');

		// The same revision is never asked twice.
		await Promise.all((await worker.poll()).started);
		expect(gateway.calls).toHaveLength(1);
	});

	test('a bad answer is repaired once, then the revision is given up', async () => {
		const { gateway, site, worker } = await setup({ answers: ['no idea', 'still {"action":"a9"}'] });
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

	test('config: the model proxy by default, its key from a command; Opus or Fable', () => {
		const read = () => 'tok';
		const run = () => '{"key": "proxy-key", "url": "https://example.invalid:8317"}\n';
		expect(() => loadConfig({}, read, run)).toThrow('ARC_AI_WORKER_KEY');
		expect(loadConfig({ ARC_AI_WORKER_KEY: 'k' }, read, run)).toMatchObject({
			site: 'https://arcspirits.com',
			gatewayUrl: 'http://127.0.0.1:8317/v1',
			model: 'anthropic/claude-opus-5-5',
			effort: 'medium',
			token: 'proxy-key',
			proxy: true
		});
		// A bare key is accepted too, and Fable is an allowed model.
		expect(loadConfig({ ARC_AI_WORKER_KEY: 'k', ARC_AI_MODEL: 'anthropic/claude-fable-5-2' }, read, () => 'bare-key\n')).toMatchObject({
			model: 'anthropic/claude-fable-5-2',
			token: 'bare-key'
		});
		expect(() => loadConfig({ ARC_AI_WORKER_KEY: 'k' }, read, () => { throw new Error('no ccc'); })).toThrow('proxy key command failed');
		expect(() => loadConfig({ ARC_AI_WORKER_KEY: 'k' }, read, () => '')).toThrow('no key');
	});

	test('config: ARC_AI_PROXY=0 keeps the gateway with a token file', () => {
		expect(loadConfig({ ARC_AI_WORKER_KEY: 'k', ARC_AI_PROXY: '0' }, () => 'tok', () => { throw new Error('not called'); })).toMatchObject({
			gatewayUrl: 'http://127.0.0.1:4620/v1',
			token: 'tok',
			proxy: false
		});
	});

	test('the proxy gets the bare model id and one session id for the room', async () => {
		const gateway = await stub({
			'POST /v1/chat/completions': () => [200, { choices: [{ message: { role: 'assistant', content: '{"action":"a1"}' } }] }]
		});
		servers.push(gateway);
		const cfg = { gatewayUrl: `${gateway.url}/v1`, token: 'proxy-key', model: 'anthropic/claude-fable-5-2', effort: 'medium', proxy: true };
		const text = await callGateway(cfg, [{ role: 'user', content: 'x' }], fetch, proxySession('ROOM01'));
		expect(text).toBe('{"action":"a1"}');
		const call = gateway.calls[0];
		expect(call.body.model).toBe('claude-fable-5-2');
		expect(call.body.prompt_cache_key).toBe('arc-ai-ROOM01');
		expect(call.headers['x-session-id']).toBe('arc-ai-ROOM01');
		expect(call.headers.authorization).toBe('Bearer proxy-key');
		expect(proxyModel('anthropic/soon/claude-opus-5-5')).toBe('soon/claude-opus-5-5');
	});

	test('the proxy: 503 and 429 are sent again after a pause; other errors are not', async () => {
		const statuses = [503, 429, 200];
		const gateway = await stub({
			'POST /v1/chat/completions': () => {
				const status = statuses.shift();
				return status === 200
					? [200, { choices: [{ message: { role: 'assistant', content: 'ok' } }] }]
					: [status, { error: { message: 'busy' } }];
			}
		});
		servers.push(gateway);
		const cfg = { gatewayUrl: `${gateway.url}/v1`, token: 't', model: 'anthropic/claude-opus-5-5', effort: 'medium', proxy: true };
		const pauses = [];
		const sleep = async (ms) => void pauses.push(ms);
		expect(await callGateway(cfg, [], fetch, 'arc-ai-R', sleep)).toBe('ok');
		expect(pauses).toEqual([15_000, 15_000]);
		expect(gateway.calls).toHaveLength(3);
		// A wrong model id (400) is not sent again.
		statuses.push(400);
		await expect(callGateway(cfg, [], fetch, 'arc-ai-R', sleep)).rejects.toThrow('gateway 400');
		expect(gateway.calls).toHaveLength(4);
	});

	test('a seat with a model of its own is answered by that model, on a session of its own', async () => {
		const { gateway, worker, lines } = await setup({
			answers: ['{"action":"a1"}', '{"action":"a2"}'],
			pendingItems: [
				{ ...ITEM, seat: 'Blue', model: 'claude-fable-5-2' },
				{ ...ITEM, seat: 'Green' }
			],
			cfg: { proxy: true }
		});
		const { started } = await worker.poll();
		await Promise.all(started);
		const bySession = Object.fromEntries(gateway.calls.map((c) => [c.headers['x-session-id'], c.body.model]));
		expect(bySession).toEqual({ 'arc-ai-ROOM01-fable': 'claude-fable-5-2', 'arc-ai-ROOM01': 'claude-opus-5-5' });
		expect(lines.join('\n')).toMatch(/ROOM01 Blue → .* \(fable, /);
		expect(lines.join('\n')).toMatch(/ROOM01 Green → .* \(opus, /);
	});

	test('seatModel keeps the provider and group prefix, and refuses a strange id', () => {
		const cfg = { model: 'anthropic/soon/claude-opus-5-5' };
		expect(seatModel(cfg, { model: 'claude-fable-5-2' })).toBe('anthropic/soon/claude-fable-5-2');
		expect(seatModel(cfg, {})).toBeNull();
		expect(seatModel(cfg, { model: 'gpt-6.1-sol' })).toBeNull();
		expect(seatModel(cfg, { model: 'claude-x/../../y' })).toBeNull();
		expect(modelName('anthropic/claude-fable-5-2')).toBe('fable');
		expect(modelName('claude-opus-5-5')).toBe('opus');
		expect(proxySession('ROOM01', 'anthropic/claude-fable-5-2')).toBe('arc-ai-ROOM01-fable');
	});

	test('pickAction accepts only offered ids', () => {
		expect(pickAction('```json\n{"action":"A1","reason":"x"}\n```', ITEM.actions)).toEqual({ id: 'a1', reason: 'x' });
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
				return [200, { choices: [{ message: { role: 'assistant', content: '{"action":"a1"}' } }] }];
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
				model: 'anthropic/claude-opus-5-5',
				effort: 'medium'
			},
			{ log: () => {}, now: () => fakeNow }
		);

		// First poll starts Blue at rev 12; while it is in-flight, the next poll sends x-arc-ai-skip.
		const first = await worker.poll();
		expect(first.started).toHaveLength(1);
		expect(worker.nextDelay()).toBe(5_000);

		await worker.poll();
		const pendingCalls = site.calls.filter((c) => c.key === 'GET /api/ai/pending');
		expect(pendingCalls[0].headers['x-arc-ai-skip']).toBeUndefined();
		expect(pendingCalls[1].headers['x-arc-ai-skip']).toBe('ROOM01:Blue:12');

		while (!releaseGateway) await new Promise((r) => setTimeout(r, 5));
		releaseGateway();
		await Promise.all(first.started);

		// Idle progression: 3s active → 30s after 1m idle → 60s after 10m idle.
		expect(worker.nextDelay()).toBe(3_000);
		fakeNow += 65_000;
		expect(worker.nextDelay()).toBe(30_000);
		fakeNow += 10 * 60_000;
		expect(worker.nextDelay()).toBe(60_000);

		// 402 exponential backoff: 60s → 120s → 240s → 300s cap, reset on 200.
		pendingStatus = 402;
		await expect(worker.poll()).rejects.toThrow('pending 402');
		expect(worker.nextDelay()).toBe(60_000);
		await expect(worker.poll()).rejects.toThrow('pending 402');
		expect(worker.nextDelay()).toBe(120_000);
		await expect(worker.poll()).rejects.toThrow('pending 402');
		expect(worker.nextDelay()).toBe(240_000);
		await expect(worker.poll()).rejects.toThrow('pending 402');
		expect(worker.nextDelay()).toBe(300_000);

		pendingStatus = 200;
		const recovered = await worker.poll();
		expect(worker.nextDelay()).toBe(5_000); // reset backoff & picked up ITEM into inFlight
		await Promise.all(recovered.started);
		expect(worker.nextDelay()).toBe(3_000);
	});
});
