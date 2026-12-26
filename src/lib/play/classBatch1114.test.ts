/**
 * The class changes of 2026-11-14 (Michael): Mystic (2) attacks at the same time and Mystic (3)
 * doubles Cultivate runes, Falconer doubles a kill, Herder's Arcane spirits hold 2 augments, Rider
 * offers an augment, Mage gives Arcane dice, Shieldbearer reduces at full Barrier only; and a
 * monster card's deck is its stage. (They were rule switches until 2026-11-27; see
 * docs/rules-history-2026-11.md.)
 */
import { describe, expect, it } from 'vitest';
import { applyGameCommand, createLobbyState, monsterDifficulty } from './runtime';
import { fightMonster, resetCombatFlags } from './combat';
import { applyRest, applyTrigger, cultivateRuneMultiplier } from './effects/apply';
import { augmentPlacementEligibility, ownerAugmentCapacity } from './augments';
import { MAGE_AWAKEN_ARCANE_DICE } from './rules';
import { readFileSync } from 'node:fs';
import { ctxFor, makePlayer, makeState, spirit } from './effects/classes/testHelpers';
import { decisions as riderDecisions } from './effects/classes/rider';
import { loadFrozenCatalog } from './agents/catalog';
import type { GameCommand, PlayCatalog, PlayCatalogMonster, PrivatePlayerState, PublicGameState } from './types';

const frozen: PlayCatalog = loadFrozenCatalog();
/** The printed text of `className` at `count`, from the game data. */
const classText = (className: string, count: number): string => {
	const classes = JSON.parse(readFileSync('data/classes.json', 'utf8')) as {
		name: string;
		effect_schema: { count: number; effects: { description: string }[] }[];
	}[];
	const row = classes.find((c) => c.name === className)?.effect_schema.find((r) => r.count === count);
	return row?.effects.map((e) => e.description).join(' ') ?? '';
};
const dice = (tier: 'basic' | 'arcane', n: number) =>
	Array.from({ length: n }, (_, i) => ({ instanceId: `d${i}`, tier }));
const monster = (hp: number, damage: number) =>
	({ id: 'm', name: 'Test Monster', hp, maxHp: hp, damage, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 }) as never;

describe('mysticSwap23: Mystic (2) attacks at the same time, Mystic (3) doubles Cultivate runes', () => {
	/** A hit that corrupts: the player strikes back only with a simultaneous attack. Seed 2: the Pure die misses (a 9). */
	const strikesBack = (mystic: number) => {
		const p = makePlayer({ barrier: 1, maxBarrier: 1, attackDice: dice('arcane', 5), spirits: [spirit(1, { Mystic: mystic })], monsterHand: [monster(10, 5)] });
		const result = fightMonster(makeState(p, {}, 2), 'Red', frozen, 0)!;
		expect(result.corrupted).toBe(true);
		return result.playerDamage > 0;
	};
	it('simultaneous attack from Mystic (2)', () => {
		expect(strikesBack(2)).toBe(true);
		expect(strikesBack(1)).toBe(false);
	});
	it('Cultivate doubling from Mystic (3)', () => {
		const mult = (mystic: number) =>
			cultivateRuneMultiplier(makePlayer({ spirits: [spirit(1, { Mystic: mystic })] }), frozen);
		expect([mult(2), mult(3)]).toEqual([1, 2]);
	});
	it('the printed texts in the game data', () => {
		expect(classText('Mystic', 2)).toContain('you may reroll your initiative dice once');
		expect(classText('Mystic', 3)).toContain('twice as many [Runes]');
	});
});

describe('Young Shepherd: each Beast spirit may hold 3 Spirit Augments (2026-12-15)', () => {
	const board = (herderFaceDown = false) =>
		makePlayer({
			spirits: [
				{ ...spirit(1, { 'Young Shepherd': 1 }, { faceDown: herderFaceDown }), cost: 7 },
				{ ...spirit(2, { Beast: 1 }), cost: 3 },
				{ ...spirit(3, { Fighter: 1 }), cost: 7 }
			],
			spiritAugmentAttachments: [
				{ runeId: 'a', spiritId: 's2', spiritSlotIndex: 2, className: 'Fighter' },
				{ runeId: 'b', spiritId: 's3', spiritSlotIndex: 3, className: 'Fighter' }
			]
		});
	it('capacity 3 for a Beast spirit, 1 for any other spirit (Arcane too)', () => {
		const p = board();
		expect(p.spirits.map((s) => ownerAugmentCapacity(p, s))).toEqual([1, 3, 1]);
	});
	it('a face-down Herder: capacity 1', () => {
		const down = board(true);
		expect(down.spirits.map((s) => ownerAugmentCapacity(down, s))).toEqual([1, 1, 1]);
	});
	it('a second augment may go on the Beast spirit that has one, not on another spirit that has one', () => {
		const p = board();
		const augment = { runeId: 'x', name: 'Spirit Augment' } as never;
		expect(augmentPlacementEligibility(p, augment).eligibleSpiritSlots).toEqual([1, 2]);
	});
	it('gives no runes and no augments on awaken', () => {
		const p = makePlayer({ spirits: [spirit(1, { 'Young Shepherd': 1 }), spirit(2, { Beast: 1 }, { origins: { 'Fire Region': 1 } })] });
		applyTrigger(makeState(p), 'Red', 'awakening', [], { catalog: frozen, command: { type: 'awakenSpirit', slotIndex: 1 } });
		expect([p.mats.filter((m) => m.hasRune).length, (p.unplacedAugments ?? []).length]).toEqual([0, 0]);
	});
});

describe('riderAugmentOption: the Wolf Rider Rest choice offers 1 Spirit Augment (since 3 December 2026: "When you Rest, gain 1 [Spirit Augment] or upgrade the weakest 3 attack dice.")', () => {
	const rest = (attackDice: PrivatePlayerState['attackDice'] = []) => {
		const p = makePlayer({ spirits: [spirit(1, { 'Wolf Rider': 1 })], navigationDestination: 'Forest Region', attackDice });
		applyRest(makeState(p), 'Red', [], { catalog: frozen });
		return { p, card: p.pendingDecisions.find((d) => d.kind === 'riderRest')! };
	};
	it('two options; the augment option gives 1 augment; the engine picks it only when no die can be upgraded', () => {
		const { p, card } = rest();
		expect(card.options.map((o) => o.id)).toEqual(['augment', 'upgrade']);
		riderDecisions.riderRest({ ...ctxFor(p), catalog: frozen }, 'augment');
		expect(p.unplacedAugments).toHaveLength(1);
		const withDice = rest([{ instanceId: 'd', tier: 'basic' }]).p;
		riderDecisions.riderRest({ ...ctxFor(withDice), catalog: frozen }, 'auto');
		expect(withDice.unplacedAugments ?? []).toHaveLength(0);
		expect(withDice.attackDice.map((d) => d.tier)).toEqual(['enchanted']);
		const noUpgrade = rest([{ instanceId: 'd', tier: 'exalted' }]).p;
		riderDecisions.riderRest({ ...ctxFor(noUpgrade), catalog: frozen }, 'auto');
		expect(noUpgrade.unplacedAugments).toHaveLength(1);
	});
	it('navigating to the Mountain Region gives no card any more', () => {
		const p = makePlayer({ spirits: [spirit(1, { 'Wolf Rider': 1 })], navigationDestination: 'Mountain Region' as never });
		applyTrigger(makeState(p), 'Red', 'onNavigate', [], { catalog: frozen });
		expect(p.pendingDecisions).toHaveLength(0);
	});
});

describe('mageArcaneDice: on its awakening Star Aligner (the Mage) gives 1 Arcane Attack Dice (2026-12-26; 2 before) and no rune trade', () => {
	const awaken = () => {
		const p = makePlayer({ attackDice: [], spirits: [spirit(1, { 'Star Aligner': 1 })] });
		applyTrigger(makeState(p), 'Red', 'awakening', [], { catalog: frozen, command: { type: 'awakenSpirit', slotIndex: 1 } });
		return p.attackDice.map((d) => d.tier);
	};
	const phaseCards = () => {
		const p = makePlayer({ spirits: [spirit(1, { 'Star Aligner': 1 })], mats: [{ slotIndex: 1, hasRune: true, name: 'Fire Rune', type: 'rune' }] as never });
		applyTrigger(makeState(p), 'Red', 'awakeningPhase', [], { catalog: frozen });
		return p.pendingDecisions.filter((d) => d.kind === 'runeMageTrade').length;
	};
	it('1 Arcane die and no rune trade card', () => {
		expect(MAGE_AWAKEN_ARCANE_DICE).toBe(1);
		expect(awaken()).toEqual(['arcane']);
		expect(phaseCards()).toBe(0);
		expect(classText('Star Aligner', 1)).toBe("When I awaken, gain 1 Arcane Attack Dice. In [Combat], when your side's rolled attack dice values sum to an even number, double your side's total damage.");
	});
	it('another spirit awakening gives no dice', () => {
		const p = makePlayer({ attackDice: [], spirits: [spirit(1, { 'Star Aligner': 1 }), spirit(2, { Fighter: 1 })] });
		applyTrigger(makeState(p), 'Red', 'awakening', [], { catalog: frozen, command: { type: 'awakenSpirit', slotIndex: 2 } });
		expect(p.attackDice).toHaveLength(0);
	});
});

describe('shieldbearerFullOnly: 5 less damage at full Barrier, nothing otherwise', () => {
	const reduction = (barrier: number) => {
		const p = makePlayer({ barrier, maxBarrier: 6, spirits: [spirit(1, { 'Dawn Knight': 1 })] });
		resetCombatFlags(p);
		applyTrigger(makeState(p), 'Red', 'onTakeDamage', [], { catalog: frozen });
		return p.damageReduction;
	};
	it('5 at full Barrier, 0 below', () => {
		expect([reduction(6), reduction(5)]).toEqual([5, 0]);
	});
});

// ── Falconer, through the real reducer ───────────────────────────────────────
const VP = '70792514-aa43-4526-a7a4-0f1e4ca55d71';
const ABYSS_SUMMON = '12ff8ffe-20cb-4a86-a493-5e4ff8b9dc3e';
const HOST = { memberId: 'm-host', displayName: 'Host', role: 'host', seatColor: null } as const;
const ACTORS = {
	Red: { ...HOST, seatColor: 'Red' },
	Blue: { memberId: 'm-b', displayName: 'B', role: 'player', seatColor: 'Blue' }
} as const;
const LURKER: PlayCatalogMonster = { id: 'perm', name: 'Abyss Lurker', damage: 1, barrier: 1, rewardTrack: [VP, ABYSS_SUMMON], dicePool: [], chooseAmount: 2, stage: 1, order: 9, initiative: 0, permanent: true };
const falconerCatalog = (): PlayCatalog => ({
	guardians: [
		{ id: 'g-a', name: 'Myrtle', originId: '178449e9-cc6b-45ab-8522-5183fe1d9307' /* Fire: starts with a Fire Rune */ },
		{ id: 'g-b', name: 'Nyra', originId: '294cee31-a7ac-4292-9b61-d4293c05c146' /* Water: starts with a Water Rune */ }
	],
	mats: [],
	classes: [],
	dice: [{ id: 'basic_attack', name: 'Basic Attack', diceType: 'attack' }],
	spirits: Array.from({ length: 14 }, (_, i) => ({ id: `s-${i}`, name: `Spirit ${i}`, cost: i < 6 ? 2 : 8, classes: {}, origins: {} })),
	monsters: [{ ...LURKER, id: 'deck-1', name: 'Deck Monster', permanent: undefined }, LURKER]
});
function ok(state: PublicGameState, catalog: PlayCatalog, actor: object, command: GameCommand): PublicGameState {
	const r = applyGameCommand(state, actor as never, command, catalog);
	if (!r.ok) throw new Error(`${command.type}: ${r.error.message}`);
	return r.state;
}
/**
 * Red (with an awakened Falconer spirit) has just defeated the Abyss Lurker (the permanent monster,
 * whose claim is one reward of the player's choice) or, with `target` 'deck', the Deck Monster
 * (every reward of the card).
 */
function afterKill(catalog: PlayCatalog, falconer: 'spirit' | 'none' = 'spirit', target: 'permanent' | 'deck' = 'permanent'): PublicGameState {
	let s = createLobbyState({ roomCode: 'FALC', guardianNames: ['Myrtle', 'Nyra'] });
	s = ok(s, catalog, { ...HOST, seatColor: null }, { type: 'claimSeat', seatColor: 'Red' });
	s = ok(s, catalog, { ...ACTORS.Blue, seatColor: null }, { type: 'claimSeat', seatColor: 'Blue' });
	s = ok(s, catalog, ACTORS.Red, { type: 'selectGuardian', guardianName: 'Myrtle' });
	s = ok(s, catalog, ACTORS.Blue, { type: 'selectGuardian', guardianName: 'Nyra' });
	s = ok(s, catalog, ACTORS.Red, { type: 'startGame', seed: 3 });
	for (const seat of ['Red', 'Blue'] as const)
		s = ok(s, catalog, ACTORS[seat], { type: 'lockNavigation', destination: 'Arcane Abyss' });
	if (s.phase !== 'location') s = ok(s, catalog, ACTORS.Red, { type: 'forceAdvancePhase' });
	const red = s.players.Red!;
	red.spirits = [
		{ slotIndex: 1, id: 'eagle', name: 'Eagle Keeper', cost: 7, classes: falconer === 'spirit' ? { 'Eagle Keeper': 1 } : {}, origins: {}, isFaceDown: false },
		{ slotIndex: 2, id: 'other', name: 'Other', cost: 3, classes: {}, origins: {}, isFaceDown: false }
	];
	red.barrier = 10;
	red.maxBarrier = 10;
	red.attackDice = dice('arcane', 3);
	if (target === 'permanent') {
		s = ok(s, catalog, ACTORS.Red, { type: 'drawMonsterCards', difficulty: 1, permanent: true });
	} else {
		s = ok(s, catalog, ACTORS.Red, { type: 'drawMonsterCards', difficulty: 1 });
		s = ok(s, catalog, ACTORS.Red, { type: 'keepMonsterCard', index: 0 });
	}
	s = ok(s, catalog, ACTORS.Red, { type: 'startCombat', handIndex: 0 });
	expect(s.players.Red!.pendingReward?.monsterName).toBe(target === 'permanent' ? 'Abyss Lurker' : 'Deck Monster');
	return s;
}
describe('Eagle Keeper: "When you Rest, you may gain 1 [Rune] of your choice." (2026-12-15)', () => {
	const CAT = falconerCatalog();
	const navigate = (destination: string, faceDown = false) => {
		const p = makePlayer({ navigationDestination: destination as never, spirits: [spirit(1, { 'Eagle Keeper': 1 }, { faceDown })] });
		const log: string[] = [];
		applyTrigger(makeState(p), 'Red', 'onNavigate', log, { catalog: frozen });
		return { runes: p.mats.filter((m) => m.hasRune).map((m) => m.name), log };
	};

	it('navigating gives no rune any more', () => {
		for (const region of ['Forest Region', 'Water Region', 'Fire Region', 'Arcane Abyss']) expect(navigate(region).runes).toEqual([]);
	});

	it('a Rest gives one card for a rune of the owner\'s choice; nothing while face-down', () => {
		const rest = (faceDown = false) => {
			const p = makePlayer({ navigationDestination: 'Forest Region', spirits: [spirit(1, { 'Eagle Keeper': 1 }, { faceDown })] });
			applyRest(makeState(p), 'Red', [], { catalog: frozen });
			return p.pendingDecisions.filter((d) => d.kind === 'runeOfChoice' && d.sourceLabel === 'Eagle Keeper');
		};
		const cards = rest();
		expect(cards).toHaveLength(1);
		expect(cards[0].options.map((o) => o.label)).toEqual(['Fire Rune', 'Forest Rune', 'Mountain Rune', 'Water Rune']);
		expect(rest(true)).toHaveLength(0);
	});

	it('the old rule is gone: a monster kill gives the usual rewards, no card, and the spirit stays', () => {
		let s = afterKill(CAT, 'spirit', 'deck');
		expect(s.players.Red!.pendingDecisions).toEqual([]);
		expect(s.players.Red!.pendingReward?.rewardTrack).toEqual([VP, ABYSS_SUMMON]);
		const vp = s.players.Red!.victoryPoints;
		s = ok(s, CAT, ACTORS.Red, { type: 'resolveMonsterReward', picks: [] });
		expect(s.players.Red!.victoryPoints).toBe(vp + 1);
		expect(s.players.Red!.spirits.map((x) => x.name)).toContain('Eagle Keeper');
	});

	it('no augments when the Falconer awakens', () => {
		const p = makePlayer({ spirits: [spirit(1, { 'Eagle Keeper': 1 })] });
		applyTrigger(makeState(p), 'Red', 'awakening', [], { catalog: frozen, command: { type: 'awakenSpirit', slotIndex: 1 } });
		expect((p.unplacedAugments ?? []).length).toBe(0);
	});
});

describe('Fire Assassin (Fire Assassin): "After a combat in which you defeat an enemy, discard this spirit."', () => {
	const CAT = falconerCatalog();
	const prince = (faceDown = false) => ({ slotIndex: 1, id: 'cocky', name: 'Fire Assassin', cost: 7, classes: { 'Fire Assassin': 1 }, origins: {}, isFaceDown: faceDown });
	const other = { slotIndex: 2, id: 'other', name: 'Other', cost: 3, classes: {}, origins: {}, isFaceDown: false };

	/** Both seats at the Arcane Abyss in the Location phase; Red holds the Prince and a monster card with `barrier`. */
	function monsterFight(barrier: number, faceDown = false) {
		const catalog: PlayCatalog = { ...CAT, monsters: CAT.monsters!.map((m) => ({ ...m, barrier })) };
		let s = createLobbyState({ roomCode: 'COCK', guardianNames: ['Myrtle', 'Nyra'] });
		s = ok(s, catalog, { ...HOST, seatColor: null }, { type: 'claimSeat', seatColor: 'Red' });
		s = ok(s, catalog, { ...ACTORS.Blue, seatColor: null }, { type: 'claimSeat', seatColor: 'Blue' });
		s = ok(s, catalog, ACTORS.Red, { type: 'selectGuardian', guardianName: 'Myrtle' });
		s = ok(s, catalog, ACTORS.Blue, { type: 'selectGuardian', guardianName: 'Nyra' });
		s = ok(s, catalog, ACTORS.Red, { type: 'startGame', seed: 3 });
		for (const seat of ['Red', 'Blue'] as const)
			s = ok(s, catalog, ACTORS[seat], { type: 'lockNavigation', destination: 'Arcane Abyss' });
		if (s.phase !== 'location') s = ok(s, catalog, ACTORS.Red, { type: 'forceAdvancePhase' });
		const red = s.players.Red!;
		red.spirits = [prince(faceDown), other];
		red.barrier = 10;
		red.maxBarrier = 10;
		red.attackDice = [];
		s = ok(s, catalog, ACTORS.Red, { type: 'drawMonsterCards', difficulty: 1 });
		s = ok(s, catalog, ACTORS.Red, { type: 'keepMonsterCard', index: 0 });
		return ok(s, catalog, ACTORS.Red, { type: 'startCombat', handIndex: 0 });
	}

	it('defeats the monster (5 damage, no dice): the Prince spirit is discarded after the combat', () => {
		const s = monsterFight(5);
		expect(s.combats.at(-1)!.killed).toBe(true);
		expect(s.combats.at(-1)!.sides[0].damageDealt).toBe(5);
		expect(s.players.Red!.spirits.map((x) => x.name)).toEqual(['Other']);
		expect(s.combats.at(-1)!.log).toContain('Red Fire Assassin: defeated an enemy — Fire Assassin is discarded.');
	});

	it('does not defeat the monster: the spirit stays', () => {
		const s = monsterFight(9);
		expect(s.combats.at(-1)!.killed).toBe(false);
		expect(s.players.Red!.spirits.map((x) => x.name)).toEqual(['Fire Assassin', 'Other']);
	});

	it('face-down: no damage and no discard', () => {
		const s = monsterFight(5, true);
		expect(s.combats.at(-1)!.killed).toBe(false);
		expect(s.players.Red!.spirits.map((x) => x.name)).toEqual(['Fire Assassin', 'Other']);
	});

	/** Fallen Red (the Prince's owner) attacks Good Blue, who has `blueBarrier` Barrier, at the Forest Region. */
	function playerFight(blueBarrier: number) {
		let s = createLobbyState({ roomCode: 'COCP', guardianNames: ['Myrtle', 'Nyra'] });
		s = ok(s, CAT, { ...HOST, seatColor: null }, { type: 'claimSeat', seatColor: 'Red' });
		s = ok(s, CAT, { ...ACTORS.Blue, seatColor: null }, { type: 'claimSeat', seatColor: 'Blue' });
		s = ok(s, CAT, ACTORS.Red, { type: 'selectGuardian', guardianName: 'Myrtle' });
		s = ok(s, CAT, ACTORS.Blue, { type: 'selectGuardian', guardianName: 'Nyra' });
		s = ok(s, CAT, ACTORS.Red, { type: 'startGame', seed: 3 });
		const red = s.players.Red!;
		red.statusLevel = 3;
		red.statusToken = 'Fallen';
		red.spirits = [prince(), other];
		red.barrier = 10;
		red.maxBarrier = 10;
		red.attackDice = [];
		const blue = s.players.Blue!;
		blue.barrier = blueBarrier;
		blue.maxBarrier = 10;
		blue.attackDice = [];
		for (const seat of ['Red', 'Blue'] as const)
			s = ok(s, CAT, ACTORS[seat], { type: 'lockNavigation', destination: 'Forest Region' });
		// The reveal waits for the navigation timer; pass it by hand until the Encounter phase.
		for (let n = 0; n < 3 && s.phase !== 'encounter'; n++) s = ok(s, CAT, ACTORS.Red, { type: 'forceAdvancePhase' });
		expect(s.phase).toBe('encounter');
		return ok(s, CAT, ACTORS.Red, { type: 'initiatePvp' });
	}

	it('corrupts a player in a combat it attacked in: the Prince spirit is discarded', () => {
		const s = playerFight(5);
		const combat = s.combats.at(-1)!;
		expect(combat.kind).toBe('pvp');
		expect(combat.sides.find((x) => x.seat === 'Blue')!.corrupted).toBe(true);
		expect(s.players.Red!.spirits.map((x) => x.name)).toEqual(['Other']);
		expect(combat.log).toContain('Red Fire Assassin: defeated an enemy — Fire Assassin is discarded.');
	});

	it('the player is not corrupted: the spirit stays', () => {
		const s = playerFight(10);
		expect(s.combats.at(-1)!.sides.find((x) => x.seat === 'Blue')!.corrupted).toBeFalsy();
		expect(s.players.Red!.spirits.map((x) => x.name)).toEqual(['Fire Assassin', 'Other']);
	});
});

// ── monsterDeckByStage (balance test of 2026-11-18) ──────────────────────────
describe('monsterDeckByStage: a card\'s deck is its stage, not its Barrier band', () => {
	const tough: PlayCatalogMonster = { ...LURKER, id: 'tough', name: 'Tough Stage 2', barrier: 12, stage: 2, permanent: undefined };
	const catalog: PlayCatalog = { ...falconerCatalog(), monsters: [tough, LURKER] };
	const dealt = (c: PlayCatalog) => {
		let s = createLobbyState({ roomCode: 'DECK', guardianNames: ['Myrtle', 'Nyra'] });
		s = ok(s, c, { ...HOST, seatColor: null }, { type: 'claimSeat', seatColor: 'Red' });
		s = ok(s, c, { ...ACTORS.Blue, seatColor: null }, { type: 'claimSeat', seatColor: 'Blue' });
		s = ok(s, c, ACTORS.Red, { type: 'selectGuardian', guardianName: 'Myrtle' });
		s = ok(s, c, ACTORS.Blue, { type: 'selectGuardian', guardianName: 'Nyra' });
		s = ok(s, c, ACTORS.Red, { type: 'startGame', seed: 3 });
		return s.bags.monsters.contents.map((e) => e.difficulty);
	};
	it('Barrier 12 at stage 2 is in the Difficulty 2 deck', () => {
		expect(monsterDifficulty(tough, catalog)).toBe(2);
		expect(dealt(catalog)).toEqual([2]);
	});
	it('the deck does not depend on whether a catalog is passed', () => {
		expect(monsterDifficulty(tough)).toBe(2);
	});
	it('a card without a stage of 1 to 3 keeps its Barrier band', () => {
		expect(monsterDifficulty({ barrier: 5, stage: 0 }, catalog)).toBe(2);
		expect(monsterDifficulty({ barrier: 5, stage: 0 })).toBe(2);
	});
});
