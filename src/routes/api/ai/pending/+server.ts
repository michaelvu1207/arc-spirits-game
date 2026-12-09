import type { RequestHandler } from './$types';
import { listPendingAiDecisions } from '$lib/play/server/aiSeats';
import { aiJson, aiWorkerGuard } from '$lib/server/aiWorkerGuard';

function parseSkipKeys(request: Request, url?: URL): Set<string> | undefined {
	const raw = request.headers.get('x-arc-ai-skip') ?? url?.searchParams.get('skip');
	if (!raw) return undefined;
	const keys = raw
		.split(',')
		.map((s) => s.trim())
		.filter((s) => s.length > 0 && s.length <= 40)
		.slice(0, 100);
	return keys.length > 0 ? new Set(keys) : undefined;
}

/** AI-seat decisions due now (laptop AI worker only; see scripts/ai-worker). */
export const GET: RequestHandler = async ({ request, url }) => {
	const denied = aiWorkerGuard(request);
	if (denied) return denied;
	const skipKeys = parseSkipKeys(request, url);
	return aiJson({ items: await listPendingAiDecisions(Date.now(), { skipKeys }) });
};
