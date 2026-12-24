/** Worker authentication for /api/ai/*; no in-process opponent or timeout substitute. */
import { createHash, timingSafeEqual } from 'node:crypto';

/** Most rooms with AI seats looked at by one /api/ai/pending call. */
export const MAX_AI_ROOMS_PER_POLL = 20;

type Env = Record<string, string | undefined>;

function currentEnv(): Env {
	return typeof process !== 'undefined' ? process.env : {};
}

export function aiWorkerKey(env: Env = currentEnv()): string | null {
	const key = env.ARC_AI_WORKER_KEY?.trim();
	return key ? key : null;
}

/** AI seats can be added (and the worker endpoints exist) only when the worker key is set. */
export function aiPlayersEnabled(env: Env = currentEnv()): boolean {
	return aiWorkerKey(env) !== null;
}

/**
 * Check the worker's `x-arc-ai-key` header in constant time (both sides are hashed first, so
 * the comparison never depends on the key length). 'disabled' when no key is configured: the
 * endpoints then answer 404, as if they did not exist.
 */
export function verifyAiWorkerKey(
	header: string | null | undefined,
	env: Env = currentEnv()
): 'ok' | 'disabled' | 'unauthorized' {
	const key = aiWorkerKey(env);
	if (!key) return 'disabled';
	if (!header) return 'unauthorized';
	const a = createHash('sha256').update(key).digest();
	const b = createHash('sha256').update(header.trim()).digest();
	return timingSafeEqual(a, b) ? 'ok' : 'unauthorized';
}
