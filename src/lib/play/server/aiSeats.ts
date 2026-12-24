/**
 * The two operations of the laptop AI worker (scripts/ai-worker): list the AI-seat decisions
 * that are due now, and apply one answer. The decision text is the agent harness's own
 * (agents/decision.ts buildDecision → prompt.ts renderDecisionMessage, rulesBrief.ts for the
 * system text, answer format {"action": "<id>", "reason": "..."}): one prompt format for harness
 * seats and live AI seats. The answer is applied through runRoomCommand as the seat's bot
 * member, fenced to the current revision after revalidating the decision.
 */
import { createHash } from 'node:crypto';
import { LIVE_AI_MODEL } from '../bots/liveModel.mjs';
import { buildDecision, type BuiltDecision } from '../agents/decision';
import { renderDecisionMessage } from '../agents/prompt';
import { buildRulesBrief } from '../agents/rulesBrief';
import { seatsToAct } from '../agents/seats';
import { SEAT_COLORS, type PlayCatalog, type PublicGameState, type SeatColor } from '../types';
import { MAX_AI_ROOMS_PER_POLL } from './aiPlayers';
import { loadPlayCatalog } from './catalog';
import {
	StaleRevisionError,
	lastCommitAt,
	listActiveAiRooms,
	loadAiRoom,
	runRoomCommand
} from './service';

/** Seats that must act now (the harness rule: a pending Navigation Power prompt blocks the
 *  others), restricted to the server-owned AI memberships. */
export function aiSeatsThatMustAct(state: PublicGameState, aiSeats: SeatColor[]): SeatColor[] {
	if (state.status !== 'active') return [];
	return seatsToAct(state).filter((seat) => aiSeats.includes(seat));
}

const briefs = new WeakMap<PlayCatalog, string>();

/** The harness rules brief for this catalog (the AI seat's system text), cached per catalog. */
export function aiSystemText(catalog: PlayCatalog): string {
	let brief = briefs.get(catalog);
	if (!brief) {
		brief = buildRulesBrief(catalog);
		briefs.set(catalog, brief);
	}
	return brief;
}

export interface AiDecision {
	built: BuiltDecision;
	/** The harness decision message (view, engine facts, numbered legal actions, answer line). */
	prompt: string;
}

/**
 * The decision an AI seat is asked, built as the harness runner's `prepare` step builds it.
 * Deterministic for a given (state, seat, catalog): /api/ai/act rebuilds it to map the answered
 * id ("a3") back to its command. A live room keeps no per-seat event log, so the "recent
 * events" section is empty and the per-phase decision counter is not tracked (always #1).
 */
export function buildAiDecision(
	state: PublicGameState,
	seat: SeatColor,
	catalog: PlayCatalog,
	roomCode: string
): AiDecision {
	const built = buildDecision({
		state,
		seat,
		catalog,
		gameId: state.gameId ?? roomCode,
		requestId: `${roomCode}-r${state.revision}-${seat}`,
		events: [],
		phaseDecisionIndex: 0
	});
	return { built, prompt: renderDecisionMessage(built.request) };
}

/** Idempotency key of an AI seat's answer for one revision (a repeated POST is a no-op). */
export function aiCmdId(sessionId: string, revision: number, seat: SeatColor): string {
	return `ai:${sessionId}:${revision}:${seat}`;
}

/**
 * Identifies WHAT a seat is being asked: its numbered legal actions (ids and labels). Other
 * players' moves change the room revision all the time (navigation is simultaneous) without
 * changing this seat's choice; an answer is still valid while this key is unchanged, so a model
 * call is not thrown away because someone else moved first.
 */
export function aiDecisionKey(
	state: PublicGameState,
	seat: SeatColor,
	actions: BuiltDecision['request']['actions']
): string {
	return createHash('sha256')
		.update(
			JSON.stringify([
				state.gameId,
				state.round,
				state.phase,
				seat,
				state.seats[seat]?.memberId,
				actions.map(({ id, actionId, label }) => [id, actionId, label])
			])
		)
		.digest('hex')
		.slice(0, 24);
}

export interface AiPendingItem {
	roomCode: string;
	seat: SeatColor;
	revision: number;
	/** {@link aiDecisionKey} of `actions`; send it back with the answer. */
	decisionKey: string;
	system: string;
	prompt: string;
	actions: { id: string; label: string }[];
	model: typeof LIVE_AI_MODEL;
	/** Milliseconds since the room's last committed change. */
	waitingMs: number;
}

/** Key identifying one (room, seat, revision) decision for the worker's in-flight skip list. */
export function aiPendingSkipKey(roomCode: string, seat: SeatColor, revision: number): string {
	return `${roomCode}:${seat}:${revision}`;
}

/**
 * Every AI seat that must act NOW in an ACTIVE room, at most {@link MAX_AI_ROOMS_PER_POLL}
 * rooms per call, rotated under load.
 *
 * Pass `opts.skipKeys` (`ROOM:Seat:Revision` entries already in-flight on the worker) to avoid
 * loading the catalog or rebuilding multi-KB prompts for decisions Claude is already answering.
 */
export async function listPendingAiDecisions(
	now = Date.now(),
	opts: { skipKeys?: ReadonlySet<string> } = {}
): Promise<AiPendingItem[]> {
	const rooms = await listActiveAiRooms(MAX_AI_ROOMS_PER_POLL);
	if (rooms.length === 0) return [];
	const skip = opts.skipKeys;

	// Collect only the rooms/seats not already in-flight before loading catalog or building prompts.
	const due: { room: (typeof rooms)[number]; seats: SeatColor[] }[] = [];
	for (const room of rooms) {
		const seats = aiSeatsThatMustAct(room.state, [...room.aiSeats.keys()]).filter(
			(seat) => !skip?.has(aiPendingSkipKey(room.roomCode, seat, room.revision))
		);
		if (seats.length > 0) due.push({ room, seats });
	}
	if (due.length === 0) return [];

	const catalog = await loadPlayCatalog();
	const system = aiSystemText(catalog);
	const items: AiPendingItem[] = [];
	for (const { room, seats } of due) {
		const since = await lastCommitAt(room.sessionId);
		const waitingMs = since == null ? 0 : Math.max(0, now - since);
		for (const seat of seats) {
			const { built, prompt } = buildAiDecision(room.state, seat, catalog, room.roomCode);
			if (built.request.actions.length === 0) continue;
			items.push({
				roomCode: room.roomCode,
				seat,
				revision: room.revision,
				decisionKey: aiDecisionKey(room.state, seat, built.request.actions),
				system,
				prompt,
				actions: built.request.actions.map(({ id, label }) => ({ id, label })),
				model: LIVE_AI_MODEL,
				waitingMs
			});
		}
	}
	// Bound the serverless response even when every room is busy. The
	// worker skips in-flight decisions on its next poll.
	return items.sort((a, b) => b.waitingMs - a.waitingMs).slice(0, 16);
}

export type AiActResult =
	| { status: 200; body: { ok: true; revision: number } }
	| { status: 400 | 404 | 409; body: { message: string; revision?: number } };

function httpStatusOf(err: unknown): number | null {
	const status = (err as { status?: unknown } | null)?.status;
	return typeof status === 'number' ? status : null;
}

function httpMessageOf(err: unknown): string {
	const body = (err as { body?: { message?: unknown } } | null)?.body;
	if (typeof body?.message === 'string') return body.message;
	return err instanceof Error ? err.message : 'The command was rejected.';
}

/**
 * Apply one AI answer. The seat must be an AI seat that must act, `revision` must be the
 * room's current revision (else 409 with the current one), and `actionId` must be one of the
 * ids of the rebuilt decision (else 400 — never a guess).
 */
/** Tries to apply one answer when other seats keep committing in between (bots act in bursts). */
const COMMIT_ATTEMPTS = 4;

export async function actForAiSeat(input: unknown): Promise<AiActResult> {
	const body = (input ?? {}) as Record<string, unknown>;
	const roomCode = typeof body.roomCode === 'string' ? body.roomCode.trim().toUpperCase() : '';
	const seat = body.seat as SeatColor;
	const revision = body.revision;
	const actionId = typeof body.actionId === 'string' ? body.actionId.trim() : '';
	if (!/^[A-Z0-9]{4,12}$/.test(roomCode))
		return { status: 400, body: { message: 'roomCode is required.' } };
	if (!SEAT_COLORS.includes(seat))
		return { status: 400, body: { message: 'seat is not a seat color.' } };
	if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0)
		return { status: 400, body: { message: 'revision must be a whole number.' } };
	if (body.model !== LIVE_AI_MODEL)
		return { status: 400, body: { message: 'This seat requires Opus 5.6.' } };
	if (!actionId) return { status: 400, body: { message: 'actionId is required.' } };

	for (let attempt = 1; ; attempt++) {
		const room = await loadAiRoom(roomCode);
		if (!room) return { status: 404, body: { message: 'Room not found.' } };
		const memberId = room.aiSeats.get(seat);
		if (!memberId) return { status: 400, body: { message: `${seat} is not an AI seat.` } };
		if (room.state.status !== 'active')
			return { status: 409, body: { message: 'The game is not active.', revision: room.revision } };
		if (aiSeatsThatMustAct(room.state, [seat]).length === 0)
			return {
				status: 409,
				body: { message: `${seat} does not need to act now.`, revision: room.revision }
			};

		const catalog = await loadPlayCatalog();
		const { built } = buildAiDecision(room.state, seat, catalog, room.roomCode);
		// The answer is for the room as it is now when the revision is the same, or when the room
		// moved on but this seat is still being asked exactly the same thing (aiDecisionKey).
		const decisionKey = typeof body.decisionKey === 'string' ? body.decisionKey : '';
		const sameDecision =
			decisionKey !== '' && decisionKey === aiDecisionKey(room.state, seat, built.request.actions);
		if (revision > room.revision || (decisionKey ? !sameDecision : revision !== room.revision))
			return {
				status: 409,
				body: { message: `Stale revision (current ${room.revision}).`, revision: room.revision }
			};
		const applyAt = room.revision;
		const chosen = built.request.actions.find((action) => action.id === actionId);
		if (!chosen)
			return {
				status: 400,
				body: { message: `"${actionId.slice(0, 40)}" is not one of the offered action ids.` }
			};

		try {
			const view = await runRoomCommand({
				roomCode: room.roomCode,
				trustedMemberId: memberId,
				expectedRevision: applyAt,
				command: chosen.command,
				// Retransmitting an answer must not re-apply a repeatable action
				// even if another player advanced the revision in the meantime.
				cmdId: aiCmdId(room.sessionId, revision, seat),
				requireRevision: applyAt,
				// The seat's reason goes into its history entry, in this same commit.
				reasoning: { reason: body.reason }
			});
			return { status: 200, body: { ok: true, revision: view.projection.revision } };
		} catch (err) {
			if (err instanceof StaleRevisionError) {
				// Another seat committed between our read and our write. With a decision key, look
				// again: if this seat is still asked the same thing, apply the answer to the new state.
				if (decisionKey !== '' && attempt < COMMIT_ATTEMPTS) continue;
				return { status: 409, body: { message: err.message, revision: err.revision } };
			}
			const status = httpStatusOf(err);
			if (status === 400) return { status: 400, body: { message: httpMessageOf(err) } };
			if (status === 409 || status === 410)
				return { status: 409, body: { message: httpMessageOf(err), revision: room.revision } };
			throw err;
		}
	}
}
