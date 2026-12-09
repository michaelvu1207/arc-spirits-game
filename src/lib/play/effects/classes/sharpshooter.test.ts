/**
 * Sharpshooter (Hero Ivern): "In combat, if you have at least 1 initiative, deal 2 more damage."
 * (Michael, 2026-12-05.) One ability, fired when the initiative of the combat is known.
 */

import { describe, it, expect } from 'vitest';
import { fire, makePlayer, makeState, spirit } from './testHelpers';
import { IVERN_INITIATIVE_DAMAGE } from '../../rules';
import { fightMonster } from '../../combat';
import type { MonsterState } from '../../types';

const monster = (hp: number): MonsterState =>
	({ id: 'm', name: 'Test Monster', hp, maxHp: hp, damage: 0, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 }) as unknown as MonsterState;

describe('Hero Ivern', () => {
	it('with at least 1 initiative: 2 more damage', () => {
		const { player, log } = fire({ 'Hero Ivern': 1 }, 'onInitiative', { player: { initiative: 1 } });
		expect(player.combatDamageBonus).toBe(IVERN_INITIATIVE_DAMAGE);
		expect(IVERN_INITIATIVE_DAMAGE).toBe(2);
		expect(log).toContain('Hero Ivern: you have at least 1 initiative — 2 more damage.');
		expect(fire({ 'Hero Ivern': 1 }, 'onInitiative', { player: { initiative: 3 } }).player.combatDamageBonus).toBe(2);
	});

	it('with 0 initiative: nothing; a Power does not matter any more', () => {
		const { player, log } = fire({ 'Hero Ivern': 1 }, 'onInitiative', { player: { initiative: 0, navigationPower: 'dark-bargain' } as never });
		expect(player.combatDamageBonus).toBe(0);
		expect(log.some((l) => l.includes('Hero Ivern'))).toBe(false);
		expect(fire({ 'Hero Ivern': 1 }, 'inCombat', { player: { initiative: 1, navigationPower: 'dark-bargain' } as never }).player.combatDamageBonus).toBe(0);
	});

	it('in a fight the damage follows the initiative die', () => {
		let withInitiative = 0;
		let without = 0;
		for (let seed = 1; seed <= 40; seed += 1) {
			const me = makePlayer({ spirits: [spirit(1, { 'Hero Ivern': 1 })], barrier: 10, maxBarrier: 10, monsterHand: [monster(50)] });
			const result = fightMonster(makeState(me, {}, seed), 'Red', undefined, 0)!;
			if (result.initiative >= 1) {
				withInitiative += 1;
				expect(result.playerDamage).toBe(2);
			} else {
				without += 1;
				expect(result.playerDamage).toBe(0);
			}
		}
		expect(withInitiative).toBeGreaterThan(0);
		expect(without).toBeGreaterThan(0);
	});

	it('when summoned or discarded: gains nothing; face-down: inactive', () => {
		expect(fire({ 'Hero Ivern': 1 }, 'onSpiritDiscard').player.attackDice.length).toBe(0);
		expect(fire({ 'Hero Ivern': 1 }, 'onSpiritSummon').player.attackDice.length).toBe(0);
		const { player } = fire({ 'Hero Ivern': 1 }, 'onInitiative', {
			player: { initiative: 2, spirits: [spirit(1, { 'Hero Ivern': 1 }, { faceDown: true })] }
		});
		expect(player.combatDamageBonus).toBe(0);
	});
});
