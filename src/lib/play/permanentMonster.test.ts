/**
 * The permanent monster (monsters_v2 `permanent: true`; Michael, 2026-11-14): never in a deck,
 * never used up; at the Arcane Abyss a player may take a copy into the hand instead of drawing
 * from a deck; with one in the catalog, empty decks do not end the game. All through the real
 * reducer.
 */
import { describe, expect, it } from 'vitest';
import { applyGameCommand, buildSessionProjection, createLobbyState } from './runtime';
import { advanceMonsterIfDefeated } from './combat';
import { canApply } from './legality';
import { agentLegalCommands } from './agents/actionSurface';
import { labelFor } from './agents/labels';
import { buildRulesBrief } from './agents/rulesBrief';
import { nextMonsterCardCommand } from './bots/monsterCardAutopilot';
import type { GameCommand, PlayCatalog, PlayCatalogMonster, PublicGameState } from './types';

const VP = '70792514-aa43-4526-a7a4-0f1e4ca55d71';
const ABYSS_SUMMON = '12ff8ffe-20cb-4a86-a493-5e4ff8b9dc3e';
const HOST = { memberId: 'm-host', displayName: 'Host', role: 'host', seatColor: null } as const;
const ACTORS = {
	Red: { ...HOST, seatColor: 'Red' },
	Blue: { memberId: 'm-b', displayName: 'B', role: 'player', seatColor: 'Blue' }
} as const;
// A card's deck is its stage.
const deckMonster = (i: number, barrier: number, stage: 1 | 2 | 3): PlayCatalogMonster => ({
	id: `m-${i}`, name: `Deck Monster ${i}`, damage: 1, barrier, rewardTrack: [VP], dicePool: [], chooseAmount: 1, stage, order: i
});
const LURKER: PlayCatalogMonster = {
	id: 'perm', name: 'Abyss Lurker', damage: 3, barrier: 1, rewardTrack: [VP, ABYSS_SUMMON], dicePool: [], chooseAmount: 2, stage: 1, order: 99, initiative: 4, permanent: true
};
const catalogWith = (permanent: boolean): PlayCatalog => ({
	guardians: [
		{ id: 'g-a', name: 'Myrtle', originId: 'o1' },
		{ id: 'g-b', name: 'Nyra', originId: 'o2' }
	],
	mats: [],
	classes: [],
	dice: [{ id: 'basic_attack', name: 'Basic Attack', diceType: 'attack' }],
	spirits: Array.from({ length: 12 }, (_, i) => ({ id: `s-${i}`, name: `Spirit ${i}`, cost: i < 6 ? 2 : 8, classes: {}, origins: {} })),
	monsters: [deckMonster(1, 1, 1), deckMonster(2, 2, 1), deckMonster(3, 5, 2), deckMonster(4, 9, 3), ...(permanent ? [LURKER] : [])]
});

function apply(state: PublicGameState, catalog: PlayCatalog, actor: object, command: GameCommand) {
	return applyGameCommand(state, actor as never, command, catalog);
}
function ok(state: PublicGameState, catalog: PlayCatalog, actor: object, command: GameCommand): PublicGameState {
	const r = apply(state, catalog, actor, command);
	if (!r.ok) throw new Error(`${command.type}: ${r.error.message}`);
	return r.state;
}
/** Red and Blue at the Arcane Abyss, Location step of round 1. */
function atAbyss(catalog: PlayCatalog): PublicGameState {
	let s = createLobbyState({ roomCode: 'PERM', guardianNames: ['Myrtle', 'Nyra'] });
	s = ok(s, catalog, { ...HOST, seatColor: null }, { type: 'claimSeat', seatColor: 'Red' });
	s = ok(s, catalog, { ...ACTORS.Blue, seatColor: null }, { type: 'claimSeat', seatColor: 'Blue' });
	s = ok(s, catalog, ACTORS.Red, { type: 'selectGuardian', guardianName: 'Myrtle' });
	s = ok(s, catalog, ACTORS.Blue, { type: 'selectGuardian', guardianName: 'Nyra' });
	s = ok(s, catalog, ACTORS.Red, { type: 'startGame', seed: 7 });
	for (const seat of ['Red', 'Blue'] as const)
		s = ok(s, catalog, ACTORS[seat], { type: 'lockNavigation', destination: 'Arcane Abyss' });
	if (s.phase !== 'location') s = ok(s, catalog, ACTORS.Red, { type: 'forceAdvancePhase' });
	expect(s.phase).toBe('location');
	return s;
}
const TAKE: GameCommand = { type: 'drawMonsterCards', difficulty: 1, permanent: true };
/** Who holds the permanent monster, as every viewer of the room is told (a spectator here). */
const heldBy = (s: PublicGameState) =>
	buildSessionProjection(s, { displayName: 'Watcher', role: 'spectator', seatColor: null })
		.permanentMonsterHeldBy;

describe('permanent monster', () => {
	const cat = catalogWith(true);

	it('is on the table from the start, in no deck, and the deck totals do not count it', () => {
		const s = atAbyss(cat);
		expect(s.permanentMonster).toMatchObject({ name: 'Abyss Lurker', hp: 1, maxHp: 1, damage: 3, permanent: true });
		expect(s.permanentMonster?.initiative).toBeUndefined(); // a monster always has the initiative: its printed number is not used
		expect(s.bags.monsters.contents.some((c) => c.id === 'perm')).toBe(false);
		expect(s.bags.monsters.contents).toHaveLength(4);
		expect((s.monsterDecks ?? []).map((d) => d.total)).toEqual([2, 1, 1]);
	});

	it('taking it puts the card in the hand, uses the draw of the visit, and takes nothing from a deck; it is one card', () => {
		let s = atAbyss(cat);
		s = ok(s, cat, ACTORS.Red, TAKE);
		const red = s.players.Red!;
		expect(red.monsterHand?.map((c) => c.name)).toEqual(['Abyss Lurker']);
		expect(red.pendingMonsterDraw ?? null).toBeNull();
		expect(s.bags.monsters.contents).toHaveLength(4);
		// One draw per visit: neither a deck nor a second copy.
		expect(apply(s, cat, ACTORS.Red, TAKE).ok).toBe(false);
		expect(apply(s, cat, ACTORS.Red, { type: 'drawMonsterCards', difficulty: 1 }).ok).toBe(false);
		// It is ONE card (Michael, 2026-11-28): while Red holds it, nobody else can take it.
		const blue = apply(s, cat, ACTORS.Blue, TAKE);
		expect(blue.ok).toBe(false);
		if (!blue.ok) expect(blue.error.code).toBe('permanent_monster_taken');
		expect(canApply(s, ACTORS.Blue as never, TAKE, cat)).toBe(false);
		expect(agentLegalCommands(s, 'Blue', cat).commands).not.toContainEqual(TAKE);
		expect(heldBy(s)).toBe('Red');
	});

	it('once the holder defeats it, it is back in the pool for the others', () => {
		let s = atAbyss(cat);
		expect(heldBy(s)).toBeUndefined();
		s = ok(s, cat, ACTORS.Red, TAKE);
		const red = s.players.Red!;
		red.barrier = 10;
		red.maxBarrier = 10;
		// Exalted dice never roll 0 (faces 1-2): the 1-Barrier card dies whatever the seed rolls.
		red.attackDice = Array.from({ length: 3 }, (_, i) => ({ instanceId: `d${i}`, tier: 'exalted' as const }));
		s = ok(s, cat, ACTORS.Red, { type: 'startCombat', handIndex: 0 });
		expect(s.players.Red!.monsterHand).toHaveLength(0);
		expect(heldBy(s)).toBeUndefined();
		s = ok(s, cat, ACTORS.Blue, TAKE);
		expect(s.players.Blue!.monsterHand?.map((c) => c.id)).toEqual(['perm']);
		expect(s.players.Blue!.monsterHand![0].hp).toBe(s.players.Blue!.monsterHand![0].maxHp);
	});

	it('given up for a drawn card, it is back in the pool at once', () => {
		let s = atAbyss(cat);
		s = ok(s, cat, ACTORS.Red, TAKE);
		s.players.Red!.monsterDrawRound = s.round - 1; // a later visit
		s = ok(s, cat, ACTORS.Red, { type: 'drawMonsterCards', difficulty: 1 });
		s = ok(s, cat, ACTORS.Red, { type: 'keepMonsterCard', index: 0, replaceHandIndex: 0 });
		expect(s.players.Red!.monsterHand!.some((c) => c.permanent)).toBe(false);
		expect(heldBy(s)).toBeUndefined();
		expect(canApply(s, ACTORS.Blue as never, TAKE, cat)).not.toBe(false);
	});

	it('defeating it gives its reward; it is there again next time', () => {
		let s = atAbyss(cat);
		s = ok(s, cat, ACTORS.Red, TAKE);
		const red = s.players.Red!;
		red.barrier = 10;
		red.maxBarrier = 10;
		// Exalted dice never roll 0 (faces 1-2): the 1-Barrier card dies whatever the seed rolls.
		red.attackDice = Array.from({ length: 3 }, (_, i) => ({ instanceId: `d${i}`, tier: 'exalted' as const }));
		const vpBefore = red.victoryPoints;
		s = ok(s, cat, ACTORS.Red, { type: 'startCombat', handIndex: 0 });
		expect(s.combats.find((c) => c.kind === 'monster')?.killed).toBe(true);
		expect(s.players.Red!.monsterHand).toHaveLength(0);
		expect(s.players.Red!.barrier).toBe(7); // a monster always has the initiative: it hits for 3
		s = ok(s, cat, ACTORS.Red, { type: 'resolveMonsterReward', picks: [] });
		expect(s.players.Red!.victoryPoints).toBe(vpBefore + 1);
		expect(s.permanentMonster?.hp).toBe(1); // the table card is untouched
		// A later visit: the draw is available again.
		s.players.Red!.monsterDrawRound = s.round - 1;
		s.players.Red!.handDraws = [];
		expect(canApply(s, ACTORS.Red as never, TAKE, cat)).not.toBe(false);
	});

	it('the hand limit of 1 applies: a player who holds a deck card cannot take it', () => {
		let s = atAbyss(cat);
		s = ok(s, cat, ACTORS.Red, { type: 'drawMonsterCards', difficulty: 1 });
		s = ok(s, cat, ACTORS.Red, { type: 'keepMonsterCard', index: 0 });
		s.players.Red!.monsterDrawRound = s.round - 1; // a later visit
		const res = apply(s, cat, ACTORS.Red, TAKE);
		expect(res.ok).toBe(false);
		if (!res.ok) expect(res.error.code).toBe('monster_hand_full');
	});

	it('empty decks do not end the game while there is a permanent monster', () => {
		const withPerm = atAbyss(cat);
		withPerm.bags.monsters.contents = [];
		advanceMonsterIfDefeated(withPerm, cat);
		expect(withPerm.spiritWorldSaved ?? false).toBe(false);
		const plain = catalogWith(false);
		const without = atAbyss(plain);
		without.bags.monsters.contents = [];
		advanceMonsterIfDefeated(without, plain);
		expect(without.spiritWorldSaved).toBe(true);
	});

	it('a catalog without one: no table card, the command is refused, games deal as before', () => {
		const plain = catalogWith(false);
		const s = atAbyss(plain);
		expect(s.permanentMonster).toBeUndefined();
		expect(apply(s, plain, ACTORS.Red, TAKE).ok).toBe(false);
		expect(canApply(s, ACTORS.Red as never, TAKE, plain)).toBe(false);
		// Same seed, same deck order with and without the permanent row.
		expect(atAbyss(cat).bags.monsters.contents.map((c) => c.id)).toEqual(s.bags.monsters.contents.map((c) => c.id));
	});

	it('AI seats see it as an action, bots take it when every deck is empty, and the rules text names it', () => {
		const s = atAbyss(cat);
		const { commands } = agentLegalCommands(s, 'Red', cat);
		const take = commands.find((c) => c.type === 'drawMonsterCards' && c.permanent);
		expect(take).toBeTruthy();
		expect(labelFor(take!, s, 'Red', cat)).toContain('Take the permanent monster Abyss Lurker');
		expect(buildRulesBrief(cat)).toContain('Permanent monster "Abyss Lurker": Barrier 1, damage 3, each kill gives ONE of these');
		expect(buildRulesBrief(cat)).not.toContain('when every monster card is defeated');
		expect(buildRulesBrief(catalogWith(false))).toContain('when every monster card is defeated');
		s.bags.monsters.contents = [];
		expect(nextMonsterCardCommand(s, 'Red', cat)).toEqual(TAKE);
	});
});

describe('a kill of the permanent monster gives one reward, the player\'s choice', () => {
	const cat: PlayCatalog = catalogWith(true);
	/** Red has just defeated the Abyss Lurker and has the claim open. */
	function killed(catalog: PlayCatalog): PublicGameState {
		let s = atAbyss(catalog);
		s = ok(s, catalog, ACTORS.Red, TAKE);
		const red = s.players.Red!;
		red.barrier = 10;
		red.maxBarrier = 10;
		// Exalted dice never roll 0 (faces 1-2): the 1-Barrier card dies whatever the seed rolls.
		red.attackDice = Array.from({ length: 3 }, (_, i) => ({ instanceId: `d${i}`, tier: 'exalted' as const }));
		s = ok(s, catalog, ACTORS.Red, { type: 'startCombat', handIndex: 0 });
		expect(s.combats.find((c) => c.kind === 'monster')?.killed).toBe(true);
		return s;
	}

	it('the claim is marked as a choice of one, and AI seats get one action for each reward', () => {
		const s = killed(cat);
		expect(s.players.Red!.pendingReward).toMatchObject({ chooseOne: true, chooseAmount: 1 });
		const claims = agentLegalCommands(s, 'Red', cat).commands.filter((c) => c.type === 'resolveMonsterReward');
		expect(claims).toEqual([
			{ type: 'resolveMonsterReward', picks: [0] },
			{ type: 'resolveMonsterReward', picks: [1] }
		]);
		const labels = claims.map((c) => labelFor(c, s, 'Red', cat));
		expect(labels[0]).toContain('Claim ONE reward of Abyss Lurker');
		expect(labels[0]).toContain('you do not get');
		expect(labels[0]).not.toBe(labels[1]);
	});

	it('taking the Victory Point gives 1 VP and no summon', () => {
		let s = killed(cat);
		const vpBefore = s.players.Red!.victoryPoints;
		s = ok(s, cat, ACTORS.Red, { type: 'resolveMonsterReward', picks: [0] });
		expect(s.players.Red!.victoryPoints).toBe(vpBefore + 1);
		expect(s.players.Red!.handDraws ?? []).toHaveLength(0);
		expect(s.players.Red!.pendingReward ?? null).toBeNull();
	});

	it('taking the Arcane Abyss Summon opens the summon and gives no VP', () => {
		let s = killed(cat);
		const vpBefore = s.players.Red!.victoryPoints;
		s = ok(s, cat, ACTORS.Red, { type: 'resolveMonsterReward', picks: [1] });
		expect(s.players.Red!.victoryPoints).toBe(vpBefore);
		expect(s.players.Red!.handDraws.length).toBeGreaterThan(0);
	});

	it('a claim that names no reward takes the first one (the Victory Point)', () => {
		let s = killed(cat);
		const vpBefore = s.players.Red!.victoryPoints;
		s = ok(s, cat, ACTORS.Red, { type: 'resolveMonsterReward', picks: [] });
		expect(s.players.Red!.victoryPoints).toBe(vpBefore + 1);
		expect(s.players.Red!.handDraws ?? []).toHaveLength(0);
	});

	it('the rules text says it is one or the other', () => {
		expect(buildRulesBrief(cat)).toContain('each kill gives ONE of these, your choice:');
		expect(buildRulesBrief(cat)).not.toContain('VP per kill plus its other rewards');
	});
});

describe('copies of the permanent monster', () => {
	it('is two with four players and one with fewer', async () => {
		const { permanentMonsterCopies, permanentMonsterHolder, permanentMonsterHolders } = await import('./rules');
		expect([2, 3, 4].map(permanentMonsterCopies)).toEqual([1, 1, 2]);
		const held = { monsterHand: [{ permanent: true }] };
		const four = { activeSeats: ['Red', 'Blue', 'Orange', 'Green'] as const, players: { Red: held, Blue: {}, Orange: {}, Green: {} } };
		// One of the two copies is held: the other is still free.
		expect(permanentMonsterHolders(four)).toEqual(['Red']);
		expect(permanentMonsterHolder(four)).toBeNull();
		// Both are held: nobody can take one.
		const both = { ...four, players: { ...four.players, Orange: held } };
		expect(permanentMonsterHolders(both)).toEqual(['Red', 'Orange']);
		expect(permanentMonsterHolder(both)).toBe('Red');
		// Three players: the one copy is taken.
		const three = { activeSeats: ['Red', 'Blue', 'Orange'] as const, players: { Red: held, Blue: {}, Orange: {} } };
		expect(permanentMonsterHolder(three)).toBe('Red');
	});
});

describe('monster abilities of 7 December 2026', () => {
	it('the ability of Difficulty 1 and 2 cards is on after 2 kills of that Difficulty; it changes no damage', async () => {
		const { difficulty2Enraged, difficulty3DamageReduction, monsterDamageAgainst } = await import('./rules');
		const card = { damage: 5, enragedAfterKills: 2 };
		expect(difficulty2Enraged(card, { difficulty2Kills: 1 })).toBe(false);
		expect(monsterDamageAgainst(card, { difficulty2Kills: 1 })).toBe(5);
		expect(difficulty3DamageReduction(0, card, { difficulty2Kills: 1 })).toBe(0);
		expect(difficulty2Enraged(card, { difficulty2Kills: 2 })).toBe(true);
		expect(monsterDamageAgainst(card, { difficulty2Kills: 2 })).toBe(5);
		expect(difficulty3DamageReduction(0, card, { difficulty2Kills: 2 })).toBe(0);
		// Each Difficulty counts only its own defeats (Michael, 19 December 2026: "It's not if I kill 2 class 1,
		// then I can't kill/get stuff for class 2").
		const d1 = { damage: 3, enragedAfterKills: 2, difficulty: 1 };
		const d2 = { damage: 5, enragedAfterKills: 2, difficulty: 2 };
		expect(difficulty2Enraged(d1, { difficulty2Kills: 1, difficulty1Kills: 1 })).toBe(false);
		expect(difficulty2Enraged(d2, { difficulty2Kills: 1, difficulty1Kills: 1 })).toBe(false);
		expect(difficulty2Enraged(d2, { difficulty2Kills: 0, difficulty1Kills: 2 })).toBe(false);
		expect(difficulty2Enraged(d1, { difficulty2Kills: 2, difficulty1Kills: 0 })).toBe(false);
		expect(difficulty2Enraged(d2, { difficulty2Kills: 2, difficulty1Kills: 0 })).toBe(true);
		expect(difficulty2Enraged(d1, { difficulty2Kills: 0, difficulty1Kills: 1 })).toBe(false);
		expect(difficulty2Enraged(d1, { difficulty1Kills: 2 })).toBe(true);
		expect(monsterDamageAgainst(d1, { difficulty1Kills: 2 })).toBe(3);
		// A card without the mark (Difficulty 3, the permanent monster, an old save) never has it.
		expect(monsterDamageAgainst({ damage: 5 }, { difficulty2Kills: 9 })).toBe(5);
	});
	it('a Difficulty 3 card takes full damage while every player is Evil', async () => {
		const { difficulty3DamageReduction, monsterFightContext } = await import('./rules');
		const card = { statusDamageReduction: true };
		expect(difficulty3DamageReduction(3, card, { allEvil: false })).toBe(5);
		expect(difficulty3DamageReduction(2, card, { allEvil: false })).toBe(2);
		expect(difficulty3DamageReduction(3, card, { allEvil: true })).toBe(0);
		const seats = ['Red', 'Blue'] as const;
		expect(monsterFightContext({ activeSeats: seats, players: { Red: { statusLevel: 3 }, Blue: { statusLevel: 2 } } }, 'Red').allEvil).toBe(true);
		expect(monsterFightContext({ activeSeats: seats, players: { Red: { statusLevel: 3 }, Blue: { statusLevel: 1 } } }, 'Red').allEvil).toBe(false);
		expect(monsterFightContext({ activeSeats: seats, players: { Red: { statusLevel: 0, difficulty2Kills: 3 }, Blue: {} } }, 'Red').difficulty2Kills).toBe(3);
	});
	it('the catalog writes the ability on Difficulty 1 and 2 deck cards only', async () => {
		const { monsterCardFromCatalog } = await import('./runtime');
		const catalog = catalogWith(true);
		const by = (id: string) => monsterCardFromCatalog(catalog.monsters!.find((m) => m.id === id)!, catalog);
		expect(by('m-3').enragedAfterKills).toBe(2);
		expect(by('m-1').enragedAfterKills).toBe(2);
		expect(by('m-4').enragedAfterKills).toBeUndefined();
		expect(by('perm').enragedAfterKills).toBeUndefined();
	});
});
