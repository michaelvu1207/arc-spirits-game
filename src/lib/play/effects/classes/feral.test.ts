import { describe, expect, it } from 'vitest';
import { makePlayer, makeState, spirit } from './testHelpers';
import { fightMonster, resolveEncounterCombat, takeDamage } from '../../combat';
import { loadLocalDesignCatalog } from '../../agents/catalog';
import { buildRulesBrief } from '../../agents/rulesBrief';
import { FERAL_TIE_DAMAGE, FERAL_TIE_REDUCTION, ability } from './feral';
import type { MonsterState, PrivatePlayerState } from '../../types';

// Feral Beast — "In Combat, if you have the same initiative as the other side, deal 3 more damage
// and reduce incoming damage by 3." Awakening cost 2 Water runes. (Michael, 2026-12-23. From
// 2026-11-29 to that day: 1 initiative more when a monster or an Evil player attacked.)

const SEEDS = Array.from({ length: 300 }, (_, i) => i + 1);
const monster = (hp: number, damage: number): MonsterState =>
	({ id: 'm', name: 'Test Monster', hp, maxHp: hp, damage, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 }) as unknown as MonsterState;
const TIE_LINE = 'Feral Beast: you and the monster have the same initiative — 3 more damage.';

describe('Feral Beast', () => {
	it('the numbers and the events', () => {
		expect([FERAL_TIE_DAMAGE, FERAL_TIE_REDUCTION]).toEqual([3, 3]);
		expect(ability.map((x) => x.on)).toEqual(['onInitiative', 'onTakeDamage']);
	});

	it('a monster fight: with the same initiative 3 more damage and each hit 3 less; otherwise nothing', () => {
		// 4 Beast traits and no dice deal exactly 4 damage. The monster (Barrier 99) hits for 6.
		const seen = new Set<string>();
		for (const seed of SEEDS) {
			const p = makePlayer({ barrier: 20, maxBarrier: 20, spirits: [spirit(1, { Beast: 4 }), spirit(2, { 'Feral Beast': 1 })], monsterHand: [monster(99, 6)] });
			const result = fightMonster(makeState(p, {}, seed), 'Red', undefined, 0)!;
			const tie = result.initiative === result.monsterInitiative;
			seen.add(`${result.initiative}-${result.monsterInitiative}`);
			expect(result.playerDamage).toBe(tie ? 7 : 4);
			expect(result.barrierLost).toBe(tie ? 3 : 6);
			expect(result.log.includes(TIE_LINE)).toBe(tie);
			expect(result.log.includes('Feral Beast: both sides have the same initiative — take 3 less damage.')).toBe(tie);
		}
		// 0 against 0 is the same initiative too.
		expect([...seen].sort()).toEqual(['0-0', '0-1', '1-0', '1-1']);
	});

	it('a face-down Feral Beast, or none: nothing', () => {
		for (const spirits of [[spirit(1, { Beast: 4 }), spirit(2, { 'Feral Beast': 1 }, { faceDown: true })], [spirit(1, { Beast: 4 })]]) {
			for (const seed of SEEDS.slice(0, 40)) {
				const p = makePlayer({ barrier: 20, maxBarrier: 20, spirits, monsterHand: [monster(99, 6)] });
				const result = fightMonster(makeState(p, {}, seed), 'Red', undefined, 0)!;
				expect(result.playerDamage).toBe(4);
				expect(result.barrierLost).toBe(6);
			}
		}
	});

	it('the damage of a tie can defeat the monster, and a hit of 3 or less does nothing', () => {
		let ties = 0;
		for (const seed of SEEDS.slice(0, 60)) {
			const p = makePlayer({ barrier: 20, maxBarrier: 20, spirits: [spirit(1, { Beast: 4 }), spirit(2, { 'Feral Beast': 1 })], monsterHand: [monster(7, 3)] });
			const result = fightMonster(makeState(p, {}, seed), 'Red', undefined, 0)!;
			if (result.initiative !== result.monsterInitiative) continue;
			ties += 1;
			expect(result.killed).toBe(true);
			expect(result.barrierLost).toBe(0);
			expect(p.barrier).toBe(20);
		}
		expect(ties).toBeGreaterThan(10);
	});

	function pvp(seed: number, red: Partial<PrivatePlayerState>, blue: Partial<PrivatePlayerState>) {
		const r = makePlayer({ statusLevel: 3, statusToken: 'Fallen', navigationDestination: 'Forest Region', barrier: 20, maxBarrier: 20, spirits: [spirit(1, { Beast: 4 })], ...red });
		const b = makePlayer({ playerColor: 'Blue', navigationDestination: 'Forest Region', barrier: 20, maxBarrier: 20, spirits: [spirit(1, { Beast: 2 })], ...blue });
		const combat = resolveEncounterCombat(makeState(r, { Blue: b }, seed), undefined, ['Red'], ['Blue']);
		const side = (seat: string) => combat.sides.find((s) => s.seat === seat)!;
		return { r, b, combat, tie: side('Red').initiative === side('Blue').initiative, red: side('Red'), blue: side('Blue') };
	}

	it('between players, on the attacked side: same initiative gives 3 more damage and 3 less from the hit', () => {
		const seen = new Set<boolean>();
		for (const seed of SEEDS) {
			const { r, b, combat, tie, blue } = pvp(seed, {}, { spirits: [spirit(1, { Beast: 2 }), spirit(2, { 'Feral Beast': 1 })] });
			seen.add(tie);
			expect(blue.damageDealt).toBe(tie ? 5 : 2);
			expect(20 - b.barrier).toBe(tie ? 1 : 4);
			expect(20 - r.barrier).toBe(tie ? 5 : 2);
			expect(combat.log.includes('Feral Beast: both sides have the same initiative — 3 more damage.')).toBe(tie);
		}
		expect([...seen].sort()).toEqual([false, true]);
	});

	it('between players, on the attacking side and for an Evil owner too', () => {
		const seen = new Set<boolean>();
		for (const seed of SEEDS.slice(0, 120)) {
			const { r, b, tie, red } = pvp(seed, { spirits: [spirit(1, { Beast: 4 }), spirit(2, { 'Feral Beast': 1 })] }, {});
			seen.add(tie);
			expect(red.damageDealt).toBe(tie ? 7 : 4);
			expect(20 - b.barrier).toBe(tie ? 7 : 4);
			expect(20 - r.barrier).toBe(tie ? 0 : 2);
		}
		expect([...seen].sort()).toEqual([false, true]);
	});

	it('a hit outside a combat is not reduced', () => {
		const p = makePlayer({ barrier: 20, maxBarrier: 20, spirits: [spirit(1, { 'Feral Beast': 1 })] });
		const state = makeState(p);
		expect(takeDamage(p, 6, { state, seat: 'Red' }, []).barrierLost).toBe(6);
	});

	it('the game data: the new text, and 2 Water runes to awaken', () => {
		const brief = buildRulesBrief(loadLocalDesignCatalog('data'));
		expect(brief).toContain('- Feral Beast: (1) In [Combat], if you have the same initiative as the other side, deal 3 more damage and reduce incoming damage by 3.');
		expect(brief.split('\n').find((l) => l.startsWith('- Feral Beast; '))).toBe('- Feral Beast; 7; Water Region; Feral Beast; 2× Water Rune');
	});
});
