import { describe, expect, test } from 'vitest';
import { loadFrozenCatalog } from './agents/catalog';
import { buildDecision } from './agents/decision';
import { seatsToAct } from './agents/seats';
import { agentMemberId, createAgentLobby, pickGuardians, seatsFor } from './agents/setup';
import { applyDeadlineAdvance, applyGameCommand } from './runtime';
import { locationLabel } from './locations';
import { visibleHistory } from './seatHistory';
import { gainLines, publicChanges, recordStepHistory } from './seatHistoryRecord';
import type { GameActor, GameCommand, PlayCatalog, PrivatePlayerState, PublicGameState, SeatColor } from './types';

const catalog: PlayCatalog = loadFrozenCatalog();

function newGame(count = 3): PublicGameState {
	const seats = seatsFor(count);
	const guardians = pickGuardians(catalog, 11, seats.length);
	return createAgentLobby(
		catalog,
		11,
		seats.map((seat, i) => ({ seat, guardian: guardians[i] }))
	);
}
const actorFor = (seat: SeatColor): GameActor => ({
	memberId: agentMemberId(seat),
	displayName: seat,
	role: 'player',
	seatColor: seat
});

/**
 * One saved step, recorded the way the room service records it. Seats in `bots` are bot
 * seats (every command listed); the others are players.
 */
function step(state: PublicGameState, bots: SeatColor[] = []): { state: PublicGameState; command: GameCommand | null; seat: SeatColor | null } {
	const seats = seatsToAct(state);
	if (seats.length === 0) {
		const next = structuredClone(state);
		applyDeadlineAdvance(next, catalog);
		recordStepHistory(next, state, { catalog });
		return { state: next, command: null, seat: null };
	}
	const seat = seats[0];
	const built = buildDecision({ state, seat, catalog, gameId: 'g', requestId: 'r', events: [], phaseDecisionIndex: 0, facts: false });
	const command = built.request.actions[0].command;
	const result = applyGameCommand(state, actorFor(seat), command, catalog);
	if (!result.ok) throw new Error(`${command.type}: ${result.error.message}`);
	recordStepHistory(result.state, state, { seat, command, bot: bots.includes(seat) ? {} : null, catalog });
	return { state: result.state, command, seat };
}

function playRounds(rounds: number, bots: SeatColor[] = []): PublicGameState {
	let state = newGame();
	for (let i = 0; i < 4000 && state.status === 'active' && state.round <= rounds; i++) {
		state = step(state, bots).state;
	}
	return state;
}

const player = (over: Partial<PrivatePlayerState>): PrivatePlayerState =>
	({
		victoryPoints: 0,
		barrier: 3,
		maxBarrier: 3,
		statusLevel: 0,
		spirits: [],
		mats: [],
		attackDice: [],
		monsterHand: [],
		...over
	}) as PrivatePlayerState;

describe('publicChanges', () => {
	test('lists what a seat gained and lost, in plain lines', () => {
		const before = player({
			spirits: [{ slotIndex: 0, id: 'a', name: 'Ember Fox', cost: 1, classes: {}, origins: {}, isFaceDown: true }],
			mats: [{ slotIndex: 0, hasRune: true, name: 'Fire Rune' }, { slotIndex: 1, hasRune: false }],
			attackDice: [{ instanceId: 'd1', tier: 'basic' }]
		});
		const after = player({
			victoryPoints: 3,
			barrier: 1,
			maxBarrier: 4,
			statusLevel: 1,
			spirits: [
				{ slotIndex: 0, id: 'a', name: 'Ember Fox', cost: 1, classes: {}, origins: {}, isFaceDown: false },
				{ slotIndex: 1, id: 'b', name: 'Moss Sage', cost: 2, classes: {}, origins: {}, isFaceDown: true }
			],
			mats: [{ slotIndex: 0, hasRune: false }, { slotIndex: 1, hasRune: true, name: 'Water Rune' }],
			attackDice: [{ instanceId: 'd1', tier: 'basic' }, { instanceId: 'd2', tier: 'basic' }, { instanceId: 'd3', tier: 'arcane' }]
		});
		expect(gainLines(publicChanges(before, after))).toEqual([
			'+3 Victory Points',
			'Became Tainted',
			'+1 Max Barrier',
			'−2 Barrier',
			'+1 Basic Attack die',
			'+1 Arcane Attack die',
			'−1 Fire Rune',
			'+1 Water Rune',
			'Gained Moss Sage',
			'Awakened Ember Fox'
		]);
		// What the label already says is not repeated.
		expect(gainLines(publicChanges(before, after), { spirits: true, awakened: true })).not.toContain('Gained Moss Sage');
		expect(gainLines(publicChanges(before, before))).toEqual([]);
	});
});

describe('recordStepHistory', () => {
	test('a player gets a destination line at the reveal, not before; nothing is listed for a lock', () => {
		let state = newGame();
		const seats = [...state.activeSeats];
		// Everybody clears their opening Power drafts and locks.
		for (let i = 0; i < 60 && !state.revealedDestinations && state.phase === 'navigation'; i++) {
			const before = state;
			const taken = step(state);
			state = taken.state;
			if (taken.command?.type === 'lockNavigation') {
				// The lock made no line of its own.
				expect((state.seatHistory?.[taken.seat!] ?? []).length).toBe((before.seatHistory?.[taken.seat!] ?? []).length);
			}
			if (!state.revealedDestinations && state.phase === 'navigation') {
				// While the choice is secret nobody can read a destination.
				for (const seat of seats) expect(JSON.stringify(visibleHistory(state, seat).entries)).not.toContain('Went to');
			}
		}
		expect(state.revealedDestinations || state.phase !== 'navigation').toBe(true);
		for (const seat of seats) {
			const went = visibleHistory(state, seat).entries.filter((e) => e.kind === 'lockNavigation');
			expect(went).toHaveLength(1);
			expect(went[0].label).toBe(`Went to ${locationLabel(state.players[seat]!.navigationDestination!)}`);
			expect(went[0]).toMatchObject({ round: 1, phase: 'navigation' });
		}
	});

	test('a bot seat is listed at its lock, once, and not again at the reveal', () => {
		let state = newGame();
		const bot = state.activeSeats[0];
		for (let i = 0; i < 60 && !state.revealedDestinations && state.phase === 'navigation'; i++) state = step(state, [bot]).state;
		const went = (state.seatHistory?.[bot] ?? []).filter((e) => e.kind === 'lockNavigation');
		expect(went).toHaveLength(1);
		expect(went[0].secret).toBe(true);
	});

	test('three rounds of play: short lines, real gains, no option text written for the AI', () => {
		const state = playRounds(3);
		let lines = 0;
		let withGains = 0;
		for (const seat of state.activeSeats) {
			const log = state.seatHistory?.[seat] ?? [];
			expect(log.length).toBeGreaterThan(3);
			for (const entry of log) {
				lines += 1;
				if (entry.gains?.length) withGains += 1;
				expect(entry.label.length).toBeLessThanOrEqual(90);
				expect(entry.label).not.toMatch(/\[|slot \d|you |your /i);
				expect(entry).not.toHaveProperty('reason');
				// A player's "I am done" commands make no line.
				expect(['endLocationActions', 'commitBenefits', 'commitAwakening', 'commitCleanup', 'passEncounter']).not.toContain(entry.kind);
			}
		}
		expect(lines).toBeGreaterThan(12);
		expect(withGains).toBeGreaterThan(0);
	});

	test('a seat that gains without acting gets a line that says when', () => {
		const state = playRounds(3);
		const passive = state.activeSeats.flatMap((seat) => (state.seatHistory?.[seat] ?? []).filter((e) => !e.kind));
		for (const entry of passive) {
			expect(entry.label).toMatch(/^(Start of |End of round |After .+’s action$|Game event$)/);
			expect(entry.gains?.length ?? 0).toBeGreaterThan(0);
		}
	});

	test('the sum of the Victory Point lines of a seat is its Victory Points', () => {
		const state = playRounds(3);
		for (const seat of state.activeSeats) {
			let total = 0;
			for (const entry of state.seatHistory?.[seat] ?? []) {
				for (const gain of entry.gains ?? []) {
					const m = /^([+−])(\d+) Victory Points?$/.exec(gain);
					if (m) total += (m[1] === '+' ? 1 : -1) * Number(m[2]);
				}
			}
			expect(total).toBe(state.players[seat]!.victoryPoints);
		}
	});
});
