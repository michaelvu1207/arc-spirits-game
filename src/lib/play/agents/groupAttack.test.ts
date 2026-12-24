/**
 * What the players read about an attack of several players (Michael, 2026-12-23). The rule itself
 * is older (runtime.ts `resolveEncounterLocationIfReady`): the players at one location who may
 * attack do so together or not at all. Until this day neither the rules text nor the choices said
 * so, a pass was not told to the others, and a declared attack that did not happen left no line.
 *
 *   npx vitest run src/lib/play/agents/groupAttack.test.ts
 */

import { describe, expect, it } from 'vitest';
import { applyGameCommand, createLobbyState } from '../runtime';
import { loadFrozenCatalog } from './catalog';
import { publicDiff } from './events';
import { coAttackers, labelFor, publicLabelFor } from './labels';
import { buildRulesBrief } from './rulesBrief';
import { spectatorProjection } from './view';
import type { PlayCatalog, PublicGameState } from '../types';

const HOST = { memberId: 'm-host', displayName: 'Host', role: 'host', seatColor: null } as const;
const ACTORS = {
	Red: { ...HOST, seatColor: 'Red' },
	Blue: { memberId: 'm-b', displayName: 'B', role: 'player', seatColor: 'Blue' },
	Orange: { memberId: 'm-o', displayName: 'O', role: 'player', seatColor: 'Orange' }
} as const;
const CATALOG: PlayCatalog = {
	guardians: [
		{ id: 'g-a', name: 'Myrtle', originId: '178449e9-cc6b-45ab-8522-5183fe1d9307' },
		{ id: 'g-b', name: 'Nyra', originId: '294cee31-a7ac-4292-9b61-d4293c05c146' },
		{ id: 'g-c', name: 'Orro', originId: 'ad555f03-9b89-4a71-a47c-464fd67d2c05' }
	],
	mats: [],
	classes: [],
	dice: [{ id: 'basic_attack', name: 'Basic Attack', diceType: 'attack' }],
	spirits: Array.from({ length: 6 }, (_, i) => ({ id: `s-${i}`, name: `Spirit ${i}`, cost: 2, classes: {}, origins: {} }))
};
const ok = (state: PublicGameState, actor: object, command: object) => {
	const r = applyGameCommand(state, actor as never, command as never, CATALOG);
	if (!r.ok) throw new Error(`${(command as { type: string }).type}: ${r.error.message}`);
	return r.state;
};

/** Red, Blue and Orange at one location (the Mystical Forest) in the Encounter phase; the seats in `evil` are Fallen. */
function encounter(evil: ('Red' | 'Blue')[]): PublicGameState {
	let state = createLobbyState({ roomCode: 'GRPA', guardianNames: ['Myrtle', 'Nyra', 'Orro'] });
	state = ok(state, { ...HOST, seatColor: null }, { type: 'claimSeat', seatColor: 'Red' });
	state = ok(state, { ...ACTORS.Blue, seatColor: null }, { type: 'claimSeat', seatColor: 'Blue' });
	state = ok(state, { ...ACTORS.Orange, seatColor: null }, { type: 'claimSeat', seatColor: 'Orange' });
	state = ok(state, ACTORS.Red, { type: 'selectGuardian', guardianName: 'Myrtle' });
	state = ok(state, ACTORS.Blue, { type: 'selectGuardian', guardianName: 'Nyra' });
	state = ok(state, ACTORS.Orange, { type: 'selectGuardian', guardianName: 'Orro' });
	state = ok(state, ACTORS.Red, { type: 'startGame', seed: 99 });
	for (const seat of ['Red', 'Blue', 'Orange'] as const)
		state = ok(state, ACTORS[seat], { type: 'lockNavigation', destination: 'Fire Region' });
	for (const seat of state.activeSeats) {
		const p = state.players[seat]!;
		p.spirits = [];
		p.attackDice = [];
		p.maxBarrier = 14;
		p.barrier = 14;
		p.brokenBarrier = 0;
	}
	for (const seat of evil) {
		state.players[seat]!.statusLevel = 3;
		state.players[seat]!.statusToken = 'Fallen';
	}
	return ok(state, ACTORS.Red, { type: 'forceAdvancePhase' });
}
const view = (s: PublicGameState) => s as unknown as Parameters<typeof labelFor>[1];
const vps = (s: PublicGameState) => (['Red', 'Blue', 'Orange'] as const).map((k) => s.players[k]!.victoryPoints);
const TOGETHER = 'Players at one location attack together or not at all, so nobody attacks and nobody gets VP for it.';

describe('an attack of several players: what the players read', () => {
	it('the rules text says that all of them must attack', () => {
		expect(buildRulesBrief(loadFrozenCatalog())).toContain(
			'When two or more players at one location may attack, they attack together or not at all: the attack happens only if every one of them chooses to attack. If one of them passes, there is no attack at that location this round and nobody gets VP for it.'
		);
	});

	it('two players who may attack: both choices name the other player', () => {
		const s = encounter(['Red', 'Blue']);
		expect(s.phase).toBe('encounter');
		expect(coAttackers(view(s), 'Red')).toEqual(['Blue']);
		expect(coAttackers(view(s), 'Blue')).toEqual(['Red']);
		expect(coAttackers(view(s), 'Orange')).toEqual([]);
		// (2026-12-23, evening: a Fallen attacker gets 3 VP for the attack, a Corrupt attacker 2; every attacker steals 1 VP from each player corrupted)
		expect(labelFor({ type: 'initiatePvp' }, view(s), 'Red', CATALOG)).toBe(
			'Attack the Good players at your location (PvP group attack: you get 3 VP for the attack and steal 1 VP from each player corrupted; Blue may attack here too: the attack happens only if every one of you chooses to attack)'
		);
		expect(labelFor({ type: 'passEncounter' }, view(s), 'Red', CATALOG)).toBe(
			'Do not attack this round (pass the encounter; then Blue cannot attack here either: there is no attack at this location)'
		);
	});

	it('one player who may attack: the choices are as before', () => {
		const s = encounter(['Red']);
		expect(coAttackers(view(s), 'Red')).toEqual([]);
		// (2026-12-23, evening: a Fallen attacker gets 3 VP for the attack, a Corrupt attacker 2; every attacker steals 1 VP from each player corrupted)
		expect(labelFor({ type: 'initiatePvp' }, view(s), 'Red', CATALOG)).toBe(
			'Attack the Good players at your location (PvP group attack: you get 3 VP for the attack and steal 1 VP from each player corrupted)'
		);
		expect(labelFor({ type: 'passEncounter' }, view(s), 'Red', CATALOG)).toBe('Do not attack this round (pass the encounter)');
	});

	it('a player at another location is not named', () => {
		const s = encounter(['Red', 'Blue']);
		s.players.Blue!.navigationDestination = 'Water Region';
		expect(coAttackers(view(s), 'Red')).toEqual([]);
	});

	it('a pass is told to the other players, like an attack', () => {
		const s = encounter(['Red', 'Blue']);
		expect(publicLabelFor({ type: 'initiatePvp' }, 'Red', view(s))).toBe('Red declared a PvP attack.');
		expect(publicLabelFor({ type: 'passEncounter' }, 'Blue', view(s))).toBe('Blue chose not to attack.');
	});

	it('one attacks and one passes: no combat, no VP, and one line says why', () => {
		let s = encounter(['Red', 'Blue']);
		s = ok(s, ACTORS.Red, { type: 'initiatePvp' });
		expect(s.phase).toBe('encounter'); // waiting for Blue
		const before = spectatorProjection(s);
		expect(publicDiff(before, before).join(' ')).not.toContain('No attack');
		s = ok(s, ACTORS.Blue, { type: 'passEncounter' });
		expect(s.phase).not.toBe('encounter');
		expect(s.combats.filter((c) => c.kind === 'pvp')).toEqual([]);
		expect(vps(s)).toEqual([0, 0, 0]);
		const lines = publicDiff(before, spectatorProjection(s));
		expect(lines).toContain(`No attack at Mystical Forest: Red declared an attack, but Blue chose not to attack. ${TOGETHER}`);
	});

	it('both attack: the combat happens and there is no such line', () => {
		let s = encounter(['Red', 'Blue']);
		s = ok(s, ACTORS.Red, { type: 'initiatePvp' });
		const before = spectatorProjection(s);
		s = ok(s, ACTORS.Blue, { type: 'initiatePvp' });
		expect(s.combats.filter((c) => c.kind === 'pvp')).toHaveLength(1);
		expect(vps(s).slice(0, 2)).toEqual([3, 3]); // both are Fallen: 3 VP each for the attack
		expect(publicDiff(before, spectatorProjection(s)).join(' ')).not.toContain('No attack');
	});

	it('both pass: no line (no attack was declared)', () => {
		let s = encounter(['Red', 'Blue']);
		s = ok(s, ACTORS.Red, { type: 'passEncounter' });
		const before = spectatorProjection(s);
		s = ok(s, ACTORS.Blue, { type: 'passEncounter' });
		expect(publicDiff(before, spectatorProjection(s)).join(' ')).not.toContain('No attack');
	});
});
