/**
 * The Navigation Power set of 2026-11-13 (powerRework), 11 general + 11 niche: each Power's
 * effect and the pool the engine drafts from.
 *
 *   npx vitest run src/lib/play/navigationPowersV2.test.ts
 */

import { describe, expect, it } from 'vitest';
import type { MonsterState, PlayCatalog, PublicGameState, SeatColor } from './types';
import { setCorruptionDiscardObligation } from './types';
import { makePlayer, makeState, spirit } from './effects/classes/testHelpers';
import {
	afterNavigationPowerCombat,
	beforeNavigationPowerCombat,
	navigationPowerPlayer,
	resolveNavigationPowerChoice,
	resolveNavigationPowerReveal,
	type NavigationPowerHooks
} from './navigationPowerEffects';
import {
	navigationPowerById,
	navigationPowerPool,
	isNavigationPowerId,
	type NavigationPowerId
} from './navigationPowers';
import { ownerAugmentCapacity, SPIRIT_AUGMENT_CLASSES } from './augments';
import { fightMonster } from './combat';
import { summonDrawSizes } from './runtime';
import { SPIRIT_WORLD_BAG } from './bags';
import { originRuneOptions } from './locationInteractions';
import { loadFrozenCatalog } from './agents/catalog';
import { buildRulesBrief } from './agents/rulesBrief';

const catalog: PlayCatalog = {
	guardians: [],
	spirits: [
		{ id: 'rune-spirit', name: 'Rune Spirit', cost: 7, classes: {}, origins: {}, awaken: { kind: 'rune_cost', mats: [] } },
		{ id: 'text-spirit', name: 'Text Spirit', cost: 9, classes: {}, origins: {}, awaken: { kind: 'text', text: 'Have 7 Fire Spirits.' } }
	],
	mats: [],
	dice: [],
	classes: SPIRIT_AUGMENT_CLASSES.map((name, i) => ({
		id: `class-${i}`,
		name,
		classType: 'normal',
		isSpecial: false,
		effectSchema: []
	}))
};

function setup(id: NavigationPowerId, destination = 'Arcane Abyss', overrides = {}, seed = 1) {
	const p = makePlayer({
		navigationPower: id,
		navigationDestination: destination,
		barrier: 2,
		maxBarrier: 8,
		brokenBarrier: 6,
		...overrides
	});
	const b = makePlayer({ playerColor: 'Blue', navigationDestination: 'Water Region', victoryPoints: 9 });
	const g = makePlayer({ playerColor: 'Green', navigationDestination: 'Fire Region', victoryPoints: 5 });
	const state = makeState(p, { Blue: b, Green: g }, seed);
	state.activeSeats = ['Red', 'Blue', 'Green'];
	state.round = 3;
	return { state, p: navigationPowerPlayer(p), b: navigationPowerPlayer(b) };
}
function choose(
	state: PublicGameState,
	seat: SeatColor,
	optionId: string,
	hooks: NavigationPowerHooks = {}
) {
	const offer = navigationPowerPlayer(state.players[seat]!).navigationPowerOffers?.[0];
	if (!offer) throw Error('missing offer');
	return resolveNavigationPowerChoice(state, seat, { offerId: offer.id, optionId }, catalog, hooks);
}
const monster = (over: Partial<MonsterState> = {}): MonsterState =>
	({
		id: 'm', name: 'Test Monster', hp: 6, maxHp: 6, damage: 5, rewardTrack: [], chooseAmount: 0,
		livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1,
		...over
	}) as MonsterState;

describe('powerRework: the pool', () => {
	it('is 11 general + 10 niche, with unique ids, names and no Evil-player trigger', () => {
		const pool = navigationPowerPool();
		expect(pool).toHaveLength(21);
		expect(pool.filter((p) => p.group === 'general')).toHaveLength(11);
		expect(pool.filter((p) => p.group === 'niche')).toHaveLength(10);
		expect(new Set(pool.map((p) => p.id)).size).toBe(21);
		expect(new Set(pool.map((p) => p.name)).size).toBe(21);
		for (const power of pool) {
			expect(power.text).not.toMatch(/Evil player/i);
			expect(isNavigationPowerId(power.id)).toBe(true);
			expect(navigationPowerById(power.id)?.text).toBe(power.text);
		}
	});
	it('Dark Bargain left the game: not in the pool, but a held copy keeps its name and text', () => {
		expect(navigationPowerPool().some((p) => p.id === 'dark-bargain')).toBe(false);
		expect(navigationPowerById('dark-bargain')?.name).toBe('Dark Bargain');
		expect(buildRulesBrief(loadFrozenCatalog())).not.toContain('Dark Bargain');
	});
	it('is not listed in the agent brief (Powers are out of the game since 2026-12-05)', () => {
		const brief = buildRulesBrief(loadFrozenCatalog());
		for (const power of navigationPowerPool()) expect(brief).not.toContain(power.name);
		expect(brief).not.toMatch(/If an Evil player enters/);
		expect(brief).toContain('There are no Navigation Powers in this game.');
	});
});

describe('powerRework: general Powers', () => {
	it('Ember Charge restores 5 Barrier at the reveal, alone, with no offer', () => {
		const { state, p } = setup('ember-charge-2');
		resolveNavigationPowerReveal(state, catalog);
		expect(p.barrier).toBe(7);
		expect(p.navigationPowerOffers ?? []).toHaveLength(0);
	});
	it("Underdog's Oath pays 1 VP per player ahead, from the VP before any Power resolved", () => {
		const { state, p, b } = setup('underdogs-oath', 'Fire Region', { victoryPoints: 6 });
		b.navigationPower = 'underdogs-oath';
		resolveNavigationPowerReveal(state, catalog);
		expect(p.victoryPoints).toBe(7); // only Blue (9) is ahead of 6; Green has 5
		expect(b.victoryPoints).toBe(9); // the leader gets nothing
	});
	it('Watchful Eye gives a rune of choice, then may change one held rune', () => {
		const [first, second] = originRuneOptions();
		const { state, p } = setup('watchful-eye-2', 'Forest Region');
		resolveNavigationPowerReveal(state, catalog);
		expect(choose(state, 'Red', first.runeId).ok).toBe(true);
		const held = () => p.mats.filter((m) => m.hasRune).map((m) => m.name);
		expect(held()).toEqual([first.name]);
		const convert = p.navigationPowerOffers![0];
		expect(convert.kind).toBe('convert-rune');
		const option = convert.options.find((o) => o.label.endsWith(`into ${second.name}`))!;
		expect(choose(state, 'Red', option.id).ok).toBe(true);
		expect(held()).toEqual([second.name]);
		expect(p.navigationPowerOffers).toEqual([]);
	});
	it('Unbroken Assault and Duelist’s Prize are on from the reveal and pay after a failed battle', () => {
		const a = setup('unbroken-assault-2');
		resolveNavigationPowerReveal(a.state, catalog);
		expect(a.p.navigationPowerOffers ?? []).toHaveLength(0); // no "Use power" step before the fight
		afterNavigationPowerCombat(a.state, 'Red', false);
		expect(choose(a.state, 'Red', 'accept').ok).toBe(true);
		// Past 10 Max Barrier each point restores 1 Barrier instead (2026-12-24).
		expect([a.p.maxBarrier, a.p.barrier]).toEqual([10, 10]);

		const d = setup('duelists-prize-2');
		resolveNavigationPowerReveal(d.state, catalog);
		afterNavigationPowerCombat(d.state, 'Red', false);
		afterNavigationPowerCombat(d.state, 'Red', false);
		expect(d.p.victoryPoints).toBe(2); // once

		const won = setup('duelists-prize-2');
		resolveNavigationPowerReveal(won.state, catalog);
		afterNavigationPowerCombat(won.state, 'Red', true);
		expect(won.p.victoryPoints).toBe(0);
	});
});

describe('powerRework: niche Powers', () => {
	it('Cinder Awakening offers only face-down spirits with a rune cost, and only at Fire', () => {
		const spirits = [
			spirit(1, {}, { id: 'rune-spirit', name: 'Rune Spirit', faceDown: true }),
			spirit(2, {}, { id: 'text-spirit', name: 'Text Spirit', faceDown: true })
		];
		const away = setup('cinder-awakening-2', 'Forest Region', { spirits });
		resolveNavigationPowerReveal(away.state, catalog);
		expect(away.p.navigationPowerOffers ?? []).toHaveLength(0);

		const { state, p } = setup('cinder-awakening-2', 'Fire Region', { spirits: structuredClone(spirits) });
		resolveNavigationPowerReveal(state, catalog);
		expect(p.navigationPowerOffers![0].options.map((o) => o.label)).toEqual([
			'Awaken Rune Spirit',
			'Decline'
		]);
		const awaken: NavigationPowerHooks['awaken'] = (s, seat, slot) => {
			s.players[seat]!.spirits.find((x) => x.slotIndex === slot)!.isFaceDown = false;
		};
		expect(choose(state, 'Red', '1', { awaken }).ok).toBe(true);
		expect(p.spirits.map((s) => s.isFaceDown)).toEqual([false, true]);
	});
	it('Forest Bounty gives 2 augments at the Forest, and no second augment slot', () => {
		const { state, p } = setup('forest-bounty-2', 'Forest Region', { spirits: [spirit(1, {})] });
		resolveNavigationPowerReveal(state, catalog);
		expect(choose(state, 'Red', 'Beast').ok).toBe(true);
		expect(choose(state, 'Red', 'Beast').ok).toBe(true);
		expect(p.navigationPowerOffers).toEqual([]);
		expect(p.unplacedAugments ?? []).toHaveLength(2);
		expect(ownerAugmentCapacity(p, p.spirits[0])).toBe(1);
		expect(navigationPowerById('forest-bounty-2')?.text).toBe('If you go to the Forest Region, gain 2 Spirit Augments of your choice at the Navigation reveal.');
	});
	it('Mountain Bastion: +3 Max Barrier and full Barrier; no VP for what the cap of 10 cuts off', () => {
		const { state, p } = setup('mountain-bastion-2', 'Mountain Region');
		resolveNavigationPowerReveal(state, catalog);
		expect([p.maxBarrier, p.barrier, p.victoryPoints]).toEqual([10, 10, 0]);
		expect(navigationPowerById('mountain-bastion-2')?.text).toBe('If you go to the Mountain Region, at the Navigation reveal gain 3 Barrier tokens and restore all your Barrier.');
		const low = setup('mountain-bastion-2', 'Mountain Region', { maxBarrier: 4, barrier: 1, brokenBarrier: 3 });
		resolveNavigationPowerReveal(low.state, catalog);
		expect([low.p.maxBarrier, low.p.barrier, low.p.victoryPoints]).toEqual([7, 7, 0]);
		const away = setup('mountain-bastion-2', 'Arcane Abyss');
		resolveNavigationPowerReveal(away.state, catalog);
		expect([away.p.maxBarrier, away.p.barrier]).toEqual([8, 2]);
	});
	it('Tidal Calling: Spirit World Summons draw 8 at the Water Region only', () => {
		const at = (navigationPower: NavigationPowerId | null, navigationDestination: string) =>
			summonDrawSizes(SPIRIT_WORLD_BAG, catalog, { navigationPower, navigationDestination });
		expect(at('tidal-calling', 'Water Region')).toEqual({ draw: 8, pick: 2 });
		expect(at('tidal-calling', 'Fire Region')).toEqual({ draw: 4, pick: 2 });
		expect(at(null, 'Water Region')).toEqual({ draw: 4, pick: 2 });
		expect(summonDrawSizes(SPIRIT_WORLD_BAG, catalog)).toEqual({ draw: 4, pick: 2 });
	});
	it('Abyssal Execution offers only cards at half Barrier or less, at the Abyss', () => {
		const monsterHand = [monster({ name: 'Fresh' }), monster({ name: 'Chipped', hp: 3 }), monster({ name: 'Scratched', hp: 4 })];
		const { state, p } = setup('abyssal-execution-2', 'Arcane Abyss', { monsterHand });
		resolveNavigationPowerReveal(state, catalog);
		expect(p.navigationPowerOffers![0].options.map((o) => o.id)).toEqual(['1', 'decline']);
		let executed = -1;
		const defeatMonster: NavigationPowerHooks['defeatMonster'] = (_s, _seat, _c, index) => {
			executed = index ?? -1;
		};
		expect(choose(state, 'Red', '1', { defeatMonster }).ok).toBe(true);
		expect(executed).toBe(1);
		const away = setup('abyssal-execution-2', 'Fire Region', { monsterHand: structuredClone(monsterHand) });
		resolveNavigationPowerReveal(away.state, catalog);
		expect(away.p.navigationPowerOffers ?? []).toHaveLength(0);
	});
	it('Sudden Strike: you gain the initiative, so you attack at the same time as the monster', () => {
		expect(navigationPowerById('sudden-strike')?.text).toBe(
			'In Combat this round, your side has at least 1 initiative.'
		);
		const fight = (power: NavigationPowerId | null) => {
			const { state, p } = setup(power ?? 'battle-guard', 'Arcane Abyss', {
				navigationPower: power,
				barrier: 4,
				maxBarrier: 4,
				brokenBarrier: 0,
				spirits: [spirit(1, { Beast: 9 })], // 9 flat damage, no dice needed
				monsterHand: [monster()]
			}, 2); // seed 2: the Pure initiative die misses
			resolveNavigationPowerReveal(state, catalog);
			const result = fightMonster(state, 'Red', catalog, 0)!;
			return { result, p };
		};
		const plain = fight(null);
		expect(plain.result.corrupted).toBe(true); // a monster always has the initiative: it hits for 5 at Barrier 4
		expect(plain.result.killed).toBe(false); // the initiative die missed: a corrupted player cannot strike back
		const struck = fight('sudden-strike');
		expect(struck.result.corrupted).toBe(true); // the hit still lands…
		expect(struck.result.killed).toBe(true); // …and the attack at the same time kills
	});
	it('Sudden Strike flag is set in the combat hook', () => {
		const { state, p } = setup('sudden-strike');
		resolveNavigationPowerReveal(state, catalog);
		beforeNavigationPowerCombat(state, 'Red', false);
		expect(p.alwaysAttackFirst).toBe(true);
	});
	it('Tempered Dice upgrades the lowest dice 5 times and stops at exalted', () => {
		const dice = (tiers: string[]) => tiers.map((tier, i) => ({ instanceId: `d${i}`, tier })) as never;
		const { state, p } = setup('tempered-dice', 'Forest Region', {
			attackDice: dice(['basic', 'basic', 'basic', 'enchanted', 'arcane'])
		});
		resolveNavigationPowerReveal(state, catalog);
		expect(p.attackDice.map((d) => d.tier).sort()).toEqual(['arcane', 'enchanted', 'enchanted', 'exalted', 'exalted']);
		const capped = setup('tempered-dice', 'Forest Region', { attackDice: dice(['exalted', 'arcane']) });
		resolveNavigationPowerReveal(capped.state, catalog);
		expect(capped.p.attackDice.map((d) => d.tier)).toEqual(['exalted', 'arcane']);
	});
	it('Dark Bargain (out of the pool; a held copy still works) pays 3 VP on the first corruption of the round only', () => {
		const { state, p } = setup('dark-bargain', 'Arcane Abyss', { spirits: [spirit(1, {}), spirit(2, {})] });
		resolveNavigationPowerReveal(state, catalog);
		p.corruptionCount = 1;
		setCorruptionDiscardObligation(p);
		expect(p.victoryPoints).toBe(3);
		expect(p.pendingCorruptionDiscard?.count).toBe(1); // the sacrifice is still owed
		p.corruptionCount = 2;
		setCorruptionDiscardObligation(p);
		expect(p.victoryPoints).toBe(3);
	});
	it('Soul Ward cancels the sacrifice (and the Fallen VP debt) of the first corruption only', () => {
		const { state, p } = setup('soul-ward', 'Arcane Abyss', { spirits: [spirit(1, {})], victoryPoints: 5 });
		resolveNavigationPowerReveal(state, catalog);
		p.corruptionCount = 4;
		expect(setCorruptionDiscardObligation(p, undefined, { wasFallen: true })).toBe(0);
		expect(p.pendingCorruptionDiscard ?? null).toBeNull();
		expect(p.victoryPoints).toBe(5);
		p.corruptionCount = 5;
		expect(setCorruptionDiscardObligation(p, undefined, { wasFallen: true })).toBe(4); // 5 owed, 1 spirit
		expect(p.pendingCorruptionDiscard?.count).toBe(1);
	});
	it('a player without these Powers is corrupted exactly as before', () => {
		const { p } = setup('battle-guard', 'Arcane Abyss', { spirits: [spirit(1, {}), spirit(2, {})] });
		p.corruptionCount = 2;
		expect(setCorruptionDiscardObligation(p)).toBe(0);
		expect(p.pendingCorruptionDiscard?.count).toBe(2);
		expect(p.victoryPoints).toBe(0);
	});
	it('Abyssal Reckoning pays by status: Pure 0, Tainted 1, Corrupt 2, Fallen 4', () => {
		const paid = [0, 1, 2, 3].map((statusLevel) => {
			const { state, p } = setup('abyssal-reckoning-2', 'Forest Region', { statusLevel });
			resolveNavigationPowerReveal(state, catalog);
			return p.victoryPoints;
		});
		expect(paid).toEqual([0, 1, 2, 4]);
	});
	it('Twin Rhythm trains once and cultivates once, wherever the player is', () => {
		const { state } = setup('twin-rhythm', 'Arcane Abyss');
		resolveNavigationPowerReveal(state, catalog);
		const calls: string[] = [];
		const hooks: NavigationPowerHooks = {
			train: () => void calls.push('train'),
			cultivate: () => void calls.push('cultivate')
		};
		expect(choose(state, 'Red', 'accept', hooks).ok).toBe(true);
		expect(calls).toEqual(['train', 'cultivate']);
	});
});
