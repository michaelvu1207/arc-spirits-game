import { describe, expect, it } from 'vitest';
import { fire, makePlayer, makeState, spirit } from './testHelpers';
import { fightMonster, resolveEncounterCombat } from '../../combat';
import { SHADOW_FIGHTER_NO_INITIATIVE_DAMAGE, ability } from './darkFighter';
import type { MonsterState, PrivatePlayerState } from '../../types';

/** Assassin (Shadow Fighter) — "In [Combat], if you have 0 initiative, deal 3 more damage."
 *  (Michael, 2026-12-26: "shadow fighter should be that if you have 0 initiative, deal 3 more damage
 *  instead of its current ability". Until then: 5 more damage with at least 1 initiative.) */

const monster = (hp: number): MonsterState =>
	({ id: 'm', name: 'Test Monster', hp, maxHp: hp, damage: 0, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 }) as unknown as MonsterState;

describe('Shadow Fighter', () => {
	it('with 0 initiative: 3 more damage', () => {
		const { player, log } = fire({ 'Shadow Fighter': 1 }, 'onInitiative', { player: { initiative: 0 } });
		expect(SHADOW_FIGHTER_NO_INITIATIVE_DAMAGE).toBe(3);
		expect(player.combatDamageBonus).toBe(3);
		expect(log).toContain('Shadow Fighter: you have 0 initiative — 3 more damage.');
	});

	it('with 1 or more initiative, or face-down: nothing (the old 5 damage with initiative is gone)', () => {
		for (const initiative of [1, 2]) expect(fire({ 'Shadow Fighter': 1 }, 'onInitiative', { player: { initiative } }).player.combatDamageBonus).toBe(0);
		expect(fire({ 'Shadow Fighter': 1 }, 'inCombat', { player: { initiative: 0 } }).player.combatDamageBonus).toBe(0);
		const down = fire({ 'Shadow Fighter': 1 }, 'onInitiative', {
			player: { initiative: 0, spirits: [spirit(1, { 'Shadow Fighter': 1 }, { faceDown: true })] }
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

	it('against a monster the damage follows the initiative die: 3 with 0 initiative, 0 with 1', () => {
		const seen = new Set<number>();
		for (let seed = 1; seed <= 40; seed += 1) {
			const me = makePlayer({ spirits: [spirit(1, { 'Shadow Fighter': 1 })], barrier: 10, maxBarrier: 10, monsterHand: [monster(50)] });
			const result = fightMonster(makeState(me, {}, seed), 'Red', undefined, 0)!;
			expect(result.playerDamage).toBe(result.initiative >= 1 ? 0 : 3);
			seen.add(result.playerDamage);
		}
		expect([...seen].sort()).toEqual([0, 3]);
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

	it('against a player: 3 damage when the side has 0 initiative, nothing when it has 1', () => {
		const dealt = new Set<number>();
		for (let seed = 1; seed <= 40; seed += 1) {
			const { r, b, combat } = pvp(seed);
			const expected = (r.initiative ?? 0) >= 1 ? 0 : 3;
			expect(10 - b.barrier).toBe(expected);
			expect(combat.log.some((l) => l.startsWith('Shadow Fighter: you have 0 initiative'))).toBe(expected === 3);
			dealt.add(expected);
		}
		expect([...dealt].sort()).toEqual([0, 3]);
	});
});
