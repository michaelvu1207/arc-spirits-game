import { describe, expect, test } from 'vitest';
import { applyGameCommand, createLobbyState } from './runtime';
import type { AttackDie, GameActor, GameCommand, PlayCatalog, PublicGameState, SeatColor } from './types';

// ── Harness: a 3-seat game (Red / Blue / Orange) so we can test group Encounter
//    (PvP) combat with multiple players per side. ────────────────────────────────
const HOST: GameActor = { memberId: 'm-host', displayName: 'Host', role: 'host', seatColor: null };
const G2: GameActor = { memberId: 'm-g2', displayName: 'G2', role: 'player', seatColor: null };
const G3: GameActor = { memberId: 'm-g3', displayName: 'G3', role: 'player', seatColor: null };
const RED: GameActor = { ...HOST, seatColor: 'Red' };
const BLUE: GameActor = { ...G2, seatColor: 'Blue' };
const ORANGE: GameActor = { ...G3, seatColor: 'Orange' };

const CATALOG: PlayCatalog = {
	guardians: [
		{ id: 'g-a', name: 'Myrtle', originId: 'o1' },
		{ id: 'g-b', name: 'Nyra', originId: 'o2' },
		{ id: 'g-c', name: 'Orro', originId: 'o3' }
	],
	mats: [],
	classes: [],
	dice: [{ id: 'basic_attack', name: 'Basic Attack', diceType: 'attack' }],
	spirits: Array.from({ length: 6 }, (_, i) => ({
		id: `s-${i}`,
		name: `Spirit ${i}`,
		cost: 2,
		classes: {},
		origins: {}
	}))
};

function apply(state: PublicGameState, actor: GameActor, command: GameCommand): PublicGameState {
	const result = applyGameCommand(state, actor, command, CATALOG);
	if (!result.ok) throw new Error(`${command.type}: ${result.error.message}`);
	return result.state;
}

function tryApply(state: PublicGameState, actor: GameActor, command: GameCommand) {
	return applyGameCommand(state, actor, command, CATALOG);
}

function started3(seed = 1): PublicGameState {
	let state = createLobbyState({ roomCode: 'ENC1', guardianNames: ['Myrtle', 'Nyra', 'Orro'] });
	state = apply(state, HOST, { type: 'claimSeat', seatColor: 'Red' });
	state = apply(state, G2, { type: 'claimSeat', seatColor: 'Blue' });
	state = apply(state, G3, { type: 'claimSeat', seatColor: 'Orange' });
	state = apply(state, RED, { type: 'selectGuardian', guardianName: 'Myrtle' });
	state = apply(state, BLUE, { type: 'selectGuardian', guardianName: 'Nyra' });
	state = apply(state, ORANGE, { type: 'selectGuardian', guardianName: 'Orro' });
	state = apply(state, RED, { type: 'startGame', seed });
	return state;
}

const arcane = (n: number): AttackDie[] =>
	Array.from({ length: n }, (_, i) => ({ instanceId: `d${i}`, tier: 'arcane' as const }));
/** Exalted dice roll 1 or 2 each (faces 1,1,1,2,2,2): `n` of them deal n to 2n. */
const exalted = (n: number): AttackDie[] =>
	Array.from({ length: n }, (_, i) => ({ instanceId: `d${i}`, tier: 'exalted' as const }));

/** Lock everyone into Fire Region, configure sides, then force the reveal into the
 *  Encounter phase. `setup` runs after locks (statusLevel/dice survive the reveal). */
function intoEncounter(
	seed: number,
	setup: (s: PublicGameState) => void
): PublicGameState {
	let state = started3(seed);
	state = apply(state, RED, { type: 'lockNavigation', destination: 'Fire Region' });
	state = apply(state, BLUE, { type: 'lockNavigation', destination: 'Fire Region' });
	state = apply(state, ORANGE, { type: 'lockNavigation', destination: 'Fire Region' });
	// All spirits cleared so no awaken/trigger noise perturbs barriers.
	for (const seat of state.activeSeats) {
		const p = state.players[seat]!;
		p.spirits = [];
		p.attackDice = [];
	}
	setup(state);
	state = apply(state, RED, { type: 'forceAdvancePhase' });
	return state;
}

describe('every player Evil: Fallen players may attack Corrupt players', () => {
	const fallen = (s: PublicGameState, seat: SeatColor) => {
		const p = s.players[seat]!;
		p.statusLevel = 3;
		p.statusToken = 'Fallen';
		p.attackDice = exalted(3);
	};
	const corrupt = (s: PublicGameState, seat: SeatColor) => {
		const p = s.players[seat]!;
		p.statusLevel = 2;
		p.statusToken = 'Corrupt';
		p.maxBarrier = 12;
		p.barrier = 12;
		p.brokenBarrier = 0;
		p.attackDice = [];
	};

	test('a Fallen player attacks the Corrupt players at the location and scores as for any attack', () => {
		const state = intoEncounter(2024, (s) => {
			fallen(s, 'Red');
			corrupt(s, 'Blue');
			corrupt(s, 'Orange');
		});
		expect(state.phase).toBe('encounter');
		// A Corrupt player cannot start the attack, on a Fallen player or on another Corrupt player.
		expect(tryApply(state, BLUE, { type: 'initiatePvp' }).ok).toBe(false);

		const after = apply(state, RED, { type: 'initiatePvp' });
		const pvp = after.combats.find((c) => c.kind === 'pvp')!;
		expect(pvp.sides.filter((x) => x.side === 'evil').map((x) => x.seat)).toEqual(['Red']);
		expect(pvp.sides.filter((x) => x.side === 'good').map((x) => x.seat).sort()).toEqual(['Blue', 'Orange']);
		expect(after.players.Blue!.barrier).toBeLessThan(12);
		expect(after.players.Orange!.barrier).toBeLessThan(12);
		expect(after.players.Red!.victoryPoints).toBe(3); // a Fallen attacker gets 3 VP for the attack
	});

	test('two Fallen players and one Corrupt: both Fallen must agree', () => {
		const state = intoEncounter(7, (s) => {
			fallen(s, 'Red');
			fallen(s, 'Orange');
			corrupt(s, 'Blue');
		});
		let after = apply(state, RED, { type: 'initiatePvp' });
		expect(after.combats.some((c) => c.kind === 'pvp')).toBe(false);
		after = apply(after, ORANGE, { type: 'initiatePvp' });
		const pvp = after.combats.find((c) => c.kind === 'pvp')!;
		expect(pvp.sides.filter((x) => x.side === 'good').map((x) => x.seat)).toEqual(['Blue']);
	});

	test('all Fallen, or all Corrupt: nobody can attack and the Encounter is skipped', () => {
		for (const make of [fallen, corrupt]) {
			const state = intoEncounter(3, (s) => {
				for (const seat of ['Red', 'Blue', 'Orange'] as const) make(s, seat);
			});
			expect(state.phase).toBe('location');
		}
	});

	test('one Good player left: the old rule holds, and a Fallen player cannot attack a Corrupt player', () => {
		// Red Fallen, Blue Corrupt, Orange Pure: Red and Blue are the Evil side, Orange the target.
		const state = intoEncounter(11, (s) => {
			fallen(s, 'Red');
			corrupt(s, 'Blue');
			const o = s.players.Orange!;
			o.statusLevel = 0;
			o.maxBarrier = 14;
			o.barrier = 14;
			o.brokenBarrier = 0;
		});
		let after = apply(state, RED, { type: 'initiatePvp' });
		after = apply(after, BLUE, { type: 'initiatePvp' });
		const pvp = after.combats.find((c) => c.kind === 'pvp')!;
		expect(pvp.sides.filter((x) => x.side === 'evil').map((x) => x.seat).sort()).toEqual(['Blue', 'Red']);
		expect(pvp.sides.filter((x) => x.side === 'good').map((x) => x.seat)).toEqual(['Orange']);
		expect(after.players.Blue!.barrier).toBe(12);
	});
});

describe('group Encounter (PvP) combat', () => {
	test('one Evil attacker hits EVERY co-located Good for the full amount (no splitting)', () => {
		const state = intoEncounter(2024, (s) => {
			const red = s.players.Red!;
			red.statusLevel = 3;
			red.statusToken = 'Fallen';
			red.attackDice = exalted(3); // 3–6 damage; below the goods' barrier so no corruption
			for (const seat of ['Blue', 'Orange'] as const) {
				const g = s.players[seat]!;
				g.statusLevel = 0;
				g.maxBarrier = 12;
				g.barrier = 12;
				g.brokenBarrier = 0;
				g.attackDice = []; // goods deal nothing back here
			}
		});
		expect(state.phase).toBe('encounter');

		const after = apply(state, RED, { type: 'initiatePvp' });
		const blue = after.players.Blue!;
		const orange = after.players.Orange!;
		// Same full damage applied to BOTH goods — identical resulting barrier, both hit.
		expect(blue.barrier).toBe(orange.barrier);
		expect(blue.barrier).toBeLessThan(12);
		// 3 VP for the attack itself (Red is Fallen); the goods' barrier is above the max roll here, so no
		// Good player is corrupted and the attacker scores nothing more.
		const pvp = after.combats.find((c) => c.kind === 'pvp')!;
		const redSide = pvp.sides.find((s) => s.seat === 'Red')!;
		expect(redSide.damageDealt).toBeGreaterThan(0);
		expect(after.players.Red!.victoryPoints).toBe(3); // a Fallen attacker gets 3 VP for the attack
	});

	test('two Evil attackers: unanimous → both fire, +3 VP each (both Fallen) and +1 per corrupted Good, pooled damage', () => {
		const state = intoEncounter(7, (s) => {
			for (const seat of ['Red', 'Orange'] as const) {
				const e = s.players[seat]!;
				e.statusLevel = 3;
				e.statusToken = 'Fallen';
				e.attackDice = exalted(3);
			}
			const blue = s.players.Blue!;
			blue.statusLevel = 0;
			blue.maxBarrier = 14;
			blue.barrier = 14;
			blue.brokenBarrier = 0;
		});
		const blueBefore = state.players.Blue!.barrier;

		// First Evil votes → waits for the second (no combat yet).
		let after = apply(state, RED, { type: 'initiatePvp' });
		expect(after.combats.some((c) => c.kind === 'pvp')).toBe(false);
		expect(after.players.Blue!.barrier).toBe(blueBefore);

		// Second Evil votes → unanimous → group strike resolves. Each attacker scores
		// 3 VP for the attack (both are Fallen) and 1 VP more per corrupted Good player.
		after = apply(after, ORANGE, { type: 'initiatePvp' });
		const pvp = after.combats.find((c) => c.kind === 'pvp')!;
		expect(pvp).toBeTruthy();
		const corruptedGood = pvp.sides.filter((s) => s.side === 'good' && s.corrupted).length;
		for (const seat of ['Red', 'Orange'] as const) {
			const side = pvp.sides.find((s) => s.seat === seat)!;
			expect(side.damageDealt).toBeGreaterThan(0);
			expect(after.players[seat]!.victoryPoints).toBe(3 + 1 * corruptedGood);
		}
		// Blue either took the pooled hit or was corrupted (barrier reset to full).
		const bluePvp = pvp.sides.find((s) => s.seat === 'Blue')!;
		if (bluePvp.corrupted) expect(after.players.Blue!.barrier).toBe(14);
		else expect(after.players.Blue!.barrier).toBeLessThan(blueBefore);
	});

	test('corrupting Good players steals 1 VP from each, also for a Fallen attacker', () => {
		const state = intoEncounter(99, (s) => {
			const red = s.players.Red!;
			red.statusLevel = 3;
			red.statusToken = 'Fallen';
			red.attackDice = exalted(3); // rolls at least 3 — always corrupts a 2-barrier Good
			for (const seat of ['Blue', 'Orange'] as const) {
				const g = s.players[seat]!;
				g.statusLevel = 0;
				g.maxBarrier = 2;
				g.barrier = 2;
				g.brokenBarrier = 0;
				g.attackDice = [];
			}
		});

		const after = apply(state, RED, { type: 'initiatePvp' });
		const pvp = after.combats.find((c) => c.kind === 'pvp')!;
		// Both Good players corrupt (roll ≥ 3 vs barrier 2) → 3 VP for the attack (Red is Fallen) + 1 VP stolen from each.
		// (2026-12-23, evening: a Fallen attacker gets 3 VP for the attack, a Corrupt attacker 2; every attacker steals 1 VP from each player corrupted)
		expect(pvp.sides.filter((s) => s.side === 'good' && s.corrupted)).toHaveLength(2);
		expect(after.players.Red!.victoryPoints).toBe(5);
		expect(after.players.Blue!.victoryPoints).toBe(-1);
		expect(after.players.Orange!.victoryPoints).toBe(-1);
		expect(pvp.log).toContain('Blue was corrupted: 1 VP stolen by the attacking side.');
		expect(pvp.log).toContain('Orange was corrupted: 1 VP stolen by the attacking side.');
	});

	test('several Evil attackers: each one steals the VP from the corrupted player', () => {
		const state = intoEncounter(99, (s) => {
			for (const seat of ['Red', 'Orange'] as const) {
				const e = s.players[seat]!;
				e.statusLevel = 3;
				e.statusToken = 'Fallen';
				e.attackDice = exalted(3);
			}
			const blue = s.players.Blue!;
			blue.statusLevel = 0;
			blue.maxBarrier = 2;
			blue.barrier = 2;
			blue.brokenBarrier = 0;
			blue.attackDice = [];
			blue.victoryPoints = 0;
		});
		let after = apply(state, RED, { type: 'initiatePvp' });
		after = apply(after, ORANGE, { type: 'initiatePvp' });
		const pvp = after.combats.find((c) => c.kind === 'pvp')!;
		expect(pvp.sides.filter((s) => s.side === 'good' && s.corrupted)).toHaveLength(1);
		// (2026-12-23, evening: a Fallen attacker gets 3 VP for the attack, a Corrupt attacker 2; every attacker steals 1 VP from each player corrupted)
		expect(after.players.Red!.victoryPoints).toBe(4);
		expect(after.players.Orange!.victoryPoints).toBe(4);
		expect(after.players.Blue!.victoryPoints).toBe(-2); // 1 to each of the two attackers
	});

	test('non-unanimous: one Evil holds → no combat, no VP, no damage', () => {
		const state = intoEncounter(11, (s) => {
			for (const seat of ['Red', 'Orange'] as const) {
				const e = s.players[seat]!;
				e.statusLevel = 3;
				e.statusToken = 'Fallen';
				e.attackDice = arcane(4);
			}
			const blue = s.players.Blue!;
			blue.statusLevel = 0;
			blue.maxBarrier = 14;
			blue.barrier = 14;
			blue.brokenBarrier = 0;
		});
		const blueBefore = state.players.Blue!.barrier;

		let after = apply(state, RED, { type: 'initiatePvp' }); // Red votes attack
		after = apply(after, ORANGE, { type: 'passEncounter' }); // Orange declines → cancels

		expect(after.combats.some((c) => c.kind === 'pvp')).toBe(false);
		expect(after.players.Blue!.barrier).toBe(blueBefore);
		expect(after.players.Red!.victoryPoints).toBe(0);
		expect(after.players.Orange!.victoryPoints).toBe(0);
	});

	test('nobody corrupted: both sides strike, whichever has the initiative — the Good side retaliates', () => {
		const state = intoEncounter(99, (s) => {
			const red = s.players.Red!;
			red.statusLevel = 3;
			red.statusToken = 'Fallen';
			red.maxBarrier = 14;
			red.barrier = 14;
			red.brokenBarrier = 0;
			red.attackDice = exalted(2); // 2–4 damage: nobody is corrupted
			const blue = s.players.Blue!;
			blue.statusLevel = 0;
			blue.maxBarrier = 14;
			blue.barrier = 14;
			blue.brokenBarrier = 0;
			blue.attackDice = exalted(2); // goods have dice → they hit back
			// Orange present but neutral with high barrier; it takes damage too.
			const orange = s.players.Orange!;
			orange.statusLevel = 0;
			orange.maxBarrier = 14;
			orange.barrier = 14;
			orange.brokenBarrier = 0;
			orange.attackDice = [];
		});
		const after = apply(state, RED, { type: 'initiatePvp' });
		// Evil struck the goods AND the goods (with dice) struck Evil back — nobody was
		// corrupted, so nobody was stunned and both sides took damage.
		expect(after.players.Blue!.barrier).toBeLessThan(14);
		expect(after.players.Orange!.barrier).toBeLessThan(14);
		expect(after.players.Red!.barrier).toBeLessThan(14);
	});

	test('a Good reduced past its barrier is stunned only when Evil attacked first', () => {
		let first = 0, same = 0;
		// Evil (one Fallen die, 2 of 12) attacks first only when it hits and both Pure dice (8 of 12) miss: 1 in 54.
		for (let seed = 1; seed <= 900; seed += 1) {
			const state = intoEncounter(seed, (s) => {
				const red = s.players.Red!;
				red.statusLevel = 3;
				red.statusToken = 'Fallen';
				red.attackDice = exalted(6); // ≥6 damage — overruns a tiny barrier
				const blue = s.players.Blue!;
				blue.statusLevel = 0;
				blue.maxBarrier = 2;
				blue.barrier = 2;
				blue.brokenBarrier = 0;
				blue.attackDice = exalted(1);
				blue.stunImmune = false;
				const orange = s.players.Orange!;
				orange.statusLevel = 0;
				orange.maxBarrier = 14;
				orange.barrier = 14;
				orange.brokenBarrier = 0;
				orange.attackDice = [];
			});
			const after = apply(state, RED, { type: 'initiatePvp' });
			const pvp = after.combats.find((c) => c.kind === 'pvp')!;
			const log = pvp.log.join('\n');
			const blue = pvp.sides.find((s) => s.seat === 'Blue')!;
			expect(blue.corrupted).toBe(true);
			if (log.includes('Evil has more initiative')) {
				first += 1;
				expect(after.players.Blue!.stunned).toBe(true);
				expect(blue).toMatchObject({ stunned: true, rolled: false, damageDealt: 0 });
			} else if (log.includes('they attack at the same time')) {
				// At the same time both hits land: Blue is corrupted and still deals its damage.
				same += 1;
				expect(after.players.Blue!.stunned).toBe(false);
				expect(blue).toMatchObject({ stunned: false, rolled: true });
				expect(blue.damageDealt).toBeGreaterThan(0);
				expect(log).not.toContain('Blue is stunned');
			}
		}
		expect(first).toBeGreaterThan(5);
		expect(same).toBeGreaterThan(5);
	});

	test('Good players cannot initiate the attack', () => {
		const state = intoEncounter(3, (s) => {
			s.players.Red!.statusLevel = 3;
			s.players.Red!.statusToken = 'Fallen';
			s.players.Blue!.statusLevel = 0;
			s.players.Orange!.statusLevel = 0;
		});
		const res = tryApply(state, BLUE, { type: 'initiatePvp' });
		expect(res.ok).toBe(false);
		if (res.ok) return;
		expect(res.error.code).toBe('not_evil');
	});
});

// Michael, 2026-12-23, evening: "for fallen, the base vp gained for pvp is 3 and steal should be back to 1".
describe("VP for the attack by the attacker's status: 2 if Corrupt, 3 if Fallen; every attacker steals 1 (2026-12-23, evening)", () => {
	/** 3 Exalted dice deal 3 to 6: they always corrupt a player with Barrier 2, never one with 14. */
	const evil = (s: PublicGameState, seat: SeatColor, status: 'Corrupt' | 'Fallen') => {
		const p = s.players[seat]!;
		p.statusLevel = status === 'Fallen' ? 3 : 2;
		p.statusToken = status;
		p.maxBarrier = 14;
		p.barrier = 14;
		p.brokenBarrier = 0;
		p.attackDice = exalted(3);
	};
	const good = (s: PublicGameState, seat: SeatColor, barrier: number) => {
		const p = s.players[seat]!;
		p.statusLevel = 0;
		p.maxBarrier = barrier;
		p.barrier = barrier;
		p.brokenBarrier = 0;
		p.attackDice = [];
	};
	const vps = (s: PublicGameState) => (['Red', 'Blue', 'Orange'] as const).map((seat) => s.players[seat]!.victoryPoints);
	const corruptedSeats = (s: PublicGameState) =>
		s.combats
			.find((c) => c.kind === 'pvp')!
			.sides.filter((x) => x.corrupted)
			.map((x) => x.seat)
			.sort();

	test.each([
		{ status: 'Corrupt', expected: [3, -1, 0] },
		{ status: 'Fallen', expected: [4, -1, 0] }
	] as const)('a $status attacker corrupts one Good player: VP $expected', ({ status, expected }) => {
		const state = intoEncounter(99, (s) => {
			evil(s, 'Red', status);
			good(s, 'Blue', 2);
			good(s, 'Orange', 14);
		});
		const after = apply(state, RED, { type: 'initiatePvp' });
		expect(corruptedSeats(after)).toEqual(['Blue']);
		expect(vps(after)).toEqual(expected);
	});

	test('a Corrupt and a Fallen attacker together: each gets its own VP for the attack and steals 1, the Good player loses 2', () => {
		const state = intoEncounter(99, (s) => {
			evil(s, 'Red', 'Corrupt');
			evil(s, 'Orange', 'Fallen');
			good(s, 'Blue', 2);
		});
		let after = apply(state, RED, { type: 'initiatePvp' });
		after = apply(after, ORANGE, { type: 'initiatePvp' });
		expect(corruptedSeats(after)).toEqual(['Blue']);
		expect(vps(after)).toEqual([3, -2, 4]);
	});

	test('nobody corrupted: the Corrupt attacker gets 2 VP, the Fallen one 3 VP, and nobody loses VP', () => {
		const state = intoEncounter(99, (s) => {
			evil(s, 'Red', 'Corrupt');
			evil(s, 'Orange', 'Fallen');
			good(s, 'Blue', 14); // the two attackers deal at most 12
		});
		let after = apply(state, RED, { type: 'initiatePvp' });
		after = apply(after, ORANGE, { type: 'initiatePvp' });
		expect(corruptedSeats(after)).toEqual([]);
		expect(vps(after)).toEqual([2, 0, 3]);
	});

	test('a Corrupt attacker that becomes Fallen in its own attack still gets the Corrupt amount (2 VP for the attack, 1 stolen)', () => {
		let same = 0;
		// Both are corrupted only when both sides attack at the same time, which depends on the roll.
		for (let seed = 1; seed <= 100; seed += 1) {
			const state = intoEncounter(seed, (s) => {
				evil(s, 'Red', 'Corrupt');
				s.players.Red!.maxBarrier = 1;
				s.players.Red!.barrier = 1;
				good(s, 'Blue', 2);
				s.players.Blue!.attackDice = exalted(3);
				good(s, 'Orange', 14);
			});
			const after = apply(state, RED, { type: 'initiatePvp' });
			if (corruptedSeats(after).join() !== 'Blue,Red') continue;
			same += 1;
			expect(after.players.Red!.statusLevel).toBe(3);
			expect(vps(after)).toEqual([3, -1, 0]);
		}
		expect(same).toBeGreaterThan(5);
	});
});
