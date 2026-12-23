/**
 * A corruption from Pure or from Tainted costs 1 spirit fewer (Michael, 2026-12-23: "reduce the spirits
 * sacrificed by 1 for pure -> tainted and tainted -> corrupt"). The usual descent: no spirit, 1 spirit,
 * 3 spirits, then 4 for each corruption while Fallen.
 *
 *   npx vitest run src/lib/play/earlyCorruption.test.ts
 */

import { describe, expect, it } from 'vitest';
import { takeDamage } from './combat';
import { EARLY_CORRUPTION_FEWER_SACRIFICES, SACRIFICE_MAX, earlyCorruptionFewer } from './rules';
import { loadLocalDesignCatalog } from './agents/catalog';
import { buildRulesBrief } from './agents/rulesBrief';
import { makePlayer, spirit } from './effects/classes/testHelpers';
import type { PrivatePlayerState } from './types';

const STATUS = ['Pure', 'Tainted', 'Corrupt', 'Fallen'];
const board = (n: number) => Array.from({ length: n }, (_, i) => spirit(i + 1, {}));
const at = (statusLevel: number, corruptionCount: number, over: Partial<PrivatePlayerState> = {}) =>
	makePlayer({ statusLevel, statusToken: STATUS[statusLevel], corruptionCount, barrier: 1, maxBarrier: 6, spirits: board(6), ...over });
const owed = (p: PrivatePlayerState) => p.pendingCorruptionDiscard?.count ?? 0;

describe('a corruption from Pure or Tainted costs 1 spirit fewer', () => {
	it('the numbers', () => {
		expect(EARLY_CORRUPTION_FEWER_SACRIFICES).toBe(1);
		expect([0, 1, 2, 3].map(earlyCorruptionFewer)).toEqual([1, 1, 0, 0]);
		expect(SACRIFICE_MAX).toBe(4);
	});

	it('the usual descent: none, 1, 3, then 4 while Fallen', () => {
		const costs: number[] = [];
		for (const [status, count] of [[0, 0], [1, 1], [2, 2], [3, 3], [3, 4]] as const) {
			const p = at(status, count);
			const r = takeDamage(p, 9);
			expect(r.corrupted).toBe(true);
			expect(p.barrier).toBe(6); // Barrier is restored as before
			costs.push(owed(p));
		}
		expect(costs).toEqual([0, 1, 3, 4, 4]);
	});

	it('Pure to Tainted: status moves, nothing is owed, no spirit leaves', () => {
		const p = at(0, 0);
		takeDamage(p, 9);
		expect([p.statusLevel, p.corruptionCount, p.pendingCorruptionDiscard ?? null, p.spirits.length]).toEqual([1, 1, null, 6]);
	});

	it('a player moved back toward Pure: the count goes on, the step from Tainted still costs 1 fewer', () => {
		// Corrupted twice, then un-corrupted to Tainted (Fairy Queen): the next corruption is the 3rd, from Tainted.
		const p = at(1, 2);
		takeDamage(p, 9);
		expect([p.statusLevel, p.corruptionCount, owed(p)]).toEqual([2, 3, 2]);
	});

	it('Moon Cultist (2 fewer) and this rule add up, never below 0', () => {
		const cultist = () => spirit(7, { 'Moon Cultist': 1 }, { name: 'Moon Cultist' });
		const tainted = at(1, 1, { spirits: [...board(5), cultist()] });
		takeDamage(tainted, 9);
		expect(owed(tainted)).toBe(0); // 2 - 2 - 1
		const corrupt = at(2, 2, { spirits: [...board(5), cultist()] });
		takeDamage(corrupt, 9);
		expect(owed(corrupt)).toBe(1); // 3 - 2
	});

	it('while Fallen a missing spirit still costs 1 VP', () => {
		const p = at(3, 3, { spirits: board(1), victoryPoints: 10 });
		takeDamage(p, 9);
		expect([owed(p), p.victoryPoints]).toEqual([1, 7]); // owes 4, has 1 spirit: 3 VP
	});

	it('the rules the players read say it', () => {
		const brief = buildRulesBrief(loadLocalDesignCatalog('data'));
		expect(brief).toContain('Pure to Tainted costs no spirit, Tainted to Corrupt costs 1 spirit, Corrupt to Fallen costs 3 spirits, and every corruption while you are already Fallen costs 4 spirits.');
		expect(brief).not.toContain('1 for your 1st corruption, 2 for the 2nd');
	});
});
