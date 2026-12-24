/**
 * Who is away, and taking back an away player's seat. Pure rules; the room service
 * (service.ts) supplies the clock and the member rows and saves the result.
 *
 * Michael, 2026-11-29: "my friend got disconnected and the game wouldn't open from his
 * browser again, so he tried a new browser and he joined in as a spectator. make sure we can
 * detect disconnections and join in as particular player again."
 *
 * A guest is known only by a cookie in one browser, so from a new browser or device the
 * server cannot tell who he is. What it CAN tell is that a seat's player stopped answering.
 * So:
 *  - every viewer sees which seats are away (no poll for SEAT_AWAY_MS);
 *  - someone with no seat may ask for a seat whose player has been away SEAT_TAKEBACK_AWAY_MS;
 *  - a player who is seated and present must allow it. With nobody present to ask (every other
 *    seat is a bot or also away) it is given at once, so a solo game can always be resumed;
 *  - a transfer only changes which member holds the seat. The game state, the hand and the
 *    secrets stay with the seat, and the member who held it becomes a spectator.
 * No rule of the game changes, and nothing private is sent to the asker before the transfer.
 */
import { SEAT_COLORS, type PublicGameState, type SeatColor, type SeatRequest } from './types';

/** No poll for this long: the seat is shown as away. Clients poll every ~25s while
 *  Realtime is connected (with server last_seen_at writes throttled to 8s), so 40s
 *  never false-triggers on a healthy player while still flagging drops well before
 *  the 1-minute take-back threshold. */
export const SEAT_AWAY_MS = 40_000;
/** Away this long: the seat may be asked for. One minute (Michael, 2026-11-30: "1 min before a
 *  seat can be taken"). A browser slows the timers of a tab hidden for several minutes to about
 *  one a minute, which would put such a tab right at this limit; the play store therefore keeps
 *  a lightweight conditional heartbeat worker running for seated humans while hidden. */
export const SEAT_TAKEBACK_AWAY_MS = 60_000;
/** A request nobody answered lapses. */
export const SEAT_REQUEST_TTL_MS = 120_000;

/** What the rules need to know about a member row. */
export interface PresenceMember {
	id: string;
	isBot: boolean;
	/** Server clock, ms, of the member's last poll or command. */
	lastSeenAt: number;
}

export interface SeatPresence {
	lastSeenAt: number;
	away: boolean;
	awaySeconds: number;
	canTakeBack: boolean;
}

/** The seat `memberId` holds in `state`, if any. The state is the only seat authority. */
export function seatOfMember(state: PublicGameState, memberId: string | null | undefined): SeatColor | null {
	if (!memberId) return null;
	return SEAT_COLORS.find((seat) => state.seats[seat]?.memberId === memberId) ?? null;
}

/** Presence of every human seat of an active game (bot seats and empty seats are left out). */
export function seatPresence(
	state: PublicGameState,
	members: PresenceMember[],
	now: number
): Partial<Record<SeatColor, SeatPresence>> {
	const out: Partial<Record<SeatColor, SeatPresence>> = {};
	if (state.status !== 'active') return out;
	const byId = new Map(members.map((member) => [member.id, member]));
	for (const seat of state.activeSeats) {
		const member = byId.get(state.seats[seat]?.memberId ?? '');
		if (!member || member.isBot) continue;
		const awayMs = Math.max(0, now - member.lastSeenAt);
		out[seat] = {
			lastSeenAt: member.lastSeenAt,
			away: awayMs >= SEAT_AWAY_MS,
			awaySeconds: Math.floor(awayMs / 1000),
			canTakeBack: awayMs >= SEAT_TAKEBACK_AWAY_MS
		};
	}
	return out;
}

/** The seats whose player is here now and can answer a request for `seat`. */
export function seatsThatCanAnswer(
	presence: Partial<Record<SeatColor, SeatPresence>>,
	seat: SeatColor
): SeatColor[] {
	return (Object.keys(presence) as SeatColor[]).filter((other) => other !== seat && !presence[other]!.away);
}

/** The requests that still count: not lapsed, the seat's player still away, the asker still seatless. */
export function liveSeatRequests(
	state: PublicGameState,
	presence: Partial<Record<SeatColor, SeatPresence>>,
	now: number
): Partial<Record<SeatColor, SeatRequest>> {
	const out: Partial<Record<SeatColor, SeatRequest>> = {};
	if (state.status !== 'active') return out;
	for (const seat of state.activeSeats) {
		const request = state.seatRequests?.[seat];
		if (!request) continue;
		if (now - request.at > SEAT_REQUEST_TTL_MS) continue;
		if (!presence[seat]?.canTakeBack) continue;
		// A return invalidates the old request permanently, even if the player
		// disconnects a second time before that request's two-minute TTL.
		if (presence[seat]!.lastSeenAt > request.at) continue;
		if (seatOfMember(state, request.memberId)) continue;
		out[seat] = request;
	}
	return out;
}

/** No private identity in the projection. Existing requests keep a stable
 * label until expiry even when they predate the room-local generation. */
export function seatRequestId(request: SeatRequest): string {
	return request.requestId ?? `legacy-${request.at}`;
}

export type TakebackRefusal =
	| 'not_active'
	| 'already_seated'
	| 'no_such_seat'
	| 'bot_seat'
	| 'not_away'
	| 'no_request'
	| 'cannot_answer';

const REFUSALS: Record<TakebackRefusal, string> = {
	not_active: 'This game is not running.',
	already_seated: 'You already hold a seat in this game.',
	no_such_seat: 'That seat is not in this game.',
	bot_seat: 'That seat is played by a bot.',
	not_away: 'That player is connected. A seat can be taken back only while its player is away.',
	no_request: 'Nobody is asking for that seat any more.',
	cannot_answer: 'Only a player who is seated in this game can answer.'
};
export const takebackRefusalMessage = (reason: TakebackRefusal) => REFUSALS[reason];

export type TakebackOutcome =
	| { ok: false; reason: TakebackRefusal }
	/** The seat is the asker's now. */
	| { ok: true; status: 'taken'; state: PublicGameState }
	/** A present player must allow it first. */
	| { ok: true; status: 'asked'; state: PublicGameState }
	| { ok: true; status: 'refused'; state: PublicGameState };

function transfer(state: PublicGameState, seat: SeatColor, memberId: string): PublicGameState {
	const next = structuredClone(state);
	next.seats[seat] = { ...next.seats[seat], memberId };
	if (next.seatRequests) {
		// Any other request of the same asker is void: one member, one seat.
		for (const other of Object.keys(next.seatRequests) as SeatColor[]) {
			if (other === seat || next.seatRequests[other]?.memberId === memberId) delete next.seatRequests[other];
		}
		if (Object.keys(next.seatRequests).length === 0) delete next.seatRequests;
	}
	// The public "who reads a bot's history" mark of the member who left goes with them.
	if (next.reasoningReaders?.[seat]) delete next.reasoningReaders[seat];
	next.revision += 1;
	return next;
}

/** A member with no seat asks for `seat`. */
export function requestSeat(
	state: PublicGameState,
	members: PresenceMember[],
	asker: { memberId: string; displayName: string },
	seat: SeatColor,
	now: number
): TakebackOutcome {
	if (state.status !== 'active') return { ok: false, reason: 'not_active' };
	if (seatOfMember(state, asker.memberId)) return { ok: false, reason: 'already_seated' };
	if (!state.activeSeats.includes(seat) || !state.seats[seat]?.memberId) return { ok: false, reason: 'no_such_seat' };
	const holder = members.find((member) => member.id === state.seats[seat].memberId);
	if (!holder || holder.isBot) return { ok: false, reason: 'bot_seat' };
	const presence = seatPresence(state, members, now);
	if (!presence[seat]?.canTakeBack) return { ok: false, reason: 'not_away' };
	// Nobody is here to ask: the seat is given at once (a solo game, or everyone dropped).
	if (seatsThatCanAnswer(presence, seat).length === 0) {
		return { ok: true, status: 'taken', state: transfer(state, seat, asker.memberId) };
	}
	const next = structuredClone(state);
	const requests = { ...liveSeatRequests(state, presence, now) };
	for (const other of Object.keys(requests) as SeatColor[]) {
		if (requests[other]?.memberId === asker.memberId) delete requests[other];
	}
	requests[seat] = {
		memberId: asker.memberId,
		displayName: asker.displayName,
		at: now,
		// The next revision is unique even for two requests in the same millisecond.
		requestId: `r${state.revision + 1}`
	};
	next.seatRequests = requests;
	next.revision += 1;
	return { ok: true, status: 'asked', state: next };
}

/** A seated, present player allows or refuses the request for `seat`. */
export function answerSeatRequest(
	state: PublicGameState,
	members: PresenceMember[],
	answererMemberId: string,
	seat: SeatColor,
	allow: boolean,
	now: number
): TakebackOutcome {
	if (state.status !== 'active') return { ok: false, reason: 'not_active' };
	const presence = seatPresence(state, members, now);
	const request = liveSeatRequests(state, presence, now)[seat];
	if (!request) return { ok: false, reason: presence[seat] && !presence[seat]!.canTakeBack ? 'not_away' : 'no_request' };
	if (!members.some((member) => member.id === request.memberId && !member.isBot)) {
		return { ok: false, reason: 'no_request' };
	}
	const answererSeat = seatOfMember(state, answererMemberId);
	const answerer = members.find((member) => member.id === answererMemberId);
	if (!answererSeat || answererSeat === seat || !answerer || answerer.isBot || request.memberId === answererMemberId) {
		return { ok: false, reason: 'cannot_answer' };
	}
	if (allow) return { ok: true, status: 'taken', state: transfer(state, seat, request.memberId) };
	const next = structuredClone(state);
	delete next.seatRequests?.[seat];
	if (next.seatRequests && Object.keys(next.seatRequests).length === 0) delete next.seatRequests;
	next.revision += 1;
	return { ok: true, status: 'refused', state: next };
}
