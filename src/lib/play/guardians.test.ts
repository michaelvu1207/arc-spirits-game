import { describe, expect, test } from 'vitest';
import { BASE_RUNES } from './baseRunes';
import { gainBaseRune } from './effects/runeChoice';
import { EMBERS_KIND, embersCard } from './guardians';
import { applyGameCommand, createLobbyState } from './runtime';
import type { AttackDie, GameActor, GameCommand, PlayCatalog, PublicGameState } from './types';

// Guardian abilities (Michael, 7 December 2026): every player starts with 1 Basic attack die;
// Embers discards runes at the reveal for damage; Myrtle starts with 8 Barrier; Petra deals 1 more
// damage; Nox starts Corrupt and gains 4 VP for each player corrupted, nothing else for an attack.
const HOST: GameActor = { memberId: 'm-host', displayName: 'Host', role: 'host', seatColor: null };
const G2: GameActor = { memberId: 'm-g2', displayName: 'G2', role: 'player', seatColor: null };
const G3: GameActor = { memberId: 'm-g3', displayName: 'G3', role: 'player', seatColor: null };
const RED: GameActor = { ...HOST, seatColor: 'Red' };
const BLUE: GameActor = { ...G2, seatColor: 'Blue' };
const ORANGE: GameActor = { ...G3, seatColor: 'Orange' };
const NAMES = ['Embers', 'Myrtle', 'Petra', 'Nox', 'Taron'];

const CATALOG: PlayCatalog = {
	guardians: NAMES.map((name, i) => ({ id: `g-${i}`, name, originId: null })),
	mats: [],
	classes: [],
	dice: [{ id: 'basic_attack', name: 'Basic Attack', diceType: 'attack' }],
	spirits: Array.from({ length: 6 }, (_, i) => ({ id: `s-${i}`, name: `Spirit ${i}`, cost: 2, classes: {}, origins: {} }))
};
const FIRE = Object.entries(BASE_RUNES).find(([, r]) => r.name === 'Fire Rune')![0];
const WATER = Object.entries(BASE_RUNES).find(([, r]) => r.name === 'Water Rune')![0];

function apply(state: PublicGameState, actor: GameActor, command: GameCommand): PublicGameState {
	const result = applyGameCommand(state, actor, command, CATALOG);
	if (!result.ok) throw new Error(`${command.type}: ${result.error.message}`);
	return result.state;
}
function started(red: string, blue: string, orange: string): PublicGameState {
	let state = createLobbyState({ roomCode: 'GRD1', guardianNames: NAMES });
	state = apply(state, HOST, { type: 'claimSeat', seatColor: 'Red' });
	state = apply(state, G2, { type: 'claimSeat', seatColor: 'Blue' });
	state = apply(state, G3, { type: 'claimSeat', seatColor: 'Orange' });
	state = apply(state, RED, { type: 'selectGuardian', guardianName: red });
	state = apply(state, BLUE, { type: 'selectGuardian', guardianName: blue });
	state = apply(state, ORANGE, { type: 'selectGuardian', guardianName: orange });
	return apply(state, RED, { type: 'startGame', seed: 7 });
}
const exalted = (n: number): AttackDie[] =>
	Array.from({ length: n }, (_, i) => ({ instanceId: `x${i}`, tier: 'exalted' as const }));

/** Everyone to the Fire Region; bare boards (no spirits, no cards, no runes); then the reveal. */
function reveal(state: PublicGameState, setup: (s: PublicGameState) => void, dest: Record<string, string> = {}): PublicGameState {
	for (const [actor, seat] of [[RED, 'Red'], [BLUE, 'Blue'], [ORANGE, 'Orange']] as const)
		state = apply(state, actor, { type: 'lockNavigation', destination: (dest[seat] ?? 'Fire Region') as never });
	for (const seat of state.activeSeats) {
		const p = state.players[seat]!;
		p.spirits = [];
		p.pendingDecisions = [];
		p.mats = [];
	}
	setup(state);
	return apply(state, RED, { type: 'forceAdvancePhase' });
}
const answer = (state: PublicGameState, actor: GameActor, optionId: string) =>
	apply(state, actor, { type: 'resolveDecision', decisionId: embersCard(state.players[actor.seatColor!])!.id, optionId });

describe('the start of the game', () => {
	const state = started('Myrtle', 'Nox', 'Taron');
	test('every player starts with 1 Basic attack die', () => {
		for (const seat of state.activeSeats) expect(state.players[seat]!.attackDice.map((d) => d.tier)).toEqual(['basic']);
	});
	test('Myrtle starts with 8 Barrier of 8; the others with 4 of 4', () => {
		expect([state.players.Red!.barrier, state.players.Red!.maxBarrier]).toEqual([8, 8]);
		expect([state.players.Blue!.barrier, state.players.Blue!.maxBarrier]).toEqual([4, 4]);
		expect([state.players.Orange!.barrier, state.players.Orange!.maxBarrier]).toEqual([4, 4]);
	});
	test('Nox starts Corrupt; the others Pure', () => {
		expect([state.players.Blue!.statusLevel, state.players.Blue!.statusToken]).toEqual([2, 'Corrupt']);
		expect(state.players.Red!.statusLevel).toBe(0);
		expect(state.players.Orange!.statusLevel).toBe(0);
	});
});

describe('Petra', () => {
	test('deals 1 more damage in a combat, also with no dice', () => {
		let state = reveal(started('Petra', 'Taron', 'Myrtle'), (s) => {
			const red = s.players.Red!;
			red.statusLevel = 3;
			red.statusToken = 'Fallen';
			red.attackDice = [];
			for (const seat of ['Blue', 'Orange'] as const) {
				s.players[seat]!.maxBarrier = 10;
				s.players[seat]!.barrier = 10;
				s.players[seat]!.attackDice = [];
			}
		});
		expect(state.phase).toBe('encounter');
		state = apply(state, RED, { type: 'initiatePvp' });
		const side = state.combats.at(-1)!.sides.find((x) => x.seat === 'Red')!;
		expect(side.damageDealt).toBe(1);
		expect(state.players.Blue!.barrier).toBe(9);
	});
});

describe('Embers', () => {
	const fallenEmbers = (s: PublicGameState) => {
		const red = s.players.Red!;
		red.statusLevel = 3;
		red.statusToken = 'Fallen';
		red.attackDice = [];
		gainBaseRune(red, FIRE);
		gainBaseRune(red, FIRE);
		gainBaseRune(red, WATER);
		for (const seat of ['Blue', 'Orange'] as const) {
			s.players[seat]!.maxBarrier = 10;
			s.players[seat]!.barrier = 10;
			s.players[seat]!.attackDice = [];
		}
	};
	test('the reveal gives a card with every set of up to 4 held runes, and "No"', () => {
		const state = reveal(started('Embers', 'Taron', 'Myrtle'), fallenEmbers);
		const card = embersCard(state.players.Red)!;
		expect(card.kind).toBe(EMBERS_KIND);
		// Fire 0-2 × Water 0-1, less the empty set, plus "No".
		expect(card.options).toHaveLength(6);
		expect(card.options.at(-1)!.id).toBe('no');
		expect(card.options.map((o) => o.label)).toContain('Discard 2 Fire Runes and 1 Water Rune: deal 6 more damage this round');
		// Nobody without runes, and no other guardian, gets the card.
		expect(embersCard(state.players.Blue)).toBeUndefined();
	});
	test('discarded runes add 2 damage each to the combats of this round only', () => {
		let state = reveal(started('Embers', 'Taron', 'Myrtle'), fallenEmbers);
		state = answer(state, RED, `burn:${FIRE},${FIRE}`);
		expect(state.players.Red!.mats.filter((m) => m.hasRune).map((m) => m.name)).toEqual(['Water Rune']);
		expect(state.players.Red!.embersDamageThisRound).toBe(4);
		expect(embersCard(state.players.Red)).toBeUndefined();
		state = apply(state, RED, { type: 'initiatePvp' });
		expect(state.combats.at(-1)!.sides.find((x) => x.seat === 'Red')!.damageDealt).toBe(4);
		expect(state.players.Blue!.barrier).toBe(6);
		// The next round starts without it.
		while (state.phase !== 'navigation') state = apply(state, RED, { type: 'forceAdvancePhase' });
		expect(state.players.Red!.embersDamageThisRound).toBe(0);
	});
	test('voting before answering skips the card: no rune is discarded', () => {
		let state = reveal(started('Embers', 'Taron', 'Myrtle'), fallenEmbers);
		state = apply(state, RED, { type: 'initiatePvp' });
		expect(embersCard(state.players.Red)).toBeUndefined();
		expect(state.players.Red!.mats.filter((m) => m.hasRune)).toHaveLength(3);
		expect(state.combats.at(-1)!.sides.find((x) => x.seat === 'Red')!.damageDealt).toBe(0);
	});
	test('an attack on a Good Embers player waits for the card', () => {
		let state = reveal(started('Taron', 'Embers', 'Myrtle'), (s) => {
			const red = s.players.Red!;
			red.statusLevel = 3;
			red.statusToken = 'Fallen';
			red.attackDice = [];
			red.maxBarrier = 10;
			red.barrier = 10;
			s.players.Blue!.attackDice = [];
			gainBaseRune(s.players.Blue!, FIRE);
			s.players.Orange!.attackDice = [];
		});
		expect(state.players.Blue!.phaseReady).toBe(false);
		state = apply(state, RED, { type: 'initiatePvp' });
		expect(state.combats).toHaveLength(0);
		expect(state.phase).toBe('encounter');
		state = answer(state, BLUE, `burn:${FIRE}`);
		expect(state.combats).toHaveLength(1);
		expect(state.combats[0].sides.find((x) => x.seat === 'Blue')!.damageDealt).toBe(2);
		expect(state.phase).toBe('location');
	});
	test('at the location, another action skips the card; with nobody to fight the round goes on', () => {
		let state = reveal(started('Embers', 'Taron', 'Myrtle'), (s) => gainBaseRune(s.players.Red!, FIRE));
		expect(state.phase).toBe('location');
		expect(embersCard(state.players.Red)).toBeDefined();
		state = apply(state, RED, { type: 'endLocationActions' });
		expect(embersCard(state.players.Red)).toBeUndefined();
		expect(state.players.Red!.mats.filter((m) => m.hasRune)).toHaveLength(1);
	});
});

describe('Nox', () => {
	const noxAttacks = (victimBarrier: number) => {
		let state = reveal(started('Nox', 'Taron', 'Myrtle'), (s) => {
			s.players.Red!.attackDice = exalted(4); // 4 to 8 damage
			for (const seat of ['Blue', 'Orange'] as const) {
				s.players[seat]!.maxBarrier = victimBarrier;
				s.players[seat]!.barrier = victimBarrier;
				s.players[seat]!.attackDice = [];
			}
		});
		expect(state.phase).toBe('encounter');
		state = apply(state, RED, { type: 'initiatePvp' });
		return state;
	};
	test('gains 4 VP for each player corrupted, and nothing for the attack itself', () => {
		const state = noxAttacks(2);
		expect(state.combats.at(-1)!.sides.filter((x) => x.corrupted)).toHaveLength(2);
		expect(state.players.Red!.victoryPoints).toBe(8);
	});
	test('gains no VP for an attack that corrupts nobody', () => {
		const state = noxAttacks(10);
		expect(state.combats.at(-1)!.sides.filter((x) => x.corrupted)).toHaveLength(0);
		expect(state.players.Red!.victoryPoints).toBe(0);
	});
});
