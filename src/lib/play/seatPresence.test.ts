import { describe, expect, test } from 'vitest';
import { loadFrozenCatalog } from './agents/catalog';
import { agentMemberId, createAgentLobby, pickGuardians, seatsFor } from './agents/setup';
import { buildSessionProjection } from './runtime';
import {
	SEAT_AWAY_MS,
	SEAT_REQUEST_TTL_MS,
	SEAT_TAKEBACK_AWAY_MS,
	answerSeatRequest,
	liveSeatRequests,
	requestSeat,
	seatOfMember,
	seatPresence,
	type PresenceMember
} from './seatPresence';
import type { PublicGameState, SeatColor } from './types';

const catalog = loadFrozenCatalog();
const NOW = 1_800_000_000_000;

function newGame(count = 3): PublicGameState {
	const seats = seatsFor(count);
	const guardians = pickGuardians(catalog, 11, seats.length);
	return createAgentLobby(
		catalog,
		11,
		seats.map((seat, i) => ({ seat, guardian: guardians[i] }))
	);
}
/** Member rows: every seat a human last seen `ago[seat]` ms ago (0 by default), plus a watcher. */
function membersOf(state: PublicGameState, ago: Partial<Record<SeatColor, number>> = {}, bots: SeatColor[] = []): PresenceMember[] {
	return [
		...state.activeSeats.map((seat) => ({
			id: agentMemberId(seat),
			isBot: bots.includes(seat),
			lastSeenAt: NOW - (ago[seat] ?? 0)
		})),
		{ id: 'watcher', isBot: false, lastSeenAt: NOW }
	];
}
const WATCHER = { memberId: 'watcher', displayName: 'Kai (new phone)' };

describe('seatPresence', () => {
	test('a seat is away after SEAT_AWAY_MS without a poll and can be taken back after 1 min; bots never are', () => {
		const state = newGame();
		const [a, b, c] = state.activeSeats;
		const presence = seatPresence(
			state,
			membersOf(state, { [a]: SEAT_AWAY_MS - 1, [b]: SEAT_AWAY_MS + 5_000, [c]: SEAT_TAKEBACK_AWAY_MS + 1 }),
			NOW
		);
		expect(presence[a]).toMatchObject({ away: false, canTakeBack: false });
		expect(presence[b]).toMatchObject({
			away: true,
			canTakeBack: false,
			awaySeconds: Math.floor((SEAT_AWAY_MS + 5_000) / 1000)
		});
		expect(presence[c]).toMatchObject({ away: true, canTakeBack: true });
		expect(seatPresence(state, membersOf(state, { [a]: 999_999 }, [a]), NOW)[a]).toBeUndefined();
	});
});

describe('taking back a seat', () => {
	test('refused while the player is connected, for a bot seat, and for someone already seated', () => {
		const state = newGame();
		const [a, b] = state.activeSeats;
		expect(requestSeat(state, membersOf(state), WATCHER, a, NOW)).toEqual({ ok: false, reason: 'not_away' });
		expect(requestSeat(state, membersOf(state, { [a]: SEAT_AWAY_MS + 1 }), WATCHER, a, NOW)).toEqual({ ok: false, reason: 'not_away' });
		expect(requestSeat(state, membersOf(state, { [a]: 999_999 }, [a]), WATCHER, a, NOW)).toEqual({ ok: false, reason: 'bot_seat' });
		const seated = { memberId: agentMemberId(b), displayName: 'B' };
		expect(requestSeat(state, membersOf(state, { [a]: 999_999 }), seated, a, NOW)).toEqual({ ok: false, reason: 'already_seated' });
	});

	test('with a player present it must be allowed: asked, then allowed, then the seat changes hands', () => {
		const state = newGame();
		const [a, b] = state.activeSeats;
		const members = membersOf(state, { [a]: SEAT_TAKEBACK_AWAY_MS + 1 });
		const asked = requestSeat(state, members, WATCHER, a, NOW);
		if (!asked.ok) throw new Error(asked.reason);
		expect(asked.status).toBe('asked');
		expect(asked.state.revision).toBe(state.revision + 1);
		// Nothing changed hands yet, and nothing private is told to the asker.
		expect(seatOfMember(asked.state, 'watcher')).toBeNull();
		const watcherView = buildSessionProjection(asked.state, { role: 'spectator', seatColor: null, displayName: 'Kai' });
		expect(watcherView.players[a]?.pendingDestination ?? null).toBeNull();
		expect(watcherView.players[a]?.powerInventory ?? []).toEqual([]);

		// The asker cannot allow their own request; a present seated player can.
		expect(answerSeatRequest(asked.state, members, 'watcher', a, true, NOW)).toEqual({ ok: false, reason: 'cannot_answer' });
		const allowed = answerSeatRequest(asked.state, members, agentMemberId(b), a, true, NOW);
		if (!allowed.ok) throw new Error(allowed.reason);
		expect(allowed.status).toBe('taken');
		expect(seatOfMember(allowed.state, 'watcher')).toBe(a);
		expect(seatOfMember(allowed.state, agentMemberId(a))).toBeNull();
		expect(allowed.state.seatRequests).toBeUndefined();
		// Only the holder changed: the seat's game is untouched.
		expect(allowed.state.players[a]).toEqual(asked.state.players[a]);
		expect(allowed.state.seats[a].displayName).toBe(state.seats[a].displayName);
	});

	test('refusing drops the request; the seat stays', () => {
		const state = newGame();
		const [a, b] = state.activeSeats;
		const members = membersOf(state, { [a]: SEAT_TAKEBACK_AWAY_MS + 1 });
		const asked = requestSeat(state, members, WATCHER, a, NOW);
		if (!asked.ok) throw new Error(asked.reason);
		const refused = answerSeatRequest(asked.state, members, agentMemberId(b), a, false, NOW);
		if (!refused.ok) throw new Error(refused.reason);
		expect(refused.status).toBe('refused');
		expect(seatOfMember(refused.state, agentMemberId(a))).toBe(a);
		expect(refused.state.seatRequests).toBeUndefined();
	});

	test('with nobody present to ask (the others are bots, or away too) it is given at once', () => {
		const state = newGame();
		const [a, b, c] = state.activeSeats;
		const solo = requestSeat(state, membersOf(state, { [a]: SEAT_TAKEBACK_AWAY_MS + 1 }, [b, c]), WATCHER, a, NOW);
		expect(solo.ok && solo.status).toBe('taken');
		const allGone = requestSeat(
			state,
			membersOf(state, { [a]: SEAT_TAKEBACK_AWAY_MS + 1, [b]: SEAT_AWAY_MS + 1, [c]: SEAT_AWAY_MS + 1 }),
			WATCHER,
			a,
			NOW
		);
		expect(allGone.ok && allGone.status).toBe('taken');
	});

	test('a request lapses, and is void once the player is back', () => {
		const state = newGame();
		const [a, b] = state.activeSeats;
		const away = membersOf(state, { [a]: SEAT_TAKEBACK_AWAY_MS + 1 });
		const asked = requestSeat(state, away, WATCHER, a, NOW);
		if (!asked.ok) throw new Error(asked.reason);
		// The player came back before anyone answered.
		const back = membersOf(asked.state);
		expect(liveSeatRequests(asked.state, seatPresence(asked.state, back, NOW), NOW)).toEqual({});
		expect(answerSeatRequest(asked.state, back, agentMemberId(b), a, true, NOW)).toEqual({ ok: false, reason: 'not_away' });
		// Nobody answered in time.
		const later = NOW + SEAT_REQUEST_TTL_MS + 1;
		const stillAway = away.map((m) => (m.id === agentMemberId(a) ? m : { ...m, lastSeenAt: later }));
		expect(answerSeatRequest(asked.state, stillAway, agentMemberId(b), a, true, later)).toEqual({ ok: false, reason: 'no_request' });
	});

	test('not in a lobby or a finished game', () => {
		const state = { ...newGame(), status: 'finished' as const };
		expect(requestSeat(state, membersOf(state, { [state.activeSeats[0]]: 999_999 }), WATCHER, state.activeSeats[0], NOW)).toEqual({ ok: false, reason: 'not_active' });
	});
});
