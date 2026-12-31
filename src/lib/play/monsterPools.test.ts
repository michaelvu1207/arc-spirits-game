/** Limited Abyss monster pools (catalog.monsterPools, from monster_pools.json). */
import { describe, expect, it } from 'vitest';
import { loadFrozenCatalog, loadLocalDesignCatalog } from './agents/catalog';
import { createAgentLobby, pickGuardians, seatsFor } from './agents/setup';
import { canApply } from './legality';
import { buildMonsterRewards } from './monsterRewards';
import { normalizeMonsterPools } from './monsterPools';
import { buildSessionProjection, monsterDifficulty } from './runtime';
import { botActorFor } from './server/botPolicy';
import { SEAT_COLORS } from './types';
import type { PlayCatalog, PublicGameState } from './types';

// A monster card's deck is its `stage`. Every card of the frozen test catalog is stage 1, so the
// cards here get the stage of their Barrier band: 2 of Difficulty 1, 3 of 2, 3 of 3.
const frozen: PlayCatalog = loadFrozenCatalog();
const base: PlayCatalog = {
	...frozen,
	monsters: (frozen.monsters ?? []).map((m) => ({ ...m, stage: m.barrier >= 8 ? 3 : m.barrier >= 4 ? 2 : 1 }))
};

function game(catalog: PlayCatalog, seats: number, seed = 11): PublicGameState {
	const guardians = pickGuardians(catalog, seed, seats);
	return createAgentLobby(
		catalog,
		seed,
		seatsFor(seats).map((seat, i) => ({ seat, guardian: guardians[i] }))
	);
}

const byDifficulty = (state: PublicGameState) =>
	[1, 2, 3].map((d) => state.bags.monsters.contents.filter((c) => c.difficulty === d).length);

describe('monster pools', () => {
	it('without a pool table every catalog card is dealt (unchanged behaviour)', () => {
		const state = game(base, 4);
		const all = [1, 2, 3].map(
			(d) => (base.monsters ?? []).filter((m) => monsterDifficulty(m, base) === d).length
		);
		expect(all).toEqual([2, 3, 3]);
		expect(byDifficulty(state)).toEqual(all);
		expect(state.monsterDecks!.map((d) => d.total)).toEqual(all);
	});

	it('deals the pool size per difficulty for the player count, as a seeded subset', () => {
		const monsterPools = normalizeMonsterPools([
			{ players: 2, difficulty: 1, size: 1 },
			{ players: 2, difficulty: 2, size: 2 },
			{ players: 2, difficulty: 3, size: 1 },
			{ players: 4, difficulty: 1, size: 2 },
			{ players: 4, difficulty: 2, size: 1 },
			{ players: 4, difficulty: 3, size: 2 },
			{ players: 4, difficulty: 9, size: 4 } // invalid row: dropped
		]);
		expect(monsterPools).toHaveLength(6);
		const catalog = { ...base, monsterPools };
		const two = game(catalog, 2);
		expect(byDifficulty(two)).toEqual([1, 2, 1]);
		expect(two.monsterDecks!.map((d) => d.total)).toEqual([1, 2, 1]);
		const four = game(catalog, 4);
		expect(byDifficulty(four)).toEqual([2, 1, 2]);
		// The same seed deals the same cards; the projection's "cards left" is the real count.
		expect(game(catalog, 4).bags.monsters.contents).toEqual(four.bags.monsters.contents);
		const view = buildSessionProjection(four, { role: 'spectator', seatColor: null, displayName: null });
		expect(view.monsterDecks!.map((d) => d.count)).toEqual([2, 1, 2]);
		// A player count with no rows is unlimited.
		const three = game(catalog, 3);
		expect(byDifficulty(three)).toEqual(byDifficulty(game(base, 3)));
	});

	it('an empty pool cannot be drawn from', () => {
		const catalog = {
			...base,
			monsterPools: normalizeMonsterPools([
				{ players: 2, difficulty: 1, size: 0 },
				{ players: 2, difficulty: 2, size: 1 },
				{ players: 2, difficulty: 3, size: 1 }
			])
		};
		const state = game(catalog, 2);
		state.phase = 'location';
		state.players.Red!.navigationDestination = 'Arcane Abyss';
		const actor = botActorFor(state, 'Red');
		expect(canApply(state, actor, { type: 'drawMonsterCards', difficulty: 1 }, catalog)).toBe(false);
		expect(canApply(state, actor, { type: 'drawMonsterCards', difficulty: 2 }, catalog)).toBe(true);
	});

	it('a card marked alwaysInPool is in its pool at every seed; the rest is the seeded pick', () => {
		const d2 = (base.monsters ?? []).filter((m) => monsterDifficulty(m, base) === 2);
		expect(d2).toHaveLength(3);
		const monsterPools = normalizeMonsterPools([
			{ players: 2, difficulty: 2, size: 1 },
			{ players: 4, difficulty: 2, size: 2 }
		]);
		for (const always of d2) {
			const catalog: PlayCatalog = {
				...base,
				monsterPools,
				monsters: (base.monsters ?? []).map((m) => (m.id === always.id ? { ...m, alwaysInPool: true } : m))
			};
			for (let seed = 1; seed <= 12; seed++) {
				// A pool of one is that card alone.
				const two = game(catalog, 2, seed).bags.monsters.contents.filter((c) => c.difficulty === 2);
				expect(two.map((c) => c.id)).toEqual([always.id]);
				// A pool of two: that card and one of the others.
				const four = game(catalog, 4, seed).bags.monsters.contents.filter((c) => c.difficulty === 2);
				expect(four).toHaveLength(2);
				expect(four.map((c) => c.id)).toContain(always.id);
			}
		}
	});
});

// Michael, 2026-11-30, the whole monster set:
//   Difficulty 1: four cards of 2 VP and an Arcane Abyss Summon, eight cards of 3 VP;
//   Difficulty 2: four cards of 4 VP, an Arcane Abyss Summon and a rune (one per basic rune), eight cards of 5 VP;
//   both decks: a 2-player game has only the four, every further player adds two of the others;
//   Difficulty 3: one card per player, each worth 8 or 9 VP.
describe('the monster decks of the game data', () => {
	const live = loadLocalDesignCatalog('data');
	const deckOf = (difficulty: number) => (live.monsters ?? []).filter((m) => !m.permanent && monsterDifficulty(m, live) === difficulty);
	const kinds = (rewardTrack: string[]) => buildMonsterRewards(rewardTrack).map((r) => (r.effect.type === 'vp' ? `vp${r.effect.amount}` : r.effect.type === 'rune' ? `rune:${r.effect.rune.name}` : r.effect.type === 'action' ? `action:${r.effect.action}` : r.effect.type));
	const vp = (rewardTrack: string[]) => buildMonsterRewards(rewardTrack).reduce((t, r) => t + (r.effect.type === 'vp' ? r.effect.amount : 0), 0);

	it('Difficulty 1: four cards of 2 VP and a summon, always in the pool, and eight of 3 VP', () => {
		const special = deckOf(1).filter((m) => m.alwaysInPool);
		expect(special).toHaveLength(4);
		for (const m of special) {
			const k = kinds(m.rewardTrack);
			expect(k).toHaveLength(2);
			expect(k[0]).toBe('vp2');
			expect(k[1].startsWith('action:')).toBe(true);
		}
		const plain = deckOf(1).filter((m) => !m.alwaysInPool);
		expect(plain).toHaveLength(8);
		for (const m of plain) expect(kinds(m.rewardTrack)).toEqual(['vp3']);
	});

	it('Difficulty 2: four cards of 4 VP, a summon and a rune, always in the pool, and eight of 5 VP', () => {
		const special = deckOf(2).filter((m) => m.alwaysInPool);
		expect(special).toHaveLength(4);
		const runes = new Set<string>();
		for (const m of special) {
			const k = kinds(m.rewardTrack);
			expect(k).toHaveLength(3);
			expect(k[0]).toBe('vp4');
			expect(k[1]).toBe(kinds(deckOf(1).find((x) => x.alwaysInPool)!.rewardTrack)[1]); // the same summon
			expect(k[2].startsWith('rune:')).toBe(true);
			runes.add(k[2]);
		}
		expect(runes.size).toBe(4);
		const plain = deckOf(2).filter((m) => !m.alwaysInPool);
		expect(plain).toHaveLength(8);
		for (const m of plain) expect(kinds(m.rewardTrack)).toEqual(['vp5']);
	});

	it('Difficulty 3: twelve different cards of 8 or 9 VP in six pairs with the same numbers, none always in the pool', () => {
		// Michael, 30 December 2026: "The 12 is good". Six new bosses take the place of the second
		// copies of the six, each with exactly the numbers and rewards of its pair.
		expect(deckOf(3)).toHaveLength(12);
		expect(new Set(deckOf(3).map((m) => m.name)).size).toBe(12);
		for (const m of deckOf(3)) {
			expect([8, 9]).toContain(vp(m.rewardTrack));
			expect(m.barrier).toBe(30);
			expect(m.alwaysInPool).toBeUndefined();
		}
		const line = (m: NonNullable<typeof live.monsters>[number]) => JSON.stringify([m.barrier, m.damage, m.rewardTrack, m.chooseAmount, m.initiative]);
		const by = new Map(deckOf(3).map((m) => [m.name, m]));
		for (const [added, first] of [
			['Abyss Ferryman', 'Black Phoenix'],
			['Eclipse Moth', 'Moon Reaper'],
			['Spirit Stag', 'Abyss Raven'],
			['Night Kraken', 'Star Demon'],
			['Void Knight', 'Arcane Dragon'],
			['Fan Assassin', 'Arcane Synthesizer']
		])
			expect(line(by.get(added)!), added).toBe(line(by.get(first)!));
	});

	it('deals 2 cards per player in each deck; the first four of Difficulty 1 and 2 are the marked cards', () => {
		const marked = (difficulty: number) => deckOf(difficulty).filter((m) => m.alwaysInPool).map((m) => m.id).sort();
		for (const players of [2, 3, 4, 5, 6]) {
			for (let seed = 1; seed <= 8; seed++) {
				const guardians = pickGuardians(live, seed, players);
				const state = createAgentLobby(live, seed, SEAT_COLORS.slice(0, players).map((seat, i) => ({ seat, guardian: guardians[i] })));
				const deck = (difficulty: number) => state.bags.monsters.contents.filter((c) => c.difficulty === difficulty);
				for (const difficulty of [1, 2]) {
					expect(deck(difficulty)).toHaveLength(4 + 2 * (players - 2));
					expect(deck(difficulty).map((c) => c.id ?? '').filter((id) => marked(difficulty).includes(id)).sort()).toEqual(marked(difficulty));
				}
				// Difficulty 3: 2 per player since 7 December 2026, from the twelve different cards.
				expect(deck(3)).toHaveLength(2 * players);
				expect(new Set(state.bags.monsters.contents.map((c) => c.guid)).size).toBe(state.bags.monsters.contents.length);
				expect(state.monsterDecks!.map((x) => x.total)).toEqual([deck(1).length, deck(2).length, 2 * players]);
			}
		}
	});
});

describe('the Difficulty 3 deck: 2 cards for each player', () => {
	const design: PlayCatalog = loadLocalDesignCatalog();
	const different = (design.monsters ?? []).filter((m) => !m.permanent && monsterDifficulty(m, design) === 3).length;
	it('the pool table gives 2 Difficulty 3 cards per player', () => {
		for (const players of [2, 3, 4, 5, 6])
			expect(design.monsterPools!.find((r) => r.players === players && r.difficulty === 3)!.size).toBe(2 * players);
	});
	it('deals 2 per player from the twelve different cards: no card twice at any player count', () => {
		expect(different).toBe(12);
		for (const players of [2, 3, 4, 5, 6]) {
			const cards = game(design, players).bags.monsters.contents.filter((c) => c.difficulty === 3);
			expect(cards).toHaveLength(2 * players);
			expect(new Set(cards.map((c) => c.guid)).size).toBe(cards.length);
			// No second copy while the different cards are enough (twelve: never).
			const perCard = Object.values(Object.groupBy(cards, (c) => String(c.id))).map((g) => g!.length);
			expect(Math.max(...perCard)).toBe(2 * players > different ? 2 : 1);
		}
	});
});
