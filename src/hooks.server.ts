import type { Handle } from '@sveltejs/kit';
import { sequence } from '@sveltejs/kit/hooks';
import { env as publicEnv } from '$env/dynamic/public';
import { checkPlayApiRequest, securityHeaders } from '$lib/server/httpGuards';
import { supabaseHandle } from '$lib/server/requestAuth';
import { isDroppedRoute } from '$lib/server/droppedRoutes';
import { pinWorkerNavigation } from '$lib/server/deploymentPin';
import { isAccountRoute } from '$lib/auth/accountRoute';

declare const __ARC_SKEW_DEPLOYMENT__: string | null;

/**
 * CORS for the play API so the Capacitor native shell (which runs on a
 * cross-origin custom scheme and has no same-origin session cookie) can call
 * `/api/play/*` (commands + the `/view` poll). Identity travels EXCLUSIVELY as
 * the validated Supabase access token in the `Authorization: Bearer` header —
 * never a room credential, never a URL query. Live updates ride a Supabase
 * Realtime broadcast channel straight from the client, not this API.
 *
 * Web requests are same-origin, so their Origin is never in this allow-list and
 * NO CORS headers are added — web behavior is unchanged.
 */
const ALLOWED_ORIGINS = new Set([
	'capacitor://localhost',
	'ionic://localhost',
	'http://localhost',
	'https://localhost'
]);

function corsHeaders(origin: string | null): Record<string, string> {
	if (!origin || !ALLOWED_ORIGINS.has(origin)) return {};
	return {
		'Access-Control-Allow-Origin': origin,
		'Access-Control-Allow-Credentials': 'true',
		'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
		'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Arc-Viewer',
		Vary: 'Origin'
	};
}

const corsHandle: Handle = async ({ event, resolve }) => {
	const isPlayApi = event.url.pathname.startsWith('/api/play/');
	const origin = event.request.headers.get('origin');

	// CORS preflight for cross-origin (Capacitor) API calls.
	if (isPlayApi && event.request.method === 'OPTIONS') {
		return new Response(null, { status: 204, headers: corsHeaders(origin) });
	}

	// CSRF / content-type / Origin coherence for every state-changing play call.
	// Cookie-authenticated mutations must not be forgeable by a hostile page — even
	// a SAME-SITE sibling origin whose requests still carry SameSite=Lax cookies.
	// CORS alone cannot protect this (it gates reads, not effects).
	if (isPlayApi) {
		const verdict = checkPlayApiRequest({
			method: event.request.method,
			origin,
			contentType: event.request.headers.get('content-type'),
			selfOrigin: event.url.origin,
			trustedOrigins: ALLOWED_ORIGINS
		});
		if (!verdict.ok) {
			return new Response(JSON.stringify({ message: verdict.message }), {
				status: verdict.status,
				headers: { 'content-type': 'application/json' }
			});
		}
	}

	const response = await resolve(event);
	pinWorkerNavigation(event.request, response, __ARC_SKEW_DEPLOYMENT__);
	if (isAccountRoute(event.url.pathname)) {
		// Applies even when the request didn't rotate a session (for example
		// the recovery form and its success notice). Don't replay an old form.
		response.headers.set('Cache-Control', 'private, no-store');
		// Hide URL parameters without suppressing the Origin header that the
		// same-origin password recovery form requires on its POST.
		response.headers.set('Referrer-Policy', 'strict-origin');
	}

	if (isPlayApi) {
		for (const [key, value] of Object.entries(corsHeaders(origin))) {
			response.headers.set(key, value);
		}
	}
	// Baseline security headers on EVERY response. X-Frame-Options mirrors the CSP
	// frame-ancestors directive (svelte.config.js) for older browsers; the CSP header
	// itself is emitted by SvelteKit from the kit.csp config.
	for (const [key, value] of Object.entries(securityHeaders())) {
		// Local game only (PUBLIC_ARC_LOCAL_EXPLORER=1): the data editor frames the explorer
		// pages, so X-Frame-Options is left to the CSP frame-ancestors list (svelte.config.js).
		if (key === 'X-Frame-Options' && publicEnv.PUBLIC_ARC_LOCAL_EXPLORER === '1') continue;
		if (!response.headers.has(key)) response.headers.set(key, value);
	}
	return response;
};

/** Dropped features answer 404 (see $lib/server/droppedRoutes). Off in the local game. */
const droppedRoutesHandle: Handle = async ({ event, resolve }) => {
	if (publicEnv.PUBLIC_ARC_LOCAL_EXPLORER !== '1' && isDroppedRoute(event.url.pathname)) {
		return new Response('Not found', { status: 404 });
	}
	return resolve(event);
};

export const handle: Handle = sequence(droppedRoutesHandle, supabaseHandle, corsHandle);
