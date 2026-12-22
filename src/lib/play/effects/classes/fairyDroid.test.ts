import { describe, it, expect } from 'vitest';
import { ability } from './fairyDroid';
import { makePlayer, makeState, spirit } from './testHelpers';
import { applyTrigger } from '../apply';
import { augmentCapacityForSpirit, ownerAugmentCapacity } from '../../augments';
import type { PrivatePlayerState } from '../../types';

/**
 * Herder (Young Shepherd) — "You may place up to 3 [Spirit Augments] on each of your Beast spirits."
 * (Michael, 2026-12-15.) Capacity only (a Beast spirit has Beast on its own card; read by
 * augments.ts `ownerAugmentCapacity`); no triggered ability, so its awakening gives nothing.
 */
function beast(slotIndex: number, origin: string) {
	return spirit(slotIndex, { Beast: 1 }, { origins: { [origin]: 1 } });
}

function awaken(player: PrivatePlayerState, slotIndex: number): string[] {
	const log: string[] = [];
	applyTrigger(makeState(player), 'Red', 'awakening', log, { command: { slotIndex } });
	return log;
}

const arcane = (slotIndex: number) => ({ ...spirit(slotIndex, {}), cost: 7 });

describe('Young Shepherd — you may place up to 3 Spirit Augments on each of your Beast spirits', () => {
	it('its awakening gives no runes, even with Beasts on the board', () => {
		const player = makePlayer({
			spirits: [spirit(4, { 'Young Shepherd': 1 }), beast(1, 'Water Region'), beast(3, 'Forest Region')]
		});
		const log = awaken(player, 4);
		expect(player.mats).toHaveLength(0);
		expect(log.some((l) => l.includes('Young Shepherd'))).toBe(false);
	});

	it('the old augment rules are gone: no augments, and a Herder spirit holds 1 augment', () => {
		const player = makePlayer({ spirits: [spirit(4, { 'Young Shepherd': 1 }), beast(1, 'Water Region')] });
		awaken(player, 4);
		expect(player.unplacedAugments ?? []).toHaveLength(0);
		expect(augmentCapacityForSpirit(spirit(1, { 'Young Shepherd': 1 }))).toBe(1);
	});

	it('with an awake Young Shepherd, a Beast spirit holds 3; any other spirit (Arcane too) holds 1', () => {
		const player = makePlayer({ spirits: [spirit(1, { 'Young Shepherd': 1 }), beast(2, 'Forest Region'), arcane(3)] });
		expect(ownerAugmentCapacity(player, beast(2, 'Forest Region'))).toBe(3);
		expect(ownerAugmentCapacity(player, arcane(3))).toBe(1);
		expect(ownerAugmentCapacity(player, player.spirits[0])).toBe(1);
	});

	it('a face-down Young Shepherd raises nothing', () => {
		const player = makePlayer({ spirits: [spirit(1, { 'Young Shepherd': 1 }, { faceDown: true }), beast(2, 'Forest Region')] });
		expect(ownerAugmentCapacity(player, beast(2, 'Forest Region'))).toBe(1);
	});

	it('has no triggered ability', () => {
		expect(ability).toHaveLength(0);
	});
});
