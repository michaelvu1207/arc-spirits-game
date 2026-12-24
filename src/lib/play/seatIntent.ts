type SeatViewer = {
	roomCode: string | null;
	userId: string | null;
	anonymous: boolean;
	pending: boolean;
};

/**
 * One click, at most one join and one seat mutation. The store fences each
 * individual request; this scope also covers the gaps BETWEEN requests, e.g.
 * while guest sign-in refreshes the room. Never replay an ambiguous mutation.
 */
export function beginSeatIntent(viewer: () => SeatViewer) {
	const { roomCode, userId } = viewer();
	const controller = new AbortController();
	let owner = userId;
	let resolving = false;
	let started = false;

	function current() {
		if (controller.signal.aborted || !roomCode) return false;
		const now = viewer();
		if (now.roomCode !== roomCode) return false;
		// Only a first-time visitor can acquire an identity during this action.
		// Pin that guest immediately; a permanent sign-in, logout or later switch
		// belongs to a different intent even if it happens in another tab.
		if (resolving && !owner && now.anonymous && now.userId) owner = now.userId;
		return owner === now.userId;
	}

	function ready() {
		if (!current()) return false;
		if (!owner || viewer().pending) {
			throw new Error('Could not confirm your account. Please try again.');
		}
		return true;
	}

	return {
		current,
		cancel: () => controller.abort(),
		async run(
			apply: (signal: AbortSignal) => Promise<unknown>,
			entry?: {
				resolve: () => Promise<string>;
				join: (name: string, signal: AbortSignal) => Promise<unknown>;
			}
		) {
			if (started || !current()) return false;
			started = true;
			if (entry) {
				resolving = true;
				let name: string;
				try {
					name = await entry.resolve();
					if (!ready()) return false;
				} finally {
					resolving = false;
				}
				await entry.join(name, controller.signal);
			}
			if (!ready()) return false;
			await apply(controller.signal);
			return current();
		}
	};
}
