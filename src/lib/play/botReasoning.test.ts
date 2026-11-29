import { describe, expect, test } from 'vitest';
import { loadFrozenCatalog } from './agents/catalog';
import { buildDecision } from './agents/decision';
import { seatsToAct } from './agents/seats';
import { agentMemberId, createAgentLobby, pickGuardians, seatsFor } from './agents/setup';
import {
	BOT_REASONING_CAP,
	BOT_REASON_MAX,
	PRIVATE_ENTRY_LABEL,
	activeReaders,
	cleanBotText,
	recordBotReasoning,
	visibleReasoning
} from './botReasoning';
import { applyDeadlineAdvance, applyGameCommand, buildSessionProjection } from './runtime';
import type { GameActor, GameCommand, PlayCatalog, PublicGameState, SeatColor } from './types';

const catalog: PlayCatalog = loadFrozenCatalog();

function actorFor(seat: SeatColor | null, memberId = seat ? agentMemberId(seat) : 'spectator'): GameActor {
	return { memberId, displayName: seat ?? 'Spectator', role: seat ? 'player' : 'spectator', seatColor: seat };
}

function newGame(count = 3): PublicGameState {
	const seats = seatsFor(count);
	const guardians = pickGuardians(catalog, 11, seats.length);
	return createAgentLobby(
		catalog,
		11,
		seats.map((seat, i) => ({ seat, guardian: guardians[i] }))
	);
}

function apply(state: PublicGameState, seat: SeatColor | null, command: GameCommand): PublicGameState {
	const result = applyGameCommand(state, actorFor(seat), command, catalog);
	if (!result.ok) throw new Error(`${command.type}: ${result.error.message}`);
	return result.state;
}

/** What `seat` is asked now (ids + labels): the same input aiDecisionKey hashes. */
function askedOf(state: PublicGameState, seat: SeatColor): string {
	const built = buildDecision({
		state,
		seat,
		catalog,
		gameId: 'g',
		requestId: 'r',
		events: [],
		phaseDecisionIndex: 0,
		facts: false
	});
	return JSON.stringify(built.request.actions.map(({ id, label }) => [id, label]));
}

/** Each seat that must act plays its first offered action; with nobody to act, the deadline
 *  advance moves the phase on (the reveal, a stuck step). */
function step(state: PublicGameState): PublicGameState {
	const seats = seatsToAct(state);
	if (seats.length === 0) {
		const next = structuredClone(state);
		applyDeadlineAdvance(next, catalog);
		return next;
	}
	const seat = seats[0];
	const built = buildDecision({
		state,
		seat,
		catalog,
		gameId: 'g',
		requestId: 'r',
		events: [],
		phaseDecisionIndex: 0,
		facts: false
	});
	return apply(state, seat, built.request.actions[0].command);
}

describe('cleanBotText', () => {
	test('keeps line breaks, drops control characters, caps the length', () => {
		expect(cleanBotText('  a\u0000b \r\n\r\n\r\n c‮ ', 50)).toBe('a b\n\nc');
		const long = cleanBotText('x'.repeat(1000), BOT_REASON_MAX)!;
		expect(long.length).toBe(BOT_REASON_MAX);
		expect(long.endsWith('…')).toBe(true);
		expect(cleanBotText('   ', 10)).toBeUndefined();
		expect(cleanBotText(42, 10)).toBeUndefined();
	});
});

describe('the reasoning log', () => {
	test('keeps the last 40 entries per seat, newest first when read', () => {
		const state = newGame();
		for (let i = 0; i < BOT_REASONING_CAP + 7; i++) {
			recordBotReasoning(state, { ...state, phase: 'location', revision: i }, 'Red', { label: `move ${i}`, reason: `because ${i}` });
		}
		recordBotReasoning(state, { ...state, phase: 'location' }, 'Blue', { label: 'other seat' });
		expect(state.botReasoning!.Red!.length).toBe(BOT_REASONING_CAP);
		expect(state.botReasoning!.Red![0].label).toBe('move 7');
		const read = visibleReasoning(state, 'Red');
		expect(read.entries[0]).toMatchObject({ label: `move ${BOT_REASONING_CAP + 6}`, reason: `because ${BOT_REASONING_CAP + 6}` });
		expect(read.entries.length).toBe(BOT_REASONING_CAP);
		expect(visibleReasoning(state, 'Blue').entries).toEqual([
			expect.objectContaining({ label: 'other seat' })
		]);
		expect(visibleReasoning(state, 'Blue').entries[0]).not.toHaveProperty('reason');
	});

	test('the log never reaches the room projection', () => {
		const state = newGame();
		recordBotReasoning(state, state, 'Red', { label: 'Go to the Fire Region', reason: 'secret plan' });
		const projection = buildSessionProjection(state, { role: 'spectator', seatColor: null, displayName: null });
		expect(JSON.stringify(projection)).not.toContain('secret plan');
		expect(projection).not.toHaveProperty('botReasoning');
	});

	test('a Navigation choice is hidden from everyone until that round is revealed', () => {
		let state = newGame();
		expect(state.phase).toBe('navigation');
		const [red, blue, green] = state.activeSeats;
		// Red (a bot) locks its destination with a reason, recorded on the commit's state.
		const before = state;
		state = apply(state, red, { type: 'lockNavigation', destination: 'Arcane Abyss' });
		recordBotReasoning(state, before, red, { label: 'Go to Arcane Abyss', reason: 'I go to the Abyss because…' });
		let read = visibleReasoning(state, red);
		expect(read.entries).toEqual([]);
		expect(read.hiddenCount).toBe(1);
		expect(JSON.stringify(read)).not.toContain('Abyss');

		// Still hidden while the others lock (all locked, inside the back-out grace).
		state = apply(state, blue, { type: 'lockNavigation', destination: 'Arcane Abyss' });
		state = apply(state, green, { type: 'lockNavigation', destination: 'Arcane Abyss' });
		expect(state.revealedDestinations).toBe(false);
		expect(visibleReasoning(state, red).hiddenCount).toBe(1);

		// The reveal (the deadline advance) shows it.
		applyDeadlineAdvance(state, catalog);
		expect(state.revealedDestinations || state.phase !== 'navigation').toBe(true);
		read = visibleReasoning(state, red);
		expect(read.hiddenCount).toBe(0);
		expect(read.entries[0]).toMatchObject({ phase: 'navigation', round: 1, reason: 'I go to the Abyss because…' });
	});

	test('a private Navigation Power choice is redacted until the game ends', () => {
		const state = newGame();
		recordBotReasoning(state, { ...state, phase: 'location' }, 'Red', {
			label: 'Keep Power "Cinder Awakening"',
			reason: 'Cinder Awakening fits my runes.',
			commandType: 'chooseNavigationPower'
		});
		const read = visibleReasoning(state, 'Red');
		expect(read.entries[0]).toMatchObject({ redacted: true, label: PRIVATE_ENTRY_LABEL });
		expect(JSON.stringify(read)).not.toContain('Cinder');
		state.status = 'finished';
		expect(visibleReasoning(state, 'Red').entries[0]).toMatchObject({
			label: 'Keep Power "Cinder Awakening"',
			reason: 'Cinder Awakening fits my runes.'
		});
	});

	test('a secret entry of an earlier round is readable even during the next Navigation', () => {
		const state = newGame();
		recordBotReasoning(state, { ...state, round: 1 }, 'Red', { label: 'old choice' });
		state.round = 2;
		expect(visibleReasoning(state, 'Red').entries.map((e) => e.label)).toEqual(['old choice']);
	});
});

describe('reading marks', () => {
	test('open shows the mark to every viewer, close and a new round clear it', () => {
		let state = newGame();
		const [red, blue] = state.activeSeats;
		state = apply(state, red, { type: 'openReasoning', seatColor: blue });
		for (const viewer of [red, blue, null]) {
			const projection = buildSessionProjection(state, {
				role: viewer ? 'player' : 'spectator',
				seatColor: viewer,
				displayName: null
			});
			expect(projection.reasoningReaders).toEqual({ [red]: blue });
		}
		const closed = apply(state, red, { type: 'closeReasoning' });
		expect(buildSessionProjection(closed, { role: 'player', seatColor: red, displayName: null }).reasoningReaders).toBeUndefined();
		expect(closed.reasoningReaders).toBeUndefined();

		// A new round: the stale mark no longer counts (the page announces again).
		const later = structuredClone(state);
		later.round += 1;
		expect(activeReaders(later)).toEqual({});
		// A finished game: none either.
		const finished = structuredClone(state);
		finished.status = 'finished';
		expect(activeReaders(finished)).toEqual({});
		// The reader left the seat: gone.
		const left = structuredClone(state);
		left.seats[red].memberId = null;
		expect(activeReaders(left)).toEqual({});
	});

	test('a spectator cannot set a mark; nobody can mark a seat that is not in the game', () => {
		const state = newGame(2);
		const result = applyGameCommand(state, actorFor(null), { type: 'openReasoning', seatColor: 'Red' }, catalog);
		expect(result.ok).toBe(false);
		const empty = applyGameCommand(state, actorFor('Red'), { type: 'openReasoning', seatColor: 'Purple' as SeatColor }, catalog);
		expect(empty.ok).toBe(false);
	});

	test('legal in every phase; never changes what a seat is asked, readiness or deadlines', () => {
		let state = newGame(2);
		const [red, blue] = state.activeSeats;
		const phasesSeen = new Set<string>();
		for (let i = 0; i < 400 && state.status === 'active' && state.round <= 2; i++) {
			phasesSeen.add(state.phase);
			const asked = Object.fromEntries(state.activeSeats.map((s) => [s, askedOf(state, s)]));
			const toAct = seatsToAct(state);
			const opened = apply(state, red, { type: 'openReasoning', seatColor: blue });
			const reopened = apply(opened, blue, { type: 'openReasoning', seatColor: red });
			const closed = apply(reopened, red, { type: 'closeReasoning' });
			for (const after of [opened, reopened, closed]) {
				expect(after.revision).toBeGreaterThan(state.revision);
				expect(seatsToAct(after)).toEqual(toAct);
				for (const s of after.activeSeats) expect(askedOf(after, s)).toBe(asked[s]);
				expect(after.phase).toBe(state.phase);
				expect(after.phaseDeadline).toBe(state.phaseDeadline);
				expect(after.navigation).toEqual(state.navigation);
				const { reasoningReaders: _r, revision: _v, ...restAfter } = after;
				const { reasoningReaders: _r2, revision: _v2, ...restBefore } = state;
				expect(restAfter).toEqual(restBefore);
			}
			state = step(closed);
		}
		expect(state.round).toBeGreaterThan(1);
		// (Benefits / Awakening / Cleanup pass by themselves when nobody has anything to do there.)
		for (const phase of ['navigation', 'location']) expect(phasesSeen).toContain(phase);
	});

	test('an old state without the new fields still works', () => {
		const state = newGame(2) as PublicGameState & Record<string, unknown>;
		delete state.botReasoning;
		delete state.reasoningReaders;
		expect(visibleReasoning(state, 'Red')).toMatchObject({ entries: [], hiddenCount: 0 });
		expect(buildSessionProjection(state, { role: 'spectator', seatColor: null, displayName: null }).reasoningReaders).toBeUndefined();
		const next = apply(state, state.activeSeats[0], { type: 'closeReasoning' });
		expect(next.reasoningReaders).toBeUndefined();
		recordBotReasoning(next, state, 'Red', { label: 'first' });
		expect(next.botReasoning?.Red?.length).toBe(1);
	});
});
