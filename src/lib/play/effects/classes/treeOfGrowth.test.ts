import { describe, expect, it } from 'vitest';
import { makePlayer, makeState, spirit } from './testHelpers';
import { applyTrigger } from '../apply';
import { fightMonster, resolveEncounterCombat } from '../../combat';
import { upgradeDice } from '../actions';
import { loadLocalDesignCatalog } from '../../agents/catalog';
import { buildRulesBrief } from '../../agents/rulesBrief';
import { ability } from './treeOfGrowth';
import type { MonsterState, PrivatePlayerState } from '../../types';

// Root Druid — "Each Awakening phase, restore Barrier equal to half the damage you dealt in Combat
// this round (rounded down)." Awakening cost 3 Forest runes. (Michael, 2026-12-23. From 2026-12-15
// to that day: one Exalted die from the supply for each die upgraded to Exalted.)

const druid = (over: Partial<PrivatePlayerState> = {}, faceDown = false) =>
	makePlayer({ barrier: 2, maxBarrier: 20, spirits: [spirit(1, { 'Root Druid': 1 }, { faceDown })], ...over });
const awakeningPhase = (p: PrivatePlayerState) => {
	const log: string[] = [];
	applyTrigger(makeState(p), 'Red', 'awakeningPhase', log, {});
	return log;
};
const monster = (hp: number, damage = 0): MonsterState =>
	({ id: 'm', name: 'Test Monster', hp, maxHp: hp, damage, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 }) as unknown as MonsterState;

describe('Root Druid', () => {
	it('restores half the damage dealt this round in the Awakening phase', () => {
		expect(ability.map((x) => x.on)).toEqual(['awakeningPhase']);
		const p = druid({ damageDealtThisRound: 12 });
		const log = awakeningPhase(p);
		expect(p.barrier).toBe(8);
		expect(log).toContain('Root Druid: you dealt 12 damage this round — restore 6 Barrier.');
	});

	it('rounds down: 7 damage restores 3, 1 damage restores nothing', () => {
		const seven = druid({ damageDealtThisRound: 7 });
		awakeningPhase(seven);
		expect(seven.barrier).toBe(5);
		const one = druid({ damageDealtThisRound: 1 });
		expect(awakeningPhase(one)).toEqual([]);
		expect(one.barrier).toBe(2);
	});

	it('no damage dealt: nothing', () => {
		const p = druid();
		expect(awakeningPhase(p)).toEqual([]);
		expect(p.barrier).toBe(2);
	});

	it('never above Max Barrier', () => {
		const p = druid({ barrier: 8, maxBarrier: 10, damageDealtThisRound: 30 });
		awakeningPhase(p);
		expect(p.barrier).toBe(10);
		expect(p.brokenBarrier).toBe(0);
	});

	it('nothing while Root Druid is face-down or not on the board', () => {
		const faceDown = druid({ damageDealtThisRound: 12 }, true);
		awakeningPhase(faceDown);
		expect(faceDown.barrier).toBe(2);
		const none = makePlayer({ barrier: 2, maxBarrier: 20, damageDealtThisRound: 12, spirits: [spirit(1, { Beast: 1 })] });
		awakeningPhase(none);
		expect(none.barrier).toBe(2);
	});

	it('works for an Evil player too (the text has no status condition)', () => {
		const p = druid({ statusLevel: 3, statusToken: 'Fallen', damageDealtThisRound: 10 });
		awakeningPhase(p);
		expect(p.barrier).toBe(7);
	});

	it('a monster fight adds the damage of the attack, also the part above the Barrier the monster had left', () => {
		// 9 Beast traits and no dice deal exactly 9 damage.
		const p = makePlayer({ barrier: 20, maxBarrier: 20, spirits: [spirit(1, { Beast: 9 }), spirit(2, { 'Root Druid': 1 })], monsterHand: [monster(30), monster(4)] });
		const state = makeState(p);
		expect(fightMonster(state, 'Red', undefined, 0)!.playerDamage).toBe(9);
		expect(p.damageDealtThisRound).toBe(9);
		expect(fightMonster(state, 'Red', undefined, 1)!.killed).toBe(true);
		expect(p.damageDealtThisRound).toBe(18);
		p.barrier = 2;
		applyTrigger(state, 'Red', 'awakeningPhase', [], {});
		expect(p.barrier).toBe(11);
	});

	it('an attack between players adds each attacker\'s own damage', () => {
		for (let seed = 1; seed <= 10; seed += 1) {
			const r = makePlayer({ statusLevel: 3, statusToken: 'Fallen', navigationDestination: 'Forest Region', barrier: 20, maxBarrier: 20, spirits: [spirit(1, { Beast: 4 })] });
			const b = makePlayer({ playerColor: 'Blue', navigationDestination: 'Forest Region', barrier: 20, maxBarrier: 20, spirits: [spirit(1, { Beast: 3 })] });
			resolveEncounterCombat(makeState(r, { Blue: b }, seed), undefined, ['Red'], ['Blue']);
			expect(r.damageDealtThisRound).toBe(4);
			expect(b.damageDealtThisRound).toBe(3);
			expect(b.barrier).toBe(16);
			expect(r.barrier).toBe(17);
		}
	});

	it('the old rule is gone: an upgrade to Exalted gives no die from the supply', () => {
		const p = druid({ attackDice: [{ instanceId: 'd0', tier: 'enchanted' }] });
		upgradeDice(p, 1, []);
		expect(p.attackDice.map((d) => d.tier)).toEqual(['exalted']);
	});

	it('the game data: the new text, and 3 Forest runes to awaken', () => {
		const brief = buildRulesBrief(loadLocalDesignCatalog('data'));
		expect(brief).toContain('- Root Druid: (1) Each [Awakening] phase, restore [Barrier] equal to half the damage you dealt in [Combat] this round (rounded down).');
		const line = brief.split('\n').find((l) => l.startsWith('- Root Druid; '))!;
		expect(line).toMatch(/^- Root Druid; 7; Forest Region; Root Druid; 3× \S+ Rune$/);
		expect(line).toBe(brief.split('\n').find((l) => l.startsWith('- Elk Guardian; '))!.replace('Elk Guardian', 'Root Druid').replace('Elk Guardian', 'Root Druid').replace('2×', '3×'));
	});
});
