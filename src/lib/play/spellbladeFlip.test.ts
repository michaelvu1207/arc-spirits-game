/**
 * Spellblade (Ocean King): "At the [Navigation] reveal, you may change your destination and gain
 * 1 Arcane Attack Dice."
 * Michael, 2026-12-26: "ocean king should grant 1 arcane attack instead of 2". (2026-12-03: "Storm
 * king should be at navigation reveal, you may change your destination and gain 2 Arcane Attack Dice.")
 * Until 2026-12-03 the class flipped 2 Barriers of every other player at its owner's location at
 * the reveal; that flip is gone (no other player loses Barrier now).
 */
import { describe, expect, it } from 'vitest';
import { applyGameCommand, createLobbyState } from './runtime';
import { STORM_KING_ARCANE_DICE } from './effects/classes/deepSeaHunter';
import { fire, makePlayer, spirit } from './effects/classes/testHelpers';
import { MAX_ATTACK_DICE } from './types';
import type { GameActor, GameCommand, PlayCatalog, PrivatePlayerState, PublicGameState } from './types';

const arcane = (p: PrivatePlayerState) => p.attackDice.filter((d) => d.tier === 'arcane').length;

describe('Ocean King: 1 Arcane Attack Dice at the Navigation reveal (unit, onNavigate)', () => {
	it('an awakened Ocean King gains 1 Arcane die and still gets the destination-change card', () => {
		expect(STORM_KING_ARCANE_DICE).toBe(1);
		const { player, log } = fire({ 'Ocean King': 1 }, 'onNavigate', {
			player: { navigationDestination: 'Fire Region' as never }
		});
		expect(player.attackDice.map((d) => d.tier)).toEqual(['arcane']);
		expect(log).toContain('Ocean King: Gained 1 arcane attack dice.');
		expect(player.pendingDecisions.map((d) => d.kind)).toEqual(['deepSeaHunterRedirect']);
	});

	it('the dice are added to the dice already held', () => {
		const { player } = fire({ 'Ocean King': 1 }, 'onNavigate', {
			player: { attackDice: [{ instanceId: 'b1', tier: 'basic' }, { instanceId: 'e1', tier: 'enchanted' }] }
		});
		expect(player.attackDice.map((d) => d.tier)).toEqual(['basic', 'enchanted', 'arcane']);
	});

	it('the dice cap applies: one place left gives the die, a full pool gives none', () => {
		const basics = (n: number) => Array.from({ length: n }, (_, i) => ({ instanceId: `d${i}`, tier: 'basic' as const }));
		const nearCap = fire({ 'Ocean King': 1 }, 'onNavigate', { player: { attackDice: basics(MAX_ATTACK_DICE - 1) } });
		expect(nearCap.player.attackDice).toHaveLength(MAX_ATTACK_DICE);
		expect(arcane(nearCap.player)).toBe(1);
		const full = fire({ 'Ocean King': 1 }, 'onNavigate', { player: { attackDice: basics(MAX_ATTACK_DICE) } });
		expect(full.player.attackDice).toHaveLength(MAX_ATTACK_DICE);
		expect(arcane(full.player)).toBe(0);
		expect(full.log).toContain(`Ocean King: Attack-dice pool is already at the cap (${MAX_ATTACK_DICE}).`);
	});

	it('a Ocean King that is not awakened gives no dice and no card', () => {
		const { player } = fire({}, 'onNavigate', {
			player: { spirits: [spirit(1, { 'Ocean King': 1 }, { faceDown: true })] }
		});
		expect(player.attackDice).toHaveLength(0);
		expect(player.pendingDecisions).toHaveLength(0);
	});

	it('other players at the location lose no Barrier and gain no dice', () => {
		const blue = makePlayer({ playerColor: 'Blue', barrier: 6, maxBarrier: 6, navigationDestination: 'Fire Region' as never });
		const { player } = fire({ 'Ocean King': 1 }, 'onNavigate', {
			player: { navigationDestination: 'Fire Region' as never },
			extra: { Blue: blue }
		});
		expect(arcane(player)).toBe(1);
		expect([blue.barrier, blue.brokenBarrier, blue.attackDice.length]).toEqual([6, 0, 0]);
	});
});

// Through the reducer: two seats lock the same destination, the reveal fires onNavigate.
const HOST: GameActor = { memberId: 'm-host', displayName: 'Host', role: 'host', seatColor: null };
const GUEST: GameActor = { memberId: 'm-guest', displayName: 'Guest', role: 'player', seatColor: null };
const RED: GameActor = { ...HOST, seatColor: 'Red' };
const BLUE: GameActor = { ...GUEST, seatColor: 'Blue' };
const CATALOG: PlayCatalog = {
	guardians: [
		{ id: 'g-a', name: 'Myrtle', originId: '178449e9-cc6b-45ab-8522-5183fe1d9307' },
		{ id: 'g-b', name: 'Nyra', originId: '294cee31-a7ac-4292-9b61-d4293c05c146' }
	],
	mats: [],
	classes: [],
	dice: [{ id: 'basic_attack', name: 'Basic Attack', diceType: 'attack' }],
	spirits: Array.from({ length: 6 }, (_, i) => ({ id: `s-${i}`, name: `Spirit ${i}`, cost: 2, classes: {}, origins: {} })),
	monsters: [{ id: 'm-1', name: 'Imp', damage: 1, barrier: 5, rewardTrack: [], dicePool: [], chooseAmount: 2, stage: 1, order: 0 }]
};

function apply(state: PublicGameState, actor: GameActor, command: GameCommand): PublicGameState {
	const result = applyGameCommand(state, actor, command, CATALOG);
	if (!result.ok) throw new Error(`${command.type}: ${result.error.message}`);
	return result.state;
}

/** A started two-seat game; Red holds one spirit with `redClasses` (face-down when asked). Both
 *  seats lock the Fire Region and the phase is forced past the grace, so the reveal runs. */
function revealWithRed(redClasses: Record<string, number>, faceDown = false) {
	let state = createLobbyState({ roomCode: 'ROOM42', guardianNames: ['Myrtle', 'Nyra'] });
	state = apply(state, HOST, { type: 'claimSeat', seatColor: 'Red' });
	state = apply(state, GUEST, { type: 'claimSeat', seatColor: 'Blue' });
	state = apply(state, RED, { type: 'selectGuardian', guardianName: 'Myrtle' });
	state = apply(state, BLUE, { type: 'selectGuardian', guardianName: 'Nyra' });
	state = apply(state, RED, { type: 'startGame', seed: 1 });
	state.players.Red!.spirits = [spirit(1, redClasses, { faceDown })];
	const before = {
		red: state.players.Red!.attackDice.length,
		redArcane: arcane(state.players.Red!),
		blue: { ...state.players.Blue!, attackDice: [...state.players.Blue!.attackDice] }
	};
	state = apply(state, RED, { type: 'lockNavigation', destination: 'Fire Region' });
	state = apply(state, BLUE, { type: 'lockNavigation', destination: 'Fire Region' });
	state = apply(state, RED, { type: 'forceAdvancePhase' });
	expect(state.revealedDestinations).toBe(true);
	return { state, before, red: state.players.Red!, blue: state.players.Blue! };
}

describe('Ocean King at the real Navigation reveal (reducer)', () => {
	it('the owner gains 1 Arcane die; the other player at the location keeps Barrier and dice', () => {
		const { red, blue, before } = revealWithRed({ 'Ocean King': 1 });
		expect(red.attackDice.length - before.red).toBe(1);
		expect(arcane(red) - before.redArcane).toBe(1);
		expect(red.pendingDecisions.some((d) => d.kind === 'deepSeaHunterRedirect')).toBe(true);
		expect(blue.barrier).toBe(before.blue.barrier);
		expect(blue.brokenBarrier).toBe(before.blue.brokenBarrier);
		expect(blue.attackDice).toEqual(before.blue.attackDice);
	});

	it('a face-down Ocean King: no dice at the reveal', () => {
		const { red, before } = revealWithRed({ 'Ocean King': 1 }, true);
		expect(red.attackDice.length).toBe(before.red);
		expect(red.pendingDecisions.some((d) => d.kind === 'deepSeaHunterRedirect')).toBe(false);
	});
});
