function isRefresh(input: RequestInfo | URL) {
	const url = new URL(
		input instanceof Request ? input.url : String(input),
		'https://local.invalid'
	);
	return (
		url.pathname.endsWith('/auth/v1/token') &&
		url.searchParams.get('grant_type') === 'refresh_token'
	);
}

/**
 * auth-js treats a specific list of gateway errors as retryable, but a 429,
 * 408 or unfamiliar proxy 5xx can still invalidate the saved session. A busy
 * server has NOT revoked a refresh token. Use the SDK's bounded retry path.
 * Never reinterpret an actual rejection (400/401/403), or a non-refresh request.
 */
export function protectRefreshResponse(input: RequestInfo | URL, response: Response): Response {
	const status = response.status;
	if (status !== 408 && status !== 429 && status < 500) return response;
	if (status === 502 || status === 503 || status === 504) return response;
	if (!isRefresh(input)) return response;
	void response.body?.cancel().catch(() => {});
	return new Response(null, { status: 503 });
}

/**
 * The SDK retries before its next 30s tick, even on a rate limit. Honor the
 * upstream cooldown without sleeping inside the auth lock or delaying sign-in.
 * Scope to a browser client or ONE server request, never to a server process.
 */
export function createRefreshGuard() {
	let retryAt = 0;
	return {
		blocked(input: RequestInfo | URL): Response | null {
			return Date.now() < retryAt && isRefresh(input) ? new Response(null, { status: 503 }) : null;
		},
		response(input: RequestInfo | URL, response: Response) {
			if ((response.status === 429 || response.status >= 500) && isRefresh(input)) {
				const header = response.headers.get('retry-after')?.trim();
				const until =
					header && /^\d+$/.test(header)
						? Date.now() + Number(header) * 1_000
						: Date.parse(header ?? '');
				if (Number.isFinite(until)) retryAt = until;
				else if (response.status === 429) retryAt = Date.now() + 30_000;
			}
			return protectRefreshResponse(input, response);
		}
	};
}

// Keep the deadline alive through body reads, not just until the headers arrive.
// Older WebViews can have AbortController but no AbortSignal.timeout/any.
function requestSignal(parent: AbortSignal | null | undefined, ms: number): AbortSignal {
	if (
		typeof AbortSignal.timeout === 'function' &&
		(!parent || typeof AbortSignal.any === 'function')
	) {
		const deadline = AbortSignal.timeout(ms);
		return parent ? AbortSignal.any([parent, deadline]) : deadline;
	}
	const controller = new AbortController();
	const abort = () => controller.abort();
	if (parent?.aborted) abort();
	else {
		const timer = setTimeout(abort, ms);
		parent?.addEventListener('abort', abort, { once: true });
		controller.signal.addEventListener(
			'abort',
			() => {
				clearTimeout(timer);
				parent?.removeEventListener('abort', abort);
			},
			{ once: true }
		);
	}
	return controller.signal;
}

/** Abort abandoned requests so a stalled fetch cannot hold the SDK's cross-tab auth lock forever. */
export function browserAuthFetch(fetcher: typeof fetch): typeof fetch {
	const guard = createRefreshGuard();
	return async (input, init) => {
		const blocked = guard.blocked(input);
		if (blocked) return blocked;
		const parent = init?.signal ?? (input instanceof Request ? input.signal : undefined);
		const response = await fetcher(input, { ...init, signal: requestSignal(parent, 10_000) });
		return guard.response(input, response);
	};
}
