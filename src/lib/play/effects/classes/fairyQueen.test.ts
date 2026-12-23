/**
 * Fairy Queen — a new Arcane spirit with no element, cost 9, one copy, awakened for 1 Fire, 1
 * Forest, 1 Water and 1 Mountain rune: "When you Cultivate, awaken all your spirits. In the Location
 * phase, un-corrupt all players at your location, including yourself, and gain 2 VP for every
 * un-corruption." (Michael, 2026-12-23; see
 * fairyQueen.ts for his words and for the readings.)
 *
 *   npx vitest run src/lib/play/effects/classes/fairyQueen.test.ts
 */

import { describe, expect, it } from 'vitest';
import { applyTrigger } from '../apply';
import { applyGameCommand, createLobbyState } from '../../runtime';
import { loadLocalDesignCatalog } from '../../agents/catalog';
import { publicDiff } from '../../agents/events';
import { interactionsAt } from '../../agents/labels';
import { buildRulesBrief } from '../../agents/rulesBrief';
import { spectatorProjection } from '../../agents/view';
import { deckCopiesForCost } from '../../bags';
import { FAIRY_QUEEN_VP, ability, fairyQueenEncounter } from './fairyQueen';
import { makePlayer, makeState, spirit } from './testHelpers';
import type { PlayCatalog, PrivatePlayerState, PublicGameState } from '../../types';

const now = loadLocalDesignCatalog('data');
const queen = (slot = 1, faceDown = false) => spirit(slot, { 'Fairy Queen': 1 }, { name: 'Fairy Queen', faceDown });
const STATUS = ['Pure', 'Tainted', 'Corrupt', 'Fallen'];
const at = (seat: string, statusLevel: number, over: Partial<PrivatePlayerState> = {}) =>
	makePlayer({ playerColor: seat as never, statusLevel, statusToken: STATUS[statusLevel], navigationDestination: 'Forest Region', ...over });

describe('Fairy Queen: the game data', () => {
	const brief = buildRulesBrief(now);
	it('cost 9, no element, one copy, 1 Fire + 1 Forest + 1 Water + 1 Mountain rune to awaken', () => {
		const card = now.spirits.find((s) => s.name === 'Fairy Queen')!;
		expect(card.cost).toBe(9);
		expect(card.origins).toEqual({});
		expect(card.classes).toEqual({ 'Fairy Queen': 1 });
		expect(deckCopiesForCost(card.cost)).toBe(1);
		expect(brief.split('\n').find((l) => l.startsWith('- Fairy Queen; '))).toBe(
			'- Fairy Queen; 9; none; Fairy Queen; 1× Fire Rune + 1× Forest Rune + 1× Water Rune + 1× Mountain Rune'
		);
	});
	it('the card text is his own words, and the rules text says how it is played', () => {
		// (2026-12-23, later: "fairy queen should un-corrupt all players at their location, gaining 2 vp for every uncorruption", "including themselves".)
		expect(brief).toContain('- Fairy Queen: (1) When you [Cultivate], awaken all your spirits. In the [Location] phase, un-corrupt all players at your location, including yourself, and gain 2 VP for every un-corruption.');
		expect(brief).toContain('for every player at your location, yourself too. "Un-corrupt": that player moves one status step toward Pure (Fallen to Corrupt, Corrupt to Tainted, Tainted to Pure); nothing else of theirs changes. You gain 2 VP for each player who moved, also for yourself; a Pure player gives nothing. It works whatever your own status is.');
	});
});

describe('Fairy Queen: when you Cultivate, awaken all your spirits', () => {
	const cultivate = (p: PrivatePlayerState) => {
		const log: string[] = [];
		applyTrigger(makeState(p), 'Red', 'onCultivate', log);
		return log;
	};

	it('every face-down spirit is named for the runtime, with no card and no choice', () => {
		expect(ability.map((x) => x.on)).toEqual(['onCultivate']);
		const p = makePlayer({ spirits: [queen(), spirit(5, {}, { name: 'Dark Loom', faceDown: true }), spirit(3, { Beast: 1 }), spirit(2, {}, { name: 'Ash Paladin', faceDown: true })] });
		const log = cultivate(p);
		expect(p.queuedFreeAwakens).toEqual([2, 5]);
		expect(p.pendingDecisions).toEqual([]);
		expect(log).toContain('Fairy Queen: you Cultivated — Ash Paladin, Dark Loom awaken at no cost.');
	});

	it('at any status of the owner', () => {
		for (const statusLevel of [0, 1, 2, 3]) {
			const p = makePlayer({ statusLevel, spirits: [queen(), spirit(2, {}, { faceDown: true })] });
			cultivate(p);
			expect(p.queuedFreeAwakens).toEqual([2]);
		}
	});

	it('nothing: no face-down spirit, a face-down Fairy Queen, or a player without her', () => {
		for (const spirits of [[queen(), spirit(2, { Beast: 1 })], [queen(1, true), spirit(2, {}, { faceDown: true })], [spirit(1, { Beast: 1 }), spirit(2, {}, { faceDown: true })]]) {
			const p = makePlayer({ spirits });
			cultivate(p);
			expect(p.queuedFreeAwakens ?? []).toEqual([]);
		}
	});
});

describe('Fairy Queen: un-corrupt all players at your location, including yourself, 2 VP for every un-corruption', () => {
	const table = (red: PrivatePlayerState, others: Record<string, PrivatePlayerState>) => {
		const state = makeState(red, others as never);
		return { state, lines: fairyQueenEncounter(state) };
	};
	const owner = (over: Partial<PrivatePlayerState> = {}) => at('Red', 0, { spirits: [queen()], ...over });

	it('each other player at the location moves one step toward Pure; 2 VP for each player who moved', () => {
		expect(FAIRY_QUEEN_VP).toBe(2);
		const red = owner();
		const blue = at('Blue', 3);
		const green = at('Green', 1);
		const orange = at('Orange', 2, { navigationDestination: 'Water Region' });
		const { lines } = table(red, { Blue: blue, Green: green, Orange: orange });
		expect([blue.statusLevel, blue.statusToken]).toEqual([2, 'Corrupt']);
		expect([green.statusLevel, green.statusToken]).toEqual([0, 'Pure']);
		expect([orange.statusLevel, orange.statusToken]).toEqual([2, 'Corrupt']); // another location
		expect(red.victoryPoints).toBe(4);
		expect(lines).toEqual(['Fairy Queen (Red): un-corrupted Blue (Fallen to Corrupt), Green (Tainted to Pure) — Red gains 4 VP.']);
	});

	it('three players moved: 6 VP in one round (no limit for each round)', () => {
		const red = owner();
		table(red, { Blue: at('Blue', 3), Green: at('Green', 2), Orange: at('Orange', 1) });
		expect(red.victoryPoints).toBe(6);
	});

	it('status only: the count of corruptions, Barrier and spirits stay as they are', () => {
		const red = owner();
		const blue = at('Blue', 2, { corruptionCount: 2, barrier: 1, maxBarrier: 6, spirits: [spirit(1, { Beast: 1 })] });
		table(red, { Blue: blue });
		expect([blue.statusLevel, blue.corruptionCount, blue.barrier, blue.maxBarrier, blue.spirits.length]).toEqual([1, 2, 1, 6, 1]);
	});

	it('only Pure players there, or nobody: no VP', () => {
		const red = owner();
		expect(table(red, { Blue: at('Blue', 0) }).lines).toEqual([]);
		expect(red.victoryPoints).toBe(0);
		const alone = owner();
		expect(table(alone, { Blue: at('Blue', 2, { navigationDestination: 'Arcane Abyss' }) }).lines).toEqual([]);
		expect(alone.victoryPoints).toBe(0);
	});

	it('at any status of the owner; the owner herself is un-corrupted too, for 2 VP ("including themselves")', () => {
		for (const statusLevel of [0, 1, 2, 3]) {
			const red = owner({ statusLevel, statusToken: STATUS[statusLevel] });
			const blue = at('Blue', 2);
			const { lines } = table(red, { Blue: blue });
			const moved = statusLevel > 0 ? 1 : 0;
			expect([red.statusLevel, red.statusToken, blue.statusLevel, red.victoryPoints]).toEqual([statusLevel - moved, STATUS[statusLevel - moved], 1, 2 + 2 * moved]);
			expect(lines).toHaveLength(1);
		}
	});

	it('alone at her location: she un-corrupts herself, one step a round, 2 VP each time; nothing once she is Pure', () => {
		const red = owner({ statusLevel: 2, statusToken: 'Corrupt', corruptionCount: 2 });
		const state = makeState(red, { Blue: at('Blue', 3, { navigationDestination: 'Arcane Abyss' }) } as never);
		expect(fairyQueenEncounter(state)).toEqual(['Fairy Queen (Red): un-corrupted Red (Corrupt to Tainted) — Red gains 2 VP.']);
		fairyQueenEncounter(state);
		expect([red.statusLevel, red.victoryPoints, red.corruptionCount]).toEqual([0, 4, 2]);
		expect(fairyQueenEncounter(state)).toEqual([]);
		expect(red.victoryPoints).toBe(4);
		expect(state.players.Blue!.statusLevel).toBe(3); // another location
	});

	it('nothing for a face-down Fairy Queen or a player without her', () => {
		for (const red of [at('Red', 0, { spirits: [queen(1, true)] }), at('Red', 0, { spirits: [spirit(1, { Beast: 1 })] })]) {
			const blue = at('Blue', 2);
			expect(table(red, { Blue: blue }).lines).toEqual([]);
			expect([blue.statusLevel, red.victoryPoints]).toEqual([2, 0]);
		}
	});
});

// ── through the game ──────────────────────────────────────────────────────────

const HOST = { memberId: 'm-host', displayName: 'Host', role: 'host', seatColor: null } as const;
const ACTORS = {
	Red: { ...HOST, seatColor: 'Red' },
	Blue: { memberId: 'm-b', displayName: 'B', role: 'player', seatColor: 'Blue' },
	Orange: { memberId: 'm-o', displayName: 'O', role: 'player', seatColor: 'Orange' }
} as const;
const CATALOG: PlayCatalog = {
	guardians: [
		{ id: 'g-a', name: 'Myrtle', originId: '178449e9-cc6b-45ab-8522-5183fe1d9307' },
		{ id: 'g-b', name: 'Nyra', originId: '294cee31-a7ac-4292-9b61-d4293c05c146' },
		{ id: 'g-c', name: 'Orro', originId: 'ad555f03-9b89-4a71-a47c-464fd67d2c05' }
	],
	mats: [],
	classes: [],
	dice: [{ id: 'basic_attack', name: 'Basic Attack', diceType: 'attack' }],
	spirits: Array.from({ length: 6 }, (_, i) => ({ id: `s-${i}`, name: `Spirit ${i}`, cost: 2, classes: {}, origins: {} }))
};
const ok = (state: PublicGameState, actor: object, command: object, catalog: PlayCatalog = CATALOG) => {
	const r = applyGameCommand(state, actor as never, command as never, catalog);
	if (!r.ok) throw new Error(`${(command as { type: string }).type}: ${r.error.message}`);
	return r.state;
};

/** Red (Fairy Queen awake), Blue and Orange have locked `destination`; `setup` shapes them before the reveal ends. */
function round(setup: (s: PublicGameState) => void, destination = 'Fire Region', catalog: PlayCatalog = CATALOG): { before: PublicGameState; after: PublicGameState } {
	let state = createLobbyState({ roomCode: 'FQEN', guardianNames: ['Myrtle', 'Nyra', 'Orro'] });
	state = ok(state, { ...HOST, seatColor: null }, { type: 'claimSeat', seatColor: 'Red' }, catalog);
	state = ok(state, { ...ACTORS.Blue, seatColor: null }, { type: 'claimSeat', seatColor: 'Blue' }, catalog);
	state = ok(state, { ...ACTORS.Orange, seatColor: null }, { type: 'claimSeat', seatColor: 'Orange' }, catalog);
	state = ok(state, ACTORS.Red, { type: 'selectGuardian', guardianName: 'Myrtle' }, catalog);
	state = ok(state, ACTORS.Blue, { type: 'selectGuardian', guardianName: 'Nyra' }, catalog);
	state = ok(state, ACTORS.Orange, { type: 'selectGuardian', guardianName: 'Orro' }, catalog);
	state = ok(state, ACTORS.Red, { type: 'startGame', seed: 99 }, catalog);
	for (const seat of ['Red', 'Blue', 'Orange'] as const)
		state = ok(state, ACTORS[seat], { type: 'lockNavigation', destination }, catalog);
	for (const seat of state.activeSeats) {
		const p = state.players[seat]!;
		p.spirits = [];
		p.attackDice = [];
		p.maxBarrier = 14;
		p.barrier = 14;
		p.brokenBarrier = 0;
	}
	state.players.Red!.spirits = [queen()];
	setup(state);
	const before = JSON.parse(JSON.stringify(state)) as PublicGameState;
	return { before, after: ok(state, ACTORS.Red, { type: 'forceAdvancePhase' }, catalog) };
}
const fall = (s: PublicGameState, seat: 'Blue' | 'Orange', level: number) => {
	s.players[seat]!.statusLevel = level;
	s.players[seat]!.statusToken = STATUS[level];
};

describe('Fairy Queen through the game', () => {
	it('a round with no attack (nobody is Evil): Tainted players at her location are un-corrupted when the Location step begins', () => {
		const { before, after } = round((s) => {
			fall(s, 'Blue', 1);
			fall(s, 'Orange', 1);
		});
		expect(after.phase).toBe('location');
		expect([after.players.Blue!.statusLevel, after.players.Orange!.statusLevel]).toEqual([0, 0]);
		expect(after.players.Red!.victoryPoints).toBe(4);
		const lines = publicDiff(spectatorProjection(before), spectatorProjection(after));
		expect(lines).toContain("Blue: status Tainted→Pure (un-corrupted by Red's Fairy Queen; Red gains 2 VP for it)");
		expect(lines).toContain('Red: VP 0→4');
	});

	it('after the attacks: a Corrupt player attacks first, then is un-corrupted', () => {
		const { after: encounter } = round((s) => fall(s, 'Blue', 2));
		expect(encounter.phase).toBe('encounter'); // Blue may attack: nothing happens before its choice
		expect(encounter.players.Blue!.statusLevel).toBe(2);
		expect(encounter.players.Red!.victoryPoints).toBe(0);
		const fought = ok(encounter, ACTORS.Blue, { type: 'initiatePvp' });
		expect(fought.phase).toBe('location');
		expect(fought.combats.filter((c) => c.kind === 'pvp')).toHaveLength(1);
		expect(fought.players.Blue!.statusLevel).toBe(1); // Corrupt to Tainted, after its attack
		expect(fought.players.Blue!.victoryPoints).toBe(2); // the VP of its attack
		expect(fought.players.Red!.victoryPoints).toBe(2);
	});

	it('an attacker who passes is un-corrupted too', () => {
		const { after: encounter } = round((s) => fall(s, 'Blue', 3));
		const passed = ok(encounter, ACTORS.Blue, { type: 'passEncounter' });
		expect(passed.phase).toBe('location');
		expect(passed.players.Blue!.statusLevel).toBe(2);
		expect(passed.players.Red!.victoryPoints).toBe(2);
	});

	const put = (name: string, slotIndex: number, isFaceDown: boolean) => {
		const c = now.spirits.find((s) => s.name === name)!;
		return { slotIndex, id: c.id, name: c.name, cost: c.cost, classes: c.classes, origins: c.origins, isFaceDown };
	};
	/** Red is at the location with the Cultivate action (from the game data), holds `names`, and Cultivates. */
	const cultivateWith = (spirits: ReturnType<typeof put>[]) => {
		const places = ['Forest Region', 'Water Region', 'Fire Region'] as const;
		const isCultivate = (i: ReturnType<typeof interactionsAt>[number]) => i.gains.some((g) => g.type === 'action' && g.action === 'cultivate');
		const place = places.find((d) => interactionsAt(now, d).some(isCultivate))!;
		const row = interactionsAt(now, place).find((i) => i.cost.length === 0 && isCultivate(i))!;
		const { after } = round(() => {}, place, now);
		expect(after.phase).toBe('location');
		const red = after.players.Red!;
		red.spirits = spirits as never;
		red.attackDice = [];
		const runesBefore = red.mats.filter((m) => m.hasRune).length;
		return { runesBefore, done: ok(after, ACTORS.Red, { type: 'resolveLocationInteraction', rowIndex: row.rowIndex, choices: [] }, now) };
	};

	it('a Cultivate awakens every face-down spirit at no cost, and each "When I awaken" text works', () => {
		const { done, runesBefore } = cultivateWith([put('Fairy Queen', 1, false), put('Ash Paladin', 2, true), put('Forest Queen', 4, true), put('Dark Loom', 5, true)]);
		const p = done.players.Red!;
		expect(p.spirits.map((s) => s.isFaceDown)).toEqual([false, false, false, false]);
		expect(p.extraInitiativeDice).toBe(1); // Ash Paladin: 1 Initiative Die ...
		expect(p.attackDice.filter((d) => d.tier === 'arcane')).toHaveLength(2); // ... and 2 Arcane Attack Dice
		expect(p.mats.filter((m) => m.hasRune).length).toBeGreaterThanOrEqual(runesBefore); // no rune spent
		expect(p.queuedFreeAwakens ?? []).toEqual([]);
	});

	it('a face-down The Corruptor awakens too: the owner becomes Fallen', () => {
		const { done } = cultivateWith([put('Fairy Queen', 1, false), put('The Corruptor', 2, true)]);
		const p = done.players.Red!;
		expect(p.spirits.find((s) => s.name === 'The Corruptor')!.isFaceDown).toBe(false);
		expect([p.statusLevel, p.statusToken]).toEqual([3, 'Fallen']);
	});
});
