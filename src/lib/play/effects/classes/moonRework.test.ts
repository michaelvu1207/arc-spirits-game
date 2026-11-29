import { describe, expect, it } from 'vitest';
import { makePlayer, makeState, spirit } from './testHelpers';
import { fightMonster, resolveEncounterCombat, takeDamage } from '../../combat';
import { applyTrigger } from '../apply';
import { DECISION_RESOLVERS } from '../decisions';
import { WITCH_FOLLOW_KIND } from './witch';
import { buildEffectContext } from '../context';
import {
	AWAKEN_HANDLERS,
	AWAKEN_PROGRESS_KEYS as KEYS,
	AWAKEN_SPIRIT_IDS as IDS,
	recordAwakenProgress
} from '../awakenHandlers';
import {
	setCorruptionDiscardObligation,
	type AttackDie,
	type MonsterState,
	type PlaySpirit,
	type PrivatePlayerState
} from '../../types';

/** Moon rework (Michael, approved 2026-11-12): Witch, Cultist, Acolyte and the four Moon awakens.
 *  Assassin and Sorcerer are in darkFighter.test.ts / arcaneAdvisor.test.ts. */

const die = (id: string, tier: AttackDie['tier']): AttackDie => ({ instanceId: id, tier });

/** Good Red vs Evil Blue at the same location. */
function pvp(red: Partial<PrivatePlayerState>, blue: Partial<PrivatePlayerState>) {
	const r = makePlayer({ navigationDestination: 'Forest Region', barrier: 10, maxBarrier: 10, ...red });
	const b = makePlayer({
		playerColor: 'Blue',
		statusLevel: 3,
		statusToken: 'Fallen',
		navigationDestination: 'Forest Region',
		barrier: 10,
		maxBarrier: 10,
		...blue
	});
	return { state: makeState(r, { Blue: b }), red: r, blue: b };
}

const faceDown = (id: string, slotIndex = 5): PlaySpirit => spirit(slotIndex, {}, { id, faceDown: true });

function canAwaken(player: PrivatePlayerState, target: PlaySpirit) {
	const state = makeState(player);
	return AWAKEN_HANDLERS[target.id].check({
		...buildEffectContext({ state, seat: 'Red', player, trigger: 'awakening', log: [], traitCount: 0 }),
		spirit: target
	}).ok;
}

describe('Witch — "On Navigation Reveal, you may move to the location of the player with the most VP. If you do, that player gains 1 less VP this round."', () => {
	/** Red (the Witch's owner) at the Forest Region; Blue and Green elsewhere. */
	function reveal(red: Partial<PrivatePlayerState>, blueVp: number, greenVp: number) {
		const r = makePlayer({ navigationDestination: 'Forest Region', spirits: [spirit(1, { Witch: 1 })], ...red });
		const b = makePlayer({ playerColor: 'Blue', navigationDestination: 'Fire Region', victoryPoints: blueVp });
		const g = makePlayer({ playerColor: 'Green', navigationDestination: 'Water Region', victoryPoints: greenVp });
		const state = makeState(r, { Blue: b, Green: g });
		state.locationOccupancy = { 'Forest Region': ['Red'], 'Fire Region': ['Blue'], 'Water Region': ['Green'] };
		const log: string[] = [];
		applyTrigger(state, 'Red', 'onNavigate', log);
		return { state, red: r, blue: b, green: g, log };
	}
	const answer = (state: ReturnType<typeof makeState>, red: PrivatePlayerState, optionId: string) => {
		const log: string[] = [];
		const ctx = buildEffectContext({ state, seat: 'Red', player: red, trigger: 'awakeningPhase', log, traitCount: 0 });
		DECISION_RESOLVERS[WITCH_FOLLOW_KIND](ctx, optionId);
		return log;
	};

	it('makes a card for the player with the most VP; it ends when the Benefits step starts', () => {
		const { red } = reveal({ victoryPoints: 1 }, 5, 3);
		const card = red.pendingDecisions.find((d) => d.kind === WITCH_FOLLOW_KIND)!;
		expect(card.options.map((o) => o.id)).toEqual(['keep', 'follow|Blue']);
		expect(card.options[1].label).toBe('Move to Fire Region, where Blue went: Blue gains 1 less VP this round');
		expect(card.expiresAt).toBe('benefits');
	});

	it('following moves the Witch\'s owner there and takes 1 VP off what that player gains this round', () => {
		const { state, red, blue } = reveal({ victoryPoints: 1 }, 5, 3);
		const log = answer(state, red, 'follow|Blue');
		expect(red.navigationDestination).toBe('Fire Region');
		expect(state.locationOccupancy).toEqual({ 'Fire Region': ['Red', 'Blue'], 'Water Region': ['Green'] });
		expect(blue.vpGainReductionThisRound).toBe(1);
		expect(log).toEqual(['Witch: moved to Fire Region, where Blue went.', 'Witch: Blue gains 1 less VP this round.']);
	});

	it('"keep" changes nothing', () => {
		const { state, red, blue } = reveal({ victoryPoints: 1 }, 5, 3);
		answer(state, red, 'keep');
		expect(red.navigationDestination).toBe('Forest Region');
		expect(blue.vpGainReductionThisRound ?? 0).toBe(0);
	});

	it('a tie for the most VP: one option for each of those players', () => {
		const { red } = reveal({ victoryPoints: 1 }, 4, 4);
		expect(red.pendingDecisions[0].options.map((o) => o.id)).toEqual(['keep', 'follow|Blue', 'follow|Green']);
	});

	it('already at that player\'s location: the option stays, without a move', () => {
		const { state, red, blue } = reveal({ victoryPoints: 1, navigationDestination: 'Fire Region' }, 5, 3);
		expect(red.pendingDecisions[0].options[1].label).toBe('Stay at Fire Region with Blue: Blue gains 1 less VP this round');
		const log = answer(state, red, 'follow|Blue');
		expect(blue.vpGainReductionThisRound).toBe(1);
		expect(log).toEqual(['Witch: Blue gains 1 less VP this round.']);
	});

	it('no card when the Witch\'s owner alone has the most VP, or when the Witch is face-down', () => {
		expect(reveal({ victoryPoints: 9 }, 5, 3).red.pendingDecisions).toEqual([]);
		const down = reveal({ victoryPoints: 1, spirits: [spirit(1, { Witch: 1 }, { faceDown: true })] }, 5, 3);
		expect(down.red.pendingDecisions).toEqual([]);
	});

	it('too late once the owner has acted at its location', () => {
		const { state, red, blue } = reveal({ victoryPoints: 1 }, 5, 3);
		red.actionsUsedThisRound = ['row:0'];
		expect(answer(state, red, 'follow|Blue')).toEqual(['Witch: too late to move this round.']);
		expect(red.navigationDestination).toBe('Forest Region');
		expect(blue.vpGainReductionThisRound ?? 0).toBe(0);
	});

	it('takes no attack die in combat any more', () => {
		const { state, red, blue } = pvp(
			{ spirits: [spirit(1, { Witch: 1 })], attackDice: [die('r1', 'basic')] },
			{ attackDice: [die('b1', 'basic'), die('b2', 'arcane')] }
		);
		const combat = resolveEncounterCombat(state, undefined, ['Blue'], ['Red']);
		expect(combat.log.some((l) => l.startsWith('Witch:'))).toBe(false);
		expect(blue.attackDice.map((d) => d.instanceId).sort()).toEqual(['b1', 'b2']);
		expect(red.attackDice.map((d) => d.instanceId)).toEqual(['r1']);
	});
});

describe('Cultist — "When you become Corrupted, you sacrifice no spirits."', () => {
	it('a corruption: no sacrifice and no VP, whatever the count of corruptions', () => {
		const player = makePlayer({
			barrier: 1,
			maxBarrier: 4,
			spirits: [spirit(1, { Cultist: 1 }), spirit(2, {}), spirit(3, {})]
		});
		const log: string[] = [];
		takeDamage(player, 2, { state: makeState(player), seat: 'Red' }, log);
		expect(player.victoryPoints).toBe(0);
		expect(player.pendingCorruptionDiscard ?? null).toBeNull();
		expect(log).toContain('Cultist: corrupted — no spirits are sacrificed.');
		for (const count of [2, 3, 4, 6]) {
			player.corruptionCount = count;
			setCorruptionDiscardObligation(player);
			expect(player.pendingCorruptionDiscard ?? null).toBeNull();
		}
		expect(player.spirits).toHaveLength(3);
	});
	it('face-down Cultist: no VP and the full sacrifice', () => {
		const player = makePlayer({ barrier: 1, maxBarrier: 4, spirits: [spirit(1, { Cultist: 1 }, { faceDown: true }), spirit(2, {})] });
		takeDamage(player, 2, { state: makeState(player), seat: 'Red' }, []);
		expect(player.victoryPoints).toBe(0);
		expect(player.pendingCorruptionDiscard?.count).toBe(1);
	});
});

describe('Acolyte — "When you deal damage to a player, reduce incoming damage by the same quantity."', () => {
	// The same seed with and without the Acolyte: it uses no random number, so both fights roll
	// the same dice. Barrier 40 keeps both players far from corruption.
	const dice = (prefix: string, tiers: AttackDie['tier'][]) => tiers.map((tier, i) => die(`${prefix}${i}`, tier));
	function fight(redSpirits: PlaySpirit[], redTiers: AttackDie['tier'][], blueTiers: AttackDie['tier'][]) {
		const { state, red, blue } = pvp(
			{ spirits: redSpirits, attackDice: dice('r', redTiers), barrier: 40, maxBarrier: 40 },
			{ attackDice: dice('b', blueTiers), barrier: 40, maxBarrier: 40 }
		);
		const log = resolveEncounterCombat(state, undefined, ['Blue'], ['Red']).log;
		return { redLost: 40 - red.barrier, blueLost: 40 - blue.barrier, log };
	}
	const acolyte = [spirit(1, { Acolyte: 1 })];

	it('the incoming damage is reduced by the damage the Acolyte\'s owner deals; its own damage lands in full', () => {
		for (const [redTiers, blueTiers] of [
			[['exalted', 'exalted', 'exalted'], ['exalted']],
			[['exalted'], ['exalted', 'exalted', 'exalted']]
		] as AttackDie['tier'][][][]) {
			const plain = fight([], redTiers, blueTiers);
			const withAcolyte = fight(acolyte, redTiers, blueTiers);
			expect(plain.redLost).toBeGreaterThan(0);
			expect(plain.blueLost).toBeGreaterThan(0);
			expect(withAcolyte.blueLost).toBe(plain.blueLost);
			expect(withAcolyte.redLost).toBe(Math.max(0, plain.redLost - plain.blueLost));
			expect(withAcolyte.log).toContain(
				`Red Acolyte: deals ${plain.blueLost} damage — the incoming ${plain.redLost} is reduced to ${Math.max(0, plain.redLost - plain.blueLost)}.`
			);
		}
	});
	// Assassin: 3 more against a player with more attack dice. Titan: +6 damage.
	it('deals less than it takes: only the difference lands', () => {
		const { state, red } = pvp(
			{ spirits: [spirit(1, { Acolyte: 1 }), spirit(2, { Assassin: 1 })] },
			{ spirits: [spirit(1, { Titan: 1 })], attackDice: [die('b1', 'basic')] }
		);
		const combat = resolveEncounterCombat(state, undefined, ['Blue'], ['Red']);
		const blueDealt = combat.sides.find((s) => s.seat === 'Blue')!.damageDealt;
		const redDealt = combat.sides.find((s) => s.seat === 'Red')!.damageDealt;
		expect(redDealt).toBe(3);
		expect(blueDealt).toBeGreaterThanOrEqual(6);
		expect(red.barrier).toBe(10 - (blueDealt - 3));
		expect(combat.log).toContain(`Red Acolyte: deals 3 damage — the incoming ${blueDealt} is reduced to ${blueDealt - 3}.`);
	});
	it('deals no damage, or is face-down: the full damage lands; no Barrier is restored any more', () => {
		const plain = fight([], [], ['exalted', 'exalted']);
		const noDamage = fight(acolyte, [], ['exalted', 'exalted']);
		expect(plain.redLost).toBeGreaterThan(0);
		expect(noDamage.redLost).toBe(plain.redLost);
		expect(noDamage.log.some((l) => l.includes('Acolyte'))).toBe(false);
		const plainDice = fight([], ['basic'], ['exalted', 'exalted']);
		const down = fight([spirit(1, { Acolyte: 1 }, { faceDown: true })], ['basic'], ['exalted', 'exalted']);
		expect(down.redLost).toBe(plainDice.redLost);
	});
	it('against a monster nothing is reduced', () => {
		const lostTo = (spirits: PlaySpirit[]) => {
			const monster = { id: 'm', name: 'Test Monster', hp: 50, maxHp: 50, damage: 4, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 } as unknown as MonsterState;
			const player = makePlayer({ barrier: 10, maxBarrier: 10, spirits, attackDice: dice('r', ['exalted']), monsterHand: [monster] });
			fightMonster(makeState(player), 'Red', undefined, 0);
			return 10 - player.barrier;
		};
		expect(lostTo([])).toBe(4);
		expect(lostTo(acolyte)).toBe(4);
	});
});

describe('Moon awaken conditions (Fallen: the action while Fallen, and Fallen to awaken)', () => {
	/** The awaken check result (ok + reason) for `target`. */
	function awakenCheck(player: PrivatePlayerState, target: PlaySpirit) {
		return AWAKEN_HANDLERS[target.id].check({
			...buildEffectContext({ state: makeState(player), seat: 'Red', player, trigger: 'awakening', log: [], traitCount: 0 }),
			spirit: target
		});
	}

	it('Moonrend — "While Fallen, attack another player.": the Fallen (attacking) side of a PvP combat', () => {
		const rend = faceDown(IDS.moonrend);
		const { state, red, blue } = pvp({ spirits: [rend] }, { spirits: [rend] });
		resolveEncounterCombat(state, undefined, ['Blue'], ['Red']);
		expect(canAwaken(blue, rend)).toBe(true); // Fallen attacker
		expect(canAwaken(red, rend)).toBe(false); // defender, not Fallen
	});

	it('Night Witch — "Become Corrupted while Fallen.": only a corruption while already Fallen', () => {
		const witch = faceDown(IDS.nightWitch);
		const notFallen = makePlayer({ statusLevel: 2, barrier: 1, maxBarrier: 4, spirits: [witch, spirit(2, {})] });
		takeDamage(notFallen, 1, { state: makeState(notFallen), seat: 'Red' }, []);
		expect(notFallen.statusLevel).toBe(3); // the corruption made it Fallen ...
		expect(canAwaken(notFallen, witch)).toBe(false); // ... but it was not Fallen when Corrupted
		const fallen = makePlayer({ statusLevel: 3, barrier: 1, maxBarrier: 4, spirits: [witch, spirit(2, {})] });
		takeDamage(fallen, 1, { state: makeState(fallen), seat: 'Red' }, []);
		expect(canAwaken(fallen, witch)).toBe(true);
	});

	it('Veiled Acolyte — "While Fallen, deal damage to another player.": a Fallen player makes the target lose Barrier', () => {
		const acolyte = faceDown(IDS.veiledAcolyte);
		const hit = pvp({ statusLevel: 3, spirits: [acolyte, spirit(1, { Titan: 1 })] }, {});
		resolveEncounterCombat(hit.state, undefined, ['Blue'], ['Red']);
		expect(canAwaken(hit.red, acolyte)).toBe(true);
		const notFallen = pvp({ spirits: [acolyte, spirit(1, { Titan: 1 })] }, {});
		resolveEncounterCombat(notFallen.state, undefined, ['Blue'], ['Red']);
		expect(notFallen.blue.barrier).toBeLessThan(10); // the damage was dealt ...
		expect(canAwaken(notFallen.red, acolyte)).toBe(false); // ... but not while Fallen
		const miss = pvp({ statusLevel: 3, spirits: [acolyte] }, {});
		resolveEncounterCombat(miss.state, undefined, ['Blue'], ['Red']);
		expect(canAwaken(miss.red, acolyte)).toBe(false);
	});

	it('the owner must be Fallen at the moment of awakening (the flag alone is not enough)', () => {
		for (const [id, key] of [
			[IDS.moonrend, KEYS.moonrend],
			[IDS.nightWitch, KEYS.nightWitch],
			[IDS.moonCultist, KEYS.moonCultist],
			[IDS.veiledAcolyte, KEYS.veiledAcolyte]
		] as const) {
			const target = faceDown(id);
			const player = makePlayer({ statusLevel: 3, spirits: [target] });
			recordAwakenProgress(player, id, key);
			expect(awakenCheck(player, target)).toEqual({ ok: true });
			player.statusLevel = 2; // no longer Fallen (for example, a cleanse)
			expect(awakenCheck(player, target)).toEqual({ ok: false, reason: 'fallen_required' });
		}
	});

	it('the flags are paid (cleared) when the spirit awakens', () => {
		const witch = faceDown(IDS.nightWitch);
		const player = makePlayer({ statusLevel: 3, barrier: 1, maxBarrier: 4, spirits: [witch, spirit(2, {})] });
		takeDamage(player, 1, { state: makeState(player), seat: 'Red' }, []);
		expect(canAwaken(player, witch)).toBe(true);
		const ctx = {
			...buildEffectContext({ state: makeState(player), seat: 'Red', player, trigger: 'awakening', log: [], traitCount: 0 }),
			spirit: witch
		};
		AWAKEN_HANDLERS[IDS.nightWitch].pay(ctx);
		expect(canAwaken(player, witch)).toBe(false);
	});
});
