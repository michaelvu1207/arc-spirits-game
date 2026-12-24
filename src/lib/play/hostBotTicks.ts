import { BOT_NAME_PREFIX } from './roomLifecycle';
import type { RoomView } from './server/service';
import type { LobbySeatState } from './types';

/** A projected false is authoritative too: a human can use the legacy bot prefix. */
export function isBotSeat(
	seat: Pick<LobbySeatState, 'displayName' | 'isBot'> | undefined
): boolean {
	return seat?.isBot ?? seat?.displayName?.startsWith(BOT_NAME_PREFIX) ?? false;
}

export type BotTickReply = RoomView & { commandsIssued?: number; idle?: boolean };
export interface BotTickState {
	revision: number;
	deadline: number | null;
	builtIn: boolean;
	ai: boolean;
}

const INTERVAL = 1_500;
const IDLE_RECHECK = 15_000;
const AI_FALLBACK = 85_000;
const MAX_TICK = 65_000; // The server's search budget is 60s.

/** One instance per active host/room. Returning null from read retires that
 * instance, even if a late response races the page's effect cleanup. Zero moves
 * alone is NOT an idle signal: a plan can fail or an AI may still owe a move. */
export function startHostBotTicks(
	roomCode: string,
	hostId: string,
	read: () => BotTickState | null,
	post: (signal: AbortSignal) => Promise<BotTickReply>,
	apply: (reply: BotTickReply) => void
): () => void {
	// Snapshot the start revision too: a browser can defer even the first
	// beat, and progress before that beat must restart the AI grace.
	const initial = read();
	if (!initial) return () => {};
	let last = { ...initial };
	let changedAt = performance.now();
	let idleUntil = 0;
	let checkedDeadline: number | null = null;
	let retryAt = 0;
	let failures = 0;
	let inFlight: AbortController | null = null;
	let timeout: ReturnType<typeof setTimeout> | undefined;

	async function tick() {
		const state = read();
		if (!state) return stop();
		const { revision, deadline, builtIn, ai } = state;
		// Elapsed waits must survive a wall-clock correction on the host PC.
		const now = performance.now();
		if (last.revision !== revision || last.builtIn !== builtIn || last.ai !== ai) {
			changedAt = now;
			last = { ...state };
			checkedDeadline = null;
			idleUntil = retryAt = failures = 0;
		}
		// The outstanding tick itself can be driving these revisions. Don't start
		// a second search; its old backoff/idle result must not delay the new board.
		if (inFlight || now < retryAt) return;
		if (!builtIn) {
			// AI-only games normally run elsewhere. Only provide a safety net
			// near the worker timeout, never a second fast driver.
			if (!ai || now - changedAt < AI_FALLBACK) return;
			retryAt = now + IDLE_RECHECK;
		}

		// Re-read the deadline every beat: it can move during an idle wait or
		// slow request. Probe once when due, not forever on a stale timestamp.
		const due = deadline != null && Number.isFinite(deadline) && Date.now() >= deadline;
		if (now < idleUntil && (!due || deadline === checkedDeadline)) return;
		checkedDeadline = due ? deadline : null;
		idleUntil = 0;

		const board = last;
		function fail() {
			if (board !== last) return;
			const backoff = Math.min(IDLE_RECHECK, INTERVAL * 2 ** Math.min(4, ++failures));
			retryAt = Math.max(retryAt, performance.now() + backoff);
		}

		const request = new AbortController();
		inFlight = request;
		timeout = setTimeout(() => {
			if (inFlight !== request) return;
			inFlight = null;
			request.abort();
			fail();
		}, MAX_TICK);
		try {
			const reply = await post(request.signal);
			if (request !== inFlight) return;
			const current = read();
			if (!current) return stop();
			if (
				reply?.projection?.roomCode !== roomCode ||
				reply.member?.id !== hostId ||
				reply.member.role !== 'host' ||
				!Number.isSafeInteger(reply.projection.revision) ||
				(reply.commandsIssued !== undefined &&
					(!Number.isSafeInteger(reply.commandsIssued) || reply.commandsIssued < 0))
			) {
				fail();
				return;
			}
			if (reply.projection.revision < current.revision) return;
			failures = 0;
			// A rejected plan can still advance a phase deadline. Consume its
			// newer complete host view, never an idle snapshot without affordances.
			const recovered =
				reply.commandsIssued === 0 &&
				reply.idle === false &&
				reply.projection.revision > current.revision &&
				reply.affordances != null;
			if ((reply.commandsIssued ?? 0) > 0 || recovered) {
				apply(reply);
			} else if (
				builtIn &&
				reply.idle === true &&
				reply.commandsIssued === 0 &&
				reply.projection.revision === revision &&
				current.revision === revision &&
				board === last
			) {
				idleUntil = performance.now() + IDLE_RECHECK;
			}
		} catch {
			if (request === inFlight) fail();
		} finally {
			if (request === inFlight) {
				clearTimeout(timeout);
				inFlight = null;
			}
		}
	}

	const timer = setInterval(tick, INTERVAL);
	function stop() {
		clearInterval(timer);
		clearTimeout(timeout);
		inFlight?.abort();
		inFlight = null;
	}
	return stop;
}
