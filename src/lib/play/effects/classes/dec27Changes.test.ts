/**
 * Michael, 27 December 2026 (balance thread):
 *  - "increase the cost of star aligner to 5 of any rune", then "or actually keep star aligner at 4 runes, but remove the
 *    arcane attack dice that it gives"
 *  - "increase the cost of ocean princess by 1 rune" (2 Water Runes until then; the third is a Water Rune too)
 *
 *   npx vitest run src/lib/play/effects/classes/dec27Changes.test.ts
 */
import { describe, expect, it } from 'vitest';
import { loadLocalDesignCatalog } from '../../agents/catalog';
import { buildRulesBrief } from '../../agents/rulesBrief';

const now = loadLocalDesignCatalog('data');
const brief = buildRulesBrief(now);
const line = (name: string) => brief.split('\n').find((l) => l.startsWith(`- ${name}; `));
const cost = (name: string) => {
	const awaken = now.spirits.find((s) => s.name === name)!.awaken;
	return awaken?.kind === 'rune_cost' ? awaken.mats.map((m) => [m.name, m.count, m.wildcard]) : awaken;
};

describe('awakening costs of 27 December 2026', () => {
	it('Star Aligner: still 4 runes of any kind, and her text gives no Arcane Attack Dice', () => {
		expect(cost('Star Aligner')).toEqual([[expect.any(String), 4, true]]);
		expect(line('Star Aligner')).toBe('- Star Aligner; 7; Sun; Star Aligner; 4× Any Rune');
		expect(brief).toContain("- Star Aligner: (1) In [Combat], when your side's rolled attack dice values sum to an even number, double your side's dice damage.");
	});
	it('Ocean Princess: 3 Water Runes', () => {
		expect(cost('Ocean Princess')).toEqual([['Water Rune', 3, false]]);
		expect(line('Ocean Princess')).toBe('- Ocean Princess; 7; Water Region; Ocean Princess; 3× Water Rune');
	});
	it('Fire Fox: 2 Fire Runes', () => {
		expect(cost('Fire Fox')).toEqual([['Fire Rune', 2, false]]);
	});
});
