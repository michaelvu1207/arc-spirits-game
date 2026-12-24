/** Account documents, their data requests, and one-use authentication links. */
export function isAccountRoute(pathname: string): boolean {
	return /^\/(?:account|auth)(?:\/|$)/.test(pathname);
}
