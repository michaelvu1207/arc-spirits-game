import { describe, it, expect } from 'vitest';
import { fightMonster, mysticInitiative, resolveEncounterCombat } from '../../combat';
import { MYSTIC_INITIATIVE, MYSTIC_INITIATIVE_AT } from '../../rules';
import { loadLocalDesignCatalog } from '../../agents/catalog';
import { buildRulesBrief } from '../../agents/rulesBrief';
import { ability } from './soulWeaver';
import { makePlayer, makeState, spirit } from './testHelpers';

describe('Mystic', () => {
	it('uses engine-owned behavior for all five breakpoints', () => {
		expect(ability).toEqual([]);
	});

	it('is covered by runtime, combat, and augment-capacity tests', () => {
		// Redraw: runtime; corruption potential + simultaneous combat: combat;
		// two-augment capacity: augments. This test prevents stale trigger effects.
		expect(ability).toHaveLength(0);
	});
});

// Michael, 2026-12-26: "create a mystic 5 trait, it should grant +1 initiative in combat".
describe('Mystic (5): in combat, gain 1 initiative', () => {
	const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
	const card = () =>
		({ id: 'm', name: 'Test Monster', hp: 500, maxHp: 500, damage: 0, initiative: 0, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 }) as never;
	const mystics = (count: number, patch: Record<string, unknown> = {}) =>
		makePlayer({ barrier: 10, maxBarrier: 10, spirits: [spirit(1, { Mystic: count })], monsterHand: [card()], ...patch });

	it('the numbers, the card text', () => {
		expect([MYSTIC_INITIATIVE_AT, MYSTIC_INITIATIVE]).toEqual([5, 1]);
		const brief = buildRulesBrief(loadLocalDesignCatalog('data'));
		expect(brief).toContain('(5) In [Combat], gain 1 initiative. In addition to (1), (2), (3) and (4).');
	});
	it('5 or more awake Mystic traits give it; 4 do not; a face-down spirit does not count; a placed Mystic augment does', () => {
		expect([4, 5, 6].map((n) => mysticInitiative(mystics(n)))).toEqual([0, 1, 1]);
		expect(mysticInitiative(makePlayer({ spirits: [spirit(1, { Mystic: 5 }, { faceDown: true })] }))).toBe(0);
		const withAugment = makePlayer({
			spirits: [spirit(1, { Mystic: 4 })],
			spiritAugmentAttachments: [{ spiritSlotIndex: 1, className: 'Mystic' }] as never
		});
		expect(mysticInitiative(withAugment)).toBe(1);
	});
	it('against a monster: with 5 Mystic the player always has 1 more than the dice gave', () => {
		const seen = new Set<number>();
		for (const seed of SEEDS) {
			const five = fightMonster(makeState(mystics(5), {}, seed), 'Red')!;
			const four = fightMonster(makeState(mystics(4), {}, seed), 'Red')!;
			expect(five.initiative).toBeGreaterThanOrEqual(1);
			expect(five.log.some((l) => l === 'Mystic (5): you gain 1 initiative.')).toBe(true);
			expect(four.log.some((l) => l.startsWith('Mystic (5)'))).toBe(false);
			seen.add(five.initiative);
		}
		expect([...seen].sort()).toEqual([1, 2]); // 1 from Mystic (5), and 1 more when the die hits
	});
	it('between players: it is added to the side\'s initiative', () => {
		for (const seed of SEEDS) {
			const here = { navigationDestination: 'Forest Region' as const, monsterHand: [] };
			const red = mystics(5, { ...here, statusLevel: 3, statusToken: 'Fallen' });
			const blue = makePlayer({ ...here, playerColor: 'Blue', barrier: 10, maxBarrier: 10 });
			const combat = resolveEncounterCombat(makeState(red, { Blue: blue }, seed), undefined, ['Red'], ['Blue']);
			expect(combat.sides.find((s) => s.seat === 'Red')!.initiative).toBeGreaterThanOrEqual(1);
			expect(combat.log).toContain('Mystic (5): Red gains 1 initiative.');
		}
	});
});
