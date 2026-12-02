import { describe, expect, it } from 'vitest';
import { makePlayer, makeState, spirit } from './testHelpers';
import { fightMonster, resolveEncounterCombat, takeDamage } from '../../combat';
import { applyTrigger } from '../apply';
import { DECISION_RESOLVERS } from '../decisions';
import { WITCH_RESTORE_KIND } from './witch';
import { buildEffectContext } from '../context';
import {
	AWAKEN_HANDLERS,
	AWAKEN_PROGRESS_KEYS as KEYS,
	AWAKEN_SPIRIT_IDS as IDS,
	recordAbyssVisitAwakenProgress,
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

describe('Night Witch — "When you Cultivate, you may restore 4 Barrier of another player\'s monster. If you do, restore 4 Barrier."', () => {
	const card = (hp: number, maxHp: number, name = 'Test Monster'): MonsterState =>
		({ id: `m-${name}`, name, hp, maxHp, damage: 4, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 }) as unknown as MonsterState;

	/** Red (the Witch's owner) Cultivates; Blue and Green hold the given monster cards. */
	function cultivate(red: Partial<PrivatePlayerState>, blueHand: MonsterState[], greenHand: MonsterState[] = []) {
		const r = makePlayer({ barrier: 3, maxBarrier: 10, spirits: [spirit(1, { 'Night Witch': 1 })], ...red });
		const b = makePlayer({ playerColor: 'Blue', monsterHand: blueHand });
		const g = makePlayer({ playerColor: 'Green', monsterHand: greenHand });
		const state = makeState(r, { Blue: b, Green: g });
		const log: string[] = [];
		applyTrigger(state, 'Red', 'onCultivate', log);
		return { state, red: r, blue: b, green: g, log };
	}
	const answer = (state: ReturnType<typeof makeState>, red: PrivatePlayerState, optionId: string) => {
		const log: string[] = [];
		const ctx = buildEffectContext({ state, seat: 'Red', player: red, trigger: 'onCultivate', log, traitCount: 0 });
		DECISION_RESOLVERS[WITCH_RESTORE_KIND](ctx, optionId);
		return log;
	};

	it('makes a card with one option for each monster of another player that lost Barrier', () => {
		const { red } = cultivate({ monsterHand: [card(1, 9, 'Mine')] }, [card(9, 9, 'Whole'), card(3, 9, 'Hurt')], [card(7, 9, 'Scratched')]);
		const decision = red.pendingDecisions.find((d) => d.kind === WITCH_RESTORE_KIND)!;
		expect(decision.options.map((o) => o.id)).toEqual(['skip', 'restore|Blue|1', 'restore|Green|0']);
		expect(decision.options[1].label).toBe("Blue's Hurt: Barrier 3 → 7 of 9. You restore 4 Barrier.");
		expect(decision.options[2].label).toBe("Green's Scratched: Barrier 7 → 9 of 9. You restore 4 Barrier.");
		expect(decision.expiresAt).toBe('benefits');
	});

	it('restoring the monster restores 4 Barrier of the owner; the other player is told', () => {
		const { state, red, blue } = cultivate({}, [card(3, 9, 'Hurt')]);
		const log = answer(state, red, 'restore|Blue|0');
		expect(blue.monsterHand![0].hp).toBe(7);
		expect(red.barrier).toBe(7);
		expect(log[0]).toBe("Night Witch: restored 4 Barrier of Blue's Hurt (7 of 9).");
		expect(blue.lastAction?.log).toEqual(["Red's Night Witch restored 4 Barrier of your Hurt (7 of 9)."]);
	});

	it('the monster never goes above its printed Barrier; the owner still restores 4', () => {
		const { state, red, blue } = cultivate({}, [card(8, 9, 'Scratched')]);
		answer(state, red, 'restore|Blue|0');
		expect(blue.monsterHand![0].hp).toBe(9);
		expect(red.barrier).toBe(7);
	});

	it('"skip" restores nothing', () => {
		const { state, red, blue } = cultivate({}, [card(3, 9, 'Hurt')]);
		answer(state, red, 'skip');
		expect(blue.monsterHand![0].hp).toBe(3);
		expect(red.barrier).toBe(3);
	});

	it('no monster of another player lost Barrier: no card and no Barrier for the owner', () => {
		const none = cultivate({ monsterHand: [card(1, 9, 'Mine')] }, [card(9, 9, 'Whole')]);
		expect(none.red.pendingDecisions).toEqual([]);
		expect(none.red.barrier).toBe(3);
		expect(none.log).toContain('Night Witch: no other player has a monster that lost Barrier — nothing to restore.');
		// The monster was whole again before the answer: nothing for the owner.
		const late = cultivate({}, [card(3, 9, 'Hurt')]);
		late.blue.monsterHand![0].hp = 9;
		expect(answer(late.state, late.red, 'restore|Blue|0')).toEqual(["Night Witch: Blue's Hurt has all its Barrier — nothing is restored."]);
		expect(late.red.barrier).toBe(3);
	});

	it('face-down Witch: no card', () => {
		const down = cultivate({ spirits: [spirit(1, { 'Night Witch': 1 }, { faceDown: true })] }, [card(3, 9, 'Hurt')]);
		expect(down.red.pendingDecisions).toEqual([]);
	});

	it('nothing at Navigation Reveal and nothing in combat any more', () => {
		const { state, red, blue } = pvp(
			{ spirits: [spirit(1, { 'Night Witch': 1 })], attackDice: [die('r1', 'basic')] },
			{ attackDice: [die('b1', 'basic'), die('b2', 'arcane')] }
		);
		applyTrigger(state, 'Red', 'onNavigate', []);
		expect(red.pendingDecisions).toEqual([]);
		const combat = resolveEncounterCombat(state, undefined, ['Blue'], ['Red']);
		expect(combat.log.some((l) => l.startsWith('Night Witch:'))).toBe(false);
		expect(blue.attackDice.map((d) => d.instanceId).sort()).toEqual(['b1', 'b2']);
		expect(red.attackDice.map((d) => d.instanceId)).toEqual(['r1']);
	});
});

describe('Moon Cultist — "When you become Corrupted, you sacrifice no spirits."', () => {
	it('a corruption: no sacrifice and no VP, whatever the count of corruptions', () => {
		const player = makePlayer({
			barrier: 1,
			maxBarrier: 4,
			spirits: [spirit(1, { 'Moon Cultist': 1 }), spirit(2, {}), spirit(3, {})]
		});
		const log: string[] = [];
		takeDamage(player, 2, { state: makeState(player), seat: 'Red' }, log);
		expect(player.victoryPoints).toBe(0);
		expect(player.pendingCorruptionDiscard ?? null).toBeNull();
		expect(log).toContain('Moon Cultist: corrupted — no spirits are sacrificed.');
		for (const count of [2, 3, 4, 6]) {
			player.corruptionCount = count;
			setCorruptionDiscardObligation(player);
			expect(player.pendingCorruptionDiscard ?? null).toBeNull();
		}
		expect(player.spirits).toHaveLength(3);
	});
	it('face-down Cultist: no VP and the full sacrifice', () => {
		const player = makePlayer({ barrier: 1, maxBarrier: 4, spirits: [spirit(1, { 'Moon Cultist': 1 }, { faceDown: true }), spirit(2, {})] });
		takeDamage(player, 2, { state: makeState(player), seat: 'Red' }, []);
		expect(player.victoryPoints).toBe(0);
		expect(player.pendingCorruptionDiscard?.count).toBe(1);
	});
});

describe('Fallen Princess — "When you deal damage to a player, reduce incoming damage by the same quantity."', () => {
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
	const acolyte = [spirit(1, { 'Fallen Princess': 1 })];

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
				`Red Fallen Princess: deals ${plain.blueLost} damage — the incoming ${plain.redLost} is reduced to ${Math.max(0, plain.redLost - plain.blueLost)}.`
			);
		}
	});
	// Assassin: 5 more in a round when a Power is used. Titan: +6 damage.
	it('deals less than it takes: only the difference lands', () => {
		const { state, red } = pvp(
			{ spirits: [spirit(1, { 'Fallen Princess': 1 }), spirit(2, { 'Moon Mercenary': 1 })], navigationPower: 'forest-bounty' },
			{ spirits: [spirit(1, { 'Caldera, the Fire Queen': 1 })], attackDice: [die('b1', 'basic')] }
		);
		const combat = resolveEncounterCombat(state, undefined, ['Blue'], ['Red']);
		const blueDealt = combat.sides.find((s) => s.seat === 'Blue')!.damageDealt;
		const redDealt = combat.sides.find((s) => s.seat === 'Red')!.damageDealt;
		expect(redDealt).toBe(5);
		expect(blueDealt).toBeGreaterThanOrEqual(6);
		expect(red.barrier).toBe(10 - (blueDealt - 5));
		expect(combat.log).toContain(`Red Fallen Princess: deals 5 damage — the incoming ${blueDealt} is reduced to ${blueDealt - 5}.`);
	});
	it('deals no damage, or is face-down: the full damage lands; no Barrier is restored any more', () => {
		const plain = fight([], [], ['exalted', 'exalted']);
		const noDamage = fight(acolyte, [], ['exalted', 'exalted']);
		expect(plain.redLost).toBeGreaterThan(0);
		expect(noDamage.redLost).toBe(plain.redLost);
		expect(noDamage.log.some((l) => l.includes('Fallen Princess'))).toBe(false);
		const plainDice = fight([], ['basic'], ['exalted', 'exalted']);
		const down = fight([spirit(1, { 'Fallen Princess': 1 }, { faceDown: true })], ['basic'], ['exalted', 'exalted']);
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

describe('Moon awaken conditions — "Navigate to the Arcane Abyss while Fallen, but don\'t fight the monster." (The Corruptor: while Corrupt or Fallen)', () => {
	const SIX = [
		[IDS.moonrend, KEYS.moonrend],
		[IDS.argentLoom, KEYS.argentLoom],
		[IDS.contessa, KEYS.contessa],
		[IDS.nightWitch, KEYS.nightWitch],
		[IDS.moonCultist, KEYS.moonCultist],
		[IDS.veiledAcolyte, KEYS.veiledAcolyte]
	] as const;

	/** The awaken check result (ok + reason) for `target`. */
	function awakenCheck(player: PrivatePlayerState, target: PlaySpirit) {
		return AWAKEN_HANDLERS[target.id].check({
			...buildEffectContext({ state: makeState(player), seat: 'Red', player, trigger: 'awakening', log: [], traitCount: 0 }),
			spirit: target
		});
	}
	/** A player who holds all seven Moon spirits face-down and ends the Location step. */
	function visit(patch: Partial<PrivatePlayerState>) {
		const spirits = [...SIX.map(([id], i) => faceDown(id, i + 1)), faceDown(IDS.shadowtaker, 7)];
		const player = makePlayer({ navigationDestination: 'Arcane Abyss', statusLevel: 3, spirits, ...patch });
		recordAbyssVisitAwakenProgress(player);
		return { player, spirits };
	}

	it('Fallen at the Abyss without a fight: all six, and The Corruptor', () => {
		const { player, spirits } = visit({});
		for (const target of spirits) expect(awakenCheck(player, target)).toEqual({ ok: true });
	});

	it('Corrupt (not Fallen): only The Corruptor', () => {
		const { player, spirits } = visit({ statusLevel: 2 });
		expect(Object.keys(player.awakenProgress)).toEqual([KEYS.shadowtaker]);
		expect(awakenCheck(player, spirits[6])).toEqual({ ok: true });
		for (const target of spirits.slice(0, 6)) expect(awakenCheck(player, target).ok).toBe(false);
	});

	it('a fight with the monster, another location, or a spirit that is not held: no flag', () => {
		expect(visit({ actionsUsedThisRound: ['combat'] }).player.awakenProgress).toEqual({});
		expect(visit({ navigationDestination: 'Forest Region' }).player.awakenProgress).toEqual({});
		expect(visit({ spirits: [] }).player.awakenProgress).toEqual({});
	});

	it('the old events do nothing: an attack, damage dealt and a corruption while Fallen set no flag', () => {
		const held = SIX.map(([id], i) => faceDown(id, i + 2));
		const hit = pvp({ statusLevel: 3, spirits: [spirit(1, { 'Caldera, the Fire Queen': 1 }), ...held] }, { spirits: held });
		resolveEncounterCombat(hit.state, undefined, ['Blue'], ['Red']);
		expect(hit.red.awakenProgress).toEqual({});
		expect(hit.blue.awakenProgress).toEqual({});
		const fallen = makePlayer({ statusLevel: 3, barrier: 1, maxBarrier: 4, spirits: [...held, spirit(9, {})] });
		takeDamage(fallen, 1, { state: makeState(fallen), seat: 'Red' }, []);
		expect(fallen.awakenProgress).toEqual({});
	});

	it('the owner must be Fallen at the moment of awakening (the flag alone is not enough)', () => {
		for (const [id, key] of SIX) {
			const target = faceDown(id);
			const player = makePlayer({ statusLevel: 3, spirits: [target] });
			expect(awakenCheck(player, target)).toEqual({ ok: false, reason: 'abyss_while_fallen_required' });
			recordAwakenProgress(player, id, key);
			expect(awakenCheck(player, target)).toEqual({ ok: true });
			player.statusLevel = 2; // no longer Fallen (for example, a cleanse)
			expect(awakenCheck(player, target)).toEqual({ ok: false, reason: 'fallen_required' });
		}
	});

	it('the flags are paid (cleared) when the spirit awakens', () => {
		const witch = faceDown(IDS.nightWitch);
		const player = makePlayer({ statusLevel: 3, navigationDestination: 'Arcane Abyss', spirits: [witch] });
		recordAbyssVisitAwakenProgress(player);
		expect(canAwaken(player, witch)).toBe(true);
		const ctx = {
			...buildEffectContext({ state: makeState(player), seat: 'Red', player, trigger: 'awakening', log: [], traitCount: 0 }),
			spirit: witch
		};
		AWAKEN_HANDLERS[IDS.nightWitch].pay(ctx);
		expect(canAwaken(player, witch)).toBe(false);
	});
});
