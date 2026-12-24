/**
 * adapter-vercel sets its skew cookie on Sec-Fetch-Dest: document. An already
 * installed service worker forwarding a navigation with fetch(request) sends
 * Mode: navigate but Dest: empty in Chromium. Vercel serves the new HTML while
 * routing its JS to the old deployment. Repair only that missed document pin;
 * do not alter auth cookies, API responses or requests from an open game.
 */
export function pinWorkerNavigation(
	request: Request,
	response: Response,
	deployment: string | null
) {
	if (
		!deployment ||
		request.method !== 'GET' ||
		request.headers.get('sec-fetch-mode') !== 'navigate' ||
		request.headers.get('sec-fetch-dest') !== 'empty' ||
		!response.ok ||
		!/^text\/html(?:;|$)/i.test(response.headers.get('content-type') ?? '') ||
		!/^dpl_[a-zA-Z0-9_-]+$/.test(deployment)
	)
		return;

	response.headers.append(
		'Set-Cookie',
		`__vdpl=${deployment}; Path=/; SameSite=Strict; Secure; HttpOnly`
	);
	response.headers.set('Cache-Control', 'private, no-store');
}
