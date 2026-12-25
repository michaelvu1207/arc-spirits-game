import { describe, expect, it } from 'vitest';
import { ability } from './goldenRuler';
import { makePlayer, makeState, spirit } from './testHelpers';
import { applyTrigger } from '../apply';
import { enterBenefits } from '../../phases';
import { applyCorruptionEffects } from '../corruption';
import { takeDamage } from '../../combat';
import type { AwakenGrant } from '../../types';

/**
 * Aurelion (was Dawn Sovereign) — "Each [Awakening] phase, if you are Good, gain 1 VP." (Michael,
 *   2026-12-24: "change aurelion's description to each awakening phase if you are good. no need
 *   for the discarding".) From 2026-12-03 to that day a holder who was not Good lost the spirit.
 *   The notes below on an Evil claimant's note and self-discard describe an older rule still.
 *
 * This is ENGINE-handled, not effect-system handled. The class `ability` array is
 * intentionally empty. The grant surfaces to the player as a CLEANUP CLAIM card:
 * `enterBenefits` (phases.ts) pushes a `{ kind: 'vp', amount: 1, source: 'Aurelion' }`
 * line into `player.pendingAwakenReward.grants` whenever the player holds ≥1 awakened
 * Dawn Sovereign — and, when the player is Evil, it tags the line with a note warning that
 * claiming also discards a Dawn Sovereign spirit. `resolveAwakenReward` (runtime.ts) then
 * applies the +1 VP and, for Evil claimants, discards one awakened Dawn Sovereign spirit.
 *
 * These tests assert the claim-building behavior through the real engine entry point
 * (`enterBenefits`) — the channel the player actually sees — and guard that nothing is
 * granted silently by the `awakeningPhase` effect trigger (no double-grant). The
 * resolve-side VP gain + Evil self-discard is exercised by the engine suite
 * (runtime.test.ts / phases.test.ts), which can build a fully-active game state; see the
 * skipped placeholder below for the intended in-file assertion if the resolve path ever
 * becomes reachable from `testHelpers`.
 */

function grants(player: ReturnType<typeof makePlayer>): AwakenGrant[] {
	return player.pendingAwakenReward?.grants ?? [];
}

/** A state whose Red player holds one awakened Dawn Sovereign at the given statusLevel. */
function stateForRuler(statusLevel = 0) {
	const player = makePlayer({
		statusLevel,
		spirits: [spirit(1, { 'Aurelion': 1 })]
	});
	return { player, state: makeState(player) };
}

describe('Dawn Sovereign — engine-handled Cleanup claim', () => {
	it('the class ability array is intentionally empty (engine-handled, not effect-handled)', () => {
		expect(ability).toEqual([]);
	});

	it('holding an awakened Dawn Sovereign → a +1 VP claim line (Good: no note)', () => {
		const { player, state } = stateForRuler(0);
		enterBenefits(state);
		expect(grants(player)).toEqual([{ kind: 'vp', amount: 1, source: 'Aurelion' }]);
	});

	it('Good (Pure, Tainted): the +1 VP claim line; not Good (Corrupt, Fallen): no line, and Aurelion is kept (2026-12-24)', () => {
		for (const status of [0, 1]) {
			const { player, state } = stateForRuler(status);
			enterBenefits(state);
			expect(grants(player)).toEqual([{ kind: 'vp', amount: 1, source: 'Aurelion' }]);
			expect(player.spirits).toHaveLength(1);
		}
		for (const status of [2, 3]) {
			const { player, state } = stateForRuler(status);
			enterBenefits(state);
			expect(grants(player)).toEqual([]);
			expect(player.spirits).toHaveLength(1); // no longer discarded
		}
	});

	it('a corruption that leaves the player Tainted keeps Aurelion', () => {
		const player = makePlayer({ statusLevel: 1, spirits: [spirit(1, { Aurelion: 1 }), spirit(2, { Fighter: 1 })] });
		applyCorruptionEffects(player, []);
		expect(player.spirits.map((s) => s.slotIndex)).toEqual([1, 2]);
	});

	it('a corruption that leaves the player Corrupt no longer discards Aurelion (2026-12-24)', () => {
		const player = makePlayer({
			statusLevel: 2,
			spirits: [spirit(1, { Aurelion: 1 }), spirit(2, { Fighter: 1 }), spirit(3, { Aurelion: 1 }, { faceDown: true })]
		});
		const log: string[] = [];
		applyCorruptionEffects(player, log);
		expect(player.spirits.map((s) => s.slotIndex)).toEqual([1, 2, 3]);
		expect(log.some((l) => l.startsWith('Aurelion'))).toBe(false);
	});

	it('a hit that makes a Tainted player Corrupt keeps Aurelion on the board: it is a spirit like the others for the sacrifice', () => {
		const player = makePlayer({
			statusLevel: 1,
			barrier: 2,
			maxBarrier: 6,
			spirits: [spirit(1, { Aurelion: 1 }), spirit(2, { Fighter: 1 })]
		});
		const state = makeState(player);
		const hit = takeDamage(player, 5, { state, seat: 'Red' }, []);
		expect(hit.corrupted).toBe(true);
		expect(player.spirits.map((s) => s.slotIndex)).toEqual([1, 2]);
	});

	it('a face-down (un-awakened) Dawn Sovereign grants no claim', () => {
		const player = makePlayer({
			spirits: [spirit(1, { 'Aurelion': 1 }, { faceDown: true })]
		});
		const state = makeState(player);
		enterBenefits(state);
		expect(player.pendingAwakenReward).toBeNull();
	});

	it('no Dawn Sovereign held → no claim', () => {
		const player = makePlayer({ spirits: [] });
		const state = makeState(player);
		enterBenefits(state);
		expect(player.pendingAwakenReward).toBeNull();
	});

	// No-silent-no-op guard: the reward is a visible CLAIM, and it must NOT also be
	// auto-applied by the awakeningPhase effect trigger (that would double-grant the VP).
	it('the awakeningPhase effect trigger grants no VP (claim is the only channel)', () => {
		const player = makePlayer({
			victoryPoints: 5,
			spirits: [spirit(1, { 'Aurelion': 1 })]
		});
		applyTrigger(makeState(player), 'Red', 'awakeningPhase', []);
		expect(player.victoryPoints).toBe(5);
		// And the awakened spirit is not silently discarded by the effect trigger.
		expect(player.spirits).toHaveLength(1);
	});

	// TODO: exercise resolveAwakenReward directly once a fully-active game state is
	// reachable from testHelpers: a Good claimant gains +1 VP and keeps the spirit; an
	// Evil claimant gains +1 VP AND loses one awakened Dawn Sovereign spirit, and the
	// pendingAwakenReward is cleared. Covered today by runtime.test.ts / phases.test.ts.
	it.skip('resolveAwakenReward: +1 VP and the spirit stays, at every status', () => {});
});
