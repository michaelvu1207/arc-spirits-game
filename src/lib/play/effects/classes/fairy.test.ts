/**
 * The three Fairy spirits since 26 December 2026 (Michael, BALANCE thread): "lets rework all
 * fairies. fairy awakenign requirement should be discarding a forest/water/fire rune while being in
 * the same location as another player." Then, on their abilities: "actually change the abilities
 * of the fairies. it should be that when you encounter a player at your location, you may upgrade
 * 1 dice, grant 1 attack dice, 1 barrier etc for all the fairies" and "there should be no you may,
 * it shoudln't be optional".
 *
 *  - To awaken: "Discard 1 <Forest / Fire / Water> Rune while you are in the same location as
 *    another player."
 *  - Forest Fairy: "When you [Encounter] a player at your location, upgrade 1 Attack Dice of all
 *    players in your location."
 *  - Fire Fairy:   "When you [Encounter] a player at your location, grant 1 Basic Attack Dice to
 *    all players in your location."
 *  - Water Fairy:  "When you [Encounter] a player at your location, grant 1 Max [Barrier] to all
 *    players in your location."
 *
 * The readings are in fairy.ts and awakenHandlers.ts.
 *
 *   npx vitest run src/lib/play/effects/classes/fairy.test.ts
 */

import { describe, expect, it } from 'vitest';
import { applyTrigger } from '../apply';
import { AWAKEN_HANDLERS, AWAKEN_SPIRIT_IDS } from '../awakenHandlers';
import { buildEffectContext } from '../context';
import { applyGameCommand, createLobbyState } from '../../runtime';
import { loadLocalDesignCatalog } from '../../agents/catalog';
import { buildRulesBrief } from '../../agents/rulesBrief';
import { FIRE_FAIRY_DICE, FOREST_FAIRY_UPGRADES, WATER_FAIRY_MAX_BARRIER, fairyModule, fairyUpgradeTargets } from './fairy';
import { makePlayer, makeState, spirit } from './testHelpers';
import type { DiceTier, PlayCatalog, PlaySpirit, PrivatePlayerState, PublicGameState, SeatColor } from '../../types';

const now = loadLocalDesignCatalog('data');
const RUNES = {
	Forest: { id: '34b2a963-f8c6-4fc0-8272-ddc50b0036a8', originId: 'ad555f03-9b89-4a71-a47c-464fd67d2c05' },
	Fire: { id: '480cd5f7-adea-481d-8ea9-aad776599d7b', originId: '178449e9-cc6b-45ab-8522-5183fe1d9307' },
	Water: { id: '5eba8681-16b8-4563-b017-22c80a84b35b', originId: '294cee31-a7ac-4292-9b61-d4293c05c146' },
	Mountain: { id: '356f3ad2-4cac-4b69-a3cc-7559f8891d8e', originId: 'fa7db249-d99d-4c1d-a37d-9027c9f5a31e' }
} as const;
type Element = 'Forest' | 'Fire' | 'Water';
const FAIRY_ID: Record<Element, string> = {
	Forest: AWAKEN_SPIRIT_IDS.floralFairy,
	Fire: AWAKEN_SPIRIT_IDS.lanternFairy,
	Water: AWAKEN_SPIRIT_IDS.tidalFairy
};
const rune = (slotIndex: number, element: keyof typeof RUNES) => ({
	slotIndex,
	hasRune: true,
	id: RUNES[element].id,
	name: `${element} Rune`,
	type: 'rune',
	originId: RUNES[element].originId
});
const fairy = (element: Element, slot = 1, faceDown = false): PlaySpirit => ({
	...spirit(slot, { [`${element} Fairy`]: 1 }, { name: `${element} Fairy`, id: FAIRY_ID[element], faceDown }),
	cost: 7
});
const dice = (...tiers: DiceTier[]) => tiers.map((tier, i) => ({ instanceId: `d${i}`, tier }));
const tiers = (p: PrivatePlayerState) => p.attackDice.map((d) => d.tier);
const HERE = 'Fire Region';
type Boards = { red?: Partial<PrivatePlayerState>; blue?: Partial<PrivatePlayerState>; orange?: Partial<PrivatePlayerState> };
/** The Location step begins for Red, who has the Fairy awake. Blue is in Red's location, Orange is somewhere else. */
function encounter(element: Element, players: Boards = {}) {
	const red = makePlayer({ navigationDestination: HERE, spirits: [fairy(element)], ...players.red });
	const blue = makePlayer({ playerColor: 'Blue', displayName: 'Bea', navigationDestination: HERE, ...players.blue });
	const orange = makePlayer({ playerColor: 'Orange', displayName: 'Oz', navigationDestination: 'Water Region', ...players.orange });
	const log: string[] = [];
	applyTrigger(makeState(red, { Blue: blue, Orange: orange }), 'Red', 'locationPhase', log);
	return { red, blue, orange, log };
}

describe('Fairies: the game data', () => {
	const brief = buildRulesBrief(now);
	it.each(['Forest', 'Fire', 'Water'] as const)('%s Fairy: Arcane, cost 7, awakened by 1 rune of its element with another player in the location', (element) => {
		const card = now.spirits.find((s) => s.name === `${element} Fairy`)!;
		expect(card.id).toBe(FAIRY_ID[element]);
		expect(card.cost).toBe(7);
		expect(card.classes).toEqual({ [`${element} Fairy`]: 1 });
		expect(card.awaken).toEqual({ kind: 'text', text: `Discard 1 ${element} Rune while you are in the same location as another player.` });
	});
	it('the card texts: no "you may"', () => {
		expect(brief).toContain('- Forest Fairy: (1) When you [Encounter] a player at your location, upgrade 1 Attack Dice of all players in your location.');
		expect(brief).toContain('- Fire Fairy: (1) When you [Encounter] a player at your location, grant 1 Basic Attack Dice to all players in your location.');
		expect(brief).toContain('- Water Fairy: (1) When you [Encounter] a player at your location, grant 1 [Barrier] token to all players in your location.');
		expect(brief).not.toMatch(/for every (Fire|Forest|Water) spirit you have/);
		expect([FOREST_FAIRY_UPGRADES, FIRE_FAIRY_DICE, WATER_FAIRY_MAX_BARRIER]).toEqual([1, 1, 1]);
	});
	it('the rules text says how they are played', () => {
		expect(brief).toContain('- Forest Fairy, Fire Fairy and Water Fairy, how their texts are played. To awaken one: in the Awakening phase, while you hold it face-down, at least one other player must be at your location');
		expect(brief).toContain('It is not a choice, and it happens once a round for each Fairy');
		expect(brief).not.toContain('each awakens for 1 rune of its element');
	});
});

describe('Fairies: one handler each, at the start of the Location step', () => {
	it.each(['Forest Fairy', 'Fire Fairy', 'Water Fairy'] as const)('%s', (name) => {
		const { ability } = fairyModule(name);
		expect(ability).toHaveLength(1);
		expect(ability[0].on).toBe('locationPhase');
		expect(typeof ability[0].run).toBe('function');
	});
});

describe('Forest Fairy: when you encounter a player at your location, upgrade 1 attack dice of all players in your location', () => {
	it('the owner and the player in the same location; not a player somewhere else', () => {
		const { red, blue, orange } = encounter('Forest', {
			red: { attackDice: dice('basic', 'basic') },
			blue: { attackDice: dice('exalted', 'enchanted', 'basic') },
			orange: { attackDice: dice('basic', 'basic') }
		});
		expect(tiers(red)).toEqual(['enchanted', 'basic']);
		expect(tiers(blue)).toEqual(['exalted', 'enchanted', 'enchanted']); // the weakest die goes up
		expect(tiers(orange)).toEqual(['basic', 'basic']);
	});
	it('one step; Exalted and Arcane dice do not go up', () => {
		const { red } = encounter('Forest', { red: { attackDice: dice('arcane', 'exalted', 'enchanted') } });
		expect(tiers(red)).toEqual(['arcane', 'exalted', 'exalted']);
		expect(fairyUpgradeTargets({ attackDice: dice('exalted', 'arcane') })).toEqual([]);
	});
	it('a player with no attack dice gets nothing, and the log says so', () => {
		const { blue, log } = encounter('Forest', { red: { attackDice: dice('basic') } });
		expect(blue.attackDice).toEqual([]);
		expect(log).toContain('Forest Fairy — You: Upgraded 1 attack die by one step.');
		expect(log).toContain('Forest Fairy — Bea: No attack dice can be upgraded.');
	});
});

describe('Fire Fairy: when you encounter a player at your location, grant 1 Basic Attack Dice to all players in your location', () => {
	it('the owner and the player in the same location; not a player somewhere else', () => {
		const { red, blue, orange } = encounter('Fire', { blue: { attackDice: dice('exalted') } });
		expect(tiers(red)).toEqual(['basic']);
		expect(tiers(blue)).toEqual(['exalted', 'basic']);
		expect(orange.attackDice).toEqual([]);
		// each player reads the gain in its own last action
		expect(red.lastAction?.log).toEqual(['Fire Fairy: Gained 1 basic attack dice.']);
		expect(blue.lastAction?.log).toEqual(['Fire Fairy of Tester in your location: Gained 1 basic attack dice.']);
		expect(orange.lastAction).toBeNull();
	});
	it('at most 10 attack dice for each player', () => {
		const ten = dice('basic', 'basic', 'basic', 'basic', 'basic', 'basic', 'basic', 'basic', 'basic', 'basic');
		const { red, blue } = encounter('Fire', { red: { attackDice: ten }, blue: { attackDice: dice('basic') } });
		expect(red.attackDice).toHaveLength(10);
		expect(blue.attackDice).toHaveLength(2);
	});
});

describe('Water Fairy: when you encounter a player at your location, grant 1 Barrier token to all players in your location', () => {
	it('the owner and the player in the same location; not a player somewhere else', () => {
		const { red, blue, orange } = encounter('Water', { blue: { maxBarrier: 6, barrier: 2, brokenBarrier: 4 } });
		expect([red.maxBarrier, red.barrier]).toEqual([5, 5]);
		expect([blue.maxBarrier, blue.barrier]).toEqual([7, 3]);
		expect([orange.maxBarrier, orange.barrier]).toEqual([4, 4]);
	});
	it('Max Barrier ends at 10; at the limit the point restores 1 Barrier instead', () => {
		const { red, blue } = encounter('Water', {
			red: { maxBarrier: 10, barrier: 5, brokenBarrier: 5 },
			blue: { maxBarrier: 10, barrier: 10 }
		});
		expect([red.maxBarrier, red.barrier]).toEqual([10, 6]);
		expect([blue.maxBarrier, blue.barrier]).toEqual([10, 10]);
	});
});

describe('Fairies: only with another player in the location, only while awake, not a choice', () => {
	it('alone in the location: nothing, also for the owner', () => {
		const { red, blue } = encounter('Fire', { blue: { navigationDestination: 'Forest Region' } });
		expect(red.attackDice).toEqual([]);
		expect(blue.attackDice).toEqual([]);
		expect(red.lastAction).toBeNull();
	});
	it('a face-down Fairy gives nothing', () => {
		const { red, blue } = encounter('Fire', { red: { spirits: [fairy('Fire', 1, true)] } });
		expect([red.attackDice.length, blue.attackDice.length]).toEqual([0, 0]);
	});
	it('no card: the gain is there at once, with no decision open', () => {
		const { red, blue } = encounter('Water');
		expect([red.maxBarrier, blue.maxBarrier]).toEqual([5, 5]);
		expect(red.pendingDecisions).toEqual([]);
		expect(blue.pendingDecisions).toEqual([]);
	});
	it('once for each Fairy, however many players are in the location', () => {
		const { red, blue, orange } = encounter('Fire', { orange: { navigationDestination: HERE } });
		expect([red.attackDice.length, blue.attackDice.length, orange.attackDice.length]).toEqual([1, 1, 1]);
	});
	it('three Fairies awake: all three gains, each once', () => {
		const board = () => ({ maxBarrier: 4, barrier: 4, attackDice: dice('basic') });
		const { red, blue } = encounter('Forest', { red: { ...board(), spirits: [fairy('Forest'), fairy('Fire', 2), fairy('Water', 3)] }, blue: board() });
		for (const p of [red, blue]) {
			expect(p.maxBarrier).toBe(5);
			expect([...tiers(p)].sort()).toEqual(['basic', 'enchanted']); // one die upgraded, one Basic die gained
		}
	});
	it('nothing when the Fairy awakens, and nothing in the Awakening phase', () => {
		for (const trigger of ['awakening', 'awakeningPhase'] as const) {
			const red = makePlayer({ navigationDestination: HERE, spirits: [fairy('Forest'), fairy('Fire', 2), fairy('Water', 3)], attackDice: dice('basic') });
			const blue = makePlayer({ playerColor: 'Blue', navigationDestination: HERE });
			applyTrigger(makeState(red, { Blue: blue }), 'Red', trigger, [], { command: { slotIndex: 1 } });
			expect([tiers(red), red.maxBarrier, blue.attackDice.length, blue.maxBarrier]).toEqual([['basic'], 4, 0, 4]);
		}
	});
});

describe('Fairies: to awaken, discard 1 rune of the element while another player is in your location', () => {
	const ctx = (red: PrivatePlayerState, others: Partial<Record<SeatColor, PrivatePlayerState>>, command?: unknown) => {
		const log: string[] = [];
		return {
			log,
			ctx: {
				...buildEffectContext({ state: makeState(red, others), seat: 'Red', player: red, trigger: 'awakening', log, traitCount: 0, command }),
				spirit: red.spirits[0]
			}
		};
	};
	const neighbour = () => makePlayer({ playerColor: 'Blue', navigationDestination: HERE });
	const far = () => makePlayer({ playerColor: 'Blue', navigationDestination: 'Water Region' });

	it.each(['Forest', 'Fire', 'Water'] as const)('%s Fairy: its rune and a neighbour awaken it; the rune is discarded', (element) => {
		const red = makePlayer({ navigationDestination: HERE, spirits: [fairy(element, 1, true)], mats: [rune(1, 'Mountain'), rune(2, element), rune(3, element)] });
		const { ctx: c, log } = ctx(red, { Blue: neighbour() });
		const handler = AWAKEN_HANDLERS[FAIRY_ID[element]];
		expect(handler.check(c)).toEqual({ ok: true });
		expect(handler.discardChoice!(c)).toEqual({
			count: 1,
			options: [2, 3].map((slotIndex) => ({ ref: { kind: 'rune', slotIndex }, label: `${element} Rune`, runeId: RUNES[element].id }))
		});
		handler.pay(c);
		expect(red.mats.map((m) => m.hasRune)).toEqual([true, false, true]);
		expect(log).toEqual([`Discarded ${element} Rune.`]);
	});
	it('alone in the location: not awakened, whatever runes are held', () => {
		const red = makePlayer({ navigationDestination: HERE, spirits: [fairy('Fire', 1, true)], mats: [rune(1, 'Fire'), rune(2, 'Fire')] });
		for (const others of [{}, { Blue: far() }]) {
			const { ctx: c } = ctx(red, others);
			expect(AWAKEN_HANDLERS[FAIRY_ID.Fire].check(c)).toEqual({ ok: false, reason: 'another_player_at_location_required' });
			expect(AWAKEN_HANDLERS[FAIRY_ID.Fire].discardChoice!(c)).toBeNull();
		}
	});
	it('a neighbour and no rune of the element: not awakened; a rune of another element does not pay', () => {
		const red = makePlayer({ navigationDestination: HERE, spirits: [fairy('Fire', 1, true)], mats: [rune(1, 'Water'), rune(2, 'Forest'), rune(3, 'Mountain')] });
		const { ctx: c } = ctx(red, { Blue: neighbour() });
		expect(AWAKEN_HANDLERS[FAIRY_ID.Fire].check(c)).toEqual({ ok: false, reason: 'insufficient_runes' });
	});
	it('the owner may name the rune to discard', () => {
		const red = makePlayer({ navigationDestination: HERE, spirits: [fairy('Water', 1, true)], mats: [rune(1, 'Water'), rune(2, 'Water')] });
		const { ctx: c } = ctx(red, { Blue: neighbour() }, { discardRefs: [{ kind: 'rune', slotIndex: 2 }] });
		AWAKEN_HANDLERS[FAIRY_ID.Water].pay(c);
		expect(red.mats.map((m) => m.hasRune)).toEqual([true, false]);
	});
	it('a Cultivate no longer does anything for a Fairy', () => {
		const red = makePlayer({ navigationDestination: HERE, spirits: [fairy('Forest', 1, true)], awakenProgress: { 'awaken:floralFairy': true } });
		const { ctx: c } = ctx(red, {});
		expect(AWAKEN_HANDLERS[FAIRY_ID.Forest].check(c).ok).toBe(false);
	});
});

// ── through the game ──────────────────────────────────────────────────────────

const HOST = { memberId: 'm-host', displayName: 'Host', role: 'host', seatColor: null } as const;
const ACTORS = {
	Red: { ...HOST, seatColor: 'Red' },
	Blue: { memberId: 'm-b', displayName: 'B', role: 'player', seatColor: 'Blue' },
	Orange: { memberId: 'm-o', displayName: 'O', role: 'player', seatColor: 'Orange' }
} as const;
const SEATS = ['Red', 'Blue', 'Orange'] as const;
const ok = (state: PublicGameState, actor: object, command: object, catalog: PlayCatalog = now) => {
	const r = applyGameCommand(state, actor as never, command as never, catalog);
	if (!r.ok) throw new Error(`${(command as { type: string }).type}: ${r.error.message}`);
	return r.state;
};
const put = (name: string, slotIndex: number, isFaceDown: boolean) => {
	const c = now.spirits.find((s) => s.name === name)!;
	return { slotIndex, id: c.id, name: c.name, cost: c.cost, classes: c.classes, origins: c.origins, isFaceDown };
};
type Destinations = Record<(typeof SEATS)[number], string>;
/** A started game of three players with empty boards; Red holds `spirits` and `runes`; all have locked `destinations`. */
function locked(destinations: Destinations, spirits: ReturnType<typeof put>[], runes: (keyof typeof RUNES)[] = []): PublicGameState {
	let state = createLobbyState({ roomCode: 'FAIR', guardianNames: ['Myrtle', 'Nyra', 'Orro'] });
	for (const seat of SEATS) state = ok(state, { ...ACTORS[seat], seatColor: null }, { type: 'claimSeat', seatColor: seat });
	state = ok(state, ACTORS.Red, { type: 'selectGuardian', guardianName: 'Myrtle' });
	state = ok(state, ACTORS.Blue, { type: 'selectGuardian', guardianName: 'Nyra' });
	state = ok(state, ACTORS.Orange, { type: 'selectGuardian', guardianName: 'Orro' });
	state = ok(state, ACTORS.Red, { type: 'startGame', seed: 99 });
	for (const seat of SEATS) state = ok(state, ACTORS[seat], { type: 'lockNavigation', destination: destinations[seat] });
	for (const seat of state.activeSeats) {
		const p = state.players[seat]!;
		p.spirits = [];
		p.attackDice = [];
		p.maxBarrier = 5;
		p.barrier = 5;
		p.brokenBarrier = 0;
	}
	const red = state.players.Red!;
	red.spirits = spirits as never;
	red.mats = runes.map((element, i) => rune(i + 1, element)) as never;
	return state;
}
const advanceTo = (state: PublicGameState, phase: string) => {
	for (let i = 0; i < 8 && state.phase !== phase; i += 1) state = ok(state, ACTORS.Red, { type: 'forceAdvancePhase' });
	expect(state.phase).toBe(phase);
	return state;
};
const TOGETHER: Destinations = { Red: 'Fire Region', Blue: 'Fire Region', Orange: 'Fire Region' };
const APART: Destinations = { Red: 'Fire Region', Blue: 'Water Region', Orange: 'Forest Region' };
const WITH_BLUE: Destinations = { Red: 'Fire Region', Blue: 'Fire Region', Orange: 'Forest Region' };

describe('Fairies through the game: the awakening', () => {
	it('Fire Fairy with a Fire Rune and other players in the location: she awakens and the rune is gone; the awakening itself gives nothing', () => {
		const state = advanceTo(locked(TOGETHER, [put('Fire Fairy', 1, true)], ['Fire', 'Water']), 'awakening');
		expect(state.players.Red!.awakenEligible).toEqual([1]);
		const done = ok(state, ACTORS.Red, { type: 'awakenSpirit', slotIndex: 1 });
		const red = done.players.Red!;
		expect(red.spirits[0].isFaceDown).toBe(false);
		expect(red.mats.filter((m) => m.hasRune).map((m) => m.name)).toEqual(['Water Rune']);
		for (const seat of SEATS) expect(done.players[seat]!.attackDice).toEqual([]);
	});
	it('alone in the location she does not awaken, and the player is told what she needs', () => {
		// Ocean Princess (3 Water Runes since 27 December 2026) can be awakened, so the game stops in the Awakening phase.
		const state = advanceTo(locked(APART, [put('Fire Fairy', 1, true), put('Ocean Princess', 2, true)], ['Fire', 'Fire', 'Water', 'Water', 'Water']), 'awakening');
		const red = state.players.Red!;
		expect(red.awakenEligible).toEqual([2]);
		expect(red.awakenLocked).toEqual([{ slotIndex: 1, spiritName: 'Fire Fairy', requirement: 'Discard 1 Fire Rune while you are in the same location as another player.' }]);
		expect(applyGameCommand(state, ACTORS.Red as never, { type: 'awakenSpirit', slotIndex: 1 } as never, now).ok).toBe(false);
		expect(red.spirits[0].isFaceDown).toBe(true);
		expect(red.mats.filter((m) => m.hasRune)).toHaveLength(5);
	});
	it('with another player in the location and no rune of her element she does not awaken', () => {
		const state = advanceTo(locked(TOGETHER, [put('Fire Fairy', 1, true), put('Ocean Princess', 2, true)], ['Water', 'Water', 'Water', 'Forest']), 'awakening');
		expect(state.players.Red!.awakenEligible).toEqual([2]);
		expect(applyGameCommand(state, ACTORS.Red as never, { type: 'awakenSpirit', slotIndex: 1 } as never, now).ok).toBe(false);
	});
});

describe('Fairies through the game: the encounter', () => {
	it('three awake Fairies and one other player in the location: both get every gain when the Location step begins; the third player gets nothing', () => {
		const start = locked(WITH_BLUE, [put('Forest Fairy', 1, false), put('Fire Fairy', 2, false), put('Water Fairy', 3, false)]);
		for (const seat of SEATS) start.players[seat]!.attackDice = dice('basic'); // a list of its own for each player
		const state = advanceTo(start, 'location');
		for (const seat of ['Red', 'Blue'] as const) {
			const p = state.players[seat]!;
			expect([...p.attackDice.map((d) => d.tier)].sort()).toEqual(['basic', 'enchanted']);
			expect([p.maxBarrier, p.barrier]).toEqual([6, 6]);
			expect(p.pendingDecisions.filter((d) => /Fairy/.test(d.sourceLabel ?? ''))).toEqual([]); // no card
		}
		const orange = state.players.Orange!;
		expect([orange.attackDice.map((d) => d.tier), orange.maxBarrier]).toEqual([['basic'], 5]);
	});
	it('alone in the location: no gain that round', () => {
		const state = advanceTo(locked(APART, [put('Fire Fairy', 1, false), put('Water Fairy', 2, false)]), 'location');
		for (const seat of SEATS) expect([state.players[seat]!.attackDice.length, state.players[seat]!.maxBarrier]).toEqual([0, 5]);
	});
	it('a Fairy that is still face-down gives nothing', () => {
		const state = advanceTo(locked(TOGETHER, [put('Fire Fairy', 1, true)]), 'location');
		for (const seat of SEATS) expect(state.players[seat]!.attackDice).toEqual([]);
	});
});
