/**
 * Sharpshooter (Hero Ivern): "When you use a Power, deal 2 more damage this round."
 *
 * The class has one ability, in combat, and it keys on `navigationPower` (the Power played with
 * the destination this round). It has no summon reward and no discard reward.
 */

import { describe, it, expect } from 'vitest';
import { fire } from './testHelpers';
import { SHARPSHOOTER_POWER_DAMAGE } from '../../rules';

describe('Sharpshooter', () => {
	it('in combat, with a Power used this round: 2 more damage', () => {
		const { player, log } = fire({ Sharpshooter: 1 }, 'inCombat', { player: { navigationPower: 'dark-bargain' } });

		expect(player.combatDamageBonus).toBe(SHARPSHOOTER_POWER_DAMAGE);
		expect(SHARPSHOOTER_POWER_DAMAGE).toBe(2);
		expect(log.some((l) => l.includes('Sharpshooter: you used a Power this round'))).toBe(true);
	});

	it('in combat, with no Power used this round: no more damage', () => {
		const { player, log } = fire({ Sharpshooter: 1 }, 'inCombat');

		expect(player.combatDamageBonus).toBe(0);
		expect(log.some((l) => l.includes('Sharpshooter'))).toBe(false);
	});

	it('when discarded: gains nothing', () => {
		const { player, log } = fire({ Sharpshooter: 1 }, 'onSpiritDiscard');

		expect(player.attackDice.length).toBe(0);
		expect(log.some((l) => l.includes('attack dice'))).toBe(false);
	});

	it('when summoned: gains nothing', () => {
		const { player } = fire({ Sharpshooter: 1 }, 'onSpiritSummon');

		expect(player.attackDice.length).toBe(0);
		expect(player.stunImmune).toBe(false);
	});

	it('is inactive when the Sharpshooter spirit is face-down', () => {
		const { player } = fire({ Sharpshooter: 1 }, 'inCombat', {
			player: {
				navigationPower: 'dark-bargain',
				spirits: [{ slotIndex: 1, id: 's1', name: 'Spirit 1', cost: 2, classes: { Sharpshooter: 1 }, origins: {}, isFaceDown: true }]
			}
		});

		expect(player.combatDamageBonus).toBe(0);
	});
});
