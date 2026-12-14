import { describe, expect, test } from 'vitest';
import type { GameLocationRewardRow, MatSlotSnapshot } from '$lib/types';
import {
	buildLocationInteractions,
	canAfford,
	eligibleCostSlots,
	locationCostRequiresSelection,
	matchRewardCost,
	meaningFor,
	type CostRequirement
} from './locationInteractions';

// Real reward-row icon ids + origin ids (icon pool). The rows below are sample rows in the
// shapes the game uses (free gains, origin-rune trades, any-basic-rune trades, "or" gains);
// the game's own rows are in regionRules.ts.
const SUMMON = '76e58219-e805-4b94-acf4-6d62dfe4c515';
const ABYSS = '12ff8ffe-20cb-4a86-a493-5e4ff8b9dc3e';
const TRAIN = 'bdded3f5-e405-4b68-b63a-9f5c2139beea';
const CULTIVATE = '60e40dd5-c3cc-4f26-9aa3-2043b4106ade';
const BARRIER = '6746f875-a1bc-453c-94b5-718d6ebeb025';
const AVATAR_BARRIER = '16daf8be-6ae0-4ace-b70c-cbb30e357664';
const ANY_RUNE = '36aab6c9-b98c-4e84-b097-e743f45dde82';
// Origin-rune reward tokens + their origin ids.
const TIDAL = '4d34484d-4345-448d-b192-a425841ddbc4';
const MOON_TIDE_ORIGIN = '294cee31-a7ac-4292-9b61-d4293c05c146';
const CYBER = '87d1f1ad-9c0a-4a65-bb2b-16acebc2d019';
const CYBER_ORIGIN = 'fa7db249-d99d-4c1d-a37d-9027c9f5a31e';
const FOREST = '8dd2b283-122b-4965-9184-f1f84e1216f4';
const FLORAL_ORIGIN = 'ad555f03-9b89-4a71-a47c-464fd67d2c05';
const LANTERN = '7248cdca-9b03-4951-bfba-a4d17f7b97c8';
const LANTERN_ORIGIN = '178449e9-cc6b-45ab-8522-5183fe1d9307';
// Special runes: class-linked ones (Elementalist/Mystic/Swordsman/Support/Animal/Cursed Spirit)
// are spirit AUGMENTS. The icons of the removed relics (Teapot/Magnet/Flower/Firecracker and
// "Any relic"; relics left the game on 2026-12-14) have no meaning any more.
const REMOVED_RELIC_ICONS = [
	'6a85e06a-52cc-483c-aa59-38395a377307', // Any relic
	'c8ef5d48-2289-4fee-a34d-b041d3e8bea6', // Cleansing Teapot
	'ca4df196-67fb-4507-973d-1dfac277953d', // Diamond
	'75134075-3347-49de-a740-eb99d20b1f1a', // Flower
	'895144a1-e0f6-4bdc-a4db-322423f1b922' // Firecracker
];
const SORCERER = 'c9b3225f-c8a9-4aa8-8e43-56c39cf68974';
const STRATEGIST = '88facdb6-3374-4891-af8a-fca2e81b79ef';
const SWORDSMAN = 'de816c21-aa17-4e41-9217-20511c11e9c9';
const SUPPORT = '66525fe8-e375-4473-b1c3-88d3c9fd2b1c';
const ANIMAL = '40934631-35fc-4936-943a-c607a9c607be';
const CURSED_SPIRIT = 'faa39f61-98ec-4f63-a873-766dc4e111f3';

// ── Sample location reward rows ─────────────────────────────────────────────────
const CYBER_CITY_ROWS: GameLocationRewardRow[] = [
	{ type: 'trade', cost_icon_ids: [CYBER], gain_icon_ids: [ABYSS] },
	{ type: 'trade', cost_icon_ids: [ANY_RUNE], gain_icon_ids: [{ kind: 'or', icon_ids: [SORCERER, STRATEGIST] }] },
	{ type: 'trade', cost_icon_ids: [CYBER, CYBER], gain_icon_ids: [AVATAR_BARRIER] }
];

const FLORAL_PATCH_ROWS: GameLocationRewardRow[] = [
	{ type: 'trade', cost_icon_ids: [ANY_RUNE], gain_icon_ids: [AVATAR_BARRIER] },
	{ type: 'trade', cost_icon_ids: [FOREST, FOREST], gain_icon_ids: [BARRIER, BARRIER] },
	{ type: 'gain', gain_icon_ids: [TRAIN] }
];

const LANTERN_CANYON_ROWS: GameLocationRewardRow[] = [
	{ type: 'trade', cost_icon_ids: [ANY_RUNE], gain_icon_ids: [CURSED_SPIRIT] },
	{ type: 'gain', gain_icon_ids: [CULTIVATE] },
	{ type: 'trade', cost_icon_ids: [LANTERN, LANTERN], gain_icon_ids: [SUMMON] }
];

const TIDAL_COVE_ROWS: GameLocationRewardRow[] = [
	{ type: 'gain', gain_icon_ids: [SUMMON] },
	{ type: 'trade', cost_icon_ids: [ANY_RUNE], gain_icon_ids: [{ kind: 'or', icon_ids: [SWORDSMAN, SUPPORT, ANIMAL] }] },
	{ type: 'trade', cost_icon_ids: [TIDAL, TIDAL], gain_icon_ids: [AVATAR_BARRIER] }
];

const SAMPLE_LOCATIONS: Record<string, GameLocationRewardRow[]> = {
	'Mountain Region': CYBER_CITY_ROWS,
	'Forest Region': FLORAL_PATCH_ROWS,
	'Fire Region': LANTERN_CANYON_ROWS,
	'Water Region': TIDAL_COVE_ROWS
};

function rune(partial: Partial<MatSlotSnapshot>): MatSlotSnapshot {
	return { slotIndex: 1, hasRune: true, ...partial };
}

describe('meaningFor', () => {
	test('classifies action / heal / wildcard / origin / special icons', () => {
		expect(meaningFor(SUMMON)).toMatchObject({ kind: 'action', action: 'spiritWorldSummon' });
		expect(meaningFor(ABYSS)).toMatchObject({ kind: 'action', action: 'abyssSummon' });
		// The retired Train icon (2026-12-01 to 2026-12-05) reads as Rest in old rows.
		expect(meaningFor(TRAIN)).toMatchObject({ kind: 'action', action: 'rest' });
		expect(meaningFor('rest')).toMatchObject({ kind: 'action', action: 'rest' });
		expect(meaningFor(CULTIVATE)).toMatchObject({ kind: 'action', action: 'cultivate' });
		expect(meaningFor(BARRIER)).toMatchObject({ kind: 'restoreBarrier' });
		expect(meaningFor(AVATAR_BARRIER)).toMatchObject({ kind: 'gainMaxBarrier' });
		expect(meaningFor(ANY_RUNE)).toMatchObject({ kind: 'anyRune' });
		expect(meaningFor(TIDAL)).toMatchObject({ kind: 'originRune', originId: MOON_TIDE_ORIGIN });
		expect(meaningFor(FOREST)).toMatchObject({ kind: 'originRune', originId: FLORAL_ORIGIN });
		expect(meaningFor(LANTERN)).toMatchObject({ kind: 'originRune', originId: LANTERN_ORIGIN });
		expect(meaningFor(CYBER)).toMatchObject({ kind: 'originRune', originId: CYBER_ORIGIN });
		expect(meaningFor(SWORDSMAN)).toMatchObject({ kind: 'specialRune', runeName: 'Fighter' });
		expect(meaningFor(CURSED_SPIRIT)).toMatchObject({ kind: 'specialRune', runeName: 'Cursed Spirit' });
	});

	test('returns null for an unknown icon id', () => {
		expect(meaningFor('not-a-real-icon')).toBeNull();
	});

	test('the icons of the removed relics mean nothing: no gain, no cost', () => {
		for (const icon of REMOVED_RELIC_ICONS) {
			expect(meaningFor(icon), icon).toBeNull();
			// A row that only gives a relic, or only costs one, is not an action of the game.
			expect(buildLocationInteractions([{ type: 'gain', gain_icon_ids: [icon] }])).toEqual([]);
			// A trade that costs one is not offered at all (never offered free or at a lower cost).
			expect(buildLocationInteractions([{ type: 'trade', cost_icon_ids: [icon], gain_icon_ids: [BARRIER] }])).toEqual([]);
			expect(
				buildLocationInteractions([{ type: 'trade', cost_icon_ids: [ANY_RUNE, icon], gain_icon_ids: [BARRIER] }])
			).toEqual([]);
		}
	});
});

describe('buildLocationInteractions — sample rows', () => {
	test('every row resolves (no silently-dropped interactions)', () => {
		for (const [name, rows] of Object.entries(SAMPLE_LOCATIONS)) {
			const nonText = rows.filter((r) => r.type !== 'text');
			const interactions = buildLocationInteractions(rows);
			expect(interactions, `${name}: every non-text row must resolve`).toHaveLength(nonText.length);
			for (const it of interactions) {
				expect(it.gains.length, `${name} row ${it.rowIndex} must grant something`).toBeGreaterThan(0);
				if (it.kind === 'trade') {
					expect(
						it.cost.length,
						`${name} row ${it.rowIndex} trade must resolve a cost`
					).toBeGreaterThan(0);
				}
			}
		}
	});

	test('free summon, a "various augments" choice for any basic rune, and an origin-rune trade', () => {
		const interactions = buildLocationInteractions(TIDAL_COVE_ROWS);
		expect(interactions).toHaveLength(3);

		// Row 0: free Spirit World Summon.
		expect(interactions[0]).toMatchObject({ rowIndex: 0, kind: 'gain', cost: [] });
		expect(interactions[0].gains).toEqual([{ type: 'action', action: 'spiritWorldSummon' }]);

		// Row 1: pay any basic rune → choose one of three AUGMENTS (Swordsman / Support /
		// Animal). Each is a class-linked special, so it resolves to a spirit augment.
		expect(interactions[1].cost).toEqual([expect.objectContaining({ match: 'anyBasic' })]);
		const choose = interactions[1].gains[0];
		expect(choose.type).toBe('chooseRune');
		if (choose.type === 'chooseRune') {
			expect(choose.options.map((o) => o.name)).toEqual(['Fighter', 'Cultivator', 'Beast']);
			expect(choose.options.every((o) => o.type === 'augment')).toBe(true);
			expect(choose.options.every((o) => o.special && o.classId != null)).toBe(true);
		}

		// Row 2: pay 2 Water Region runes → 1 Max Barrier.
		expect(interactions[2].cost).toEqual([
			expect.objectContaining({ match: 'origin', originId: MOON_TIDE_ORIGIN }),
			expect.objectContaining({ match: 'origin', originId: MOON_TIDE_ORIGIN })
		]);
		expect(interactions[2].gains).toEqual([{ type: 'gainMaxBarrier', amount: 1 }]);
	});

	test('an origin-rune Abyss summon, an "or" augment choice, and a two-rune trade', () => {
		const interactions = buildLocationInteractions(CYBER_CITY_ROWS);
		expect(interactions).toHaveLength(3);

		expect(interactions[0].cost).toEqual([
			expect.objectContaining({ match: 'origin', originId: CYBER_ORIGIN })
		]);
		expect(interactions[0].gains).toEqual([{ type: 'action', action: 'abyssSummon' }]);

		const choose = interactions[1].gains[0];
		expect(choose.type).toBe('chooseRune');
		if (choose.type === 'chooseRune') {
			expect(choose.options.map((o) => o.name)).toEqual(['Elementalist', 'Mystic']);
			expect(choose.options.every((o) => o.type === 'augment')).toBe(true);
		}

		expect(interactions[2].cost).toEqual([
			expect.objectContaining({ match: 'origin', originId: CYBER_ORIGIN }),
			expect.objectContaining({ match: 'origin', originId: CYBER_ORIGIN })
		]);
		expect(interactions[2].gains).toEqual([{ type: 'gainMaxBarrier', amount: 1 }]);
	});

	test('an any-basic-rune trade for a Cursed Spirit augment', () => {
		const interactions = buildLocationInteractions(LANTERN_CANYON_ROWS);
		expect(interactions).toHaveLength(3);

		// Row 0: pay any one basic (origin) rune → a Cursed Spirit augment.
		expect(interactions[0].kind).toBe('trade');
		expect(interactions[0].cost).toEqual([expect.objectContaining({ match: 'anyBasic' })]);
		expect(interactions[0].gains).toEqual([
			{
				type: 'rune',
				rune: expect.objectContaining({ name: 'Cursed Spirit', special: true, type: 'augment' })
			}
		]);

		// Row 1: free Cultivate. Its pair-based restoration is resolved by the action.
		expect(interactions[1].gains).toEqual([{ type: 'action', action: 'cultivate' }]);
		// Row 2: pay 2 Fire Region runes → a Spirit World Summon.
		expect(interactions[2].cost).toEqual([
			expect.objectContaining({ match: 'origin', originId: LANTERN_ORIGIN }),
			expect.objectContaining({ match: 'origin', originId: LANTERN_ORIGIN })
		]);
		expect(interactions[2].gains).toEqual([{ type: 'action', action: 'spiritWorldSummon' }]);
	});

	test('max-barrier trade, a barrier trade, and free Rest (old Train icon)', () => {
		const interactions = buildLocationInteractions(FLORAL_PATCH_ROWS);
		expect(interactions).toHaveLength(3);
		expect(interactions[0].gains).toEqual([{ type: 'gainMaxBarrier', amount: 1 }]);
		expect(interactions[1].gains).toHaveLength(2);
		expect(interactions[2].gains).toEqual([{ type: 'action', action: 'rest' }]);
	});

	test('text rows and fully-unresolvable rows are skipped', () => {
		const rows: GameLocationRewardRow[] = [
			{ type: 'text', text: 'Flavor only' },
			{ type: 'gain', gain_icon_ids: ['unknown-icon'] },
			{ type: 'gain', gain_icon_ids: [BARRIER] }
		];
		const interactions = buildLocationInteractions(rows);
		expect(interactions).toHaveLength(1);
		expect(interactions[0].rowIndex).toBe(2);
	});

	test('handles null/empty reward rows', () => {
		expect(buildLocationInteractions(null)).toEqual([]);
		expect(buildLocationInteractions([])).toEqual([]);
	});

	test('the Arcane Abyss location row resolves to a free abyssSummon action', () => {
		// The Abyss summon moved off monster reward tracks into a permanent location
		// interaction (a free "gain" row) on the Arcane Abyss.
		const interactions = buildLocationInteractions([{ type: 'gain', gain_icon_ids: [ABYSS] }]);
		expect(interactions).toHaveLength(1);
		expect(interactions[0].kind).toBe('gain');
		expect(interactions[0].cost).toEqual([]);
		expect(interactions[0].gains).toEqual([{ type: 'action', action: 'abyssSummon' }]);
	});
});

describe('matchRewardCost / canAfford', () => {
	const tidalTrade = buildLocationInteractions(TIDAL_COVE_ROWS)[2]; // 2× Water Region origin
	const anyBasicTrade = buildLocationInteractions(LANTERN_CANYON_ROWS)[0]; // pay any basic rune

	test('origin cost matches by originId', () => {
		const runes = [rune({ originId: MOON_TIDE_ORIGIN }), rune({ originId: MOON_TIDE_ORIGIN })];
		const match = matchRewardCost(tidalTrade.cost, runes);
		expect(match.ok).toBe(true);
		expect(match.consumedArrayIndexes.sort()).toEqual([0, 1]);
		expect(canAfford(tidalTrade, runes)).toBe(true);
	});

	test('origin cost matches by cultivate name fallback ("<Origin> Rune")', () => {
		const runes = [rune({ name: 'Water Region Rune' }), rune({ name: 'Water Region Rune' })];
		expect(canAfford(tidalTrade, runes)).toBe(true);
	});

	test('origin cost fails when too few matching runes are held', () => {
		expect(canAfford(tidalTrade, [rune({ originId: MOON_TIDE_ORIGIN })])).toBe(false);
		expect(
			canAfford(tidalTrade, [rune({ type: 'augment', classId: 'some-class' }), rune({ originId: CYBER_ORIGIN })])
		).toBe(false);
	});

	test('Any-Basic cost accepts any origin rune, not specials or augments', () => {
		expect(canAfford(anyBasicTrade, [rune({ originId: MOON_TIDE_ORIGIN })])).toBe(true);
		expect(canAfford(anyBasicTrade, [rune({ originId: CYBER_ORIGIN })])).toBe(true);
		// Specials and augments are NOT basic runes.
		expect(canAfford(anyBasicTrade, [rune({ special: true })])).toBe(false);
		expect(canAfford(anyBasicTrade, [rune({ type: 'augment' })])).toBe(false);
		// Nothing held → can't pay.
		expect(canAfford(anyBasicTrade, [])).toBe(false);
	});

	test('only runes with hasRune are spendable', () => {
		expect(canAfford(anyBasicTrade, [rune({ originId: CYBER_ORIGIN, hasRune: false })])).toBe(false);
	});

	test('a wildcard never steals a rune a specific requirement needs', () => {
		const cost: CostRequirement[] = [
			{ match: 'origin', originId: MOON_TIDE_ORIGIN, originName: 'Water Region', label: 'Water Region' },
			{ match: 'anyBasic', label: 'Any basic rune' }
		];
		// The Water rune is held first: the wildcard must take the Mountain rune, not the Water one.
		const ok = matchRewardCost(cost, [rune({ originId: MOON_TIDE_ORIGIN }), rune({ originId: CYBER_ORIGIN })]);
		expect(ok.ok).toBe(true);
		expect(ok.consumedArrayIndexes.sort()).toEqual([0, 1]);
		const bad = matchRewardCost(cost, [rune({ originId: MOON_TIDE_ORIGIN })]);
		expect(bad.ok).toBe(false);
	});

	test('empty cost is always affordable', () => {
		expect(matchRewardCost([], []).ok).toBe(true);
	});
});

describe('matchRewardCost — player discard choice for wildcard costs', () => {
	const anyBasicTrade = buildLocationInteractions(LANTERN_CANYON_ROWS)[0]; // pay any basic rune

	test('honors the chosen held-slot index for a wildcard cost', () => {
		const runes = [
			rune({ id: 'forest', name: 'Forest Rune', originId: FLORAL_ORIGIN }), // 0
			rune({ id: 'cyber', name: 'Mountain Rune', originId: CYBER_ORIGIN }), // 1
			rune({ id: 'tidal', name: 'Water Rune', originId: MOON_TIDE_ORIGIN }) // 2
		];
		// No preference → first eligible (auto-pick, unchanged behavior).
		expect(matchRewardCost(anyBasicTrade.cost, runes).consumedArrayIndexes).toEqual([0]);
		// Explicit pick discards the chosen one instead.
		expect(matchRewardCost(anyBasicTrade.cost, runes, [2]).consumedArrayIndexes).toEqual([2]);
	});

	test('ignores an invalid pick and falls back to auto-pick', () => {
		const runes = [rune({ type: 'augment', classId: 'some-class' }), rune({ originId: CYBER_ORIGIN })]; // rune at 1
		// Index 0 is an augment, not a basic rune → not valid for anyBasic → use the real rune.
		expect(matchRewardCost(anyBasicTrade.cost, runes, [0]).consumedArrayIndexes).toEqual([1]);
		// Out-of-range pick is ignored too.
		expect(matchRewardCost(anyBasicTrade.cost, runes, [99]).consumedArrayIndexes).toEqual([1]);
	});

	test('eligibleCostSlots lists every held slot that can pay the wildcard, also beyond carry capacity', () => {
		const runes = [
			rune({ type: 'augment', classId: 'some-class' }), // 0 excluded
			rune({ id: 'forest', name: 'Forest Rune', originId: 'forest' }), // 1
			rune({ originId: 'forest', hasRune: false }), // 2 excluded: already spent
			rune({ id: 'cyber', name: 'Cyber Rune', originId: 'cyber' }), // 3
			rune({ id: 'tidal', name: 'Tidal Rune', originId: 'tidal' }), // 4 overflow
			rune({ id: 'lantern', name: 'Lantern Rune', originId: 'lantern' }) // 5 overflow
		];
		expect(eligibleCostSlots(anyBasicTrade.cost[0], runes)).toEqual([1, 3, 4, 5]);
	});

	test('opens a picker only for surplus, materially different wildcard payments', () => {
		const anyBasic = anyBasicTrade.cost;
		const forest = () => rune({ id: 'forest', name: 'Forest Rune', originId: FLORAL_ORIGIN });
		const tidal = () => rune({ id: 'tidal', name: 'Water Rune', originId: MOON_TIDE_ORIGIN });
		expect(locationCostRequiresSelection(anyBasic, [forest(), tidal()])).toBe(true);
		expect(locationCostRequiresSelection(anyBasic, [forest()])).toBe(false);
		expect(locationCostRequiresSelection(anyBasic, [forest(), forest()])).toBe(false);

		const specific: CostRequirement[] = [
			{ match: 'origin', originId: FLORAL_ORIGIN, originName: 'Forest Region', label: 'Forest Rune' }
		];
		expect(locationCostRequiresSelection(specific, [forest(), forest()])).toBe(false);
	});
});
