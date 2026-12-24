/**
 * The Great Plains Monster Fight (Michael, 2026-12-05: "can you add a monster fight location to the rest region if
 * you use trade one rune", then "monster fight should be two runes actually"). The Great Plains (internal id
 * 'Forest Region') has one trade: 2 basic runes cover a draw (including the Lurker) AND a fight in either
 * order. Only the fight uses a battle action. Arcane Abyss Summon and Hero Ironmane's draw-for-a-battle-action
 * stay at the Arcane Abyss. Played through live game commands on the frozen catalog.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { applyGameCommand, buildSessionProjection, createLobbyState, ensureStateShape } from './runtime';
import { DRAW_AS_BATTLE, isMonsterFightRow, monsterFightsLeft, monsterFightTradeAt } from './locationInteractions';
import { MONSTER_FIGHT_ICON, powerIconUrl, REGION_ACTIONS_VERSION, regionCatalog } from './regionRules';
import { spirit } from './effects/classes/testHelpers';
import { canApply } from './legality';
import { legalActions } from './ml/actions';
import { agentLegalCommands } from './agents/actionSurface';
import { labelFor } from './agents/labels';
import { buildRulesBrief } from './agents/rulesBrief';
import { decisionFacts, destinationPreviewLines } from './agents/preview';
import { computeAffordances, computeLocationInteractions } from './viewV2';
import type { GameActor, GameCommand, MonsterState, PlayCatalog, PublicGameState } from './types';

const catalog = regionCatalog(
	JSON.parse(readFileSync(new URL('../../../ml/catalog.json', import.meta.url), 'utf8')) as PlayCatalog
);
const actor: GameActor = { memberId: 'host', role: 'host', displayName: 'Host', seatColor: 'Red' };
const MOUNTAIN_RUNE = '356f3ad2-4cac-4b69-a3cc-7559f8891d8e';
const WATER_RUNE = '5eba8681-16b8-4563-b017-22c80a84b35b';

function run(state: PublicGameState, command: GameCommand) {
	const result = applyGameCommand(state, actor, command, catalog);
	if (!result.ok) throw new Error(`${command.type}: ${result.error.message}`);
	return result.state;
}
function fails(state: PublicGameState, command: GameCommand): string | null {
	const result = applyGameCommand(state, actor, command, catalog);
	return result.ok ? null : result.error.code;
}
const legal = (state: PublicGameState, command: GameCommand) => canApply(state, actor, command, catalog) !== false;

const card = (o: Partial<MonsterState> = {}): MonsterState =>
	({ id: 'm-test', name: 'Plains Beast', hp: 1, maxHp: 1, damage: 1, difficulty: 1, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1, ...o }) as MonsterState;

/** A one-player game in the Location phase at `destination`, holding `runes` basic runes and `hand`. */
function at(
	destination: string,
	opts: { runes?: string[]; hand?: MonsterState[]; classes?: Record<string, number>; statusLevel?: number } = {}
): PublicGameState {
	let state = createLobbyState({ roomCode: 'PLAINS', guardianNames: catalog.guardians.map((g) => g.name) });
	state = run(state, { type: 'claimSeat', seatColor: 'Red' });
	state = run(state, { type: 'selectGuardian', guardianName: catalog.guardians[0].name });
	state = run(state, { type: 'startGame', seed: 7 });
	state.phase = 'location';
	const p = state.players.Red!;
	p.navigationDestination = destination;
	p.pendingPowerDrafts = [];
	p.actionsUsedThisRound = [];
	p.phaseReady = false;
	p.pendingDecisions = [];
	p.spirits = opts.classes ? [spirit(1, opts.classes)] : [];
	p.spiritAugmentAttachments = [];
	p.unplacedAugments = [];
	p.attackDice = Array.from({ length: 5 }, (_, i) => ({ instanceId: `d${i}`, tier: 'exalted' as const }));
	p.maxBarrier = 10;
	p.barrier = 5;
	p.brokenBarrier = 5;
	p.statusLevel = opts.statusLevel ?? 0;
	p.monsterHand = opts.hand ?? [card()];
	p.mats = (opts.runes ?? [MOUNTAIN_RUNE, MOUNTAIN_RUNE]).map((id, i) => ({
		slotIndex: i + 1,
		hasRune: true,
		type: 'rune' as const,
		id,
		originId: catalog.mats.find((m) => m.id === id)?.originId ?? undefined,
		name: catalog.mats.find((m) => m.id === id)?.name ?? 'Rune'
	})) as never;
	return state;
}
const FIGHT: GameCommand = { type: 'startCombat', handIndex: 0 };
const held = (state: PublicGameState) => state.players.Red!.mats.filter((m) => m.hasRune).length;
const fightRow = () => monsterFightTradeAt(catalog.locations, 'Forest Region')!;

describe('the Great Plains has a Monster Fight trade', () => {
	test('row 2 of the Great Plains: pay 2 basic runes → fight a card from the hand; no other location has it', () => {
		const row = fightRow();
		expect(row.rowIndex).toBe(1);
		expect(row.kind).toBe('trade');
		expect(row.cost.map((c) => c.match)).toEqual(['anyBasic', 'anyBasic']);
		expect(isMonsterFightRow(row)).toBe(true);
		for (const place of ['Water Region', 'Fire Region', 'Arcane Abyss']) expect(monsterFightTradeAt(catalog.locations, place)).toBeNull();
		// The picture is the bundled Arcane Abyss fight icon; there is no icon_pool row for it.
		expect(powerIconUrl(MONSTER_FIGHT_ICON)).toBe('/icons/fight-monster.svg?v=2');
	});

	test('legal with 2 basic runes, a battle action and a fightable card; it pays the runes and uses the battle action', () => {
		const state = at('Forest Region', { runes: [MOUNTAIN_RUNE, MOUNTAIN_RUNE, WATER_RUNE] });
		expect(legal(state, FIGHT)).toBe(true);
		const next = run(state, { ...FIGHT, costChoices: [2, 0] });
		const p = next.players.Red!;
		expect(held(next)).toBe(1);
		// The chosen runes were paid: the Water Rune is gone, one Mountain Region Rune is left.
		expect(p.mats.filter((m) => m.hasRune).map((m) => m.id)).toEqual([MOUNTAIN_RUNE]);
		expect(p.actionsUsedThisRound).toEqual(['row:1', 'combat']);
		expect(monsterFightsLeft(p, true, next.round)).toBe(0);
		// The normal fight: the card was defeated and the fight is recorded like one at the Abyss.
		expect(p.monsterHand).toEqual([]);
		expect(next.combats.at(-1)).toMatchObject({ kind: 'monster', killed: true });
		expect(next.combats.at(-1)!.log[0]).toMatch(/^Great Plains Monster Fight: paid /);
	});

	test('not legal with 1 basic rune, with augments only, without a card, or with a defeated card', () => {
		expect(fails(at('Forest Region', { runes: [MOUNTAIN_RUNE] }), FIGHT)).toBe('cannot_afford');
		expect(legal(at('Forest Region', { runes: [MOUNTAIN_RUNE] }), FIGHT)).toBe(false);
		const augments = at('Forest Region', { runes: [] });
		augments.players.Red!.mats = [1, 2].map((slotIndex) => ({ slotIndex, hasRune: true, type: 'augment', classId: 'some-class', name: 'Some Augment' })) as never;
		expect(legal(augments, FIGHT)).toBe(false);
		expect(legal(at('Forest Region', { hand: [] }), FIGHT)).toBe(false);
		expect(legal(at('Forest Region', { hand: [card({ hp: 0 })] }), FIGHT)).toBe(false);
		// The menu row is never resolved directly: the fight needs its card.
		const state = at('Forest Region');
		expect(legal(state, { type: 'resolveLocationInteraction', rowIndex: 1 })).toBe(false);
		expect(fails(state, { type: 'resolveLocationInteraction', rowIndex: 1 })).toBe('fight_card_required');
		expect(held(state)).toBe(2);
	});

	test('not at the other Spirit World locations', () => {
		for (const place of ['Water Region', 'Fire Region']) {
			const state = at(place);
			expect(legal(state, FIGHT)).toBe(false);
			expect(fails(state, FIGHT)).toBe('not_in_abyss');
		}
	});

	test('one battle action: no second paid fight in the round', () => {
		const state = at('Forest Region', { runes: [MOUNTAIN_RUNE, MOUNTAIN_RUNE, MOUNTAIN_RUNE, MOUNTAIN_RUNE], hand: [card({ hp: 40, maxHp: 40 })] });
		const next = run(state, FIGHT);
		expect(held(next)).toBe(2);
		expect(legal(next, FIGHT)).toBe(false);
		expect(fails(next, FIGHT)).toBe('action_used');
		expect(held(next)).toBe(2); // a refused fight pays nothing
	});

	test('Jungle Girl: her extra battle action is at the Arcane Abyss only, so no second paid fight here (2026-12-15)', () => {
		const hand = [card({ id: 'a', name: 'First' }), card({ id: 'b', name: 'Second', hp: 40, maxHp: 40 }), card({ id: 'c', name: 'Third' })];
		const runes = Array.from({ length: 6 }, () => MOUNTAIN_RUNE);
		const state = run(at('Forest Region', { runes, hand, classes: { 'Jungle Girl': 1 } }), FIGHT);
		expect(state.players.Red!.extraActions.combat ?? 0).toBe(0);
		expect(held(state)).toBe(4); // paid for one fight only
		expect(legal(state, FIGHT)).toBe(false);
	});

	test('Hero Ironmane: no battle action in place of a monster draw at the Great Plains', () => {
		const state = at('Forest Region', { runes: Array.from({ length: 4 }, () => MOUNTAIN_RUNE), hand: [card({ hp: 40, maxHp: 40 })] });
		state.players.Red!.extraActions = { [DRAW_AS_BATTLE]: 1 };
		expect(monsterFightsLeft(state.players.Red!, true, state.round)).toBe(1);
		expect(legal(run(state, FIGHT), FIGHT)).toBe(false);
		// At the Arcane Abyss the same player has 2 (the draw not made counts).
		const abyss = structuredClone(state);
		abyss.players.Red!.navigationDestination = 'Arcane Abyss';
		expect(monsterFightsLeft(abyss.players.Red!, true, abyss.round)).toBe(2);
	});

	test('a Fallen player can pay and fight a Difficulty 3 card there with a Good player in the game, and deals 5 less damage', () => {
		const d3 = card({ difficulty: 3, statusDamageReduction: true, hp: 40, maxHp: 40 });
		const state = at('Forest Region', { statusLevel: 3, hand: [d3], classes: { Beast: 9 } });
		state.players.Red!.attackDice = []; // exactly 9 damage (Beast 9)
		state.players.Blue = { ...structuredClone(state.players.Red!), playerColor: 'Blue', statusLevel: 0, navigationDestination: 'Water Region' };
		state.activeSeats = ['Red', 'Blue']; // a Good player is in the game: the reduction is on
		expect(legal(state, FIGHT)).toBe(true);
		expect(computeLocationInteractions(state, state.players.Red!, catalog)[1].affordable).toBe(true);
		const after = run(state, FIGHT);
		expect(held(after)).toBe(0);
		expect(after.players.Red!.monsterHand![0].hp).toBe(36); // 9 becomes 4
		// A Pure player deals the full 9 there.
		const pure = at('Forest Region', { hand: [card({ difficulty: 3, statusDamageReduction: true, hp: 40, maxHp: 40 })], classes: { Beast: 9 } });
		pure.players.Red!.attackDice = [];
		expect(run(pure, FIGHT).players.Red!.monsterHand![0].hp).toBe(31);
	});

	test('every player Evil: a Fallen player deals full damage to a Difficulty 3 card (Michael, 2026-12-07)', () => {
		const state = at('Forest Region', { statusLevel: 3, hand: [card({ difficulty: 3, statusDamageReduction: true, hp: 40, maxHp: 40 })], classes: { Beast: 9 } });
		state.players.Red!.attackDice = [];
		state.players.Blue = { ...structuredClone(state.players.Red!), playerColor: 'Blue', statusLevel: 2, navigationDestination: 'Water Region' };
		state.activeSeats = ['Red', 'Blue'];
		expect(run(state, FIGHT).players.Red!.monsterHand![0].hp).toBe(31);
	});

	test('a Difficulty 2 card defeated after 2 Difficulty 2 kills gives only an Arcane Abyss Summon; its numbers do not change (Michael, 2026-12-12)', () => {
		const d2 = () => card({ difficulty: 2, enragedAfterKills: 2, hp: 40, maxHp: 40, damage: 1 });
		const fight = (kills: number) => {
			const state = at('Forest Region', { hand: [d2()], classes: { Beast: 9 } });
			state.players.Red!.attackDice = [];
			state.players.Red!.difficulty2Kills = kills;
			state.players.Red!.barrier = 20; // enough for either hit, so the player always strikes back
			state.players.Red!.maxBarrier = 20;
			const before = state.players.Red!.barrier;
			const after = run(state, FIGHT);
			return { hp: after.players.Red!.monsterHand![0].hp, lost: before - after.players.Red!.barrier };
		};
		const plain = fight(1);
		const enraged = fight(2);
		expect(plain.hp).toBe(31); // the full 9
		expect(enraged.hp).toBe(31); // the same: the ability no longer changes damage
		expect(enraged.lost - plain.lost).toBe(0);
		// Defeated with 2 kills already: the reward is the Arcane Abyss Summon alone.
		const spent = at('Forest Region', { hand: [card({ difficulty: 2, enragedAfterKills: 2, hp: 1, maxHp: 1 })], classes: { Beast: 9 } });
		spent.players.Red!.difficulty2Kills = 2;
		expect(run(spent, FIGHT).players.Red!.pendingReward?.rewardTrack).toEqual(['12ff8ffe-20cb-4a86-a493-5e4ff8b9dc3e']);
		// The kill that makes it two is counted.
		const state = at('Forest Region', { hand: [card({ difficulty: 2, enragedAfterKills: 2, hp: 1, maxHp: 1 })], classes: { Beast: 9 } });
		state.players.Red!.difficulty2Kills = 1;
		const second = run(state, FIGHT).players.Red!;
		expect(second.difficulty2Kills).toBe(2);
		expect(second.pendingReward?.rewardTrack ?? []).not.toEqual(['12ff8ffe-20cb-4a86-a493-5e4ff8b9dc3e']); // the second kill still gives the card's own rewards
	});

	test.each(['Forest Region', 'Arcane Abyss'])('counts a Difficulty III kill once at %s and keeps it across reload', (place) => {
		const state = at(place, { hand: [card({ hp: 1, maxHp: 30, difficulty: 3, statusDamageReduction: true })] });
		state.players.Red!.difficulty1Kills = 3;
		state.players.Red!.difficulty2Kills = 1;
		const after = run(state, FIGHT);
		const resumed = ensureStateShape(JSON.parse(JSON.stringify(after)));
		const shown = buildSessionProjection(resumed, actor).players.Red!;
		expect(shown).toMatchObject({ difficulty1Kills: 3, difficulty2Kills: 1, difficulty3Kills: 1 });
		expect(fails(resumed, FIGHT)).not.toBeNull();
		expect(resumed.players.Red!.difficulty3Kills).toBe(1);
	});

	test('surviving monsters and the persistent Lurker never add deck kills', () => {
		for (const monster of [
			card({ difficulty: 3, hp: 30, maxHp: 30 }),
			card({ difficulty: 1, permanent: true, hp: 1, maxHp: 1 })
		]) {
			const state = at('Arcane Abyss', { hand: [monster] });
			const p = run(state, FIGHT).players.Red!;
			expect([p.difficulty1Kills ?? 0, p.difficulty2Kills ?? 0, p.difficulty3Kills ?? 0]).toEqual([0, 0, 0]);
		}
	});

	test('Rest and the Monster Fight are separate actions of the same visit, in either order', () => {
		let state = at('Forest Region', { hand: [card({ hp: 40, maxHp: 40 })] });
		state = run(state, FIGHT);
		const before = state.players.Red!.barrier;
		state = run(state, { type: 'resolveLocationInteraction', rowIndex: 0 });
		expect(state.players.Red!.barrier).toBeGreaterThan(before);
		let other = at('Forest Region');
		other = run(other, { type: 'resolveLocationInteraction', rowIndex: 0 });
		expect(legal(other, FIGHT)).toBe(true);
		run(other, FIGHT);
	});

	test('an older saved game (version 6) loads: its used Rest stays used and the Monster Fight is open', () => {
		const state = at('Forest Region');
		state.regionActionsVersion = 6;
		state.players.Red!.actionsUsedThisRound = ['row:0'];
		ensureStateShape(state);
		expect(REGION_ACTIONS_VERSION).toBe(7);
		expect(state.regionActionsVersion).toBe(7);
		expect(state.players.Red!.actionsUsedThisRound).toEqual(['row:0']);
		expect(legal(state, { type: 'resolveLocationInteraction', rowIndex: 0 })).toBe(false);
		expect(legal(state, FIGHT)).toBe(true);
	});
});

describe('the Great Plains trade also gives a monster draw (Michael, 2026-12-15: "a two-rune cost to draw a monster card and do a monster fight")', () => {
	/** The decks that hold cards in this catalog. */
	const decks = [...new Set(at('Forest Region').bags.monsters.contents.map((e) => e.difficulty))].sort() as (1 | 2 | 3)[];
	const DRAW: GameCommand = { type: 'drawMonsterCards', difficulty: decks[0] };
	const runesLeft = (state: PublicGameState) => state.players.Red!.mats.filter((m) => m.hasRune).length;

	function expectActions(state: PublicGameState, draw: boolean, fight: boolean, rules = catalog) {
		const view = computeAffordances(state, 'Red', rules);
		expect(view.locationInteractions?.[1]).toMatchObject({ affordable: draw || fight, plains: { draw, fight } });
		expect(view.legalCommandTypes.includes('drawMonsterCards')).toBe(draw);
		expect(view.legalCommandTypes.includes('startCombat')).toBe(fight);
	}

	test('an empty hand can draw first; keeping after reconnect unlocks the paid fight without another rune', () => {
		const state = at('Forest Region', { hand: [] });
		expectActions(state, true, false);
		const revealed = run(state, { ...DRAW, costChoices: [1, 0] });
		expect(held(revealed)).toBe(0);
		expectActions(revealed, false, false);
		const resumed = ensureStateShape(JSON.parse(JSON.stringify(revealed)));
		const view = computeAffordances(resumed, 'Red', catalog);
		expect(view.legalCommandTypes).toContain('keepMonsterCard');
		expect(view.canPass).toBe(false);
		expect(view.passBlockedReason).toContain('Keep the revealed monster card or put it back');
		const kept = run(resumed, { type: 'keepMonsterCard', index: 0 });
		expectActions(kept, false, true);
		const fought = run(kept, FIGHT);
		expect(held(fought)).toBe(0);
		expectActions(fought, false, false);
		expect(fought.players.Red!.actionsUsedThisRound).toEqual(['row:1', 'combat']);
	});

	test('fight first: the paid draw survives a full hand and a spent battle action', () => {
		const state = at('Forest Region', { hand: [card({ hp: 40, maxHp: 40 })] });
		expectActions(state, true, true);
		const fought = run(state, FIGHT);
		expect(held(fought)).toBe(0);
		expectActions(fought, true, false);
		const drawn = run(fought, DRAW);
		expect(computeAffordances(drawn, 'Red', catalog).legalCommandTypes).toContain('keepMonsterCard');
		expect(fails(drawn, { type: 'keepMonsterCard', index: 0 })).toBe('monster_hand_full');
		for (const choice of [{ returnToDeck: true }, { replaceHandIndex: 0 }]) {
			const done = run(drawn, { type: 'keepMonsterCard', index: 0, ...choice });
			expectActions(done, false, false);
			expect(done.players.Red!.actionsUsedThisRound).toEqual(['row:1', 'combat']);
		}
	});

	test('an empty deck I does not hide II or III, even after the battle action is spent', () => {
		for (const difficulty of [2, 3] as const) {
			const state = at('Forest Region');
			const last = { ...catalog.monsters![0], id: 'last', stage: difficulty };
			const rules = { ...catalog, monsters: [last] };
			state.players.Red!.actionsUsedThisRound = ['combat'];
			state.bags.monsters = { count: 1, contents: [{ id: last.id, name: last.name, guid: 'last', difficulty }] };
			expectActions(state, true, false, rules);
			const empty = applyGameCommand(state, actor, { type: 'drawMonsterCards', difficulty: 1 }, rules, { mutate: true });
			expect(empty).toMatchObject({ ok: false, error: { code: 'monster_deck_empty' } });
			expect(held(state)).toBe(2);
			const drawn = applyGameCommand(state, actor, { type: 'drawMonsterCards', difficulty }, rules);
			if (!drawn.ok) throw new Error(drawn.error.message);
			expect(drawn.state.players.Red!.pendingMonsterDraw?.cards[0].difficulty).toBe(difficulty);
		}
	});

	test('only a takeable permanent monster enables Draw when all decks are empty', () => {
		const rules = { ...catalog, monsters: [{ ...catalog.monsters![0], id: 'lurker', permanent: true }] };
		const state = at('Forest Region', { hand: [] });
		state.bags.monsters = { count: 0, contents: [] };
		expectActions(state, false, false);
		expectActions(state, true, false, rules);
		const result = applyGameCommand(state, actor, { ...DRAW, permanent: true }, rules);
		if (!result.ok) throw new Error(result.error.message);
		expect(held(result.state)).toBe(0);
		expectActions(result.state, false, true, rules);
		state.players.Red!.monsterHand = [card()];
		expectActions(state, false, true, rules);
		state.players.Red!.monsterHand = [];
		state.players.Blue = { ...structuredClone(state.players.Red!), playerColor: 'Blue', monsterHand: [card({ permanent: true })] };
		state.activeSeats.push('Blue');
		expectActions(state, false, false, rules);
	});

	test('each credit is independent of new purchases; stale credits and locked seats enable nothing', () => {
		const state = at('Forest Region', { runes: [] });
		state.players.Red!.plainsFight = { round: state.round - 1, draws: 1, fights: 1 };
		expectActions(state, false, false);
		state.players.Red!.plainsFight = { round: state.round, draws: 0, fights: 1 };
		expectActions(state, false, true);
		state.players.Red!.phaseReady = true;
		expectActions(state, false, false);
		const blocked = at('Forest Region');
		blocked.players.Red!.selectedGuardian = 'Petra';
		blocked.players.Red!.petraRearrangedRound = blocked.round;
		expectActions(blocked, false, false);
	});

	test('a draw pays the 2 runes, reveals a card of the chosen deck, and the same payment covers the fight', () => {
		// An empty hand: the player comes with no monster card and draws one here.
		let state = at('Forest Region', { runes: [MOUNTAIN_RUNE, MOUNTAIN_RUNE, WATER_RUNE], hand: [] });
		expect(legal(state, DRAW)).toBe(true);
		state = run(state, DRAW);
		expect(runesLeft(state)).toBe(1);
		expect(state.players.Red!.pendingMonsterDraw?.cards).toHaveLength(1);
		expect(state.players.Red!.pendingMonsterDraw!.cards[0].difficulty).toBe(decks[0]);
		expect(state.players.Red!.plainsFight).toEqual({ round: state.round, draws: 0, fights: 1 });
		state = run(state, { type: 'keepMonsterCard', index: 0 });
		expect(state.players.Red!.monsterHand).toHaveLength(1);
		// The fight of the same payment costs nothing more.
		state = run(state, FIGHT);
		expect(runesLeft(state)).toBe(1);
		expect(state.players.Red!.plainsFight).toEqual({ round: state.round, draws: 0, fights: 0 });
	});

	test('any Difficulty deck may be drawn from', () => {
		expect(decks.length).toBeGreaterThan(0);
		for (const difficulty of decks) {
			const state = run(at('Forest Region'), { type: 'drawMonsterCards', difficulty });
			expect(state.players.Red!.pendingMonsterDraw!.cards[0].difficulty).toBe(difficulty);
		}
	});

	test('a fight first: the payment of the fight covers one draw afterwards', () => {
		let state = at('Forest Region', { hand: [card({ hp: 40, maxHp: 40 })] });
		state = run(state, FIGHT);
		expect(runesLeft(state)).toBe(0);
		expect(state.players.Red!.plainsFight).toEqual({ round: state.round, draws: 1, fights: 0 });
		expect(legal(state, DRAW)).toBe(true);
		state = run(state, DRAW);
		expect(state.players.Red!.pendingMonsterDraw?.cards).toHaveLength(1);
		expect(state.players.Red!.plainsFight).toEqual({ round: state.round, draws: 0, fights: 0 });
	});

	test('without 2 basic runes there is no draw; a second draw needs a second payment', () => {
		expect(legal(at('Forest Region', { runes: [MOUNTAIN_RUNE] }), DRAW)).toBe(false);
		expect(fails(at('Forest Region', { runes: [MOUNTAIN_RUNE] }), DRAW)).toBe('cannot_afford');
		let state = run(at('Forest Region'), DRAW);
		state = run(state, { type: 'keepMonsterCard', index: 0, returnToDeck: true });
		expect(legal(state, DRAW)).toBe(false); // the 2 runes are spent, the draw of that payment is used
		let rich = run(at('Forest Region', { runes: [MOUNTAIN_RUNE, MOUNTAIN_RUNE, WATER_RUNE, WATER_RUNE] }), DRAW);
		rich = run(rich, { type: 'keepMonsterCard', index: 0, returnToDeck: true });
		rich = run(rich, DRAW);
		expect(runesLeft(rich)).toBe(0);
		expect(rich.players.Red!.plainsFight).toEqual({ round: rich.round, draws: 0, fights: 2 });
	});

	test('a payment of an earlier round gives nothing', () => {
		const state = at('Forest Region', { runes: [] });
		state.players.Red!.plainsFight = { round: state.round - 1, draws: 1, fights: 1 };
		expect(legal(state, DRAW)).toBe(false);
		expect(legal(state, FIGHT)).toBe(false);
	});

	test('no monster draw at the other Spirit World locations', () => {
		for (const destination of ['Water Region', 'Fire Region']) {
			expect(legal(at(destination), DRAW)).toBe(false);
			expect(fails(at(destination), DRAW)).toBe('not_in_abyss');
		}
	});

	test('the agent surface offers the draws with their payment, labelled as the Great Plains trade', () => {
		const state = at('Forest Region', { runes: [MOUNTAIN_RUNE, MOUNTAIN_RUNE, WATER_RUNE] });
		const draws = agentLegalCommands(state, 'Red', catalog).commands.filter((c) => c.type === 'drawMonsterCards');
		// Every deck that holds cards, two distinct payments each.
		expect(draws).toHaveLength(decks.length * 2);
		expect(draws.every((c) => c.type === 'drawMonsterCards' && c.costChoices?.length === 2)).toBe(true);
		expect(labelFor(draws[0], state, 'Red', catalog)).toMatch(/^Great Plains action 2: pay Mountain Rune \+ Mountain Rune → draw the top card of the Difficulty \d deck/);
	});
});

describe('what players and bots are told', () => {
	test('the rules brief lists the action and explains the fight there', () => {
		const brief = buildRulesBrief(catalog);
		expect(brief).toContain('- Great Plains: (1) Rest; (2) pay 2 basic runes → draw one monster card from any Difficulty deck and fight one monster card from your hand (the fight uses a battle action)');
		expect(brief).toContain('FIGHTING AT THE GREAT PLAINS: its action 2 is a trade: pay 2 basic runes to draw one monster card (from any Difficulty deck, or the permanent monster) and to fight one monster card from your hand right there');
		expect(brief).toContain('A fight at the Great Plains is a fight for every "do not fight" condition of that round.');
		expect(brief).toContain('Rest (a Great Plains action)');
	});

	test('the agent surface offers each card with each payment, labelled as the Great Plains trade', () => {
		const state = at('Forest Region', { runes: [MOUNTAIN_RUNE, MOUNTAIN_RUNE, WATER_RUNE] });
		const fights = agentLegalCommands(state, 'Red', catalog).commands.filter((c) => c.type === 'startCombat');
		// Two distinct payments of 2 out of {Mountain, Mountain, Water}: 2 Mountain, or Mountain + Water.
		expect(fights).toHaveLength(2);
		expect(fights.every((c) => c.type === 'startCombat' && c.costChoices?.length === 2)).toBe(true);
		const label = labelFor(fights[0], state, 'Red', catalog);
		expect(label).toMatch(/^Great Plains action 2: pay Mountain Rune \+ Mountain Rune → Fight Plains Beast \[/);
		expect(label).toContain('uses your battle action');
		expect(agentLegalCommands(state, 'Red', catalog).commands.some((c) => c.type === 'resolveLocationInteraction' && c.rowIndex === 1)).toBe(false);
	});

	test('the ML action list has the fight where legal, and not where it is not', () => {
		expect(legalActions(at('Forest Region'), 'Red', catalog).some((c) => c.type === 'startCombat')).toBe(true);
		expect(legalActions(at('Forest Region', { runes: [MOUNTAIN_RUNE] }), 'Red', catalog).some((c) => c.type === 'startCombat')).toBe(false);
		expect(legalActions(at('Water Region'), 'Red', catalog).some((c) => c.type === 'startCombat')).toBe(false);
	});

	test('ENGINE FACTS: trial fights for held cards at the Great Plains and in the navigation preview', () => {
		const state = at('Forest Region', { hand: [card({ hp: 40, maxHp: 40 })] });
		const facts = decisionFacts(state, 'Red', catalog, 'location');
		expect(facts[0]).toMatch(/^MONSTER HAND, for the Great Plains Monster Fight/);
		expect(facts[1]).toMatch(/Plains Beast \(Barrier 40\/40, hit 1\): its hit vs your Barrier 5/);
		const nav = structuredClone(state);
		nav.phase = 'navigation';
		nav.players.Red!.navigationDestination = null;
		const lines = destinationPreviewLines(nav, 'Red', catalog);
		const plains = lines.slice(lines.indexOf('  Great Plains:'), lines.indexOf('  Spirit Sanctuary:'));
		expect(plains[2]).toMatch(/^ {4}\(2\) pay 2 basic runes → draw one monster card from any Difficulty deck and fight one monster card from your hand \(the fight uses a battle action\): possible; you may fight Plains Beast/);
		expect(plains.some((l) => l.includes('monster fights here (engine trial fights'))).toBe(true);
		expect(plains.some((l) => l.includes('Plains Beast (Barrier 40/40, hit 1)'))).toBe(true);
	});
});
