/** Deterministic lobby setup shared by the runner and replay. */

import { playableGuardians } from '../guardians';
import { createRng, nextInt } from '../rng';
import { applyGameCommand, createLobbyState } from '../runtime';
import {
	SEAT_COLORS,
	type GameActor,
	type PlayCatalog,
	type PublicGameState,
	type SeatColor
} from '../types';

export const AGENT_HOST: GameActor = {
	memberId: 'agent-host',
	displayName: 'host',
	role: 'host',
	seatColor: null
};

export function agentMemberId(seat: SeatColor): string {
	return `agent-${seat}`;
}

/** Seat colors for `count` players, in the engine's seat order. */
export function seatsFor(count: number): SeatColor[] {
	if (count < 2 || count > SEAT_COLORS.length) throw new Error(`the harness plays 2-${SEAT_COLORS.length} seats`);
	return SEAT_COLORS.slice(0, count) as SeatColor[];
}

/** Distinct guardians drawn from the catalog with the game seed (recorded in the header). */
export function pickGuardians(catalog: PlayCatalog, seed: number, count: number): string[] {
	const pool = playableGuardians(catalog.guardians.map((g) => g.name));
	if (pool.length < count) throw new Error(`catalog has only ${pool.length} guardians`);
	const rng = createRng((seed ^ 0x5eed) >>> 0);
	// Tests only: ARC_TEST_INCLUDE_GUARDIANS=<name>,<name> puts these guardians in every game, on seats drawn
	// with the seed; the other seats are dealt from the rest (Michael, 2026-12-26: "add more games around pip
	// and pixia"). Not a rule of the game.
	const env = typeof process !== 'undefined' ? process.env?.ARC_TEST_INCLUDE_GUARDIANS : undefined;
	const must = (env ?? '').split(',').map((x) => x.trim()).filter(Boolean);
	if (must.length > count || must.some((name) => !pool.includes(name)))
		throw new Error(`ARC_TEST_INCLUDE_GUARDIANS: ${must.join(', ')} are not ${count} or fewer playable guardians of the catalog`);
	const out: string[] = [];
	if (must.length === 0) {
		for (let i = 0; i < count; i++) out.push(pool.splice(nextInt(rng, pool.length), 1)[0]);
		return out;
	}
	const rest = pool.filter((name) => !must.includes(name));
	const dealt = [...must];
	while (dealt.length < count) dealt.push(rest.splice(nextInt(rng, rest.length), 1)[0]);
	while (dealt.length > 0) out.push(dealt.splice(nextInt(rng, dealt.length), 1)[0]);
	return out;
}

function expectOk(result: ReturnType<typeof applyGameCommand>, label: string): PublicGameState {
	if (!result.ok) throw new Error(`${label}: ${result.error.code} ${result.error.message}`);
	return result.state;
}

/** Lobby → seats claimed → guardians chosen → game started with `seed`. */
export function createAgentLobby(
	catalog: PlayCatalog,
	seed: number,
	seats: { seat: SeatColor; guardian: string; openingSpirits?: string[] }[]
): PublicGameState {
	let state = createLobbyState({
		roomCode: 'AGENTS',
		guardianNames: catalog.guardians.map((g) => g.name)
	});
	for (const { seat, guardian } of seats) {
		const memberId = agentMemberId(seat);
		state = expectOk(
			applyGameCommand(
				state,
				{ memberId, displayName: seat, role: 'player', seatColor: null },
				{ type: 'claimSeat', seatColor: seat },
				catalog
			),
			`claimSeat ${seat}`
		);
		// Tests only: a guardian that another seat already holds (a game where every player has the
		// same guardian) cannot be chosen through the lobby command, so the seat is set directly.
		const takenByOther = Object.entries(state.seats).some(([color, s]) => color !== seat && s.selectedGuardian === guardian);
		if (takenByOther && state.guardianPool.includes(guardian)) {
			state.seats[seat] = { ...state.seats[seat], selectedGuardian: guardian };
			continue;
		}
		state = expectOk(
			applyGameCommand(
				state,
				{ memberId, displayName: seat, role: 'player', seatColor: seat },
				{ type: 'selectGuardian', guardianName: guardian },
				catalog
			),
			`selectGuardian ${seat}`
		);
	}
	// Tests only: a seat may name spirits its opening four must include (recorded in the header).
	const openingSpirits = Object.fromEntries(
		seats.filter((s) => s.openingSpirits?.length).map((s) => [s.seat, s.openingSpirits!])
	);
	state = expectOk(
		applyGameCommand(
			state,
			AGENT_HOST,
			{ type: 'startGame', seed, ...(Object.keys(openingSpirits).length ? { openingSpirits } : {}) },
			catalog
		),
		'startGame'
	);
	// The engine's game id embeds the wall-clock start time (runtime.ts makeGameId). It is only an
	// identifier, but it is part of the state hash, so drop the time to make replays reproducible.
	if (state.gameId) state.gameId = state.gameId.replace(/^game_\d{8}_\d{6}_/, 'game_agent_');
	return state;
}
