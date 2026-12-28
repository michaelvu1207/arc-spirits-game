/**
 * Sharpshooter (Hero Ivern): "If you are Good, in Combat, if you have at least 1 initiative, deal
 * 1 more damage. If you don't, reduce incoming damage by 1." (Michael, 2026-12-05 for the damage,
 * 2026-12-24 for the reduction, 2026-12-27 "have hero ivern deal +1 additional damage instead of 2".) The damage fires when the initiative of the combat is known, the
 * reduction when a hit of that combat lands.
 */

import { describe, it, expect } from 'vitest';
import { fire, makePlayer, makeState, spirit } from './testHelpers';
import { IVERN_INITIATIVE_DAMAGE } from '../../rules';
import { ability, IVERN_REDUCTION } from './sharpshooter';
import { loadLocalDesignCatalog } from '../../agents/catalog';
import { buildRulesBrief } from '../../agents/rulesBrief';
import { fightMonster } from '../../combat';
import type { MonsterState } from '../../types';

const monster = (hp: number): MonsterState =>
	({ id: 'm', name: 'Test Monster', hp, maxHp: hp, damage: 0, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 }) as unknown as MonsterState;

describe('Hero Ivern', () => {
	it('with at least 1 initiative: 1 more damage', () => {
		const { player, log } = fire({ 'Hero Ivern': 1 }, 'onInitiative', { player: { initiative: 1 } });
		expect(player.combatDamageBonus).toBe(IVERN_INITIATIVE_DAMAGE);
		expect(IVERN_INITIATIVE_DAMAGE).toBe(1);
		expect(log).toContain('Hero Ivern: you have at least 1 initiative — 1 more damage.');
		expect(fire({ 'Hero Ivern': 1 }, 'onInitiative', { player: { initiative: 3 } }).player.combatDamageBonus).toBe(1);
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
				expect(result.playerDamage).toBe(1);
			} else {
				without += 1;
				expect(result.playerDamage).toBe(0);
			}
		}
		expect(withInitiative).toBeGreaterThan(0);
		expect(without).toBeGreaterThan(0);
	});

	it('with 0 initiative each hit of the combat is 1 less; with 1 initiative it is not (never both halves)', () => {
		expect(IVERN_REDUCTION).toBe(1);
		expect(ability.map((x) => x.on)).toEqual(['onInitiative', 'onTakeDamage']);
		const hitting = (hp: number, damage: number): MonsterState => ({ ...monster(hp), damage }) as MonsterState;
		const seen = new Set<number>();
		for (let seed = 1; seed <= 80; seed += 1) {
			const me = makePlayer({ spirits: [spirit(1, { 'Hero Ivern': 1 })], barrier: 20, maxBarrier: 20, monsterHand: [hitting(99, 5)] });
			const result = fightMonster(makeState(me, {}, seed), 'Red', undefined, 0)!;
			seen.add(result.initiative);
			expect(result.barrierLost).toBe(result.initiative === 0 ? 4 : 5);
			expect(result.playerDamage).toBe(result.initiative === 0 ? 0 : 1);
			expect(result.log.includes('Hero Ivern: you have 0 initiative — take 1 less damage.')).toBe(result.initiative === 0);
		}
		expect([...seen].sort()).toEqual([0, 1]);
	});

	it('nothing while Evil, face-down, or for a hit outside a combat', () => {
		for (let seed = 1; seed <= 40; seed += 1) {
			for (const me of [
				makePlayer({ statusLevel: 2, statusToken: 'Corrupt', spirits: [spirit(1, { 'Hero Ivern': 1 })], barrier: 20, maxBarrier: 20, monsterHand: [{ ...monster(99), damage: 5 } as MonsterState] }),
				makePlayer({ spirits: [spirit(1, { 'Hero Ivern': 1 }, { faceDown: true })], barrier: 20, maxBarrier: 20, monsterHand: [{ ...monster(99), damage: 5 } as MonsterState] })
			]) {
				const result = fightMonster(makeState(me, {}, seed), 'Red', undefined, 0)!;
				expect(result.barrierLost).toBe(5);
				expect(result.playerDamage).toBe(0);
			}
		}
		const { player } = fire({ 'Hero Ivern': 1 }, 'onTakeDamage', { player: { initiative: 0 } });
		expect(player.damageReduction ?? 0).toBe(0);
	});

	it('the game data and the rules the players read carry the new text', () => {
		const brief = buildRulesBrief(loadLocalDesignCatalog());
		expect(brief).toContain("- Hero Ivern: (1) If you are Good, in [Combat], if you have at least 1 initiative, deal 1 more damage. If you don't, reduce incoming damage by 1.");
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
