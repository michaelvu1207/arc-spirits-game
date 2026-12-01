import { describe, expect, it } from 'vitest';
import { applyRest } from './effects/apply';
import { DECISION_RESOLVERS } from './effects/decisions';
import { buildEffectContext } from './effects/context';
import { createRng } from './rng';
import { restPreview } from './restPreview';
import type { PlaySpirit, PrivatePlayerState, PublicGameState } from './types';

function makePlayer(overrides: Partial<PrivatePlayerState> = {}): PrivatePlayerState {
	return {
		playerColor: 'Red',
		displayName: 'Tester',
		selectedGuardian: 'Myrtle',
		navigationDestination: null,
		brokenBarrier: 0,
		victoryPoints: 0,
		vpHistory: [],
		barrier: 4,
		maxBarrier: 4,
		statusLevel: 0,
		statusToken: 'Pure',
		spirits: [],
		mats: [],
		handDraws: [],
		pendingDraw: null,
		pendingDrawQueue: [],
		spawnedDice: [],
		spawnedItems: [],
		spiritAugmentAttachments: [],
		pendingDestination: null,
		attackDice: [],
		initiative: 0,
		actionsUsedThisRound: [],
		awakenEligible: [],
		awakenOffers: [],
		awakenLocked: [],
		phaseReady: false,
		manualPrompts: [],
		pendingDecisions: [],
		lastAction: null,
		pendingReward: null,
		pendingAwakenReward: null,
		damageReduction: 0,
		deflect: 0,
		combatDamageBonus: 0,
		stunImmune: false,
		spiritAugments: 0,
		relics: 0,
		extraActions: {},
		combatDamageMultiplier: 1,
		attackRollAdvantage: false,
		halveIncoming: false,
		skipTakeDamage: false,
		doubleRunes: false,
		redrawAvailable: false,
		freeNextRelicTrade: false,
		becameTaintedThisRound: false,
		becameCorruptThisRound: false,
		becameFallenThisRound: false,
		corruptedThisRound: false,
		awakenProgress: {},
		...overrides
	};
}

function spirit(slotIndex: number, classes: Record<string, number>, isFaceDown = false): PlaySpirit {
	return { slotIndex, id: `s${slotIndex}`, name: `S${slotIndex}`, cost: 2, classes, origins: {}, isFaceDown };
}

function state(player: PrivatePlayerState): PublicGameState {
	return { rng: createRng(1), players: { Red: player }, activeSeats: ['Red'] } as unknown as PublicGameState;
}

/** Barrier a real Rest restores (the automatic part). */
function realRest(player: PrivatePlayerState): number {
	const before = player.barrier;
	applyRest(state(player), 'Red', []);
	return player.barrier - before;
}

describe('restPreview matches a real Rest', () => {
	const cases: [string, Partial<PrivatePlayerState>][] = [
		['Pure, lots of room', { barrier: 2, maxBarrier: 10, statusLevel: 0 }],
		['Tainted', { barrier: 1, maxBarrier: 9, statusLevel: 1 }],
		['Corrupt', { barrier: 0, maxBarrier: 8, statusLevel: 2 }],
		['Fallen', { barrier: 0, maxBarrier: 8, statusLevel: 3 }],
		['capped near Max Barrier', { barrier: 8, maxBarrier: 10, statusLevel: 0 }],
		['full Barrier', { barrier: 6, maxBarrier: 6, statusLevel: 0 }],
		['Fighters (Rest gives dice, not Barrier)', { barrier: 3, maxBarrier: 9, spirits: [spirit(1, { Fighter: 4 })] }]
	];
	for (const [name, overrides] of cases) {
		it(name, () => {
			const preview = restPreview(makePlayer(overrides));
			const restored = realRest(makePlayer(overrides));
			expect(preview.restored).toBe(restored);
			expect(preview.capped).toBe(restored < preview.base);
			expect(preview.optionalExtra).toBe(0);
		});
	}

	it('full Barrier: restores 0 and reports the cap', () => {
		const preview = restPreview(makePlayer({ barrier: 6, maxBarrier: 6 }));
		expect(preview).toMatchObject({ base: 4, restored: 0, capped: true });
	});

	it('Healer at 10 Max Barrier: the opt-in extra matches accepting the decision', () => {
		const overrides = { barrier: 1, maxBarrier: 10, spirits: [spirit(1, { 'Hero Mintyheart': 1 })] };
		const preview = restPreview(makePlayer(overrides));
		const p = makePlayer(overrides);
		const s = state(p);
		applyRest(s, 'Red', []);
		const afterRest = p.barrier;
		expect(afterRest - 1).toBe(preview.restored);
		expect(p.pendingDecisions.some((d) => d.kind === 'healerRestore')).toBe(true);
		const ctx = buildEffectContext({ state: s, seat: 'Red', player: p, trigger: 'onRest', log: [], traitCount: 1 });
		DECISION_RESOLVERS.healerRestore(ctx, 'yes');
		expect(p.barrier - afterRest).toBe(preview.optionalExtra);
		expect(preview.optionalExtra).toBe(3);
	});

	it('Healer below 10 Max Barrier, or face down: no extra', () => {
		expect(restPreview(makePlayer({ barrier: 1, maxBarrier: 9, spirits: [spirit(1, { 'Hero Mintyheart': 1 })] })).optionalExtra).toBe(0);
		expect(restPreview(makePlayer({ barrier: 1, maxBarrier: 10, spirits: [spirit(1, { 'Hero Mintyheart': 1 }, true)] })).optionalExtra).toBe(0);
	});
});
