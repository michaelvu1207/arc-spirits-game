/**
 * Apothecary Fairy — an Arcane spirit with no element, cost 9, one copy. To awaken, since 2026-12-25:
 * "Have 3 awakened Fairy Spirits." (Forest Fairy, Fire Fairy, Water Fairy). Card text: "When you [Cultivate], awaken all your
 * spirits. When you awaken an Arcane spirit, gain 1 VP, 1 Max [Barrier], or 1 Arcane Attack Dice."
 * (Michael, 2026-12-23, evening; see fairyQueen.ts and awakenHandlers.ts for his words and for the
 * readings. The un-corrupting of the first two versions is gone.)
 *
 *   npx vitest run src/lib/play/effects/classes/fairyQueen.test.ts
 */

import { describe, expect, it } from 'vitest';
import { applyRest, applyTrigger } from '../apply';
import { AWAKEN_HANDLERS, AWAKEN_PROGRESS_KEYS, AWAKEN_SPIRIT_IDS, FAIRY_QUEEN_FAIRIES, FAIRY_SPIRIT_IDS, awakenedFairyCount } from '../awakenHandlers';
import { applyGameCommand, createLobbyState } from '../../runtime';
import { enterCleanup } from '../../phases';
import { loadLocalDesignCatalog } from '../../agents/catalog';
import { publicDiff } from '../../agents/events';
import { interactionsAt } from '../../agents/labels';
import { buildRulesBrief } from '../../agents/rulesBrief';
import { spectatorProjection } from '../../agents/view';
import { deckCopiesForCost } from '../../bags';
import { FAIRY_QUEEN_KIND, ability, decisions } from './fairyQueen';
import { ctxFor, makePlayer, makeState, spirit } from './testHelpers';
import type { PlayCatalog, PrivatePlayerState, PublicGameState } from '../../types';

const now = loadLocalDesignCatalog('data');
const queen = (slot = 1, faceDown = false) => ({ ...spirit(slot, { 'Apothecary Fairy': 1 }, { name: 'Apothecary Fairy', id: AWAKEN_SPIRIT_IDS.fairyQueen, faceDown }), cost: 9 });
/** An Arcane spirit (cost 7) of one element. */
const arcane = (slot: number, element: string | null, faceDown = false, name = `Arcane ${slot}`) =>
	({ ...spirit(slot, {}, { name, faceDown, origins: element ? { [element]: 1 } : {} }), cost: 7 });
const STATUS = ['Pure', 'Tainted', 'Corrupt', 'Fallen'];

describe('Apothecary Fairy: the game data', () => {
	const brief = buildRulesBrief(now);
	it('cost 9, no element, one copy; awakened by 3 awakened Fairy spirits (Michael, 2026-12-25)', () => {
		const card = now.spirits.find((s) => s.name === 'Apothecary Fairy')!;
		expect(card.id).toBe(AWAKEN_SPIRIT_IDS.fairyQueen);
		expect(card.cost).toBe(9);
		expect(card.origins).toEqual({});
		expect(card.classes).toEqual({ 'Apothecary Fairy': 1 });
		expect(deckCopiesForCost(card.cost)).toBe(1);
		expect(card.awaken).toEqual({ kind: 'text', text: `Have ${FAIRY_QUEEN_FAIRIES} awakened Fairy Spirits.` });
		expect(FAIRY_QUEEN_FAIRIES).toBe(3);
		// the three Fairy spirits of the game data: Arcane, 1 rune of their element each
		expect(FAIRY_SPIRIT_IDS.map((id) => now.spirits.find((x) => x.id === id)!.name).sort()).toEqual(['Fire Fairy', 'Forest Fairy', 'Water Fairy']);
		for (const id of FAIRY_SPIRIT_IDS) expect(now.spirits.find((x) => x.id === id)!.cost).toBe(7);
		expect(brief.split('\n').find((l) => l.startsWith('- Apothecary Fairy; '))).toBe(
			'- Apothecary Fairy; 9; none; Apothecary Fairy; "Have 3 awakened Fairy Spirits."'
		);
	});
	it('the card text, and the rules text says how it is played', () => {
		expect(brief).toContain('- Apothecary Fairy: (1) When you [Cultivate], awaken all your spirits. When you awaken an Arcane spirit, gain 1 VP, 1 Max [Barrier], or 1 Arcane Attack Dice.');
		expect(brief).toContain('To awaken her: have all 3 Fairy spirits awake on your board: Forest Fairy, Fire Fairy and Water Fairy');
		expect(brief).not.toMatch(/different elements/);
		expect(brief).toContain('each time another Arcane spirit of yours awakens, in any way (runes, a written condition, or her own Cultivate), you choose 1 VP, 1 Max Barrier or 1 Arcane Attack Dice, once for each spirit. Her own awakening gives nothing.');
		expect(brief).not.toMatch(/un-corrupt/i);
	});
});

describe('Apothecary Fairy: when you Cultivate, awaken all your spirits', () => {
	const cultivate = (p: PrivatePlayerState) => {
		const log: string[] = [];
		applyTrigger(makeState(p), 'Red', 'onCultivate', log);
		return log;
	};

	it('every face-down spirit is named for the runtime, with no card and no choice', () => {
		expect(ability.map((x) => x.on)).toEqual(['onCultivate', 'awakening']);
		const p = makePlayer({ spirits: [queen(), spirit(5, {}, { name: 'Dark Mystic', faceDown: true }), spirit(3, { Beast: 1 }), spirit(2, {}, { name: 'Ash Paladin', faceDown: true })] });
		const log = cultivate(p);
		expect(p.queuedFreeAwakens).toEqual([2, 5]);
		expect(p.pendingDecisions).toEqual([]);
		expect(log).toContain('Apothecary Fairy: you Cultivated — Ash Paladin, Dark Mystic awaken at no cost.');
	});

	it('at any status of the owner', () => {
		for (const statusLevel of [0, 1, 2, 3]) {
			const p = makePlayer({ statusLevel, spirits: [queen(), spirit(2, {}, { faceDown: true })] });
			cultivate(p);
			expect(p.queuedFreeAwakens).toEqual([2]);
		}
	});

	it('nothing: no face-down spirit, a face-down Apothecary Fairy, or a player without her', () => {
		for (const spirits of [[queen(), spirit(2, { Beast: 1 })], [queen(1, true), spirit(2, {}, { faceDown: true })], [spirit(1, { Beast: 1 }), spirit(2, {}, { faceDown: true })]]) {
			const p = makePlayer({ spirits });
			cultivate(p);
			expect(p.queuedFreeAwakens ?? []).toEqual([]);
		}
	});
});

describe('Apothecary Fairy: to awaken, have 3 awakened Fairy spirits', () => {
	const NAMES = ['Forest Fairy', 'Fire Fairy', 'Water Fairy'];
	/** The three Fairy spirits in slots 2 to 4; `down` lists the face-down ones. */
	const fairies = (down: number[] = []) =>
		FAIRY_SPIRIT_IDS.map((id, i) => ({ ...spirit(i + 2, {}, { name: NAMES[i], id, faceDown: down.includes(i) }), cost: 7 }));
	const handler = AWAKEN_HANDLERS[AWAKEN_SPIRIT_IDS.fairyQueen];
	const check = (p: PrivatePlayerState) => handler.check({ ...ctxFor(p), spirit: p.spirits.find((x) => x.name === 'Apothecary Fairy')! } as never);

	it('counts the different Fairy spirits that are face-up', () => {
		expect(awakenedFairyCount({ spirits: [queen(1, true), ...fairies()] })).toBe(3);
		expect(awakenedFairyCount({ spirits: [queen(1, true), ...fairies([1])] })).toBe(2);
		expect(awakenedFairyCount({ spirits: [queen(1, true), ...fairies([0, 1, 2])] })).toBe(0);
		// other Arcane spirits do not count, whatever their element
		expect(awakenedFairyCount({ spirits: [queen(1, true), arcane(2, 'Fire Region'), arcane(3, 'Forest Region'), arcane(4, 'Water Region')] })).toBe(0);
	});

	it('all three awake: she can be awakened, with no runes and without a Rest; nothing is discarded', () => {
		const p = makePlayer({ spirits: [queen(1, true), ...fairies()] });
		expect(check(p)).toEqual({ ok: true });
		handler.pay({ ...ctxFor(p), spirit: p.spirits[0] } as never);
		expect(p.spirits).toHaveLength(4);
		expect(p.spirits.slice(1).every((x) => !x.isFaceDown)).toBe(true);
	});

	it('two awake and one face-down are not enough', () => {
		const p = makePlayer({ spirits: [queen(1, true), ...fairies([2])] });
		expect(check(p)).toEqual({ ok: false, reason: 'need_awakened_fairy_spirits' });
	});

	it('the old way no longer works: a Rest with Arcane spirits of 6 different elements does nothing for her', () => {
		const six = [arcane(2, 'Fire Region'), arcane(3, 'Forest Region', true), arcane(4, 'Sun'), arcane(5, 'Moon', true), arcane(6, 'Water Region'), arcane(7, 'Mountain Region', true)];
		const p = makePlayer({ spirits: [queen(1, true), ...six] });
		applyRest(makeState(p), 'Red', []);
		expect(p.awakenProgress?.[AWAKEN_PROGRESS_KEYS.fairyQueen]).toBeUndefined();
		expect(check(p)).toEqual({ ok: false, reason: 'need_awakened_fairy_spirits' });
	});

	it('the condition is read when she awakens: a Fairy spirit that has gone since stops her', () => {
		const p = makePlayer({ spirits: [queen(1, true), ...fairies()] });
		expect(check(p).ok).toBe(true);
		p.spirits = p.spirits.filter((x) => x.slotIndex !== 3);
		expect(check(p).ok).toBe(false);
	});
});

describe('Apothecary Fairy: when you awaken an Arcane spirit, gain 1 VP, 1 Max Barrier, or 1 Arcane Attack Dice', () => {
	const awaken = (p: PrivatePlayerState, slotIndex: number) => {
		const log: string[] = [];
		p.spirits.find((x) => x.slotIndex === slotIndex)!.isFaceDown = false;
		applyTrigger(makeState(p), 'Red', 'awakening', log, { command: { type: 'awakenSpirit', slotIndex } });
		return p.pendingDecisions.filter((d) => d.kind === FAIRY_QUEEN_KIND);
	};
	const answer = (p: PrivatePlayerState, optionId: string) => decisions[FAIRY_QUEEN_KIND](ctxFor(p), optionId);

	it('one card for an Arcane spirit that awakens while she is awake; an unanswered card gives the VP', () => {
		const p = makePlayer({ spirits: [queen(), arcane(2, 'Fire Region', true, 'Ash Paladin')] });
		const cards = awaken(p, 2);
		expect(cards).toHaveLength(1);
		expect(cards[0].options).toEqual([
			{ id: 'vp', label: 'Gain 1 VP' },
			{ id: 'barrier', label: 'Gain 1 Max Barrier' },
			{ id: 'die', label: 'Gain 1 Arcane Attack Dice' }
		]);
		expect(cards[0].prompt).toBe('Apothecary Fairy: you awakened Ash Paladin, an Arcane spirit. Gain 1 VP, 1 Max Barrier, or 1 Arcane Attack Dice.');
		expect(cards[0].expiryOptionId).toBe('vp');
	});

	it('each answer gives its gain, and only that', () => {
		const vp = makePlayer();
		answer(vp, 'vp');
		expect([vp.victoryPoints, vp.maxBarrier, vp.attackDice.length]).toEqual([1, 4, 0]);
		const barrier = makePlayer({ barrier: 2 });
		answer(barrier, 'barrier');
		expect([barrier.victoryPoints, barrier.maxBarrier, barrier.barrier, barrier.attackDice.length]).toEqual([0, 5, 3, 0]);
		const die = makePlayer();
		answer(die, 'die');
		expect([die.victoryPoints, die.maxBarrier, die.attackDice.map((d) => d.tier)]).toEqual([0, 4, ['arcane']]);
	});

	it('with Max Barrier at 10 the card has no Max Barrier answer', () => {
		const p = makePlayer({ maxBarrier: 10, barrier: 10, spirits: [queen(), arcane(2, 'Moon', true)] });
		expect(awaken(p, 2)[0].options.map((o) => o.id)).toEqual(['vp', 'die']);
	});

	it('nothing for a Spirit World spirit or a Hero that awakens', () => {
		const p = makePlayer({ spirits: [queen(), spirit(2, { Beast: 1 }, { faceDown: true }), { ...spirit(3, { 'Hero Ivern': 1 }, { faceDown: true }), cost: 1 }] });
		expect(awaken(p, 2)).toEqual([]);
		expect(awaken(p, 3)).toEqual([]);
	});

	it('nothing for her own awakening, also with other Arcane spirits already awake', () => {
		const p = makePlayer({ spirits: [queen(1, true), arcane(2, 'Fire Region')] });
		expect(awaken(p, 1)).toEqual([]);
	});

	it('nothing while she is face-down or not on the board', () => {
		expect(awaken(makePlayer({ spirits: [queen(1, true), arcane(2, 'Sun', true)] }), 2)).toEqual([]);
		expect(awaken(makePlayer({ spirits: [arcane(2, 'Sun', true)] }), 2)).toEqual([]);
	});

	it('cards still open at Cleanup give 1 VP each', () => {
		const p = makePlayer({ spirits: [queen(), arcane(2, 'Fire Region', true), arcane(3, 'Moon', true)] });
		awaken(p, 2);
		awaken(p, 3);
		const state = makeState(p);
		enterCleanup(state);
		expect(p.pendingDecisions.filter((d) => d.kind === FAIRY_QUEEN_KIND)).toEqual([]);
		expect(p.victoryPoints).toBe(2);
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

/** Red (Apothecary Fairy awake), Blue and Orange have locked `destination`; `setup` shapes them before the reveal ends. */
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

describe('Apothecary Fairy through the game', () => {
	it('no status moves toward Pure any more: Tainted players at her location stay Tainted, and she gives no VP', () => {
		const { before, after } = round((s) => {
			fall(s, 'Blue', 1);
			fall(s, 'Orange', 1);
		});
		expect(after.phase).toBe('location');
		expect([after.players.Blue!.statusLevel, after.players.Orange!.statusLevel]).toEqual([1, 1]);
		expect(after.players.Red!.victoryPoints).toBe(0);
		expect(publicDiff(spectatorProjection(before), spectatorProjection(after)).join('\n')).not.toMatch(/Apothecary Fairy|status/);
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
		const { done, runesBefore } = cultivateWith([put('Apothecary Fairy', 1, false), put('Ash Paladin', 2, true), put('Forest Queen', 4, true), put('Dark Mystic', 5, true)]);
		const p = done.players.Red!;
		expect(p.spirits.map((s) => s.isFaceDown)).toEqual([false, false, false, false]);
		expect(p.extraInitiativeDice ?? 0).toBe(0); // Ash Paladin gives no Initiative Die (since 24 December 2026)
		expect(p.attackDice.filter((d) => d.tier === 'arcane')).toHaveLength(2); // Ash Paladin: 2 Arcane Attack Dice
		expect(p.mats.filter((m) => m.hasRune).length).toBeGreaterThanOrEqual(runesBefore); // no rune spent
		expect(p.queuedFreeAwakens ?? []).toEqual([]);
		// One reward card for each of the three Arcane spirits she awakened.
		const cards = p.pendingDecisions.filter((d) => d.kind === FAIRY_QUEEN_KIND);
		expect(cards.map((d) => d.prompt.replace(/^Apothecary Fairy: you awakened (.*), an Arcane.*$/, '$1'))).toEqual(['Ash Paladin', 'Forest Queen', 'Dark Mystic']);
		let next = ok(done, ACTORS.Red, { type: 'resolveDecision', decisionId: cards[0].id, optionId: 'die' }, now);
		next = ok(next, ACTORS.Red, { type: 'resolveDecision', decisionId: cards[1].id, optionId: 'vp' }, now);
		next = ok(next, ACTORS.Red, { type: 'resolveDecision', decisionId: cards[2].id, optionId: 'vp' }, now);
		const q = next.players.Red!;
		expect(q.attackDice.filter((d) => d.tier === 'arcane')).toHaveLength(3);
		expect(q.victoryPoints - p.victoryPoints).toBe(2);
		expect(q.pendingDecisions.filter((d) => d.kind === FAIRY_QUEEN_KIND)).toEqual([]);
	});

	it('a Spirit World spirit she awakens by Cultivate gives no card', () => {
		const { done } = cultivateWith([put('Apothecary Fairy', 1, false), put('Reef Otter', 2, true)]);
		const p = done.players.Red!;
		expect(p.spirits.map((s) => s.isFaceDown)).toEqual([false, false]);
		expect(p.pendingDecisions.filter((d) => d.kind === FAIRY_QUEEN_KIND)).toEqual([]);
	});

	it('three awake Fairy spirits, then the Awakening phase: she awakens with no runes and without a Rest', () => {
		const { after } = round(() => {}, 'Arcane Abyss', now);
		const red = after.players.Red!;
		red.spirits = [put('Apothecary Fairy', 1, true), put('Forest Fairy', 2, false), put('Fire Fairy', 3, false), put('Water Fairy', 4, false), put('Dark Mystic', 5, true)] as never;
		red.mats.forEach((m) => (m.hasRune = false));
		expect(awakenedFairyCount(red)).toBe(3);
		let state: PublicGameState = after;
		for (let i = 0; i < 6 && state.phase !== 'awakening'; i += 1) state = ok(state, ACTORS.Red, { type: 'forceAdvancePhase' }, now);
		expect(state.phase).toBe('awakening');
		state = ok(state, ACTORS.Red, { type: 'awakenSpirit', slotIndex: 1 }, now);
		const p = state.players.Red!;
		expect(p.spirits.find((x) => x.name === 'Apothecary Fairy')!.isFaceDown).toBe(false);
		expect(p.pendingDecisions.filter((d) => d.kind === FAIRY_QUEEN_KIND)).toEqual([]); // her own awakening
		expect(p.spirits).toHaveLength(5);
	});

	it('with one Fairy spirit still face-down she does not awaken', () => {
		const { after } = round(() => {}, 'Arcane Abyss', now);
		const red = after.players.Red!;
		red.spirits = [put('Apothecary Fairy', 1, true), put('Forest Fairy', 2, false), put('Fire Fairy', 3, false), put('Water Fairy', 4, true)] as never;
		red.mats.forEach((m) => (m.hasRune = false));
		let state: PublicGameState = after;
		for (let i = 0; i < 6 && state.phase !== 'awakening'; i += 1) state = ok(state, ACTORS.Red, { type: 'forceAdvancePhase' }, now);
		const result = applyGameCommand(state, ACTORS.Red, { type: 'awakenSpirit', slotIndex: 1 }, now);
		expect(result.ok).toBe(false);
	});

	it('a face-down The Corruptor awakens too: the owner becomes Fallen', () => {
		const { done } = cultivateWith([put('Apothecary Fairy', 1, false), put('The Corruptor', 2, true)]);
		const p = done.players.Red!;
		expect(p.spirits.find((s) => s.name === 'The Corruptor')!.isFaceDown).toBe(false);
		expect([p.statusLevel, p.statusToken]).toEqual([3, 'Fallen']);
	});
});
