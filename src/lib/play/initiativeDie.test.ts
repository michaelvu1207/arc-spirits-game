/**
 * Initiative (Michael, 2026-11-26 and 2026-11-27): one 12-sided die per player, not a number.
 * "initiaitve is no longer an integer value"; "you also can't get more than 1 inittiative dice";
 * "monsters by default always have initiative"; "feral should be gain initiative if your side doesn't.
 * same thing with spellblade, firecracker. remove the strike first from assasin"; the wording is
 * "gain the initiative". The die hits on 8 / 6 / 4 / 2 of its 12 sides at Pure / Tainted / Corrupt /
 * Fallen (reversed on 2026-12-05, was 4 / 6 / 7 / 8: "you have higher initiative if you're good"; first
 * 8 / 7 / 6 / 4, then the same day "tainted should now be 6, corrupt 4, fallen 2"),
 * and in a player fight "iniative values can add up": each die that hits is 1 initiative, a
 * side adds its players' initiative up, the side with more attacks first, equal means at the same
 * time. (These were the switches initiativeDie and initiativeSum until 2026-11-27; see
 * docs/rules-history-2026-11.md.)
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fightMonster, initiativeDiceOf, resolveEncounterCombat, rollInitiativeDie } from './combat';
import { applyTrigger } from './effects/apply';
import { INITIATIVE_DIE_SIDES, INITIATIVE_HITS, initiativeHits } from './rules';
import { buildRulesBrief } from './agents/rulesBrief';
import { navigationPowerById, navigationPowerPool } from './navigationPowers';
import { makePlayer, makeState, spirit } from './effects/classes/testHelpers';
import { loadFrozenCatalog } from './agents/catalog';
import type { DiceTier, PlayCatalog, PrivatePlayerState, SeatColor } from './types';

const frozen: PlayCatalog = loadFrozenCatalog();
const STATUS = ['Pure', 'Tainted', 'Corrupt', 'Fallen'];
const dice = (n: number, tier: DiceTier = 'exalted') => Array.from({ length: n }, (_, i) => ({ instanceId: `d${i}`, tier }));
const monster = (hp: number, damage: number) =>
	({ id: 'm', name: 'Test Monster', hp, maxHp: hp, damage, initiative: 100, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 }) as never;
const at = (statusLevel: number, more: Partial<PrivatePlayerState> = {}): PrivatePlayerState =>
	makePlayer({ statusLevel, statusToken: STATUS[statusLevel], barrier: 10, maxBarrier: 10, attackDice: dice(4), ...more } as never);
const SEEDS = Array.from({ length: 600 }, (_, i) => i + 1);
type ClassRow = { name: string; effect_schema: { count: number; effects?: { description: string }[] }[] };
const CLASSES = JSON.parse(readFileSync('data/classes.json', 'utf8')) as ClassRow[];
/** The printed text of `className` at `count`, from the game data. */
const classText = (className: string, count = 1): string =>
	(CLASSES.find((c) => c.name === className)?.effect_schema.find((r) => r.count === count)?.effects ?? []).map((e) => e.description).join(' ');

describe('initiative: the die', () => {
	it('has 12 sides; Pure 8, Tainted 6, Corrupt 4, Fallen 2 of them give the initiative', () => {
		expect(INITIATIVE_DIE_SIDES).toBe(12);
		expect(INITIATIVE_HITS).toEqual([8, 6, 4, 2]);
		expect([0, 1, 2, 3].map((s) => initiativeHits(s))).toEqual([8, 6, 4, 2]);
	});
	it('hits in about 67, 50, 33 and 17 % of rolls, and a roll is 1 to 12', () => {
		for (const [status, share] of [[0, 8 / 12], [1, 6 / 12], [2, 4 / 12], [3, 2 / 12]] as const) {
			const p = at(status);
			const state = makeState(p, {}, 7 + status);
			let hits = 0;
			const seen = new Set<number>();
			for (let i = 0; i < 6000; i += 1) {
				if (rollInitiativeDie(state, p, frozen, [], 'You roll')) hits += 1;
				seen.add(p.initiativeRoll!);
			}
			expect(Math.abs(hits / 6000 - share)).toBeLessThan(0.025);
			expect([...seen].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
		}
	});
});

describe('initiative: a fight with a monster (the monster always has the initiative)', () => {
	/** A fight whose hit corrupts the player (Barrier 3, hit 5): whether the player's damage landed. */
	const corruptingFight = (status: number, seed: number, spirits: PrivatePlayerState['spirits'] = []) => {
		const p = at(status, { barrier: 3, maxBarrier: 6, spirits, monsterHand: [monster(40, 5)] } as never);
		const res = fightMonster(makeState(p, {}, seed), 'Red', frozen, 0)!;
		return { res, roll: p.initiativeRoll, log: res.log.join(' / ') };
	};
	it('with the initiative the damage lands despite the corruption; without it the monster attacks first and the player cannot attack back', () => {
		for (const status of [0, 2]) {
			let hits = 0;
			for (const seed of SEEDS) {
				const { res, roll, log } = corruptingFight(status, seed);
				const hit = roll! <= initiativeHits(status);
				if (hit) hits += 1;
				expect(res.corrupted).toBe(true);
				expect(res.playerDamage > 0).toBe(hit);
				expect(log.includes('You attack at the same time as the monster')).toBe(hit);
				expect(log.includes('You were corrupted before attacking, so you do not attack.')).toBe(!hit);
				expect(log).not.toContain('You attack first');
			}
			expect(Math.abs(hits / SEEDS.length - initiativeHits(status) / 12)).toBeLessThan(0.07);
		}
	});
	it('the player never attacks before the monster: its hit lands even when the player kills it', () => {
		for (const seed of SEEDS.slice(0, 100)) {
			const p = at(3, { monsterHand: [monster(1, 2)] } as never);
			const res = fightMonster(makeState(p, {}, seed), 'Red', frozen, 0)!;
			expect(res.killed).toBe(true);
			expect(res.barrierLost).toBe(2);
		}
	});
	it('Feral gains 1 initiative against a monster: a missed die is the same time, a die that hits attacks first', () => {
		// Michael, 2026-11-29: "rework feral to say you gain 1 initiative".
		for (const cls of ['Feral Beast']) {
			let covered = 0, first = 0;
			for (const seed of SEEDS.slice(0, 200)) {
				const { res, roll, log } = corruptingFight(0, seed, [spirit(1, { [cls]: 1 })]);
				expect(res.playerDamage).toBeGreaterThan(0);
				expect(log).toContain('Feral Beast: a monster attacks — you gain 1 initiative.');
				if (roll! > initiativeHits(0)) {
					covered += 1;
					expect(res.initiative).toBe(1);
					expect(res.barrierLost).toBeGreaterThan(0);
					expect(log).toContain('You gain 1 initiative from an ability: 1 in all.');
					expect(log).toContain('have the same initiative (1 against 1) — you attack at the same time.');
				} else {
					first += 1;
					expect(res.initiative).toBe(2);
					expect(res.attackedFirst).toBe(true);
					expect(log).toContain('You gain 1 initiative from an ability: 2 in all.');
				}
				expect(log).not.toMatch(/strike first|strikes first|it attacks first/);
			}
			// A Pure die misses in 4 of 12 rolls (about 67 of 200) and hits in 8 (about 133).
			expect(covered).toBeGreaterThan(40);
			expect(first).toBeGreaterThan(100);
		}
	});
	it('no class gives an initiative number', () => {
		const p = at(0, { spirits: [spirit(1, { Fighter: 5, 'Forest Fairy': 1, 'Fire Queen': 1, 'Tide Huntress': 1, 'Mountain Monk': 1, 'Fire Fox': 1, 'Ash Paladin': 1 })], monsterHand: [monster(40, 1)] } as never);
		const res = fightMonster(makeState(p), 'Red', frozen, 0)!;
		expect(res.log.join(' / ')).not.toMatch(/Gained \d+ initiative/);
		expect([0, 1]).toContain(p.initiative);
	});
	it('one die per player: the same time on a hit, the monster first on a miss', () => {
		for (const seed of SEEDS.slice(0, 200)) {
			const p = at(1, { monsterHand: [monster(40, 1)] } as never);
			const res = fightMonster(makeState(p, {}, seed), 'Red', frozen, 0)!;
			const hit = p.initiativeRoll! <= initiativeHits(1);
			expect(p.initiative).toBe(hit ? 1 : 0);
			expect(res.log.join(' / ')).toContain(hit ? 'You and Test Monster have the same initiative (1 against 1) — you attack at the same time.' : 'Test Monster has more initiative (1 against 0) — it attacks first.');
		}
	});
});

describe('initiative: what the players read', () => {
	it('class texts use the words of the rules: no "strike first", "gain the initiative" or "simultaneous"', () => {
		expect(CLASSES.length).toBeGreaterThan(40);
		for (const c of CLASSES) {
			for (const tier of c.effect_schema) {
				const t = (tier.effects ?? []).map((e) => e.description).join(' ');
				// Michael, 2026-11-29: "initiative boils down to who attacks first or do we attack at the same
				// time. mechanics should be reworded to be as simple as possible". The only initiative number a
				// card names is "at least 1 initiative".
				expect(t, c.name).not.toMatch(/strikes? first|gains? the initiative|simultaneous|[02-9] (combat )?initiative(?! di)/i);
				expect(t.trim(), c.name).not.toBe('');
			}
		}
	});
	it('the changed cards', () => {
		expect(classText('Fighter', 1)).toBe('No effect at this count.');
		expect(classText('Fighter', 3)).toBe('When you Rest, gain 2 Basic Attack Dice.');
		expect(classText('Fire Fairy')).toBe("When I awaken, gain 1 Enchanted Attack Dice for every spirit matching my origin.");
		expect(classText('Mountain Monk')).toBe('While you are not Evil and have no Cursed Spirits, take 2 less damage.');
		expect(classText('Tide Huntress')).toBe("When I awaken, gain 2 Arcane Attack Dice.");
		expect(classText('Fire Queen')).toBe('In [Combat], deal 6 more damage. When you take damage, take 6 less.');
		expect(classText('The Corruptor')).not.toMatch(/initiative/i);
		expect(classText('The Corruptor')).toBe('When I awaken, set your status to Fallen. Replace all Spirit World spirits with a random Arcane Abyss spirit.');
		expect(classText('Storm King')).toBe('At the [Navigation] reveal, you may change your destination and gain 2 Arcane Attack Dice.');
		expect(classText('Moon Mercenary')).toBe('In [Combat], if you have at least 1 initiative, deal 5 more damage.');
		expect(navigationPowerById('sudden-strike')?.text).toBe('In Combat this round, your side has at least 1 initiative.');
		expect(navigationPowerPool().find((p) => p.id === 'sudden-strike')?.text).toContain('at least 1 initiative');
	});
	it('the rules text explains the die and the chances by status', () => {
		const brief = buildRulesBrief(frozen);
		expect(brief).toContain('Every player has ONE initiative die with 12 sides. The only way to get more: when Ash Paladin awakens, its owner gains 1 more initiative die for the rest of the game.');
		expect(brief).toContain('Pure 8 of 12 (67 %), Tainted 6 of 12 (50 %), Corrupt 4 of 12 (33 %), Fallen 2 of 12 (17 %)');
		expect(brief).toContain('A monster always has 1 initiative, and the same rule holds against it: with 2 or more initiative');
		expect(brief).toContain('With MORE initiative than the monster (2 or more) you attack first');
		expect(brief).not.toMatch(/strike first|strikes first/);
	});
});

describe('firetailDamage: "Deal 4 more damage while another player is at your location." (Michael, 2026-11-26; 4 since 2026-11-28)', () => {
	/** A Firetail holder at the Arcane Abyss with 4 Exalted dice fights a monster; Blue is at `blueAt`. Returns the damage dealt. */
	const fight = (blueAt: string | null, seed = 3) => {
		const p = at(0, { navigationDestination: 'Arcane Abyss', spirits: [spirit(1, { 'Fire Fox': 1 })], monsterHand: [monster(60, 1)] } as never);
		const plain = at(0, { navigationDestination: 'Arcane Abyss', monsterHand: [monster(60, 1)] } as never);
		const blue = () => at(0, { playerColor: 'Blue', navigationDestination: blueAt } as never);
		const withFox = fightMonster(makeState(p, { Blue: blue() }, seed), 'Red', frozen, 0)!;
		const without = fightMonster(makeState(plain, { Blue: blue() }, seed), 'Red', frozen, 0)!;
		return { more: withFox.playerDamage - without.playerDamage, log: withFox.log.join(' / ') };
	};
	it('monster fight: 4 more damage with another player at the location, none alone', () => {
		for (const seed of [1, 2, 3, 4, 5]) {
			expect(fight('Arcane Abyss', seed).more).toBe(4);
			expect(fight('Forest Region', seed).more).toBe(0);
			expect(fight(null, seed).more).toBe(0);
		}
		expect(fight('Arcane Abyss').log).toContain('Fire Fox: another player is at your location — deal 4 more damage.');
		expect(fight('Arcane Abyss').log).not.toMatch(/Gained \d+ initiative/);
	});
	it('player fight: the holder deals 4 more, as attacker and as defender', () => {
		for (const holder of ['Red', 'Blue'] as const) {
			const mk = (fox: boolean) => {
				const red = at(3, { navigationDestination: 'Fire Region', spirits: fox && holder === 'Red' ? [spirit(1, { 'Fire Fox': 1 })] : [] } as never);
				const blue = at(0, { playerColor: 'Blue', navigationDestination: 'Fire Region', spirits: fox && holder === 'Blue' ? [spirit(1, { 'Fire Fox': 1 })] : [] } as never);
				const combat = resolveEncounterCombat(makeState(red, { Blue: blue }, 11), frozen, ['Red'], ['Blue']);
				return combat.sides.find((s) => s.seat === holder)!.damageDealt;
			};
			expect(mk(true) - mk(false)).toBe(4);
		}
	});
	it('the printed text in the game data', () => {
		expect(classText('Fire Fox')).toBe('In a round when another player is at your location, deal 4 more damage in [Combat].');
	});
});

describe('initiative adds up per side: "have it such that iniative values can add up ... if 2 good roll 1 initiative, then they will have 2 iniative and possibly win" (Michael, 2026-11-27)', () => {
	/** Red (Fallen, the attacker) against Blue and, when `green` is given, Green on the Good side. */
	const fight = (seed: number, o: { red?: Partial<PrivatePlayerState>; blue?: Partial<PrivatePlayerState>; green?: Partial<PrivatePlayerState> | null; orange?: Partial<PrivatePlayerState> | null } = {}) => {
		const r = at(3, o.red ?? {});
		const b = at(0, { playerColor: 'Blue', ...(o.blue ?? {}) } as never);
		const g = o.green === null || o.green === undefined ? null : at(0, { playerColor: 'Green', ...o.green } as never);
		const or = o.orange === null || o.orange === undefined ? null : at(3, { playerColor: 'Orange', ...o.orange } as never);
		const state = makeState(r, { Blue: b, ...(g ? { Green: g } : {}), ...(or ? { Orange: or } : {}) }, seed);
		const combat = resolveEncounterCombat(state, frozen, ['Red', ...(or ? ['Orange'] : [])] as SeatColor[], ['Blue', ...(g ? ['Green'] : [])] as SeatColor[]);
		return { r, b, g, or, combat, log: combat.log.join(' / ') };
	};
	/** Red and Orange are Fallen, Blue and Green Pure: 1 initiative when a die hits. */
	const evilHit = (roll: number) => (roll <= initiativeHits(3) ? 1 : 0);
	const goodHit = (roll: number) => (roll <= initiativeHits(0) ? 1 : 0);
	const first = (log: string) => (/Evil has more initiative \(\d against \d\) and attacks first\./.test(log) ? 'evil' : /Good has more initiative \(\d against \d\) and attacks first\./.test(log) ? 'good' : /Both sides have \d initiative — they attack at the same time\./.test(log) ? 'same' : 'other');

	it('1 Evil against 2 Good: the Good side adds up its dice, and with 2 against 1 it attacks first', () => {
		const n = { evil: 0, good: 0, same: 0, other: 0 };
		let twoOne = 0;
		for (const seed of SEEDS) {
			const { r, b, g, log, combat } = fight(seed, { green: {} });
			const e = evilHit(r.initiativeRoll!);
			const good = goodHit(b.initiativeRoll!) + goodHit(g!.initiativeRoll!);
			const o = first(log);
			n[o] += 1;
			expect(o).toBe(e > good ? 'evil' : good > e ? 'good' : 'same');
			expect(combat.sides.map((s) => s.initiative)).toEqual([e, good, good]);
			expect(log).toContain(`Good has ${good} initiative in all.`);
			if (e === 1 && good === 2) { twoOne += 1; expect(log).toContain('Good has more initiative (2 against 1) and attacks first.'); }
		}
		expect(twoOne).toBeGreaterThan(20); // the Fallen die hits (1/6) and both Pure dice (4/9): about 44 of 600
		// Fallen 2 of 12 against two Pure at 8 of 12: Evil first 1/54, Good first 44/54, same time 9/54.
		expect(Math.abs(n.evil / SEEDS.length - 1 / 54)).toBeLessThan(0.03);
		expect(Math.abs(n.good / SEEDS.length - 44 / 54)).toBeLessThan(0.07);
		expect(Math.abs(n.same / SEEDS.length - 9 / 54)).toBeLessThan(0.07);
		expect(n.other).toBe(0);
	});
	it('one against one: 1 against 0 attacks first; 0 and 0, or 1 and 1, at the same time', () => {
		const n = { evil: 0, good: 0, same: 0, other: 0 };
		for (const seed of SEEDS) {
			const { r, b, log, combat } = fight(seed);
			const e = evilHit(r.initiativeRoll!), g = goodHit(b.initiativeRoll!);
			const o = first(log);
			n[o] += 1;
			expect(o).toBe(e > g ? 'evil' : g > e ? 'good' : 'same');
			if (e === g) expect(log).toContain(`Both sides have ${e} initiative — they attack at the same time.`);
			expect(log).not.toContain('initiative in all');
			expect(combat.sides.map((s) => s.initiative)).toEqual([e, g]);
			expect(combat.sides.map((s) => s.initiativeRoll)).toEqual([r.initiativeRoll, b.initiativeRoll]);
		}
		// Fallen (2 of 12) against Pure (8 of 12): Evil first 1/18, same time 7/18, Good first 10/18.
		expect(Math.abs(n.evil / SEEDS.length - 1 / 18)).toBeLessThan(0.05);
		expect(Math.abs(n.same / SEEDS.length - 7 / 18)).toBeLessThan(0.07);
		expect(Math.abs(n.good / SEEDS.length - 10 / 18)).toBeLessThan(0.07);
		expect(n.other).toBe(0);
	});
	it('at the same time both hits land, even on a player the other hit corrupts', () => {
		let seen = 0;
		for (const seed of SEEDS) {
			const { r, b, combat, log } = fight(seed, { red: { barrier: 1, maxBarrier: 4 }, blue: { barrier: 1, maxBarrier: 4 } });
			if (first(log) !== 'same') continue;
			seen += 1;
			expect(combat.sides.every((s) => s.corrupted && s.damageDealt > 0)).toBe(true);
			expect(r.corruptionCount).toBe(1);
			expect(b.corruptionCount).toBe(1);
			// Nobody is stunned, and the log does not say so (Michael, 2026-11-28).
			expect(combat.sides.some((s) => s.stunned)).toBe(false);
			expect(log).not.toContain('is stunned and cannot strike back');
			expect(log).toContain('Red is corrupted; its attack at the same time still lands.');
			expect(log).toContain('Blue is corrupted; its attack at the same time still lands.');
		}
		expect(seen).toBeGreaterThan(100);
	});
	it('only a side that attacks FIRST stops the player it corrupts from striking back', () => {
		const n = { evil: 0, good: 0 };
		for (const seed of SEEDS) {
			const { r, b, combat, log } = fight(seed, { red: { barrier: 1, maxBarrier: 4 }, blue: { barrier: 1, maxBarrier: 4 } });
			const o = first(log);
			if (o !== 'evil' && o !== 'good') continue;
			n[o] += 1;
			const [faster, slower] = o === 'evil' ? ['Red', 'Blue'] : ['Blue', 'Red'];
			const side = (seat: string) => combat.sides.find((x) => x.seat === seat)!;
			expect(side(slower)).toMatchObject({ corrupted: true, stunned: true, rolled: false, damageDealt: 0 });
			expect(side(faster)).toMatchObject({ corrupted: false, stunned: false });
			expect(side(faster).damageDealt).toBeGreaterThan(0);
			expect(log).toContain(`${slower} is corrupted before attacking and does not attack.`);
			expect((o === 'evil' ? r : b).corruptionCount ?? 0).toBe(0);
		}
		// Fallen (2 of 12) against Pure (8 of 12): Evil first in 1/18 (about 33 of 600), Good first in 5/9 (about 333).
		expect(n.evil).toBeGreaterThan(15);
		expect(n.good).toBeGreaterThan(150);
	});
	it('Feral on the defender: it adds 1 to its side, so the attacker is never first', () => {
		for (const cls of ['Feral Beast']) {
			const seen = new Set<string>();
			for (const seed of SEEDS.slice(0, 300)) {
				const { b, log } = fight(seed, { blue: { spirits: [spirit(1, { [cls]: 1 })] } });
				const o = first(log);
				seen.add(o);
				expect(['good', 'same']).toContain(o);
				expect(log).toContain(`Blue gains 1 initiative from an ability: ${b.initiativeRoll! > initiativeHits(0) ? 1 : 2} in all.`);
			}
			expect([...seen].sort()).toEqual(['good', 'same']);
		}
	});
	it('Firecracker: the armed use covers a missed die in that combat and is spent', () => {
		for (const seed of SEEDS.slice(0, 200)) {
			const { b, log } = fight(seed, { blue: { strikeFirstCharges: 1 } as never });
			expect(['good', 'same']).toContain(first(log));
			expect(log).toContain('Blue Firecracker: at least 1 initiative in this combat.');
			expect(b.strikeFirstCharges).toBe(0);
		}
	});
	it('Moon Mercenary: no strike first (its damage needs at least 1 initiative; see darkFighter.test.ts)', () => {
		const seen = new Set<string>();
		for (const seed of SEEDS.slice(0, 300)) {
			const { r, b, log } = fight(seed, { red: { attackDice: dice(1), spirits: [spirit(1, { 'Moon Mercenary': 1 })] }, blue: { attackDice: dice(5) } });
			const e = evilHit(r.initiativeRoll!), g = goodHit(b.initiativeRoll!);
			expect(log.includes('Moon Mercenary:')).toBe(e >= 1);
			expect(log).not.toContain('strike first');
			expect(first(log)).toBe(e > g ? 'evil' : g > e ? 'good' : 'same');
			seen.add(first(log));
		}
		expect(seen.has('good')).toBe(true);
	});
	it('"your side has at least 1 initiative" (here: an armed Firecracker) makes 0 into 1, never more', () => {
		let covered = 0, beaten = 0;
		for (const seed of SEEDS) {
			const { r, b, g, log, combat } = fight(seed, { red: { strikeFirstCharges: 1 } as never, green: {} });
			const rolled = evilHit(r.initiativeRoll!);
			const good = goodHit(b.initiativeRoll!) + goodHit(g!.initiativeRoll!);
			expect(combat.sides[0].initiative).toBe(1);
			if (!rolled) { covered += 1; expect(log).toContain('Evil has 1 initiative through an ability.'); }
			if (good === 2) { beaten += 1; expect(first(log)).toBe('good'); }
		}
		expect(covered).toBeGreaterThan(100);
		expect(beaten).toBeGreaterThan(30);
	});
	it('a Paladin in the fight breaks no tie: the same initiative is always at the same time', () => {
		let ties = 0;
		for (const seed of SEEDS) {
			const { r, b, g, or, log } = fight(seed, { blue: { spirits: [spirit(1, { 'Ash Paladin': 1 })] }, green: {}, orange: {} });
			const e = evilHit(r.initiativeRoll!) + evilHit(or!.initiativeRoll!);
			const good = goodHit(b.initiativeRoll!) + goodHit(g!.initiativeRoll!);
			if (e !== good) { expect(first(log)).toBe(e > good ? 'evil' : 'good'); continue; }
			ties += 1;
			expect(log).toContain(`Both sides have ${e} initiative — they attack at the same time.`);
			expect(log).not.toContain('Ash Paladin');
		}
		expect(ties).toBeGreaterThan(100);
	});
	it('Ash Paladin: "On this spirit\'s Awakening, gain 1 Initiative Die permanently." — the owner rolls 2 dice and each hit is 1 initiative', () => {
		// The awakening of the Paladin itself gives the die; another spirit's awakening gives none.
		const awaken = (slotIndex: number) => {
			const p = at(0, { spirits: [spirit(1, { 'Ash Paladin': 1 }), spirit(2, { Fighter: 1 })] });
			const log: string[] = [];
			applyTrigger(makeState(p), 'Red', 'awakening', log, { command: { type: 'awakenSpirit', slotIndex } as never });
			return { dice: initiativeDiceOf(p), log: log.join(' / ') };
		};
		expect(awaken(1).dice).toBe(2);
		expect(awaken(1).log).toContain('Ash Paladin: gained 1 Initiative Die for the rest of the game (2 initiative dice now).');
		expect(awaken(2).dice).toBe(1);
		// In a fight no flag is set and nothing is gained again.
		const inFight = at(0, { spirits: [spirit(1, { 'Ash Paladin': 1 })] });
		applyTrigger(makeState(inFight), 'Red', 'inCombat', []);
		expect(initiativeDiceOf(inFight)).toBe(1);

		// Blue (Pure, 2 dice, no Paladin on the board any more: the die is the player's) against Red (Fallen, 1 die).
		const n = { two: 0, one: 0, zero: 0, goodFirst: 0 };
		for (const seed of SEEDS) {
			const { r, b, combat, log } = fight(seed, { blue: { extraInitiativeDice: 1 } });
			expect(b.initiativeRolls).toHaveLength(2);
			expect(r.initiativeRolls).toHaveLength(1);
			expect(b.initiativeRoll).toBe(b.initiativeRolls![0]);
			const good = b.initiativeRolls!.filter((x) => x <= initiativeHits(0)).length, e = evilHit(r.initiativeRoll!);
			n[good === 2 ? 'two' : good === 1 ? 'one' : 'zero'] += 1;
			const blue = combat.sides.find((s) => s.seat === 'Blue')!, red = combat.sides.find((s) => s.seat === 'Red')!;
			expect(blue).toMatchObject({ initiative: good, initiativeRolls: b.initiativeRolls, initiativeDiceHit: good });
			expect(red.initiativeRolls).toBeUndefined();
			expect(log).toContain(`Blue rolls the initiative die: ${b.initiativeRolls![0]} (Pure needs ${initiativeHits(0)} or less of 12)`);
			expect(log).toContain(`Blue rolls another initiative die: ${b.initiativeRolls![1]} (Pure needs ${initiativeHits(0)} or less of 12)`);
			expect(first(log)).toBe(e > good ? 'evil' : good > e ? 'good' : 'same');
			if (good > e) n.goodFirst += 1;
			if (good === 2 && e === 1) expect(log).toContain('Good has more initiative (2 against 1) and attacks first.');
		}
		// Two dice at 8 of 12: both hit 4/9, one 4/9, none 1/9; Good first (against Fallen at 2 of 12) 22/27.
		expect(Math.abs(n.two / SEEDS.length - 4 / 9)).toBeLessThan(0.07);
		expect(Math.abs(n.one / SEEDS.length - 4 / 9)).toBeLessThan(0.07);
		expect(Math.abs(n.zero / SEEDS.length - 1 / 9)).toBeLessThan(0.05);
		expect(n.goodFirst).toBeGreaterThan(350);
	});
	it('two initiative dice against a monster (it has 1): two hits attack first, one hit at the same time, none after it', () => {
		// Michael, 2026-11-29: "monsters have 1 initiative, a player with 2 initiative can attack first".
		let same = 0, first = 0;
		for (const seed of SEEDS.slice(0, 300)) {
			const p = at(0, { extraInitiativeDice: 1, monsterHand: [monster(40, 1)] } as never);
			const res = fightMonster(makeState(p, {}, seed), 'Red', frozen, 0)!;
			const hits = p.initiativeRolls!.filter((x) => x <= initiativeHits(0)).length;
			expect(p.initiativeRolls).toHaveLength(2);
			const log = res.log.join(' / ');
			expect(res.initiative).toBe(hits);
			expect(res.attackedFirst).toBe(hits === 2);
			expect(log.includes('You have more initiative than Test Monster (2 against 1) — you attack first.')).toBe(hits === 2);
			expect(log.includes('You and Test Monster have the same initiative (1 against 1) — you attack at the same time.')).toBe(hits === 1);
			expect(log.includes('Test Monster has more initiative (1 against 0) — it attacks first.')).toBe(hits === 0);
			if (hits === 1) same += 1;
			if (hits === 2) first += 1;
		}
		// Pure, 8 of 12: 2 x (8/12)(4/12) = 4/9 of the fights with one hit, (8/12)^2 = 4/9 with two.
		expect(Math.abs(same / 300 - 4 / 9)).toBeLessThan(0.08);
		expect(Math.abs(first / 300 - 4 / 9)).toBeLessThan(0.08);
	});
	it('Elk Guardian halves when its side has at least 1 initiative; Fire Assassin deals 5 more either way', () => {
		let halved = 0, twoOne = 0;
		for (const seed of SEEDS) {
			const { r, or, b, log } = fight(seed, { red: { spirits: [spirit(1, { 'Fire Assassin': 1 })] }, blue: { spirits: [spirit(1, { 'Elk Guardian': 1 })] }, orange: {} });
			const e = evilHit(r.initiativeRoll!) + evilHit(or!.initiativeRoll!), good = goodHit(b.initiativeRoll!);
			const h = log.includes('Elk Guardian: you have initiative — incoming damage is halved.');
			expect(h).toBe(good >= 1);
			expect(log).toContain('Fire Assassin: 5 more damage.');
			if (h) halved += 1;
			if (e === 2 && good === 1 && h) twoOne += 1;
		}
		expect(halved).toBeGreaterThan(350); // the Pure die hits in 8 of 12 rolls: about 400 of 600
		expect(twoOne).toBeGreaterThan(4); // both Fallen dice hit (1/36) and the Pure one too (2/3): about 11 of 600
	});
	it('the cards and the rules text in the words of the sum', () => {
		expect(classText('Ash Paladin')).toBe("When I awaken, gain 1 Initiative Die permanently and 2 Arcane Attack Dice.");
		expect(classText('Fire Assassin')).toBe('In [Combat], deal 5 more damage. After a combat in which you defeat a side, discard me.');
		expect(classText('Elk Guardian')).toBe("In [Combat], if you have at least 1 initiative, halve incoming damage (round up).");
		expect(classText('Feral Beast')).toBe('When a monster or an Evil player attacks you in [Combat], gain 1 initiative.');
		const brief = buildRulesBrief(frozen);
		expect(brief).toContain('two players on the same side who both hit have 2');
		expect(brief).toContain('The side with MORE initiative attacks first');
		expect(brief).toContain('a side with 0 initiative then has 1');
		expect(brief).not.toContain('has the initiative when any of its dice hits');
	});
});
