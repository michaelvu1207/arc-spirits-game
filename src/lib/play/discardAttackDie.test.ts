/**
 * Discard one of your own attack dice (Michael, 2026-11-28: "click and hold on dice in my player
 * info bar at the bottom to discard attack dice"). Through the real reducer.
 */
import { describe, expect, it } from 'vitest';
import { applyGameCommand, createLobbyState } from './runtime';
import { canApply } from './legality';
import { agentLegalCommands } from './agents/actionSurface';
import { PLAYER_COMMANDS } from './server/commandPolicy';
import type { GameCommand, PlayCatalog, PublicGameState } from './types';

const HOST = { memberId: 'm-host', displayName: 'Host', role: 'host', seatColor: null } as const;
const RED = { ...HOST, seatColor: 'Red' } as const;
const BLUE = { memberId: 'm-b', displayName: 'B', role: 'player', seatColor: 'Blue' } as const;
const CATALOG = {
	guardians: [
		{ id: 'g-a', name: 'Myrtle', originId: 'o1' },
		{ id: 'g-b', name: 'Nyra', originId: 'o2' }
	],
	mats: [],
	classes: [],
	dice: [{ id: 'basic_attack', name: 'Basic Attack', diceType: 'attack' }],
	spirits: Array.from({ length: 16 }, (_, i) => ({ id: `s-${i}`, name: `Spirit ${i}`, cost: 2, classes: {}, origins: {} })),
	monsters: [],
	locations: []
} as unknown as PlayCatalog;

function ok(s: PublicGameState, actor: object, command: GameCommand): PublicGameState {
	const r = applyGameCommand(s, actor as never, command, CATALOG);
	if (!r.ok) throw new Error(`${command.type}: ${r.error.message}`);
	return r.state;
}
function started(): PublicGameState {
	let s = createLobbyState({ roomCode: 'DIE', guardianNames: ['Myrtle', 'Nyra'] });
	s = ok(s, HOST, { type: 'claimSeat', seatColor: 'Red' });
	s = ok(s, { ...BLUE, seatColor: null }, { type: 'claimSeat', seatColor: 'Blue' });
	s = ok(s, RED, { type: 'selectGuardian', guardianName: 'Myrtle' });
	s = ok(s, BLUE, { type: 'selectGuardian', guardianName: 'Nyra' });
	s = ok(s, RED, { type: 'startGame', seed: 3 });
	s.players.Red!.attackDice = [
		{ instanceId: 'd1', tier: 'basic' },
		{ instanceId: 'd2', tier: 'exalted' },
		{ instanceId: 'd3', tier: 'basic' }
	] as never;
	return s;
}

describe('discardAttackDie', () => {
	it('removes exactly that die and changes nothing else', () => {
		let s = started();
		const before = { vp: s.players.Red!.victoryPoints, barrier: s.players.Red!.barrier, phase: s.phase };
		s = ok(s, RED, { type: 'discardAttackDie', instanceId: 'd2' });
		expect(s.players.Red!.attackDice.map((d) => d.instanceId)).toEqual(['d1', 'd3']);
		expect({ vp: s.players.Red!.victoryPoints, barrier: s.players.Red!.barrier, phase: s.phase }).toEqual(before);
		expect(s.players.Red!.lastAction ?? null).toBeNull();
	});

	it("refuses a die the player does not have, and another player's die", () => {
		const s = started();
		const miss = applyGameCommand(s, RED as never, { type: 'discardAttackDie', instanceId: 'nope' }, CATALOG);
		expect(miss.ok).toBe(false);
		const other = applyGameCommand(s, BLUE as never, { type: 'discardAttackDie', instanceId: 'd1' }, CATALOG);
		expect(other.ok).toBe(false);
		expect(canApply(s, RED as never, { type: 'discardAttackDie', instanceId: 'd1' }, CATALOG)).not.toBe(false);
		expect(canApply(s, BLUE as never, { type: 'discardAttackDie', instanceId: 'd1' }, CATALOG)).toBe(false);
	});

	it('is a player command, and is never offered to an AI seat', () => {
		expect(PLAYER_COMMANDS.has('discardAttackDie')).toBe(true);
		const s = started();
		const offered = agentLegalCommands(s, 'Red', CATALOG).commands.map((c) => c.type);
		expect(offered).not.toContain('discardAttackDie');
	});
});
