import { describe, expect, it } from 'vitest';
import { fire, makePlayer, makeState, spirit } from './testHelpers';
import { fightMonster, resolveEncounterCombat } from '../../combat';
import { MERCENARY_INITIATIVE_DAMAGE, ability } from './darkFighter';
import type { MonsterState, PrivatePlayerState } from '../../types';

/** Assassin (Shadow Fighter) — "In combat, if you have at least 1 initiative, deal 5 more damage."
 *  (Michael, 2026-12-05: "moon mercenary should be gain 5 damage if you have the initiative".) */

const monster = (hp: number): MonsterState =>
	({ id: 'm', name: 'Test Monster', hp, maxHp: hp, damage: 0, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 }) as unknown as MonsterState;

describe('Shadow Fighter', () => {
	it('with at least 1 initiative: 5 more damage', () => {
		const { player, log } = fire({ 'Shadow Fighter': 1 }, 'onInitiative', { player: { initiative: 1 } });
		expect(MERCENARY_INITIATIVE_DAMAGE).toBe(5);
		expect(player.combatDamageBonus).toBe(5);
		expect(log).toContain('Shadow Fighter: you have at least 1 initiative — 5 more damage.');
	});

	it('with 0 initiative, or face-down: nothing; a Power does not matter any more', () => {
		expect(fire({ 'Shadow Fighter': 1 }, 'onInitiative', { player: { initiative: 0, navigationPower: 'forest-bounty' } as never }).player.combatDamageBonus).toBe(0);
		expect(fire({ 'Shadow Fighter': 1 }, 'inCombat', { player: { initiative: 1, navigationPower: 'forest-bounty' } as never }).player.combatDamageBonus).toBe(0);
		const down = fire({ 'Shadow Fighter': 1 }, 'onInitiative', {
			player: { initiative: 1, spirits: [spirit(1, { 'Shadow Fighter': 1 }, { faceDown: true })] }
		});
		expect(down.player.combatDamageBonus).toBe(0);
	});

	it('it is the only ability: no Power for a defeated monster or a corrupted player', () => {
		expect(ability.map((a) => a.on)).toEqual(['onInitiative']);
		const red = makePlayer({ spirits: [spirit(1, { 'Shadow Fighter': 1 })], barrier: 10, maxBarrier: 10, monsterHand: [monster(1)], attackDice: [{ instanceId: 'd', tier: 'exalted' }] });
		const result = fightMonster(makeState(red), 'Red', undefined, 0)!;
		expect(result.killed).toBe(true);
		expect(red.powerInventory ?? []).toEqual([]);
	});

	it('against a monster the damage follows the initiative die', () => {
		const seen = new Set<number>();
		for (let seed = 1; seed <= 40; seed += 1) {
			const me = makePlayer({ spirits: [spirit(1, { 'Shadow Fighter': 1 })], barrier: 10, maxBarrier: 10, monsterHand: [monster(50)] });
			const result = fightMonster(makeState(me, {}, seed), 'Red', undefined, 0)!;
			expect(result.playerDamage).toBe(result.initiative >= 1 ? 5 : 0);
			seen.add(result.playerDamage);
		}
		expect([...seen].sort()).toEqual([0, 5]);
	});

	/** Fallen Red (the Shadow Fighter's owner) attacks Blue; both have no attack dice. */
	function pvp(seed: number, red: Partial<PrivatePlayerState> = {}) {
		const r = makePlayer({
			statusLevel: 3,
			statusToken: 'Fallen',
			navigationDestination: 'Forest Region',
			barrier: 10,
			maxBarrier: 10,
			spirits: [spirit(1, { 'Shadow Fighter': 1 })],
			...red
		});
		const b = makePlayer({ playerColor: 'Blue', navigationDestination: 'Forest Region', barrier: 10, maxBarrier: 10 });
		const combat = resolveEncounterCombat(makeState(r, { Blue: b }, seed), undefined, ['Red'], ['Blue']);
		return { r, b, combat };
	}

	it('against a player: 5 damage when the side has at least 1 initiative, also when both sides have 1', () => {
		const dealt = new Set<number>();
		for (let seed = 1; seed <= 40; seed += 1) {
			const { r, b, combat } = pvp(seed);
			const expected = (r.initiative ?? 0) >= 1 ? 5 : 0;
			expect(10 - b.barrier).toBe(expected);
			expect(combat.log.some((l) => l.startsWith('Shadow Fighter: you have at least 1 initiative'))).toBe(expected === 5);
			dealt.add(expected);
		}
		expect([...dealt].sort()).toEqual([0, 5]);
	});
});
