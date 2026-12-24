#!/usr/bin/env node
/**
 * Live Arc Spirits seats. One Opus 5.6 session per seat, and no substitute policy.
 * A forced move has only one legal command, so the worker submits it directly.
 * See README.md for the live host, credentials, retries and deployment.
 */
import { LIVE_AI_MODEL } from '../../src/lib/play/bots/liveModel.mjs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_IN_FLIGHT = 8;
export const FAST_POLL_MS = 1_500;
export const IN_FLIGHT_POLL_MS = 2_500;
export const SLOW_POLL_MS = 5_000;
const IDLE_BEFORE_SLOW_MS = 45_000;
export const ERROR_BACKOFF_BASE_MS = 3_000;
export const ERROR_BACKOFF_402_BASE_MS = 60_000;
export const ERROR_BACKOFF_MAX_MS = 60_000;
const GATEWAY_TIMEOUT_MS = 80_000;
const DECISION_TTL_MS = 180_000;
export const PROXY_URL = 'http://127.0.0.1:8317/v1';
const SITE_TIMEOUT_MS = 30_000;
/** Answer attempts per revision: the first answer plus one repair. */
const MAX_ATTEMPTS = 2;

/** Run the key command and return what it prints. Its output is never logged. */
function runKeyCommand(command) {
	return execFileSync(command[0], command.slice(1), {
		encoding: 'utf8',
		timeout: 20_000,
		stdio: ['ignore', 'pipe', 'ignore']
	});
}

/** The key in a key command's output: JSON `{ "key": … }`, or the bare text. */
function keyFromOutput(out) {
	const text = String(out ?? '').trim();
	try {
		const parsed = JSON.parse(text);
		if (parsed && typeof parsed.key === 'string') return parsed.key.trim();
	} catch {
		/* the bare key */
	}
	return text;
}

export function loadConfig(env = process.env, readFile = readFileSync, runCommand = runKeyCommand) {
	const key = env.ARC_AI_WORKER_KEY?.trim();
	if (!key) throw new Error('ARC_AI_WORKER_KEY is required.');
	const model = 'anthropic/' + LIVE_AI_MODEL;
	const proxy = env.ARC_AI_PROXY?.trim() !== '0';
	let token;
	if (proxy) {
		const command = (
			env.ARC_AI_PROXY_KEY_COMMAND?.trim() || `${join(homedir(), '.local/bin/ccc')} proxy key`
		).split(/\s+/);
		try {
			token = keyFromOutput(runCommand(command));
		} catch {
			throw new Error(
				`The proxy key command failed (${command[0].split('/').pop()} …): is the model proxy set up on this machine?`
			);
		}
		if (!token) throw new Error('The proxy key command printed no key.');
	} else {
		const tokenFile =
			env.ARC_AI_GATEWAY_TOKEN_FILE?.trim() ||
			join(homedir(), '.local/share/arcspirits-claude-cli/laptop/token');
		try {
			token = String(readFile(tokenFile, 'utf8')).trim();
		} catch {
			throw new Error(
				`Cannot read the gateway token file ${tokenFile} (is the claude-cli gateway set up?).`
			);
		}
		if (!token) throw new Error(`The gateway token file ${tokenFile} is empty.`);
	}
	return {
		site: (env.ARC_SITE_URL?.trim() || 'https://arc-spirits-spectate.vercel.app').replace(
			/\/+$/,
			''
		),
		key,
		gatewayUrl: (
			env.ARC_AI_GATEWAY_URL?.trim() || (proxy ? PROXY_URL : 'http://127.0.0.1:4620/v1')
		).replace(/\/+$/, ''),
		token,
		model,
		effort: env.ARC_AI_EFFORT?.trim() || 'medium',
		proxy
	};
}

/** The first balanced {...} object in the text that parses as JSON (fenced blocks first). */
export function firstJsonObject(text) {
	const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text)?.[1];
	for (const candidate of [fenced, text].filter(Boolean)) {
		for (
			let start = candidate.indexOf('{');
			start >= 0;
			start = candidate.indexOf('{', start + 1)
		) {
			let depth = 0;
			let inString = false;
			for (let i = start; i < candidate.length; i++) {
				const ch = candidate[i];
				if (inString) {
					if (ch === '\\') i++;
					else if (ch === '"') inString = false;
					continue;
				}
				if (ch === '"') inString = true;
				else if (ch === '{') depth++;
				else if (ch === '}') {
					depth--;
					if (depth === 0) {
						try {
							const parsed = JSON.parse(candidate.slice(start, i + 1));
							if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
						} catch {
							/* next '{' */
						}
						break;
					}
				}
			}
		}
	}
	return null;
}

/** Map a model answer to an offered action id ("a3"), tolerant like the harness: the JSON
 *  `action` field (or a bare number / id). Null when nothing offered matches. */
export function pickAction(text, actions) {
	const ids = new Map(actions.map((a) => [String(a.id).toLowerCase(), a.id]));
	const resolve = (raw) => {
		if (typeof raw !== 'string' && typeof raw !== 'number') return null;
		const value = String(raw).trim().toLowerCase();
		return ids.get(value) ?? ids.get(`a${value}`) ?? null;
	};
	const json = firstJsonObject(String(text ?? ''));
	if (json) {
		const id = resolve(json.action ?? json.actionId ?? json.action_id ?? json.id ?? json.choice);
		return id
			? { id, reason: typeof json.reason === 'string' ? json.reason.slice(0, 600) : '' }
			: null;
	}
	const bare = resolve(String(text ?? ''));
	return bare ? { id: bare, reason: '' } : null;
}

/** The harness's repair turn (agents/prompt.ts repairMessage). */
function repairMessage(error, actions) {
	const ids = actions.map((a) => a.id);
	const range = ids.length > 6 ? `${ids[0]} … ${ids[ids.length - 1]}` : ids.join(', ');
	return `Your answer could not be used: ${error}. Answer again with ONE JSON object only, for example {"action": "${ids[0]}", "reason": "…"}. The action must be one of: ${range}.`;
}

// The suffix is a seat, never a provider, key or user-supplied display name.
function roomTag(code) {
	return createHash('sha256').update(String(code)).digest('hex').slice(0, 12);
}
export const proxySession = (code, seat) => 'arc-ai-' + roomTag(code) + '-' + seat;

export async function callGateway(cfg, messages, fetchImpl = fetch, session) {
	const headers = { 'content-type': 'application/json', authorization: 'Bearer ' + cfg.token };
	if (session) headers['X-Session-ID'] = session;
	const payload = {
		model: cfg.proxy ? LIVE_AI_MODEL : 'anthropic/' + LIVE_AI_MODEL,
		messages,
		reasoning_effort: cfg.effort,
		...(cfg.proxy && session ? { prompt_cache_key: session } : {})
	};
	const res = await fetchImpl(cfg.gatewayUrl + '/chat/completions', {
		method: 'POST',
		headers,
		body: JSON.stringify(payload),
		redirect: 'error',
		signal: AbortSignal.timeout(GATEWAY_TIMEOUT_MS)
	});
	const body = await res.json().catch(() => ({}));
	if (!res.ok || body?.error) {
		// Don't log provider messages: they can contain prompts, account or credential data.
		throw Object.assign(new Error('gateway ' + res.status), { status: res.status });
	}
	const reported = String(body.model ?? '').replace(/^anthropic\//, '');
	if (reported !== LIVE_AI_MODEL) throw new Error('gateway did not confirm Opus 5.6');
	const text = body?.choices?.[0]?.message?.content;
	if (typeof text !== 'string') throw new Error('gateway answer has no message content');
	return text;
}

export function createWorker(cfg, deps = {}) {
	const fetchImpl = deps.fetch ?? fetch;
	const log = deps.log ?? ((line) => console.log(line));
	const now = deps.now ?? (() => Date.now());
	/** "room:seat" → "room:seat:revision" being answered now: one model call at a time per seat. */
	const inFlight = new Map();
	// Only a successful or stale answer settles that exact revision. A transport
	// failure or an unusable answer backs off and retries, even at the same revision.
	const done = new Map();
	const retry = new Map();
	/** "room:seat" → time its last answer settled: items of a poll sent before that are stale. */
	const settledAt = new Map();
	let lastBusyAt = now();
	let consecutiveErrors = 0;
	let lastErrorStatus = 0;
	const onSettled = deps.onSettled ?? (() => {});

	const site = (path, init = {}) =>
		fetchImpl(`${cfg.site}${path}`, {
			...init,
			headers: {
				'x-arc-ai-key': cfg.key,
				'content-type': 'application/json',
				...(init.headers ?? {})
			},
			redirect: 'error',
			signal: AbortSignal.timeout(SITE_TIMEOUT_MS)
		});

	async function act(item, id, reason) {
		const res = await site('/api/ai/act', {
			method: 'POST',
			body: JSON.stringify({
				roomCode: item.roomCode,
				seat: item.seat,
				revision: item.revision,
				decisionKey: item.decisionKey,
				actionId: id,
				model: LIVE_AI_MODEL,
				reason
			})
		});
		const body = await res.json().catch(() => ({}));
		return { status: res.status, body };
	}

	async function handle(item) {
		const started = now();
		const tag = roomTag(item.roomCode) + ' ' + item.seat;
		const session = proxySession(item.roomCode, item.seat);
		if (item.actions.length === 1) {
			const r = await act(item, item.actions[0].id, 'only legal action');
			log('[ai] ' + tag + ' forced ' + r.status);
			return r.status === 200 || r.status === 409;
		}
		const messages = [
			{ role: 'system', content: item.system },
			{ role: 'user', content: item.prompt }
		];
		for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
			const text = await callGateway(cfg, messages, fetchImpl, session);
			const pick = pickAction(text, item.actions);
			if (!pick) {
				messages.push({ role: 'assistant', content: text });
				messages.push({
					role: 'user',
					content: repairMessage(
						'the answer is not a JSON object with an offered "action" id',
						item.actions
					)
				});
				continue;
			}
			const r = await act(item, pick.id, pick.reason);
			const secs = ((now() - started) / 1000).toFixed(1);
			if (r.status === 200) {
				log(`[ai] ${tag} ${LIVE_AI_MODEL} committed r${r.body.revision} (${secs}s)`);
				return true;
			}
			if (r.status === 409) {
				log(`[ai] ${tag}: the decision changed before the answer (${LIVE_AI_MODEL}, ${secs}s)`);
				return true;
			}
			log(`[ai] ${tag}: act ${r.status}`);
			if (r.status !== 400) return false;
			messages.push({ role: 'assistant', content: text });
			messages.push({
				role: 'user',
				content: repairMessage(String(r.body?.message ?? 'the action was rejected'), item.actions)
			});
		}
		log(`[ai] ${tag}: no usable answer; retrying after backoff`);
		return false;
	}

	/** One poll: start a decision for every new due item (at most MAX_IN_FLIGHT at once). */
	async function poll() {
		const asked = now();
		const skipValues = [...inFlight.values()];
		for (const [decision, block] of retry) {
			if (asked - block.until > DECISION_TTL_MS) retry.delete(decision);
			else if (block.until > asked && skipValues.length < 100) skipValues.push(block.skip);
		}
		const extraHeaders = skipValues.length > 0 ? { 'x-arc-ai-skip': skipValues.join(',') } : {};
		let res;
		try {
			res = await site('/api/ai/pending', { headers: extraHeaders });
		} catch (err) {
			consecutiveErrors += 1;
			lastErrorStatus = 0;
			throw err;
		}
		if (!res.ok) {
			consecutiveErrors += 1;
			lastErrorStatus = res.status;
			throw new Error(`pending ${res.status}`);
		}
		consecutiveErrors = 0;
		lastErrorStatus = 0;
		const { items = [] } = await res.json();
		if (items.length > 0) lastBusyAt = now();
		for (const [key, at] of done) if (asked - at > DECISION_TTL_MS) done.delete(key);
		for (const [key, at] of settledAt) if (asked - at > DECISION_TTL_MS) settledAt.delete(key);
		const started = [];
		for (const item of items) {
			const key = `${item.roomCode}:${item.seat}`;
			const decision = `${key}:${item.decisionKey ?? item.revision}`;
			// A poll sent before this seat's last answer settled may still list the old decision.
			// Same revision as an answer already given ⇒ the very same state: never ask it twice.
			const exact = `${decision}@${item.revision}`;
			if (
				inFlight.has(key) ||
				done.has(exact) ||
				(retry.get(decision)?.until ?? -1) > asked ||
				(settledAt.get(key) ?? -1) >= asked
			)
				continue;
			if (inFlight.size >= MAX_IN_FLIGHT) break;
			const skip = `${key}:${item.revision}`;
			inFlight.set(key, skip);
			let minRetryMs = 0;
			lastBusyAt = now();
			started.push(
				handle(item)
					.catch((err) => {
						const status = Number(err?.status) || 0;
						if ([429, 502, 503].includes(status)) minRetryMs = 60_000;
						log(
							`[ai] ${roomTag(item.roomCode)} ${item.seat} retry (${status || err?.name || 'error'})`
						);
						return false;
					})
					.then((answered) => {
						if (answered) {
							done.set(exact, now());
							retry.delete(decision);
						} else {
							const failures = Math.min(5, (retry.get(decision)?.failures ?? 0) + 1);
							const delay = Math.max(minRetryMs, Math.min(30_000, 2000 * 2 ** (failures - 1)));
							retry.set(decision, { skip, failures, until: now() + delay });
						}
						inFlight.delete(key);
						settledAt.set(key, now());
						lastBusyAt = now();
						onSettled();
					})
			);
		}
		return { items: items.length, started };
	}

	function nextDelay() {
		if (consecutiveErrors > 0) {
			const base = lastErrorStatus === 402 ? ERROR_BACKOFF_402_BASE_MS : ERROR_BACKOFF_BASE_MS;
			return Math.min(ERROR_BACKOFF_MAX_MS, base * Math.pow(2, Math.min(consecutiveErrors - 1, 4)));
		}
		if (inFlight.size > 0) return IN_FLIGHT_POLL_MS;
		const idleFor = now() - lastBusyAt;
		if (idleFor < IDLE_BEFORE_SLOW_MS) return FAST_POLL_MS;
		return SLOW_POLL_MS;
	}

	return { poll, nextDelay, inFlight };
}

async function main() {
	let cfg;
	try {
		cfg = loadConfig();
	} catch (err) {
		console.error(`[ai] ${err instanceof Error ? err.message : String(err)}`);
		process.exit(1);
	}
	console.log(
		`[ai] worker for ${cfg.site}, model ${cfg.model} (${cfg.effort}), ${cfg.proxy ? 'model proxy' : 'gateway'} ${cfg.gatewayUrl}`
	);
	let wakeSleep = null;
	const worker = createWorker(cfg, {
		onSettled: () => {
			if (wakeSleep) {
				const fn = wakeSleep;
				wakeSleep = null;
				fn();
			}
		}
	});
	let stopping = false;
	const stop = () => {
		stopping = true;
		if (wakeSleep) {
			const fn = wakeSleep;
			wakeSleep = null;
			fn();
		}
	};
	for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, stop);
	let lastError = '';
	while (!stopping) {
		try {
			await worker.poll();
			lastError = '';
		} catch (err) {
			const message = /^pending [0-9]+$/.test(err?.message)
				? err.message
				: 'network or protocol error';
			if (message !== lastError) console.error(`[ai] poll failed: ${message}`);
			lastError = message;
		}
		if (stopping) break;
		await new Promise((resolve) => {
			const timer = setTimeout(() => {
				wakeSleep = null;
				resolve();
			}, worker.nextDelay());
			wakeSleep = () => {
				clearTimeout(timer);
				resolve();
			};
		});
	}
	console.log('[ai] stopped');
	process.exit(0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) void main();
