import { describe, it, expect } from 'vitest';
import { fightMonster, resolveEncounterCombat, starAlignerDoubles } from '../../combat';
import { MAGE_AWAKEN_ARCANE_DICE } from '../../rules';
import { currentClassName } from '../../classNames';
import { loadLocalDesignCatalog } from '../../agents/catalog';
import { buildRulesBrief } from '../../agents/rulesBrief';
import { fire, makePlayer, makeState, spirit } from './testHelpers';
import type { MatSlotSnapshot } from '$lib/types';
import type { DiceTier, PrivatePlayerState } from '../../types';

// Star Aligner (named Aureate Mage until 2026-12-26) — "When I awaken, gain 1 Arcane Attack Dice. In
// [Combat], when your side's rolled attack dice values sum to an even number, double your side's
// total damage." (Michael, 2026-12-26: "rename aureate mage to Star Aligner. on awaken gain 1 arcane
// attack. when your side rolled attack dice values sums to an even number, double your side's total
// damage.") There is no rune trade in the Awakening Phase.

function rune(slotIndex: number): MatSlotSnapshot {
	return { slotIndex, hasRune: true, name: 'Rune', type: 'rune' };
}

describe('Star Aligner: the name and the game data', () => {
	const now = loadLocalDesignCatalog('data');
	it('the spirit and the class are named Star Aligner; the old class name reads as it', () => {
		const card = now.spirits.find((s) => s.name === 'Star Aligner')!;
		expect(card.classes).toEqual({ 'Star Aligner': 1 });
		expect(card.cost).toBe(7);
		expect(now.spirits.some((s) => s.name === 'Aureate Mage')).toBe(false);
		expect(currentClassName('Aureate Mage')).toBe('Star Aligner');
		expect(currentClassName('Mage')).toBe('Star Aligner');
	});
	it('the card text and the rules text', () => {
		const brief = buildRulesBrief(now);
		expect(brief).toContain("- Star Aligner: (1) When I awaken, gain 1 Arcane Attack Dice. In [Combat], when your side's rolled attack dice values sum to an even number, double your side's dice damage.");
		expect(brief).toContain('- Star Aligner, how her text is played');
		expect(brief).not.toContain('Aureate Mage');
	});
});

describe('Star Aligner (on its own awakening: 1 Arcane Attack Dice)', () => {
	it('its own awakening gives 1 Arcane Attack Dice', () => {
		const { player, log } = fire({ 'Star Aligner': 1 }, 'awakening', { command: { slotIndex: 1 } });
		expect(MAGE_AWAKEN_ARCANE_DICE).toBe(1);
		expect(player.attackDice.map((d) => d.tier)).toEqual(['arcane']);
		expect(log.some((l) => l.includes('Gained 1 arcane attack dice.'))).toBe(true);
	});

	it('another spirit awakening gives nothing', () => {
		const { player } = fire({ 'Star Aligner': 1 }, 'awakening', {
			command: { slotIndex: 2 },
			player: { spirits: [spirit(1, { 'Star Aligner': 1 }), spirit(2, { Fighter: 1 })] }
		});
		expect(player.attackDice).toHaveLength(0);
	});

	it('the Awakening Phase offers no rune trade, even while a rune is held', () => {
		const { player } = fire({ 'Star Aligner': 1 }, 'awakeningPhase', { player: { mats: [rune(1)] } });
		expect(player.pendingDecisions).toHaveLength(0);
		expect(player.mats[0].hasRune).toBe(true);
		expect(player.attackDice).toHaveLength(0);
	});
});

describe('Star Aligner: an even sum on the side\'s attack dice doubles the damage of the dice', () => {
	const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);
	const dice = (...tiers: DiceTier[]) => tiers.map((tier, i) => ({ instanceId: `d${i}`, tier }));
	/** A card that never dies and deals no damage, so every fight shows the player's whole damage. */
	const card = () =>
		({ id: 'm', name: 'Test Monster', hp: 500, maxHp: 500, damage: 0, initiative: 0, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 }) as never;
	/** Beast 3 adds 3 damage to every attack: a flat bonus, to show that only the dice are doubled (Michael, 2026-12-27). */
	const fighter = (aligner: 'awake' | 'face-down' | 'none', patch: Partial<PrivatePlayerState> = {}) =>
		makePlayer({
			barrier: 10,
			maxBarrier: 10,
			attackDice: dice('basic', 'enchanted', 'exalted', 'exalted', 'arcane'),
			spirits: [spirit(1, { Beast: 3 }), ...(aligner === 'none' ? [] : [spirit(2, { 'Star Aligner': 1 }, { faceDown: aligner === 'face-down' })])],
			monsterHand: [card()],
			...patch
		});

	it('the rule itself: a side with her awake and an even sum; 0 is even; odd, face-down or absent: no', () => {
		const withSum = (sum: number, aligner: 'awake' | 'face-down' | 'none' = 'awake') => ({ ...fighter(aligner), attackRollSum: sum });
		expect(starAlignerDoubles([withSum(4)])).toBe(true);
		expect(starAlignerDoubles([withSum(0)])).toBe(true);
		expect(starAlignerDoubles([withSum(5)])).toBe(false);
		expect(starAlignerDoubles([withSum(4, 'face-down')])).toBe(false);
		expect(starAlignerDoubles([withSum(4, 'none')])).toBe(false);
		// a side of two: the dice of both count, and one Star Aligner is enough
		expect(starAlignerDoubles([withSum(3), withSum(3, 'none')])).toBe(true);
		expect(starAlignerDoubles([withSum(3), withSum(4, 'none')])).toBe(false);
		expect(starAlignerDoubles([withSum(4), withSum(4)])).toBe(true); // doubled once, see the fights below
	});

	it('against a monster: the dice are doubled on an even sum and the flat bonus is not; unchanged on an odd one', () => {
		const seen = new Set<string>();
		for (const seed of SEEDS) {
			const p = fighter('awake');
			const fight = fightMonster(makeState(p, {}, seed), 'Red')!;
			const sum = p.attackRollSum!;
			const even = sum % 2 === 0;
			seen.add(even ? 'even' : 'odd');
			expect(fight.playerDamage).toBe(sum * (even ? 2 : 1) + 3);
			expect(fight.log.some((l) => l.startsWith('Star Aligner:'))).toBe(even);
		}
		expect([...seen].sort()).toEqual(['even', 'odd']);
	});

	it('against a monster, without her or with her face-down: never doubled', () => {
		for (const aligner of ['none', 'face-down'] as const) {
			for (const seed of SEEDS) {
				const p = fighter(aligner);
				const fight = fightMonster(makeState(p, {}, seed), 'Red')!;
				expect(fight.playerDamage).toBe(p.attackRollSum! + 3);
			}
		}
	});

	it('between players: the dice of the whole side are added up, and the dice of the whole side count twice', () => {
		const seen = new Set<string>();
		for (const seed of SEEDS) {
			const here = { navigationDestination: 'Forest Region' as const };
			const red = fighter('awake', { ...here, statusLevel: 3, statusToken: 'Fallen', monsterHand: [] });
			const orange = fighter('none', { ...here, playerColor: 'Orange', statusLevel: 3, statusToken: 'Fallen', monsterHand: [] });
			// Blue has no dice and no class: it deals nothing and nothing reduces the hit.
			const blue = makePlayer({ ...here, playerColor: 'Blue', barrier: 500, maxBarrier: 500 });
			const combat = resolveEncounterCombat(makeState(red, { Orange: orange, Blue: blue }, seed), undefined, ['Red', 'Orange'], ['Blue']);
			const sum = red.attackRollSum! + orange.attackRollSum!;
			const even = sum % 2 === 0;
			seen.add(even ? 'even' : 'odd');
			expect(500 - blue.barrier).toBe(sum * (even ? 2 : 1) + 6); // 3 from each attacker's Beast, never doubled
			expect(combat.log.some((l) => l.startsWith('Star Aligner: the attack dice of the Evil side'))).toBe(even);
		}
		expect([...seen].sort()).toEqual(['even', 'odd']);
	});

	it('between players: the other side is not doubled by her', () => {
		for (const seed of SEEDS) {
			const here = { navigationDestination: 'Forest Region' as const };
			const red = fighter('none', { ...here, statusLevel: 3, statusToken: 'Fallen', monsterHand: [], barrier: 500, maxBarrier: 500 });
			const blue = fighter('awake', { ...here, playerColor: 'Blue', monsterHand: [], barrier: 500, maxBarrier: 500 });
			resolveEncounterCombat(makeState(red, { Blue: blue }, seed), undefined, ['Red'], ['Blue']);
			expect(500 - blue.barrier).toBe(red.attackRollSum! + 3); // Red's damage on Blue: never doubled
			const even = blue.attackRollSum! % 2 === 0;
			expect(500 - red.barrier).toBe(blue.attackRollSum! * (even ? 2 : 1) + 3); // Blue's own dice are
		}
	});
});
