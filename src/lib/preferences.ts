import { browser } from '$app/environment';

// Optional preferences only. Getting localStorage itself can throw under browser policy;
// a later write may independently fail if the player's storage quota is exhausted.
export function readPreference(key: string): string | null {
	if (!browser) return null;
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

export function writePreference(key: string, value: string): void {
	if (!browser) return;
	try {
		localStorage.setItem(key, value);
	} catch {
		// Keep the current in-memory value; storage must never block play.
	}
}
