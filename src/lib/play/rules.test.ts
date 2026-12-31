/**
 * The rule numbers of rules.ts, and rules of November 2026 that are now the one ruleset: Feral, a summon that replaces a spirit on a full board, the capstone awaken numbers from the
 * data text, PvP paid per corrupted Good player, Fallen debt below 0 VP, Mystic (3) doubling the Cultivate runes,
 * Ram, and PvP at the Arcane Abyss. How each came about:
 * docs/rules-history-2026-11.md.
 *
 *   npx vitest run src/lib/play/rules.test.ts
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	DIFFICULTY_3_RESTORE,
	INITIATIVE_DIE_SIDES,
	INITIATIVE_HITS,
	VP_TO_WIN,
	difficulty3Restore,
	initiativeHits,
	pvpAllowedAt,
	restBarrier
} from './rules';
import { applyGameCommand, createLobbyState } from './runtime';
import { fightMonster, pvpEngageFor, pvpVpForAttack, pvpVpPerCorrupted, resetCombatFlags, takeDamage } from './combat';
import { setCorruptionDiscardObligation, settleUnpayableCorruptionDebt } from './types';
import { canApply } from './legality';
import { computeAffordances } from './viewV2';
import { botActorFor } from './server/botPolicy';
import { ARCANE_ABYSS_BAG } from './bags';
import { applyCultivate, applyTrigger } from './effects/apply';
import { checkAwakenCondition, payAwakenCondition } from './effects/awaken';
import { buildEffectContext } from './effects/context';
import { DECISION_RESOLVERS } from './effects/decisions';
import { makePlayer, makeState, spirit } from './effects/classes/testHelpers';
import { agentLegalCommands } from './agents/actionSurface';
import { loadFrozenCatalog, loadLocalDesignCatalog } from './agents/catalog';
import { labelFor, publicLabelFor } from './agents/labels';
import { buildRulesBrief } from './agents/rulesBrief';
import { renderSeatView, seatProjection } from './agents/view';
import { createAgentLobby, pickGuardians, seatsFor } from './agents/setup';
import type { PlayCatalog, PublicGameState } from './types';

const frozen: PlayCatalog = loadFrozenCatalog();

/** The printed text of class `name` at `count` in the game data. */
const CLASSES = JSON.parse(readFileSync('data/classes.json', 'utf8')) as {
	name: string;
	effect_schema: { count: number | string; effects: { description: string }[] }[];
}[];
const classText = (name: string, count: number | string) =>
	CLASSES.find((c) => c.name === name)!.effect_schema.find((t) => t.count === count)!.effects[0].description;

describe('rules.ts', () => {
	it('Rest restores 4 / 3 / 3 / 2 by status; a status outside the ladder counts as its end', () => {
		expect([-1, 0, 1, 2, 3, 4].map(restBarrier)).toEqual([4, 4, 3, 3, 2, 2]);
	});

	it('the initiative die has 12 sides and hits on 8 / 6 / 4 / 2 of them by status', () => {
		expect(INITIATIVE_DIE_SIDES).toBe(12);
		expect(INITIATIVE_HITS).toEqual([8, 6, 4, 2]);
		expect([-1, 0, 1, 2, 3, 4].map(initiativeHits)).toEqual([8, 8, 6, 4, 2, 2]);
	});

	it('no card restores Barrier after a fight (Difficulty 3 did, 5, until 20 December 2026)', () => {
		expect(DIFFICULTY_3_RESTORE).toBe(0);
		expect([undefined, 1, 2, 3].map(difficulty3Restore)).toEqual([0, 0, 0, 0]);
	});

	it('an Evil player may attack at every location, the Arcane Abyss too; a game is won at 30', () => {
		expect(['Forest Region', 'Fire Region', 'Arcane Abyss'].map(pvpAllowedAt)).toEqual([true, true, true]);
		expect([null, undefined, ''].map(pvpAllowedAt)).toEqual([false, false, false]);
		expect(VP_TO_WIN).toBe(30);
	});
});

// ── A summon on a full board replaces a spirit ───────────────────────────────

function fullBoardWithAbyssDraw(catalog: PlayCatalog): PublicGameState {
	const seats = seatsFor(2);
	const guardians = pickGuardians(catalog, 5, 2);
	const state = createAgentLobby(catalog, 5, seats.map((seat, i) => ({ seat, guardian: guardians[i] })));
	const red = state.players.Red!;
	const arcane = catalog.spirits.filter((s) => s.cost >= 7 && s.cost <= 9);
	red.spirits = Array.from({ length: 7 }, (_, i) => {
		const s = arcane[i % arcane.length];
		return { slotIndex: i + 1, id: s.id, name: s.name, cost: s.cost, classes: s.classes, origins: s.origins, isFaceDown: i % 2 === 0 };
	});
	red.spiritAugmentAttachments = [];
	const drawn = arcane.slice(10, 13);
	red.pendingDraw = { sourceBag: ARCANE_ABYSS_BAG, drawCount: 3, summonLimit: 1, summonedCount: 0 };
	red.handDraws = drawn.map((s, i) => ({ guid: `draw-${i}`, id: s.id, name: s.name, cost: s.cost }));
	state.phase = 'location';
	return state;
}

const abyssBagCount = (state: PublicGameState, id: string) =>
	(state.bags.abyssFallen?.contents ?? []).filter((e) => e.id === id).length;

describe('a summon on a full board replaces a spirit of the player\'s choice', () => {
	const replace = { type: 'spawnHandSpirit', guid: 'draw-0', replaceSlotIndex: 3 } as const;

	it('the summon replaces the chosen spirit, which goes back to its bag', () => {
		const state = fullBoardWithAbyssDraw(frozen);
		const red = state.players.Red!;
		const old = red.spirits.find((s) => s.slotIndex === 3)!;
		const drawnId = red.handDraws[0].id!;
		const bagBefore = abyssBagCount(state, old.id);
		const actor = botActorFor(state, 'Red');
		expect(canApply(state, actor, replace, frozen)).toBe(true);
		const result = applyGameCommand(state, actor, replace, frozen);
		expect(result.ok).toBe(true);
		const after = result.ok ? result.state.players.Red! : red;
		expect(after.spirits).toHaveLength(7);
		expect(after.spirits.find((s) => s.slotIndex === 3)).toMatchObject({ id: drawnId, isFaceDown: true });
		expect(result.ok && abyssBagCount(result.state, old.id)).toBe(bagBefore + 1);
		expect(after.pendingDraw).toBeNull(); // the one Abyss pick is used
		expect(after.pendingCorruptionDiscard ?? null).toBeNull();
		expect(after.lastAction?.label).toContain(`replacing ${old.name}`);
	});

	it('Hero Nyra: answering her Rest card with 3 spirits discards them through the normal discard and gives 1 Exalted die (Michael, 2026-12-21)', () => {
		const state = fullBoardWithAbyssDraw(frozen);
		const red = state.players.Red!;
		const nyra = frozen.spirits.find((s) => s.name === 'Hero Nyra')!;
		red.spirits[0] = { slotIndex: 1, id: nyra.id, name: nyra.name, cost: nyra.cost, classes: nyra.classes, origins: nyra.origins, isFaceDown: false };
		red.statusLevel = 0;
		red.attackDice = [];
		red.pendingDraw = null;
		red.handDraws = [];
		red.spiritAugmentAttachments = [{ runeId: 'aug-1', spiritId: red.spirits[2].id, spiritSlotIndex: 3, className: 'Beast', classId: 'c-beast' } as never];
		const gone = [red.spirits[2], red.spirits[3], red.spirits[4]];
		const bagBefore = gone.map((s) => abyssBagCount(state, s.id));
		red.pendingDecisions = [{ id: 'dec-nyra', source: 'class', kind: 'nyraRest', prompt: 'Hero Nyra', options: [{ id: 'spirits:3,4,5', label: 'three' }, { id: 'no', label: 'No' }] } as never];
		const result = applyGameCommand(state, botActorFor(state, 'Red'), { type: 'resolveDecision', decisionId: 'dec-nyra', optionId: 'spirits:3,4,5' }, frozen);
		if (!result.ok) throw new Error(result.error.message);
		const after = result.state.players.Red!;
		expect(after.spirits.map((s) => s.slotIndex).sort()).toEqual([1, 2, 6, 7]);
		expect(after.spiritAugmentAttachments).toEqual([]); // the augment left with its spirit
		expect(after.attackDice.map((d) => d.tier)).toEqual(['exalted']);
		expect(after.queuedSpiritDiscards ?? []).toEqual([]);
		expect(after.pendingDecisions).toEqual([]);
		// Each discarded card is back in its bag (two of the three may be copies of one spirit).
		const perId = new Map<string, number>();
		for (const s of gone) perId.set(s.id, (perId.get(s.id) ?? 0) + 1);
		gone.forEach((s, i) => expect(abyssBagCount(result.state, s.id)).toBe(bagBefore[i] + perId.get(s.id)!));
	});

	it('Moon Cultist awakens by discarding another Moon spirit, which leaves through the normal discard (Michael, 2026-12-23)', () => {
		const now = loadLocalDesignCatalog('data'); // today's game data
		const setup = () => {
			const state = fullBoardWithAbyssDraw(now);
			const red = state.players.Red!;
			// By id: Moon Cultist, Dark Mystic, Night Witch.
			const card = (id: string) => now.spirits.find((s) => s.id === id)!;
			const put = (slot: number, id: string, isFaceDown: boolean) => {
				const c = card(id);
				red.spirits[slot - 1] = { slotIndex: slot, id: c.id, name: c.name, cost: c.cost, classes: c.classes, origins: c.origins, isFaceDown };
			};
			put(1, '2f15b8f6-9ef0-4d6b-a495-a44730fcb5a2', true);
			put(3, 'e75cb10c-fee4-488b-a213-e663c0fecae7', false);
			put(4, 'f5b691f1-f0e7-411c-adda-8c724d7c1a36', true);
			red.statusLevel = 0; // any status: a Pure player may awaken it
			red.pendingDraw = null;
			red.handDraws = [];
			red.spiritAugmentAttachments = [{ runeId: 'aug-1', spiritId: red.spirits[3].id, spiritSlotIndex: 4, className: 'Beast', classId: 'c-beast' } as never];
			state.phase = 'awakening';
			return state;
		};
		const state = setup();
		const witch = state.players.Red!.spirits[3];
		const loom = state.players.Red!.spirits[2];
		expect([witch.origins, loom.origins]).toEqual([{ Moon: 1 }, { Moon: 1 }]);
		const bagBefore = abyssBagCount(state, witch.id);
		const result = applyGameCommand(state, botActorFor(state, 'Red'), { type: 'awakenSpirit', slotIndex: 1, discardRefs: [{ kind: 'spirit', slotIndex: 4 }] }, now);
		if (!result.ok) throw new Error(result.error.message);
		const after = result.state.players.Red!;
		expect(after.spirits.find((s) => s.slotIndex === 1)).toMatchObject({ id: '2f15b8f6-9ef0-4d6b-a495-a44730fcb5a2', isFaceDown: false });
		expect(after.spirits.some((s) => s.slotIndex === 4)).toBe(false); // the chosen Night Witch is gone
		expect(after.spirits.find((s) => s.slotIndex === 3)?.id).toBe(loom.id); // the other Moon spirit stays
		expect(after.spiritAugmentAttachments).toEqual([]); // its augment left with it
		expect(after.queuedSpiritDiscards ?? []).toEqual([]);
		expect(abyssBagCount(result.state, witch.id)).toBe(bagBefore + 1); // back in the Arcane Abyss bag
		// Without another Moon spirit the awakening is not possible.
		const alone = setup();
		alone.players.Red!.spirits = alone.players.Red!.spirits.filter((s) => s.slotIndex === 1 || !(s.origins?.Moon ?? 0));
		expect(alone.players.Red!.spirits.length).toBeGreaterThan(1); // other spirits, none of them Moon
		expect(applyGameCommand(alone, botActorFor(alone, 'Red'), { type: 'awakenSpirit', slotIndex: 1 }, now).ok).toBe(false);
	});

	it('not allowed while a slot is open, nor for an empty slot', () => {
		const state = fullBoardWithAbyssDraw(frozen);
		const red = state.players.Red!;
		red.spirits = red.spirits.filter((s) => s.slotIndex !== 7);
		const actor = botActorFor(state, 'Red');
		expect(canApply(state, actor, replace, frozen)).toBe(false);
		expect(applyGameCommand(state, actor, replace, frozen).ok).toBe(false);
		// With a free slot the normal summon is offered and no replace variant is.
		const offered = agentLegalCommands(state, 'Red', frozen).commands.filter((c) => c.type === 'spawnHandSpirit');
		expect(offered.length).toBeGreaterThan(0);
		expect(offered.every((c) => c.type === 'spawnHandSpirit' && c.replaceSlotIndex === undefined)).toBe(true);
	});

	it('the agent is offered "Summon X, replacing Y" for each drawn spirit × each board spirit', () => {
		const state = fullBoardWithAbyssDraw(frozen);
		const offered = agentLegalCommands(state, 'Red', frozen).commands.filter(
			(c) => c.type === 'spawnHandSpirit'
		);
		expect(offered).toHaveLength(3 * 7);
		const view = seatProjection(state, 'Red');
		const old = state.players.Red!.spirits.find((s) => s.slotIndex === 3)!;
		const label = labelFor(replace, view, 'Red', frozen);
		expect(label).toMatch(/^Summon .+, replacing /);
		expect(label).toContain(`replacing ${old.name} (slot 3`);
		expect(label).toContain('discarded back to its bag');
		expect(publicLabelFor(replace, 'Red', view)).toBe(`Red summoned a spirit, replacing ${old.name}.`);
		expect(renderSeatView(view, 'Red', frozen)).toContain('all 7 slots are full: a summon may replace');
	});
});

describe('rules text for agents', () => {
	it('the brief names the full-board summon', () => {
		expect(buildRulesBrief(frozen)).toContain('- Full board: when all 7 of your slots hold spirits, a summon may replace');
	});

});

// ── Capstone awaken numbers come from the data text ──────────────────────────

describe('"Have N <Origin> Spirits, or discard M Arcane Abyss Spirits."', () => {
	const CALDERA = '504c77b5-8f46-427d-a339-1ef11160b0d7';
	const catalogWith = (text: string): PlayCatalog => ({
		...frozen,
		spirits: frozen.spirits.map((s) =>
			s.id === CALDERA ? { ...s, origins: { 'Fire Region': 1 }, awaken: { kind: 'text', text } } : s
		)
	});
	const board = (fire: number, otherArcane: number) => {
		const spirits = [spirit(1, { 'Fire Queen': 1 }, { faceDown: true })];
		spirits[0] = { ...spirits[0], id: CALDERA, cost: 9, origins: { 'Fire Region': 1 } };
		for (let i = 0; i < fire - 1; i++)
			spirits.push({ ...spirit(spirits.length + 1, {}), cost: 3, origins: { 'Fire Region': 1 } });
		for (let i = 0; i < otherArcane; i++)
			spirits.push({ ...spirit(spirits.length + 1, {}), cost: 7, origins: { 'Water Region': 1 } });
		return makePlayer({ spirits });
	};
	const check = (text: string, fire: number, otherArcane: number) => {
		const player = board(fire, otherArcane);
		const ctx = buildEffectContext({
			state: makeState(player),
			seat: 'Red',
			player,
			trigger: 'awakening',
			log: [],
			traitCount: 0,
			colocated: [],
			catalog: catalogWith(text)
		});
		return { ok: checkAwakenCondition(ctx, { spirit: player.spirits[0] }).ok, ctx, player };
	};

	it('the November 2026 text keeps 7 / 3', () => {
		const text = 'Have 7 Fire Spirits, or discard 3 Arcane Abyss Spirits.';
		expect(check(text, 6, 0).ok).toBe(false);
		expect(check(text, 7, 0).ok).toBe(true);
		expect(check(text, 1, 2).ok).toBe(false);
		expect(check(text, 1, 3).ok).toBe(true);
	});

	it('a data edit to 5 / 2 is the rule', () => {
		const text = 'Have 5 Fire Spirits, or discard 2 Arcane Abyss Spirits.';
		expect(check(text, 4, 0).ok).toBe(false);
		expect(check(text, 5, 0).ok).toBe(true);
		expect(check(text, 1, 1).ok).toBe(false);
		const viaDiscard = check(text, 1, 2);
		expect(viaDiscard.ok).toBe(true);
		expect(payAwakenCondition(viaDiscard.ctx, { spirit: viaDiscard.player.spirits[0] }).ok).toBe(true);
		expect(viaDiscard.player.spirits).toHaveLength(1); // the 2 Arcane spirits were discarded
	});
});

// ── PvP ──────────────────────────────────────────────────────────────────────

const HOST_C = { memberId: 'm-host', displayName: 'Host', role: 'host', seatColor: null } as const;
const ACTORS_C = {
	Red: { ...HOST_C, seatColor: 'Red' },
	Blue: { memberId: 'm-b', displayName: 'B', role: 'player', seatColor: 'Blue' },
	Orange: { memberId: 'm-o', displayName: 'O', role: 'player', seatColor: 'Orange' }
} as const;
const PVP_CATALOG: PlayCatalog = {
	guardians: [
		{ id: 'g-a', name: 'Myrtle', originId: 'o1' },
		{ id: 'g-b', name: 'Nyra', originId: 'o2' },
		{ id: 'g-c', name: 'Orro', originId: 'o3' }
	],
	mats: [],
	classes: [],
	dice: [{ id: 'basic_attack', name: 'Basic Attack', diceType: 'attack' }],
	spirits: Array.from({ length: 6 }, (_, i) => ({ id: `s-${i}`, name: `Spirit ${i}`, cost: 2, classes: {}, origins: {} }))
};
const arcaneDice = (n: number) => Array.from({ length: n }, (_, i) => ({ instanceId: `d${i}`, tier: 'arcane' as const }));

/** Red (Fallen) attacks Blue and Orange (Good) in Fire Region; `setup` shapes the sides. */
function pvpExchange(
	setup: (s: PublicGameState) => void,
	destination = 'Fire Region',
	attack = true
): PublicGameState {
	const ok = (state: PublicGameState, actor: object, command: object) => {
		const r = applyGameCommand(state, actor as never, command as never, PVP_CATALOG);
		if (!r.ok) throw new Error(`${(command as { type: string }).type}: ${r.error.message}`);
		return r.state;
	};
	let state = createLobbyState({ roomCode: 'PVPC', guardianNames: ['Myrtle', 'Nyra', 'Orro'] });
	state = ok(state, { ...HOST_C, seatColor: null }, { type: 'claimSeat', seatColor: 'Red' });
	state = ok(state, { ...ACTORS_C.Blue, seatColor: null }, { type: 'claimSeat', seatColor: 'Blue' });
	state = ok(state, { ...ACTORS_C.Orange, seatColor: null }, { type: 'claimSeat', seatColor: 'Orange' });
	state = ok(state, ACTORS_C.Red, { type: 'selectGuardian', guardianName: 'Myrtle' });
	state = ok(state, ACTORS_C.Blue, { type: 'selectGuardian', guardianName: 'Nyra' });
	state = ok(state, ACTORS_C.Orange, { type: 'selectGuardian', guardianName: 'Orro' });
	state = ok(state, ACTORS_C.Red, { type: 'startGame', seed: 99 });
	for (const seat of ['Red', 'Blue', 'Orange'] as const)
		state = ok(state, ACTORS_C[seat], { type: 'lockNavigation', destination });
	for (const seat of state.activeSeats) {
		const p = state.players[seat]!;
		p.spirits = [];
		p.attackDice = [];
		p.maxBarrier = 14;
		p.barrier = 14;
		p.brokenBarrier = 0;
	}
	const red = state.players.Red!;
	red.statusLevel = 3;
	red.statusToken = 'Fallen';
	setup(state);
	state = ok(state, ACTORS_C.Red, { type: 'forceAdvancePhase' });
	return attack ? ok(state, ACTORS_C.Red, { type: 'initiatePvp' }) : state;
}
const vps = (s: PublicGameState) => (['Red', 'Blue', 'Orange'] as const).map((k) => s.players[k]!.victoryPoints);
const oneCorrupted = (s: PublicGameState) => {
	s.players.Red!.attackDice = arcaneDice(3); // 3-9 damage: corrupts Blue (2), never Orange (14)
	s.players.Blue!.maxBarrier = 2;
	s.players.Blue!.barrier = 2;
};
const attackerCorrupted = (s: PublicGameState) => {
	const red = s.players.Red!;
	red.maxBarrier = 1;
	red.barrier = 1;
	red.corruptionCount = 3;
	s.players.Blue!.attackDice = arcaneDice(1);
	s.players.Orange!.attackDice = arcaneDice(1);
	s.players.Red!.victoryPoints = 5;
};

describe('PvP pays the Evil attacker VP for the attack (2 if Corrupt, 3 if Fallen) and 1 VP stolen from each Good player corrupted', () => {
	it('formula for 0 / 1 / 2 corrupted: 2 / 3 / 4 for a Corrupt attacker, 3 / 4 / 5 for a Fallen one', () => {
		expect(pvpVpPerCorrupted(PVP_CATALOG)).toBe(1);
		expect([0, 1, 2].map((c) => pvpVpForAttack(c))).toEqual([2, 3, 4]);
		// (2026-12-23, evening: a Fallen attacker gets 3 VP for the attack, a Corrupt attacker 2; every attacker steals 1 VP from each player corrupted)
		expect([2, 3].map((status) => pvpEngageFor(status))).toEqual([2, 3]);
		expect([2, 3].map((status) => pvpVpForAttack(1, status) - pvpVpForAttack(0, status))).toEqual([1, 1]); // stolen per player corrupted
		expect([0, 1, 2].map((c) => pvpVpForAttack(c, 3))).toEqual([3, 4, 5]);
	});

	it('one Good player corrupted by a Fallen attacker: 3 VP + 1 VP stolen from that player', () => {
		// (2026-12-23, evening: a Fallen attacker gets 3 VP for the attack, a Corrupt attacker 2; every attacker steals 1 VP from each player corrupted)
		expect(vps(pvpExchange(oneCorrupted))).toEqual([4, -1, 0]);
	});

	it('nobody corrupted: 3 VP for the attack of a Fallen attacker', () => {
		expect(vps(pvpExchange(() => {}))).toEqual([3, 0, 0]);
	});

	it('the Evil attacker corrupted: the Good players get nothing', () => {
		// Red was Fallen with no spirits: the 4th corruption owes 4 sacrifices → 4 VP lost, and the
		// attack itself pays a Fallen attacker 3 (5 → 4).
		const s = pvpExchange(attackerCorrupted);
		expect(vps(s)).toEqual([4, 0, 0]);
		expect(s.combats.find((c) => c.kind === 'pvp')!.log.join('\n')).not.toContain('PvP bounty');
	});

	it('a corrupted Fallen attacker at 0 VP ends below 0', () => {
		const at0 = (s: PublicGameState) => {
			attackerCorrupted(s);
			s.players.Red!.victoryPoints = 0;
		};
		expect(vps(pvpExchange(at0))).toEqual([-1, 0, 0]);
	});

	it('World Ender: 2 more VP for each player corrupted, gained and not stolen, and nothing when nobody is corrupted (Michael, 2026-12-24)', () => {
		const ender = (s: PublicGameState) => {
			s.players.Red!.spirits = [spirit(1, { 'World Ender': 1 })];
		};
		const corrupting = pvpExchange((s) => {
			oneCorrupted(s);
			ender(s);
		});
		// 3 for the attack (Red is Fallen), 1 stolen, 2 more through World Ender; Blue loses only the 1 stolen.
		// (Until 2026-12-24 the 2 were stolen too: Blue lost 3.)
		// (2026-12-23, evening: a Fallen attacker gets 3 VP for the attack, a Corrupt attacker 2; every attacker steals 1 VP from each player corrupted)
		expect(vps(corrupting)).toEqual([6, -1, 0]);
		expect(corrupting.combats.find((c) => c.kind === 'pvp')!.log).toContain('World Ender (Red): Blue was corrupted — 2 more VP.');
		expect(vps(pvpExchange(ender))).toEqual([3, 0, 0]);
		// A face-down World Ender does nothing.
		expect(
			vps(
				pvpExchange((s) => {
					oneCorrupted(s);
					s.players.Red!.spirits = [spirit(1, { 'World Ender': 1 }, { faceDown: true })];
				})
			)
		).toEqual([4, -1, 0]);
	});
	it('the brief and the labels say so', () => {
		const brief = buildRulesBrief(frozen);
		// (2026-12-23, evening: a Fallen attacker gets 3 VP for the attack, a Corrupt attacker 2; every attacker steals 1 VP from each player corrupted)
		expect(brief).toContain('An Evil attacker gets VP for the attack itself: 2 VP if the attacker is Corrupt, 3 VP if the attacker is Fallen (the attacker\'s status when the attack begins). The attacker also steals 1 VP from each opposing player corrupted in it (that player loses it, also below 0 VP; with several Evil attackers each one steals 1).');
		expect(brief).not.toContain('Each Good player in it gets');
		expect(brief).toContain('each missing spirit costs 1 VP, even below 0 (VP can go negative).');
		const me = makePlayer({ statusLevel: 3, statusToken: 'Fallen', spirits: [spirit(1, { 'World Ender': 1 })] });
		const view = makeState(me) as unknown as Parameters<typeof labelFor>[1];
		expect(labelFor({ type: 'initiatePvp' }, view, 'Red', frozen)).toBe(
			'Attack the Good players at your location (PvP group attack: you get 3 VP for the attack and steal 1 VP from each player corrupted; your World Ender gives 2 more VP for each player corrupted)'
		);
		expect(labelFor({ type: 'passEncounter' }, view, 'Red', frozen)).toBe('Do not attack this round (pass the encounter)');
	});
});

describe('while Fallen, an owed sacrifice that cannot be paid in spirits costs 1 VP, even below 0', () => {
	const fallen = (vp: number, corruptionCount: number) =>
		makePlayer({ statusLevel: 3, statusToken: 'Fallen', victoryPoints: vp, corruptionCount, spirits: [] });
	it('setCorruptionDiscardObligation goes below 0', () => {
		const p = fallen(1, 3);
		// Fallen: 4 owed (the token), whatever the number of corruptions before.
		expect(setCorruptionDiscardObligation(p, undefined, { statusBefore: 3, vpBelowZero: true })).toBe(4);
		expect(p.victoryPoints).toBe(-3);
	});
	it('settleUnpayableCorruptionDebt: below 0 only while Fallen', () => {
		const withDebt = (statusLevel: number) => {
			const p = fallen(1, 3);
			p.statusLevel = statusLevel;
			p.pendingCorruptionDiscard = { count: 3 };
			return p;
		};
		const b = withDebt(3);
		settleUnpayableCorruptionDebt(b, { vpBelowZero: true });
		expect(b.victoryPoints).toBe(-2);
		const c = withDebt(2);
		settleUnpayableCorruptionDebt(c, { vpBelowZero: true });
		expect(c.victoryPoints).toBe(0);
	});
	it('a monster hit that corrupts a Fallen seat at 0 VP with no spirits', () => {
		const p = fallen(0, 1);
		p.barrier = 2;
		takeDamage(p, 5, { state: makeState(p), seat: 'Red' }, []);
		expect(p.victoryPoints).toBe(-4); // a Fallen player owes 4 (its token), whatever the count
	});
});

describe('Mystic (3): "When you Cultivate, you may gain twice as many runes."', () => {
	const fire3 = (mystic: number, faceDown = false) => [
		spirit(1, { Mystic: mystic }, { origins: { 'Fire Region': 1 }, faceDown }),
		spirit(2, {}, { origins: { 'Fire Region': 1 } }),
		spirit(3, {}, { origins: { 'Fire Region': 1 } })
	];
	const runesAfterCultivate = (spirits: ReturnType<typeof spirit>[]) => {
		const player = makePlayer({ spirits });
		applyCultivate(makeState(player), 'Red', []);
		return player.mats.filter((m) => m.hasRune).length;
	};

	it('3 awakened Mystic: 2 runes per origin reward', () => {
		expect(runesAfterCultivate(fire3(3))).toBe(2);
	});

	it('2 Mystic or a face-down Mystic: 1 rune', () => {
		expect(runesAfterCultivate(fire3(2))).toBe(1);
		expect(runesAfterCultivate(fire3(3, true))).toBe(1);
	});

	it('does not stack with another doubling of the turn', () => {
		const player = makePlayer({ spirits: fire3(3), doubleRunes: true });
		applyCultivate(makeState(player), 'Red', []);
		expect(player.mats.filter((m) => m.hasRune).length).toBe(2);
	});

	it('no Max Barrier after a corruption', () => {
		const player = makePlayer({ barrier: 2, maxBarrier: 4, statusLevel: 0, spirits: [spirit(1, { Mystic: 3 })] });
		takeDamage(player, 9, { state: makeState(player), seat: 'Red' }, []);
		expect(player.maxBarrier).toBe(4);
	});

	it('the class text in the game data', () => {
		expect(classText('Mystic', 3)).toContain('When you [Cultivate], you may gain twice as many [Runes].');
	});
});

describe('Mountain Goat: "Passive: In [Combat], deal 1 more damage for each Spirit Augment on your spirits."', () => {
	const ram = (augments: number, faceDown = false) =>
		makePlayer({
			spirits: [spirit(1, { 'Mountain Goat': 1 }, { faceDown }), spirit(2, { Fighter: 1 }), spirit(3, { Fighter: 1 }, { faceDown: true })],
			spiritAugmentAttachments: Array.from({ length: augments }, (_, i) => ({
				spiritSlotIndex: 2 + (i % 2),
				className: 'Fighter'
			})) as never
		});
	const bonus = (player: ReturnType<typeof makePlayer>, opponent?: 'Blue') => {
		resetCombatFlags(player);
		const evil = makePlayer({ playerColor: 'Blue', statusLevel: 3, statusToken: 'Fallen' });
		applyTrigger(makeState(player, { Blue: evil }), 'Red', 'inCombat', [], { opponent });
		return player.combatDamageBonus;
	};

	it('+1 damage per placed augment, against a monster and against a player', () => {
		expect(bonus(ram(0))).toBe(0);
		expect(bonus(ram(1))).toBe(1);
		expect(bonus(ram(3))).toBe(3); // an augment on a face-down spirit counts too
		expect(bonus(ram(2), 'Blue')).toBe(2);
	});

	it('a face-down Ram gives nothing; augments not yet placed do not count', () => {
		expect(bonus(ram(2, true))).toBe(0);
		const player = ram(1);
		player.unplacedAugments = [{ runeId: 'x', name: 'Spirit Augment' }] as never;
		expect(bonus(player)).toBe(1);
	});

	it('no augment card at the Mountain Region', () => {
		const player = ram(2);
		player.navigationDestination = 'Mountain Region' as never;
		applyTrigger(makeState(player), 'Red', 'onNavigate', []);
		expect(player.pendingDecisions.filter((d) => d.kind === 'ramAugment')).toHaveLength(0);
	});

	it('in a real monster fight the damage dealt is the dice plus 1 per placed augment', () => {
		const player = makePlayer({
			barrier: 10,
			maxBarrier: 10,
			attackDice: [],
			spirits: [spirit(1, { 'Mountain Goat': 1 }), spirit(2, {})],
			spiritAugmentAttachments: [
				{ runeId: 'a', spiritId: 's2', spiritSlotIndex: 2, className: 'Fighter' },
				{ runeId: 'b', spiritId: 's1', spiritSlotIndex: 1, className: 'Hero Mintyheart' }
			],
			monsterHand: [
				{ id: 'm', name: 'Test Monster', hp: 9, maxHp: 9, damage: 1, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 }
			] as never
		});
		expect(fightMonster(makeState(player), 'Red')!.playerDamage).toBe(2); // no dice: 0 + 2 augments
	});
});

describe('an Evil player may attack Good players at the Arcane Abyss', () => {
	it('the Encounter step opens at the Abyss with both Good players as targets', () => {
		const state = pvpExchange(oneCorrupted, 'Arcane Abyss', false);
		expect(state.phase).toBe('encounter');
		expect(computeAffordances(state, 'Red', PVP_CATALOG).encounter).toEqual({
			eligibleTargets: ['Blue', 'Orange'],
			votesPending: ['Red']
		});
		expect(computeAffordances(state, 'Blue', PVP_CATALOG).encounter).toBeUndefined();
	});

	it('the attack resolves as a player fight, then the Abyss Location step follows', () => {
		const state = pvpExchange(oneCorrupted, 'Arcane Abyss');
		expect(state.combats.filter((c) => c.kind === 'pvp')).toHaveLength(1);
		// (2026-12-23, evening: a Fallen attacker gets 3 VP for the attack, a Corrupt attacker 2; every attacker steals 1 VP from each player corrupted)
		expect(vps(state)).toEqual([4, -1, 0]); // the same payout as in a region
		expect(state.players.Blue!.statusLevel).toBe(1); // corrupted once
		expect(state.phase).toBe('location');
	});

	it('passing instead of attacking gives no fight', () => {
		const before = pvpExchange(oneCorrupted, 'Arcane Abyss', false);
		const r = applyGameCommand(before, ACTORS_C.Red as never, { type: 'passEncounter' } as never, PVP_CATALOG);
		expect(r.ok).toBe(true);
		if (r.ok) {
			expect(r.state.combats.filter((c) => c.kind === 'pvp')).toHaveLength(0);
			expect(r.state.phase).toBe('location');
		}
	});

	it('regions are unchanged', () => {
		// (2026-12-23, evening: a Fallen attacker gets 3 VP for the attack, a Corrupt attacker 2; every attacker steals 1 VP from each player corrupted)
		expect(vps(pvpExchange(oneCorrupted))).toEqual([4, -1, 0]);
	});
});
