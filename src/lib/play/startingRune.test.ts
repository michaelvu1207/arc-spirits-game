/**
 * The starting rune (Michael, 2 December 2026: "question mark means rune of your choice. there
 * should not be a physical any rune piece"; "players just start off with a rune of their origin
 * type." / "their player mat type").
 *
 *   npx vitest run src/lib/play/startingRune.test.ts
 */
import { describe, expect, it } from 'vitest';
import { applyGameCommand, createLobbyState } from './runtime';
import { WILDCARD_MAT_IDS } from './awakenConditions';
import { checkAwakenCondition } from './effects/awaken';
import { buildEffectContext } from './effects/context';
import { makePlayer, makeState, spirit } from './effects/classes/testHelpers';
import type { GameActor, GameCommand, NormalizedAwaken, PlayCatalog, PublicGameState } from './types';

const FIRE_ORIGIN = '178449e9-cc6b-45ab-8522-5183fe1d9307';
const FIRE_RUNE = '480cd5f7-adea-481d-8ea9-aad776599d7b';
const FOREST_RUNE = '34b2a963-f8c6-4fc0-8272-ddc50b0036a8';
const MOUNTAIN_RUNE = '356f3ad2-4cac-4b69-a3cc-7559f8891d8e';
const WATER_RUNE = '5eba8681-16b8-4563-b017-22c80a84b35b';

const HOST: GameActor = { memberId: 'm-host', displayName: 'Host', role: 'host', seatColor: null };
const GUEST: GameActor = { memberId: 'm-guest', displayName: 'Guest', role: 'player', seatColor: null };
const RED: GameActor = { ...HOST, seatColor: 'Red' };
const BLUE: GameActor = { ...GUEST, seatColor: 'Blue' };

const CATALOG: PlayCatalog = {
	guardians: [
		{ id: 'g-fire', name: 'Embers', originId: FIRE_ORIGIN },
		{ id: 'g-none', name: 'Drifter', originId: null }
	],
	mats: [],
	classes: [],
	dice: [{ id: 'basic_attack', name: 'Basic Attack', diceType: 'attack' }],
	spirits: Array.from({ length: 6 }, (_, i) => ({ id: `s-${i}`, name: `Spirit ${i}`, cost: 2, classes: {}, origins: {} })),
	monsters: [
		{ id: 'm-1', name: 'Imp', damage: 1, barrier: 5, rewardTrack: [], dicePool: [], chooseAmount: 2, stage: 1, order: 0 }
	]
};

function apply(state: PublicGameState, actor: GameActor, command: GameCommand): PublicGameState {
	const result = applyGameCommand(state, actor, command, CATALOG);
	if (!result.ok) throw new Error(`${command.type}: ${result.error.message}`);
	return result.state;
}

/** Red plays the Fire mat (Embers), Blue the mat with no origin (Drifter). */
function startedGame(): PublicGameState {
	let state = createLobbyState({ roomCode: 'RUNE01', guardianNames: ['Embers', 'Drifter'] });
	state = apply(state, HOST, { type: 'claimSeat', seatColor: 'Red' });
	state = apply(state, GUEST, { type: 'claimSeat', seatColor: 'Blue' });
	state = apply(state, RED, { type: 'selectGuardian', guardianName: 'Embers' });
	state = apply(state, BLUE, { type: 'selectGuardian', guardianName: 'Drifter' });
	return apply(state, RED, { type: 'startGame', seed: 3 });
}

describe('starting rune', () => {
	it('a mat with the Fire origin starts with exactly one Fire Rune and no card', () => {
		const red = startedGame().players.Red!;
		expect(red.mats).toEqual([
			expect.objectContaining({ id: FIRE_RUNE, name: 'Fire Rune', type: 'rune', hasRune: true, originId: FIRE_ORIGIN })
		]);
		expect(red.mats.some((m) => m.id === WILDCARD_MAT_IDS.anyRune)).toBe(false);
		expect(red.pendingDecisions).toEqual([]);
	});

	it('a mat with no rune origin starts with no rune and one rune-of-your-choice card; answering it adds that rune', () => {
		let state = startedGame();
		const blue = state.players.Blue!;
		expect(blue.mats.filter((m) => m.hasRune)).toEqual([]);
		expect(blue.pendingDecisions).toHaveLength(1);
		const card = blue.pendingDecisions[0];
		expect(card.kind).toBe('runeOfChoice');
		expect(card.options.map((o) => o.id)).toEqual([FIRE_RUNE, FOREST_RUNE, MOUNTAIN_RUNE, WATER_RUNE]);

		state = apply(state, BLUE, { type: 'resolveDecision', decisionId: card.id, optionId: MOUNTAIN_RUNE });
		const after = state.players.Blue!;
		expect(after.mats.filter((m) => m.hasRune).map((m) => [m.id, m.name])).toEqual([[MOUNTAIN_RUNE, 'Mountain Rune']]);
		expect(after.pendingDecisions).toEqual([]);
	});

	it('a wild rune held from an older game does not pay a Fire Rune awaken cost, but pays an "Any basic rune" cost', () => {
		const wild = { slotIndex: 1, hasRune: true, id: WILDCARD_MAT_IDS.anyRune, name: 'Any Rune', type: 'rune' as const };
		const check = (awaken: NormalizedAwaken) => {
			const player = makePlayer({ spirits: [{ ...spirit(1, {}, { id: 'sleeper' }), isFaceDown: true }], mats: [{ ...wild }] });
			const catalog: PlayCatalog = {
				guardians: [],
				mats: [],
				classes: [],
				dice: [],
				monsters: [],
				spirits: [{ id: 'sleeper', name: 'Sleeper', cost: 2, classes: {}, origins: {}, awaken }]
			};
			const ctx = buildEffectContext({ state: makeState(player), seat: 'Red', player, trigger: 'awakening', log: [], traitCount: 0, catalog });
			return checkAwakenCondition(ctx, { spirit: player.spirits[0] }).ok;
		};
		expect(check({ kind: 'rune_cost', mats: [{ runeId: FIRE_RUNE, name: 'Fire Rune', kind: 'rune', count: 1, wildcard: false }] })).toBe(false);
		expect(
			check({ kind: 'rune_cost', mats: [{ runeId: WILDCARD_MAT_IDS.anyRune, name: 'Any basic rune', kind: 'rune', count: 1, wildcard: true }] })
		).toBe(true);
	});
});
