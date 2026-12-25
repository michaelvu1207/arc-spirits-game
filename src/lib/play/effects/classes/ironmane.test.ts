/**
 * Hero Ironmane — "If you are Good, in Combat, if you have 0 initiative, reduce incoming damage by
 * 2." (Michael, 2026-12-23.) Earlier that day: an Initiative Die for 4 other spirits discarded on a
 * Rest; from 2026-12-15: for 5 spirits discarded in one round; until then a monster draw at the
 * Arcane Abyss could be used as a battle action.
 */

import { describe, it, expect } from 'vitest';
import { applyTrigger } from '../apply';
import { fightMonster, resolveEncounterCombat, takeDamage } from '../../combat';
import { DRAW_AS_BATTLE } from '../../locationInteractions';
import { loadLocalDesignCatalog } from '../../agents/catalog';
import { buildRulesBrief } from '../../agents/rulesBrief';
import { ability, IRONMANE_REDUCTION } from './ironmane';
import { makePlayer, makeState, spirit } from './testHelpers';
import type { MonsterState, PrivatePlayerState } from '../../types';

const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1);
const monster = (hp: number, damage: number): MonsterState =>
	({ id: 'm', name: 'Test Monster', hp, maxHp: hp, damage, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 }) as unknown as MonsterState;
const LINE = 'Hero Ironmane: you have 0 initiative — take 2 less damage.';
const ironmane = (over: Partial<PrivatePlayerState> = {}, faceDown = false) =>
	makePlayer({ barrier: 20, maxBarrier: 20, spirits: [spirit(1, { 'Hero Ironmane': 1 }, { faceDown })], monsterHand: [monster(99, 6)], ...over });

describe('Hero Ironmane (0 initiative: each hit is 2 less)', () => {
	it('the number and the event', () => {
		expect(IRONMANE_REDUCTION).toBe(2);
		expect(ability.map((x) => x.on)).toEqual(['onTakeDamage']);
	});

	it('a monster fight: with 0 initiative the hit of 6 is 4; with 1 initiative it stays 6', () => {
		const seen = new Set<number>();
		for (const seed of SEEDS) {
			const p = ironmane();
			const result = fightMonster(makeState(p, {}, seed), 'Red', undefined, 0)!;
			seen.add(result.initiative);
			expect(result.barrierLost).toBe(result.initiative === 0 ? 4 : 6);
			expect(result.log.includes(LINE)).toBe(result.initiative === 0);
		}
		expect([...seen].sort()).toEqual([0, 1]);
	});

	it('a hit of 2 or less does nothing with 0 initiative', () => {
		let zero = 0;
		for (const seed of SEEDS.slice(0, 60)) {
			const p = ironmane({ monsterHand: [monster(99, 2)] });
			const result = fightMonster(makeState(p, {}, seed), 'Red', undefined, 0)!;
			if (result.initiative !== 0) continue;
			zero += 1;
			expect(result.barrierLost).toBe(0);
		}
		expect(zero).toBeGreaterThan(5);
	});

	it('nothing while Corrupt or Fallen, or while the Hero is face-down or not on the board', () => {
		const cases: PrivatePlayerState[] = [];
		for (const seed of SEEDS.slice(0, 60)) {
			for (const p of [ironmane({ statusLevel: 2, statusToken: 'Corrupt' }), ironmane({ statusLevel: 3, statusToken: 'Fallen' }), ironmane({}, true), ironmane({ spirits: [spirit(1, { Beast: 1 })] })]) {
				const result = fightMonster(makeState(p, {}, seed), 'Red', undefined, 0)!;
				// A monster card deals less to nobody here: the full 6 lands whatever the initiative.
				expect(result.barrierLost).toBe(6);
				cases.push(p);
			}
		}
		expect(cases.length).toBe(240);
	});

	it('Tainted is Good: it works', () => {
		let zero = 0;
		for (const seed of SEEDS.slice(0, 60)) {
			const p = ironmane({ statusLevel: 1, statusToken: 'Tainted' });
			const result = fightMonster(makeState(p, {}, seed), 'Red', undefined, 0)!;
			if (result.initiative === 0) zero += 1;
			expect(result.barrierLost).toBe(result.initiative === 0 ? 4 : 6);
		}
		expect(zero).toBeGreaterThan(5);
	});

	it('between players: the attacked side with 0 initiative takes 2 less', () => {
		const seen = new Set<number>();
		for (const seed of SEEDS) {
			const r = makePlayer({ statusLevel: 3, statusToken: 'Fallen', navigationDestination: 'Forest Region', barrier: 20, maxBarrier: 20, spirits: [spirit(1, { Beast: 5 })] });
			const b = makePlayer({ playerColor: 'Blue', navigationDestination: 'Forest Region', barrier: 20, maxBarrier: 20, spirits: [spirit(1, { 'Hero Ironmane': 1 })] });
			const combat = resolveEncounterCombat(makeState(r, { Blue: b }, seed), undefined, ['Red'], ['Blue']);
			const own = combat.sides.find((s) => s.seat === 'Blue')!.initiative;
			seen.add(own);
			expect(20 - b.barrier).toBe(own === 0 ? 3 : 5);
		}
		expect([...seen].sort()).toEqual([0, 1]);
	});

	it('a hit outside a combat is not reduced', () => {
		const p = ironmane();
		expect(takeDamage(p, 6, { state: makeState(p), seat: 'Red' }, []).barrierLost).toBe(6);
	});

	it('gives no Initiative Die and no Rest card any more', () => {
		const p = makePlayer({ spirits: [spirit(1, { 'Hero Ironmane': 1 }), ...[2, 3, 4, 5, 6].map((n) => spirit(n, { Beast: 1 }))] });
		applyTrigger(makeState(p), 'Red', 'onRest', []);
		expect(p.pendingDecisions).toEqual([]);
		expect(p.extraInitiativeDice ?? 0).toBe(0);
	});

	it('no longer turns a monster draw into a battle action', () => {
		const p = ironmane();
		applyTrigger(makeState(p), 'Red', 'onNavigate', [], {});
		expect(p.extraActions?.[DRAW_AS_BATTLE] ?? 0).toBe(0);
	});

	it('the game data and the rules text', () => {
		const brief = buildRulesBrief(loadLocalDesignCatalog('data'));
		expect(brief).toContain('- Hero Ironmane: (1) If you are Good, in [Combat], if you have 0 initiative, reduce incoming damage by 2.');
		expect(brief).toContain('You roll your initiative die: if it shows your status you have 1 initiative.');
		expect(brief).not.toContain('from Hero Ironmane');
	});
});
