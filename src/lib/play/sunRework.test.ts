/**
 * The Sun class rework (Mage, Chorus, Shieldbearer, Nomad, Gardener, Cleric), Bastion against
 * monsters, the Victory Points of a player attack, the sacrifices of a corrupted Evil attacker, and
 * Mystic's attack at the same time against monsters only. (They were rule switches until 2026-11-27;
 * see docs/rules-history-2026-11.md.)
 *
 *   npx vitest run src/lib/play/sunRework.test.ts
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyGameCommand, createLobbyState } from './runtime';
import { fightMonster, pvpEngageFor, pvpVpForAttack, pvpVpPerCorrupted, takeDamage } from './combat';
import { applyTrigger } from './effects/apply';
import { buildEffectContext } from './effects/context';
import { DECISION_RESOLVERS } from './effects/decisions';
import { makePlayer, makeState, spirit } from './effects/classes/testHelpers';
import { loadFrozenCatalog } from './agents/catalog';
import { labelFor } from './agents/labels';
import { buildRulesBrief } from './agents/rulesBrief';
import { SPIRIT_WORLD_REPEAT } from './locationInteractions';
import type { MonsterState, PlayCatalog, PrivatePlayerState, PublicGameState } from './types';

const frozen: PlayCatalog = loadFrozenCatalog();

/** Fire `trigger` for Red; returns the player and the log. */
function fire(player: PrivatePlayerState, trigger: Parameters<typeof applyTrigger>[2], command?: unknown) {
	const state = makeState(player);
	const log: string[] = [];
	applyTrigger(state, 'Red', trigger, log, { catalog: frozen, command });
	return { player, log, state };
}

/** Resolve Red's first pending decision with `optionId` the way `resolveDecision` does. */
function resolveFirst(state: PublicGameState, optionId: string) {
	const player = state.players.Red!;
	const decision = player.pendingDecisions[0];
	const log: string[] = [];
	DECISION_RESOLVERS[decision.kind](
		buildEffectContext({
			state,
			seat: 'Red',
			player,
			trigger: 'awakeningPhase',
			log,
			traitCount: 0,
			catalog: frozen
		}),
		optionId
	);
	player.pendingDecisions = player.pendingDecisions.filter((d) => d.id !== decision.id);
	return log;
}

/** The printed text of `className` (1), from the game data. */
const classText = (className: string, count = 1): string => {
	const classes = JSON.parse(readFileSync('data/classes.json', 'utf8')) as {
		name: string;
		effect_schema: { count: number; effects: { description: string }[] }[];
	}[];
	const row = classes.find((c) => c.name === className)?.effect_schema.find((r) => r.count === count);
	return row?.effects.map((e) => e.description).join(' ') ?? '';
};

// ── the Sun classes ──────────────────────────────────────────────────────────

describe('Star Aligner', () => {
	const mage = () =>
		makePlayer({
			spirits: [spirit(1, { 'Star Aligner': 1 }), spirit(2, { Fighter: 1 })],
			mats: [{ slotIndex: 1, hasRune: true, id: 'r1', name: 'Mountain Rune', type: 'rune' }]
		});

	it("no die on this spirit's own awakening (2026-12-27; 1 before), and no Awakening Phase card", () => {
		const own = fire(mage(), 'awakening', { slotIndex: 1 }).player;
		expect(own.attackDice).toEqual([]);
		const other = fire(mage(), 'awakening', { slotIndex: 2 }).player;
		expect(other.attackDice).toHaveLength(0);
		const phase = fire(mage(), 'awakeningPhase').player;
		expect(phase.pendingDecisions).toHaveLength(0);
		expect(phase.mats[0].hasRune).toBe(true);
	});
});

describe('Sun Chorus', () => {
	const chorus = () => makePlayer({ barrier: 1, maxBarrier: 6, brokenBarrier: 5, spirits: [spirit(1, { 'Sun Chorus': 1 })] });
	it('restore all and gain 2 Barrier tokens', () => {
		const p = fire(chorus(), 'awakening', { slotIndex: 1 }).player;
		expect([p.barrier, p.maxBarrier, p.brokenBarrier]).toEqual([8, 8, 0]);
	});
});

describe('Dawn Knight', () => {
	const hit = (barrier: number) => {
		const player = makePlayer({ barrier, maxBarrier: 10, spirits: [spirit(1, { 'Dawn Knight': 1 })] });
		const state = makeState(player);
		takeDamage(player, 5, { state, seat: 'Red', catalog: frozen }, []);
		return player.barrier;
	};
	it('5 less at full Barrier, nothing below', () => {
		expect(hit(10)).toBe(10);
		expect(hit(8)).toBe(3);
	});
});

describe('Star Traveler', () => {
	const nomad = () => makePlayer({ spirits: [spirit(1, { 'Star Traveler': 1 })] });
	it('no rune in the Awakening Phase (removed 2026-11-28); the extra location use stays (Spirit World only since 2026-12-05)', () => {
		const p = fire(nomad(), 'awakeningPhase').player;
		expect(p.mats).toEqual([]);
		expect(fire(nomad(), 'onNavigate').player.extraActions[SPIRIT_WORLD_REPEAT]).toBe(1);
	});
});

describe('Sunflower Maiden', () => {
	const gardener = (statusLevel = 0) =>
		makePlayer({ barrier: 2, maxBarrier: 6, brokenBarrier: 4, statusLevel, spirits: [spirit(1, { 'Sunflower Maiden': 1 })] });
	it('restore 3 and gain 1 Barrier token; nothing while Evil', () => {
		const p = fire(gardener(), 'awakeningPhase').player;
		expect([p.barrier, p.maxBarrier]).toEqual([6, 7]);
		const evil = fire(gardener(3), 'awakeningPhase').player;
		expect([evil.barrier, evil.maxBarrier]).toEqual([2, 6]);
	});
});

describe('Solar Guardian', () => {
	it('no card on awakening; 1 less damage for every awake Sun spirit (Michael, 14 December 2026)', () => {
		const sun = (slot: number, classes: Record<string, number> = {}) => ({ ...spirit(slot, classes), origins: { Sun: 1 } });
		const cleric = () => makePlayer({ barrier: 10, maxBarrier: 10, spirits: [sun(1, { 'Solar Guardian': 1 }), sun(2), spirit(3, { Fighter: 1 })] });
		expect(fire(cleric(), 'awakening', { slotIndex: 1 }).player.pendingDecisions).toHaveLength(0);
		const player = cleric();
		takeDamage(player, 5, { state: makeState(player), seat: 'Red', catalog: frozen }, []);
		expect(player.barrier).toBe(7); // 5 less 2 Sun spirits
	});
});

// ── Bastion ──────────────────────────────────────────────────────────────────

describe('Bastion against monsters', () => {
	const monster = (initiative?: number): MonsterState =>
		({
			id: 'm', name: 'Test Monster', hp: 50, maxHp: 50, damage: 10, rewardTrack: [], chooseAmount: 0,
			livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1,
			...(initiative === undefined ? {} : { initiative })
		}) as MonsterState;
	const fight = (m: MonsterState, seed = 1) => {
		const player = makePlayer({
			barrier: 10,
			maxBarrier: 10,
			spirits: [spirit(1, { 'Forest Fairy': 1 }), spirit(2, { 'Elk Guardian': 1 })],
			monsterHand: [m]
		});
		const result = fightMonster(makeState(player, {}, seed), 'Red', frozen, 0)!;
		return { lost: result.barrierLost, initiative: player.initiative ?? 0 };
	};
	it('a monster hit is 2 less when the player has at least 1 initiative, and lands in full at 0', () => {
		const seen = new Set<number>();
		for (let seed = 1; seed <= 60; seed += 1) {
			for (const m of [monster(2), monster()]) {
				const { lost, initiative } = fight(m, seed);
				expect(lost).toBe(initiative >= 1 ? 8 : 10);
				seen.add(lost);
			}
		}
		expect([...seen].sort((a, b) => a - b)).toEqual([8, 10]);
	});
	it('PvP: with 0 initiative the hit is not reduced', () => {
		const player = makePlayer({ barrier: 10, maxBarrier: 10, initiative: 0, spirits: [spirit(1, { 'Elk Guardian': 1 })] });
		const state = makeState(player, { Blue: makePlayer({ playerColor: 'Blue' }) });
		const r = takeDamage(player, 6, { state, seat: 'Red', catalog: frozen, opponent: 'Blue', opponentInitiative: 1 }, []);
		expect(r.barrierLost).toBe(6);
	});
});

// ── PvP harness (as in rules.test.ts) ─────────────────────────────────────────

const HOST = { memberId: 'm-host', displayName: 'Host', role: 'host', seatColor: null } as const;
const ACTORS = {
	Red: { ...HOST, seatColor: 'Red' },
	Blue: { memberId: 'm-b', displayName: 'B', role: 'player', seatColor: 'Blue' },
	Orange: { memberId: 'm-o', displayName: 'O', role: 'player', seatColor: 'Orange' }
} as const;
const PVP_CATALOG: PlayCatalog = {
	guardians: [
		{ id: 'g-a', name: 'Myrtle', originId: '178449e9-cc6b-45ab-8522-5183fe1d9307' /* Fire: starts with a Fire Rune */ },
		{ id: 'g-b', name: 'Nyra', originId: '294cee31-a7ac-4292-9b61-d4293c05c146' /* Water: starts with a Water Rune */ },
		{ id: 'g-c', name: 'Orro', originId: 'ad555f03-9b89-4a71-a47c-464fd67d2c05' /* Forest: starts with a Forest Rune */ }
	],
	mats: [],
	classes: [],
	dice: [{ id: 'basic_attack', name: 'Basic Attack', diceType: 'attack' }],
	spirits: Array.from({ length: 6 }, (_, i) => ({ id: `s-${i}`, name: `Spirit ${i}`, cost: 2, classes: {}, origins: {} }))
};
const arcaneDice = (n: number) => Array.from({ length: n }, (_, i) => ({ instanceId: `d${i}`, tier: 'arcane' as const }));

/** Red (Fallen) attacks Blue and Orange (Good) in Fire Region; `setup` shapes the sides. */
function pvpExchange(setup: (s: PublicGameState) => void, catalog: PlayCatalog = PVP_CATALOG): PublicGameState {
	const ok = (state: PublicGameState, actor: object, command: object) => {
		const r = applyGameCommand(state, actor as never, command as never, catalog);
		if (!r.ok) throw new Error(`${(command as { type: string }).type}: ${r.error.message}`);
		return r.state;
	};
	let state = createLobbyState({ roomCode: 'SUNP', guardianNames: ['Myrtle', 'Nyra', 'Orro'] });
	state = ok(state, { ...HOST, seatColor: null }, { type: 'claimSeat', seatColor: 'Red' });
	state = ok(state, { ...ACTORS.Blue, seatColor: null }, { type: 'claimSeat', seatColor: 'Blue' });
	state = ok(state, { ...ACTORS.Orange, seatColor: null }, { type: 'claimSeat', seatColor: 'Orange' });
	state = ok(state, ACTORS.Red, { type: 'selectGuardian', guardianName: 'Myrtle' });
	state = ok(state, ACTORS.Blue, { type: 'selectGuardian', guardianName: 'Nyra' });
	state = ok(state, ACTORS.Orange, { type: 'selectGuardian', guardianName: 'Orro' });
	state = ok(state, ACTORS.Red, { type: 'startGame', seed: 99 });
	for (const seat of ['Red', 'Blue', 'Orange'] as const)
		state = ok(state, ACTORS[seat], { type: 'lockNavigation', destination: 'Fire Region' });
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
	state = ok(state, ACTORS.Red, { type: 'forceAdvancePhase' });
	return ok(state, ACTORS.Red, { type: 'initiatePvp' });
}
const vps = (s: PublicGameState) => (['Red', 'Blue', 'Orange'] as const).map((k) => s.players[k]!.victoryPoints);
const oneCorrupted = (s: PublicGameState) => {
	s.players.Red!.attackDice = arcaneDice(3); // 3-9 damage: corrupts Blue (2), never Orange (14)
	s.players.Blue!.maxBarrier = 2;
	s.players.Blue!.barrier = 2;
};

// ── the Victory Points of a player attack ────────────────────────────────────

describe('PvP Victory Points: 2 for the attack of a Corrupt attacker, 3 of a Fallen one, and 1 stolen from each player corrupted (20 and 23 December 2026)', () => {
	it('formula', () => {
		expect([0, 1, 2].map((c) => pvpVpForAttack(c))).toEqual([2, 3, 4]);
		// (2026-12-23, evening: a Fallen attacker gets 3 VP for the attack, a Corrupt attacker 2; every attacker steals 1 VP from each player corrupted)
		expect([0, 1, 2].map((c) => pvpVpForAttack(c, 3))).toEqual([3, 4, 5]);
		expect([2, 3].map((status) => pvpEngageFor(status))).toEqual([2, 3]);
		expect(pvpVpPerCorrupted()).toBe(1);
	});
	it('in a game, Fallen attacker: nobody corrupted 3 VP; one corrupted 4 VP and that player loses 1', () => {
		expect(vps(pvpExchange(() => {}))).toEqual([3, 0, 0]);
		// (2026-12-23, evening: a Fallen attacker gets 3 VP for the attack, a Corrupt attacker 2; every attacker steals 1 VP from each player corrupted)
		expect(vps(pvpExchange(oneCorrupted))).toEqual([4, -1, 0]);
	});
	it('the rules text and the initiatePvp label say so', () => {
		// (2026-12-23, evening: a Fallen attacker gets 3 VP for the attack, a Corrupt attacker 2; every attacker steals 1 VP from each player corrupted)
		expect(buildRulesBrief(frozen)).toContain(
			'An Evil attacker gets VP for the attack itself: 2 VP if the attacker is Corrupt, 3 VP if the attacker is Fallen (the attacker\'s status when the attack begins). The attacker also steals 1 VP from each opposing player corrupted in it (that player loses it, also below 0 VP; with several Evil attackers each one steals 1).'
		);
		const me = makePlayer({ statusLevel: 3, statusToken: 'Fallen' });
		const view = makeState(me) as unknown as Parameters<typeof labelFor>[1];
		expect(labelFor({ type: 'initiatePvp' }, view, 'Red', frozen)).toBe(
			'Attack the Good players at your location (PvP group attack: you get 3 VP for the attack and steal 1 VP from each player corrupted)'
		);
		me.statusLevel = 2;
		me.statusToken = 'Corrupt';
		expect(labelFor({ type: 'initiatePvp' }, view, 'Red', frozen)).toBe(
			'Attack the Good players at your location (PvP group attack: you get 2 VP for the attack and steal 1 VP from each player corrupted)'
		);
	});
});

// ── the sacrifices of a corrupted Evil attacker ──────────────────────────────

describe('a corrupted Evil attacker pays the full sacrifice', () => {
	/** Red (Fallen, 3 corruptions so far) is corrupted by the Good side's counter-strike. */
	const attackerCorrupted =
		(redSpirits: number) =>
		(s: PublicGameState) => {
			const red = s.players.Red!;
			red.maxBarrier = 1;
			red.barrier = 1;
			red.corruptionCount = 3;
			red.victoryPoints = 5;
			red.spirits = Array.from({ length: redSpirits }, (_, i) => spirit(i + 1, {}));
			s.players.Blue!.attackDice = arcaneDice(1); // ≥1 damage, simultaneous (initiative tie)
			s.players.Orange!.attackDice = arcaneDice(1);
		};
	it('a Fallen attacker owes 4', () => {
		const red = pvpExchange(attackerCorrupted(6)).players.Red!;
		expect(red.corruptionCount).toBe(4);
		expect(red.pendingCorruptionDiscard?.count).toBe(4);
	});
	it('while Fallen with no spirits: 4 VP lost (and 3 VP gained for the attack itself)', () => {
		expect(vps(pvpExchange(attackerCorrupted(0)))).toEqual([5 - 4 + 3, 0, 0]);
	});
	it('a Good player corrupted in the same kind of exchange pays the same way', () => {
		const goodCorrupted = (s: PublicGameState) => {
			oneCorrupted(s);
			// Tainted (still Good): the Tainted token says 2.
			s.players.Blue!.statusLevel = 1;
			s.players.Blue!.statusToken = 'Tainted';
			s.players.Blue!.corruptionCount = 1;
			s.players.Blue!.spirits = Array.from({ length: 5 }, (_, i) => spirit(i + 1, {}));
		};
		const blue = pvpExchange(goodCorrupted).players.Blue!;
		expect(blue.corruptionCount).toBe(2);
		expect(blue.pendingCorruptionDiscard?.count).toBe(2);
	});
});

// ── class texts ──────────────────────────────────────────────────────────────

describe('class texts in the game data (data/classes.json)', () => {
	const FINAL: Record<string, string> = {
		'Star Aligner': "In [Combat], when your side's rolled attack dice values sum to an even number, double your side's dice damage.",
		'Sun Chorus': 'When you awaken a spirit (this one included), restore all your [Barrier] and gain 2 [Barrier] tokens.',
		'Dawn Knight': 'In [Combat], when you take damage, if your [Barrier] is full, take 5 less.',
		'Star Traveler': 'In the [Location] phase, you may do each location action up to two times, except at the Arcane Abyss.',
		'Sunflower Maiden': 'Each [Awakening] phase, if you are not Evil, restore 3 [Barrier] and gain 1 [Barrier] token.',
		'Solar Guardian': 'In [Combat], for every Sun spirit you have, reduce incoming damage by 1 and deal 1 more damage.',
		'Elk Guardian': 'In [Combat], if you have at least 1 initiative, reduce incoming damage by 2.'
	};
	it('the Sun classes and Bastion hold their final texts', () => {
		for (const [name, text] of Object.entries(FINAL)) expect(classText(name)).toBe(text);
	});
});

// ── mysticMonstersOnly (Michael, 2026-11-21) ─────────────────────────────────

describe('mysticMonstersOnly: Mystic strikes at the same time against monsters only', () => {
	/** Red (Fallen, Mystic 2, Barrier 1) attacks; the Good side is faster and Blue (2 Beasts) corrupts
	 *  Red first. Blue and Orange each have Exiled Princess (+1 initiative against an Evil attacker), so
	 *  Good has at least 2 initiative and Red (one die) at most 1, whatever the dice roll. */
	const slowMystic = (s: PublicGameState) => {
		const red = s.players.Red!;
		red.maxBarrier = 1;
		red.barrier = 1;
		red.attackDice = arcaneDice(3);
		red.spirits = [spirit(1, { Mystic: 2 })];
		s.players.Blue!.attackDice = arcaneDice(1);
		s.players.Blue!.spirits = [spirit(2, { Beast: 2 }), spirit(3, { 'Exiled Princess': 1 })];
		s.players.Orange!.spirits = [spirit(4, { 'Exiled Princess': 1 })];
	};
	const pvpLog = () => pvpExchange(slowMystic).combats.find((c) => c.kind === 'pvp')!.log.join('\n');
	it('against players it is stunned like anyone else', () => {
		const log = pvpLog();
		expect(log).toContain('Exiled Princess: an Evil player attacks you — gain 1 initiative and deal 2 more damage.');
		expect(log).toContain('Red is corrupted before attacking and does not attack.');
		expect(log).not.toContain('Red attacks at the same time');
	});
	it('against a monster it still strikes back when corrupted', () => {
		const p = makePlayer({
			barrier: 1,
			maxBarrier: 1,
			attackDice: arcaneDice(5),
			spirits: [spirit(1, { Mystic: 2 })],
			monsterHand: [{ id: 'm', name: 'Test Monster', hp: 10, maxHp: 10, damage: 5, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 } as never]
		});
		const result = fightMonster(makeState(p), 'Red', frozen, 0)!;
		expect(result.corrupted).toBe(true);
		expect(result.playerDamage).toBeGreaterThan(0);
	});
	it('the printed text in the game data', () => {
		expect(classText('Mystic', 2)).toContain('In [Combat], you may reroll your initiative dice once');
	});
});
