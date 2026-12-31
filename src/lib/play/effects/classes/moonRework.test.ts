import { describe, expect, it } from 'vitest';
import { buildRulesBrief } from '../../agents/rulesBrief';
import { loadLocalDesignCatalog } from '../../agents/catalog';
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
	recordNoLocationActionAwakenProgress,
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

describe('Night Witch — "When you Cultivate, you may restore up to 2 Barrier of another player\'s monster. If you do, restore up to 2 Barrier." (2 since 2026-12-15)', () => {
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
		expect(decision.options[1].label).toBe("Blue's Hurt: Barrier 3 → 5 of 9. You restore up to 2 Barrier.");
		expect(decision.options[2].label).toBe("Green's Scratched: Barrier 7 → 9 of 9. You restore up to 2 Barrier.");
		expect(decision.expiresAt).toBe('benefits');
	});

	it('restoring the monster restores 2 Barrier of the owner; the other player is told', () => {
		const { state, red, blue } = cultivate({}, [card(3, 9, 'Hurt')]);
		const log = answer(state, red, 'restore|Blue|0');
		expect(blue.monsterHand![0].hp).toBe(5);
		expect(red.barrier).toBe(5);
		expect(log[0]).toBe("Night Witch: restored 2 Barrier of Blue's Hurt (5 of 9).");
		expect(blue.lastAction?.log).toEqual(["Red's Night Witch restored 2 Barrier of your Hurt (5 of 9)."]);
	});

	it('the monster never goes above its printed Barrier; the owner still restores 2', () => {
		const { state, red, blue } = cultivate({}, [card(8, 9, 'Scratched')]);
		answer(state, red, 'restore|Blue|0');
		expect(blue.monsterHand![0].hp).toBe(9);
		expect(red.barrier).toBe(5);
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

describe('Moon Cultist — "When you become Corrupted, discard 2 fewer spirits." (2026-12-22)', () => {
	it('the first and second corruption cost no spirit; the third costs 1, the fourth 2', () => {
		const player = makePlayer({
			barrier: 1,
			maxBarrier: 4,
			spirits: [spirit(1, { 'Moon Cultist': 1 }), spirit(2, {}), spirit(3, {}), spirit(4, {})]
		});
		const log: string[] = [];
		takeDamage(player, 2, { state: makeState(player), seat: 'Red' }, log);
		expect(player.victoryPoints).toBe(0);
		expect(player.pendingCorruptionDiscard ?? null).toBeNull();
		expect(log).toContain('Moon Cultist: corrupted — 2 fewer spirits are discarded.');
		// Tainted, Corrupt, Fallen: 2, 3, 4 owed, 2 fewer each.
		for (const [statusBefore, owed] of [[1, 0], [2, 1], [3, 2]] as const) {
			player.pendingCorruptionDiscard = null;
			setCorruptionDiscardObligation(player, undefined, { statusBefore });
			const pending = player.pendingCorruptionDiscard as { count: number } | null | undefined;
			expect(pending?.count ?? 0).toBe(owed);
		}
		expect(player.spirits).toHaveLength(4);
	});
	it('a Fallen player with many corruptions behind it still owes 2', () => {
		const player = makePlayer({ spirits: [spirit(1, { 'Moon Cultist': 1 }), spirit(2, {}), spirit(3, {}), spirit(4, {})] });
		player.corruptionCount = 6;
		setCorruptionDiscardObligation(player, undefined, { statusBefore: 3 });
		expect(player.pendingCorruptionDiscard?.count).toBe(2);
	});
	it('face-down Cultist: no VP and the full sacrifice', () => {
		const player = makePlayer({ barrier: 1, maxBarrier: 4, spirits: [spirit(1, { 'Moon Cultist': 1 }, { faceDown: true }), spirit(2, {})] });
		takeDamage(player, 2, { state: makeState(player), seat: 'Red' }, []);
		expect(player.victoryPoints).toBe(0);
		expect(player.pendingCorruptionDiscard?.count).toBe(1);
	});
});

describe('Exiled Princess (named Moon Traitor until 2026-12-24) — "When an Evil player attacks you in [Combat], gain 1 initiative and deal 2 more damage." (2026-12-22)', () => {
	const traitor = [spirit(1, { 'Exiled Princess': 1 })];
	const moon = (faceDownMoon = false) => [spirit(1, { 'Shadow Fighter': 1 }, { origins: { Moon: 1 }, faceDown: faceDownMoon })];
	/** Red is attacked by Blue (Fallen); fires Red's combat abilities. */
	function attacked(redSpirits: PlaySpirit[], blueSpirits: PlaySpirit[], red: Partial<PrivatePlayerState> = {}) {
		const { state, red: r } = pvp({ spirits: redSpirits, ...red }, { spirits: blueSpirits });
		const log: string[] = [];
		applyTrigger(state, 'Red', 'inCombat', log, { opponent: 'Blue' });
		return { red: r, log };
	}

	it('attacked by an Evil player, with or without Moon spirits: 1 initiative and 2 more damage', () => {
		for (const blueSpirits of [moon(), moon(true), [spirit(1, { 'Fire Queen': 1 }, { origins: { 'Fire Region': 1 } })], []]) {
			const { red, log } = attacked(traitor, blueSpirits);
			expect(red.combatInitiativeBonus).toBe(1);
			expect(red.combatDamageBonus).toBe(2);
			expect(log).toContain('Exiled Princess: an Evil player attacks you — gain 1 initiative and deal 2 more damage.');
		}
	});
	it('the Evil player is at another location: nothing', () => {
		const { state, red } = pvp({ spirits: traitor }, { spirits: moon(), navigationDestination: 'Fire Region' });
		applyTrigger(state, 'Red', 'inCombat', [], { opponent: 'Blue' });
		expect(red.combatInitiativeBonus ?? 0).toBe(0);
		expect(red.combatDamageBonus).toBe(0);
	});
	it('a face-down Exiled Princess: nothing', () => {
		const { red } = attacked([spirit(1, { 'Exiled Princess': 1 }, { faceDown: true })], moon());
		expect(red.combatDamageBonus).toBe(0);
	});
	it('the owner attacks (it is Fallen, the other player Good): nothing', () => {
		const r = makePlayer({ statusLevel: 3, navigationDestination: 'Forest Region', spirits: traitor });
		const b = makePlayer({ playerColor: 'Blue', statusLevel: 0, navigationDestination: 'Forest Region', spirits: moon() });
		const state = makeState(r, { Blue: b });
		applyTrigger(state, 'Red', 'inCombat', [], { opponent: 'Blue' });
		expect(r.combatDamageBonus).toBe(0);
		expect(r.combatInitiativeBonus ?? 0).toBe(0);
	});
	it('in the fight itself the 2 damage lands on the attacker', () => {
		const fight = (redSpirits: PlaySpirit[]) => {
			const { state, blue } = pvp({ spirits: redSpirits, barrier: 40, maxBarrier: 40 }, { spirits: moon(), barrier: 40, maxBarrier: 40 });
			resolveEncounterCombat(state, undefined, ['Blue'], ['Red']);
			return 40 - blue.barrier;
		};
		expect(fight(traitor) - fight([])).toBe(2);
	});
	it('against a monster: nothing; the old damage cut is gone', () => {
		const monster = { id: 'm', name: 'Test Monster', hp: 50, maxHp: 50, damage: 4, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 } as unknown as MonsterState;
		const player = makePlayer({ barrier: 10, maxBarrier: 10, spirits: traitor, attackDice: [die('r0', 'exalted')], monsterHand: [monster] });
		fightMonster(makeState(player), 'Red', undefined, 0);
		expect(10 - player.barrier).toBe(4);
	});
});

describe('Moon awaken conditions — "While Fallen, do no actions at the Arcane Abyss." (2026-12-26; The Corruptor: the Arcane Abyss, any status; Exiled Princess since 2026-12-22: the Arcane Abyss while Good)', () => {
	// Moon Cultist left this set on 2026-12-23: it awakens by discarding another Moon spirit (below).
	const SIX = [
		[IDS.moonrend, KEYS.moonrend],
		[IDS.argentLoom, KEYS.argentLoom],
		[IDS.contessa, KEYS.contessa],
		[IDS.nightWitch, KEYS.nightWitch],
		[IDS.veiledAcolyte, KEYS.veiledAcolyte]
	] as const;

	/** The awaken check result (ok + reason) for `target`. */
	function awakenCheck(player: PrivatePlayerState, target: PlaySpirit) {
		return AWAKEN_HANDLERS[target.id].check({
			...buildEffectContext({ state: makeState(player), seat: 'Red', player, trigger: 'awakening', log: [], traitCount: 0 }),
			spirit: target
		});
	}
	/** A player who holds these Moon spirits and The Corruptor face-down and ends the Location step. */
	function visit(patch: Partial<PrivatePlayerState>) {
		const spirits = [...SIX.map(([id], i) => faceDown(id, i + 1)), faceDown(IDS.shadowtaker, 7)];
		const player = makePlayer({ navigationDestination: 'Arcane Abyss', statusLevel: 3, spirits, ...patch });
		recordNoLocationActionAwakenProgress(player);
		return { player, spirits };
	}

	it('Fallen at the Abyss without a fight: the four Fallen ones and The Corruptor; not Exiled Princess', () => {
		const { player, spirits } = visit({});
		for (const target of [...spirits.slice(0, 4), spirits[5]]) expect(awakenCheck(player, target)).toEqual({ ok: true });
		expect(awakenCheck(player, spirits[4])).toEqual({ ok: false, reason: 'good_required' });
		expect(player.awakenProgress[KEYS.veiledAcolyte]).toBeUndefined();
	});

	it('Corrupt (not Fallen): The Corruptor, and Night Witch, who needs Evil only (2026-12-27)', () => {
		const { player, spirits } = visit({ statusLevel: 2 });
		expect(Object.keys(player.awakenProgress).sort()).toEqual([KEYS.shadowtaker, KEYS.nightWitch].sort());
		expect(awakenCheck(player, spirits[5])).toEqual({ ok: true });
		expect(awakenCheck(player, spirits[3])).toEqual({ ok: true }); // Night Witch
		for (const target of [...spirits.slice(0, 3), spirits[4]]) expect(awakenCheck(player, target).ok).toBe(false);
	});

	it('Good (Pure or Tainted): only The Corruptor and Exiled Princess', () => {
		for (const statusLevel of [0, 1]) {
			const { player, spirits } = visit({ statusLevel });
			expect(Object.keys(player.awakenProgress).sort()).toEqual([KEYS.shadowtaker, KEYS.veiledAcolyte].sort());
			expect(awakenCheck(player, spirits[5])).toEqual({ ok: true });
			expect(awakenCheck(player, spirits[4])).toEqual({ ok: true });
			for (const target of spirits.slice(0, 4)) expect(awakenCheck(player, target).ok).toBe(false);
		}
	});

	it('a fight, a monster draw, the Arcane Abyss Summon or a location row, or a spirit that is not held: no flag', () => {
		expect(visit({ actionsUsedThisRound: ['combat'] }).player.awakenProgress).toEqual({});
		expect(visit({ actionsUsedThisRound: ['abyssSummonAction'] }).player.awakenProgress).toEqual({});
		const drew = makePlayer({ navigationDestination: 'Arcane Abyss', statusLevel: 3, monsterDrawRound: 4, spirits: [faceDown(IDS.nightWitch)] });
		recordNoLocationActionAwakenProgress(drew, 4);
		expect(drew.awakenProgress ?? {}).toEqual({});
		// A draw of an earlier round does not count against this visit.
		recordNoLocationActionAwakenProgress(drew, 5);
		expect(Object.keys(drew.awakenProgress)).toEqual([KEYS.nightWitch]);
		expect(visit({ actionsUsedThisRound: ['row:1'] }).player.awakenProgress).toEqual({});
		expect(visit({ navigationDestination: 'Forest Region', actionsUsedThisRound: ['row:0'] }).player.awakenProgress).toEqual({});
		expect(visit({ spirits: [] }).player.awakenProgress).toEqual({});
	});

	it('another location (2026-12-26): no flag for any of them, at any status; all need the Arcane Abyss (from 24 to 26 December the four Fallen ones took any location)', () => {
		for (const navigationDestination of ['Forest Region', 'Water Region', 'Fire Region'] as const) {
			for (const statusLevel of [0, 1, 2, 3]) {
				const { player, spirits } = visit({ navigationDestination, statusLevel });
				expect(player.awakenProgress).toEqual({});
				for (const target of spirits) expect(awakenCheck(player, target).ok).toBe(false);
			}
		}
	});

	it('the old events do nothing: an attack, damage dealt and a corruption while Fallen set no flag', () => {
		const held = SIX.map(([id], i) => faceDown(id, i + 2));
		const hit = pvp({ statusLevel: 3, spirits: [spirit(1, { 'Fire Queen': 1 }), ...held] }, { spirits: held });
		resolveEncounterCombat(hit.state, undefined, ['Blue'], ['Red']);
		expect(hit.red.awakenProgress).toEqual({});
		expect(hit.blue.awakenProgress).toEqual({});
		const fallen = makePlayer({ statusLevel: 3, barrier: 1, maxBarrier: 4, spirits: [...held, spirit(9, {})] });
		takeDamage(fallen, 1, { state: makeState(fallen), seat: 'Red' }, []);
		expect(fallen.awakenProgress).toEqual({});
	});

	it('Exiled Princess: only a Good player awakens it, once the Abyss was visited while Good (2026-12-22)', () => {
		const target = faceDown(IDS.veiledAcolyte);
		const player = makePlayer({ statusLevel: 0, spirits: [target] });
		expect(awakenCheck(player, target)).toEqual({ ok: false, reason: 'abyss_while_good_required' });
		recordAwakenProgress(player, IDS.veiledAcolyte, KEYS.veiledAcolyte);
		expect(awakenCheck(player, target)).toEqual({ ok: true });
		player.statusLevel = 1; // Tainted is Good
		expect(awakenCheck(player, target)).toEqual({ ok: true });
		// The flag alone is not enough: the owner must be Good at the moment of awakening.
		for (const statusLevel of [2, 3]) {
			player.statusLevel = statusLevel;
			expect(awakenCheck(player, target)).toEqual({ ok: false, reason: 'good_required' });
		}
	});

	// Michael, 27 December 2026: "for night witch, you just have to go to the arcane abyss while evil and do no location actions."
	it('Night Witch: Corrupt or Fallen at the visit and when she awakens; a Good owner never', () => {
		const target = faceDown(IDS.nightWitch);
		for (const statusLevel of [2, 3]) {
			const player = makePlayer({ statusLevel, spirits: [target] });
			expect(awakenCheck(player, target)).toEqual({ ok: false, reason: 'abyss_while_evil_without_actions_required' });
			recordAwakenProgress(player, IDS.nightWitch, KEYS.nightWitch);
			expect(awakenCheck(player, target)).toEqual({ ok: true });
		}
		for (const statusLevel of [0, 1]) {
			const good = makePlayer({ statusLevel, navigationDestination: 'Arcane Abyss', spirits: [target] });
			recordNoLocationActionAwakenProgress(good);
			expect(good.awakenProgress ?? {}).toEqual({});
			expect(awakenCheck(good, target)).toEqual({ ok: false, reason: 'evil_required' });
		}
	});

	it('the owner must be Fallen at the moment of awakening (the flag alone is not enough)', () => {
		for (const [id, key] of SIX.slice(0, 3)) {
			const target = faceDown(id);
			const player = makePlayer({ statusLevel: 3, spirits: [target] });
			expect(awakenCheck(player, target)).toEqual({ ok: false, reason: 'abyss_while_fallen_without_actions_required' });
			recordAwakenProgress(player, id, key);
			expect(awakenCheck(player, target)).toEqual({ ok: true });
			player.statusLevel = 2; // no longer Fallen (for example, a cleanse)
			expect(awakenCheck(player, target)).toEqual({ ok: false, reason: 'fallen_required' });
		}
	});

	it('the flags are paid (cleared) when the spirit awakens', () => {
		const witch = faceDown(IDS.nightWitch);
		const player = makePlayer({ statusLevel: 3, navigationDestination: 'Arcane Abyss', spirits: [witch] });
		recordNoLocationActionAwakenProgress(player);
		expect(canAwaken(player, witch)).toBe(true);
		const ctx = {
			...buildEffectContext({ state: makeState(player), seat: 'Red', player, trigger: 'awakening', log: [], traitCount: 0 }),
			spirit: witch
		};
		AWAKEN_HANDLERS[IDS.nightWitch].pay(ctx);
		expect(canAwaken(player, witch)).toBe(false);
	});
});

describe('Moon Cultist awakens: "Discard another Moon spirit." (Michael, 2026-12-23)', () => {
	const moon = (slot: number, name: string, down = false) => spirit(slot, {}, { name, faceDown: down, origins: { Moon: 1 } });
	const cultist = () => spirit(1, {}, { id: IDS.moonCultist, name: 'Moon Cultist', faceDown: true, origins: { Moon: 1 } });
	const ctxFor = (player: PrivatePlayerState, target: PlaySpirit, command?: unknown) => ({
		...buildEffectContext({ state: makeState(player), seat: 'Red', player, trigger: 'awakening', log: [], traitCount: 0, command }),
		spirit: target
	});
	const handler = AWAKEN_HANDLERS[IDS.moonCultist];

	it('needs another Moon spirit, awake or face-down, at any status; the Abyss visit does nothing for it', () => {
		for (const statusLevel of [0, 1, 2, 3]) {
			const alone = makePlayer({ statusLevel, navigationDestination: 'Arcane Abyss', spirits: [cultist(), spirit(2, { Beast: 1 })] });
			recordNoLocationActionAwakenProgress(alone);
			expect(alone.awakenProgress ?? {}).toEqual({});
			expect(handler.check(ctxFor(alone, alone.spirits[0]))).toEqual({ ok: false, reason: 'need_other_moon_spirit' });
			const awake = makePlayer({ statusLevel, spirits: [cultist(), moon(2, 'Dark Mystic')] });
			expect(handler.check(ctxFor(awake, awake.spirits[0]))).toEqual({ ok: true });
			const down = makePlayer({ statusLevel, spirits: [cultist(), moon(2, 'Night Witch', true)] });
			expect(handler.check(ctxFor(down, down.spirits[0]))).toEqual({ ok: true });
		}
	});

	it('one other Moon spirit: no choice to make; it is discarded', () => {
		const p = makePlayer({ spirits: [cultist(), moon(2, 'Dark Mystic'), spirit(3, { Beast: 1 })] });
		const choice = handler.discardChoice!(ctxFor(p, p.spirits[0]))!;
		expect([choice.count, choice.options.map((o) => o.label), choice.requiresSelection]).toEqual([1, ['Dark Mystic'], undefined]);
		handler.pay(ctxFor(p, p.spirits[0]));
		expect(p.queuedSpiritDiscards).toEqual([2]);
	});

	it('two other Moon spirits: the owner chooses; without a valid choice the first is taken', () => {
		const board = () => makePlayer({ spirits: [cultist(), moon(2, 'Dark Mystic'), moon(4, 'Night Witch', true)] });
		const p = board();
		const choice = handler.discardChoice!(ctxFor(p, p.spirits[0]))!;
		expect([choice.count, choice.options.map((o) => o.label), choice.requiresSelection]).toEqual([1, ['Dark Mystic', 'Night Witch'], true]);
		handler.pay(ctxFor(p, p.spirits[0], { type: 'awakenSpirit', slotIndex: 1, discardRefs: [{ kind: 'spirit', slotIndex: 4 }] }));
		expect(p.queuedSpiritDiscards).toEqual([4]);
		const auto = board();
		handler.pay(ctxFor(auto, auto.spirits[0]));
		expect(auto.queuedSpiritDiscards).toEqual([2]);
		// A spirit that is not a Moon spirit, or the Cultist itself, is no valid choice.
		for (const slotIndex of [1, 9]) {
			const bad = board();
			handler.pay(ctxFor(bad, bad.spirits[0], { type: 'awakenSpirit', slotIndex: 1, discardRefs: [{ kind: 'spirit', slotIndex }] }));
			expect(bad.queuedSpiritDiscards).toEqual([2]);
		}
	});
});

describe('the game data of 23 December 2026: Moon Cultist, World Ender, Fire Salamander', () => {
	const brief = buildRulesBrief(loadLocalDesignCatalog('data'));
	const line = (name: string) => brief.split('\n').find((l) => l.startsWith(`- ${name}; `));
	it('Moon Cultist: "Discard another Moon spirit." to awaken; its text is unchanged', () => {
		expect(line('Moon Cultist')).toBe('- Moon Cultist; 7; Moon; Moon Cultist; "Discard another Moon spirit."');
		expect(brief).toContain('- Moon Cultist: (1) When you become Corrupted, discard 2 fewer spirits.');
	});
	it('World Ender is the name of Overseer, with the new text; its awakening since 2026-12-26', () => {
		expect(line('World Ender')).toBe('- World Ender; 7; Moon; World Ender; "While Fallen, do no actions at the Arcane Abyss."');
		expect(brief).toContain('- World Ender: (1) When you corrupt another player in [Combat], gain 2 more VP.');
		expect(brief).not.toContain('Overseer');
	});
	it('Fire Salamander: the reroll only', () => {
		expect(brief).toContain('- Fire Salamander: (1) In [Combat], you may reroll your initiative dice and your attack dice once.');
		expect(brief).not.toContain('When you discard me, gain 2 Enchanted Attack Dice');
	});
});
