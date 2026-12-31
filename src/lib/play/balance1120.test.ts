/**
 * The balance changes of 20-27 November 2026 (Michael), as the one ruleset plays them now: the attack dice,
 * Rest by status, Fairy and Cursed Spirit dice, no class initiative, Battle Adept, Fighter and Cultivator
 * 1 / 2 / 3 / 5, Elementalist on Cultivate, the Difficulty 3 ability, Arcane Alchemist once a round, Sentinel,
 * Mage and the sacrifice limit. How each came about: docs/rules-history-2026-11.md.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DICE_TIER_FACES, expectedAttack, fightMonster, resetCombatFlags, rollAttack, takeDamage } from './combat';
import { applyGameCommand, monsterCardFromCatalog } from './runtime';
import { applyCultivate, applyRest, applyTrigger } from './effects/apply';
import {
	CURSED_SPIRIT_DICE_TIER,
	ELEMENTALIST_UPGRADES,
	FAIRY_DICE_TIER,
	MAGE_AWAKEN_ARCANE_DICE,
	REST_BARRIER_BY_STATUS,
	DIFFICULTY_3_STATUS_REDUCTION,
	difficulty3DamageReduction,
	difficulty3Restore,
	restBarrier
} from './rules';
import { buildRulesBrief } from './agents/rulesBrief';
import { agentLegalCommands } from './agents/actionSurface';
import { monsterFactLines } from './agents/preview';
import { canApply } from './legality';
import { enterBenefits } from './phases';
import { labelFor, monsterLine } from './agents/labels';
import { makePlayer, makeState, spirit } from './effects/classes/testHelpers';
import { loadFrozenCatalog } from './agents/catalog';
import { attackLine, renderSeatView } from './agents/view';
import { computeKillProbability } from './server/botPolicy';
import { STATUS_LADDER, type DiceTier, type GameActor, type GameCommand, type PlayCatalog } from './types';

const frozen: PlayCatalog = loadFrozenCatalog();
const dice = (...tiers: DiceTier[]) => tiers.map((tier, i) => ({ instanceId: `d${i}`, tier }));
const avg = (f: number[]) => f.reduce((a, b) => a + b, 0) / f.length;
const monster = (hp: number, damage: number, initiative: number) =>
	({ id: 'm', name: 'Test Monster', hp, maxHp: hp, damage, initiative, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 }) as never;
const tenBasic = () => dice(...Array<DiceTier>(10).fill('basic'));
const rune = { slotIndex: 1, hasRune: true, id: 'forest', name: 'Forest Rune', type: 'rune' } as never;

/** The printed text of class `name` at `count` in the game data. */
const CLASSES = JSON.parse(readFileSync('data/classes.json', 'utf8')) as {
	name: string;
	effect_schema: { count: number | string; effects: { description: string }[] }[];
}[];
const classText = (name: string, count: number | string) =>
	CLASSES.find((c) => c.name === name)!.effect_schema.find((t) => t.count === count)!.effects[0].description;

describe('attack dice: Basic 0.33, Enchanted 0.5, Exalted 1.5, Arcane 2', () => {
	it('has six faces per die and those averages', () => {
		expect(DICE_TIER_FACES).toEqual({
			basic: [0, 0, 0, 0, 1, 1],
			enchanted: [0, 0, 0, 1, 1, 1],
			exalted: [1, 1, 1, 2, 2, 2],
			arcane: [0, 0, 1, 3, 3, 5]
		});
		expect((['basic', 'enchanted', 'exalted', 'arcane'] as DiceTier[]).map((t) => Math.round(avg(DICE_TIER_FACES[t]) * 100) / 100)).toEqual([0.33, 0.5, 1.5, 2]);
	});
	it('a player sees the average, and the rules text lists the faces', () => {
		const p = makePlayer({ attackDice: dice('basic', 'basic', 'basic', 'enchanted', 'enchanted', 'enchanted', 'enchanted', 'enchanted', 'enchanted', 'exalted') });
		expect(expectedAttack(p)).toBeCloseTo(5.5);
		const q = makePlayer({ attackDice: dice('basic', 'basic', 'enchanted', 'exalted', 'arcane') });
		expect(attackLine(q as never)).toContain('average 4.7 damage');
		expect(buildRulesBrief(frozen)).toContain('basic 0,0,0,0,1,1; enchanted 0,0,0,1,1,1; exalted 1,1,1,2,2,2; arcane 0,0,1,3,3,5');
	});
	it('rolls: Basic 0 or 1, Enchanted 0 or 1, Exalted 1 or 2, Arcane 0, 1, 3 or 5', () => {
		const rolls = (tier: DiceTier) => {
			const state = makeState(makePlayer({ attackDice: dice(tier) }));
			const seen = new Set<number>();
			for (let i = 0; i < 300; i += 1) seen.add(rollAttack(state, state.players.Red!));
			return [...seen].sort((a, b) => a - b);
		};
		expect(rolls('basic')).toEqual([0, 1]);
		expect(rolls('enchanted')).toEqual([0, 1]);
		expect(rolls('exalted')).toEqual([1, 2]);
		expect(rolls('arcane')).toEqual([0, 1, 3, 5]);
	});
});

describe('no class gives initiative: Beast, Fighter, Monk and Paladin', () => {
	const fire = (traits: Record<string, number>) => {
		const p = makePlayer({ spirits: [spirit(1, traits)] });
		const log: string[] = [];
		resetCombatFlags(p);
		applyTrigger(makeState(p), 'Red', 'inCombat', log);
		return { damage: p.combatDamageBonus, initiative: p.initiative, dice: 1 + (p.extraInitiativeDice ?? 0), reduction: p.damageReduction ?? 0, log: log.join(' | ') };
	};
	it('Beast: 1 damage per Beast trait and no initiative', () => {
		const r = fire({ Beast: 4 });
		expect([r.damage, r.initiative]).toEqual([4, 0]);
		expect(r.log).toContain('Gained +4 combat damage');
		expect(r.log).not.toContain('initiative');
	});
	it('Fighter gives none; Monk still takes 2 less damage; a Paladin in combat changes nothing', () => {
		expect(fire({ Beast: 4, Fighter: 5 }).initiative).toBe(0);
		expect(fire({ 'Mountain Monk': 1 })).toMatchObject({ initiative: 0, dice: 1, reduction: 2 });
		expect(fire({ 'Ash Paladin': 1 })).toMatchObject({ initiative: 0, dice: 1, reduction: 0, log: '' });
	});
});

describe('Rest restores 4 / 3 / 3 / 2 Barrier at Pure / Tainted / Corrupt / Fallen', () => {
	/** Barrier restored by one Rest at `statusLevel`, from 0 of Max Barrier 9. */
	const restored = (statusLevel: number, maxBarrier = 9) => {
		const p = makePlayer({ barrier: 0, maxBarrier, brokenBarrier: maxBarrier, statusLevel });
		applyRest(makeState(p), 'Red', []);
		return p.barrier;
	};
	// (2026-12-23: Tainted restores 3, it was 4. Michael: "reduce tainted's rest barrier by 1".)
	it('restores 4, 3, 3, 2 by status', () => {
		expect([0, 1, 2, 3].map((s) => restored(s))).toEqual([4, 3, 3, 2]);
		expect(REST_BARRIER_BY_STATUS).toEqual([4, 3, 3, 2]);
		expect([0, 1, 2, 3].map((s) => restBarrier(s))).toEqual([4, 3, 3, 2]);
	});
	it('never goes above Max Barrier', () => {
		expect(restored(0, 3)).toBe(3);
	});
	it('the rules text names the numbers', () => {
		expect(buildRulesBrief(frozen)).toContain('restores Barrier by your status (Pure 4, Tainted 3, Corrupt 3, Fallen 2; never above your Max Barrier)');
	});
});

describe('Fairy: no dice when it awakens any more (reworked 2026-12-26; until then Enchanted dice for spirits of its origin)', () => {
	it('the awakening of Forest Fairy gives no dice, no upgrade and no initiative (her gain comes when you encounter a player; fairy.test.ts)', () => {
		const p = makePlayer({
			attackDice: ['basic', 'basic'].map((tier, i) => ({ instanceId: `d${i}`, tier })) as never,
			spirits: [
				spirit(1, { 'Forest Fairy': 1 }, { origins: { Floral: 1 } }),
				spirit(2, { Fighter: 1 }, { origins: { Floral: 1 } }),
				spirit(3, { 'Hero Mintyheart': 1 }, { origins: { Floral: 1 } })
			]
		});
		applyTrigger(makeState(p), 'Red', 'awakening', [], { command: { slotIndex: 1 } });
		expect({ tiers: p.attackDice.map((d) => d.tier).join(','), initiative: p.initiative }).toEqual({ tiers: 'basic,basic', initiative: 0 });
		// the tier of the old Fairy text; a card of that text still open in a running game uses it
		expect(FAIRY_DICE_TIER).toBe('enchanted');
	});
});

describe('Cursed Spirit: the dice of the Tainted reward are Basic', () => {
	const actor: GameActor = { memberId: 'host', role: 'host', displayName: 'Host', seatColor: 'Red' };
	/** Two Cursed Spirits, Tainted this round; the claim takes `maxBarrier` units as Max Barrier and the rest as dice. */
	const claim = (maxBarrier: number) => {
		const p = makePlayer({ maxBarrier: 6, spirits: [spirit(1, { 'Cursed Spirit': 2 })], becameTaintedThisRound: true });
		const state = makeState(p);
		state.status = 'active';
		enterBenefits(state);
		state.phase = 'benefits';
		const command: GameCommand = { type: 'resolveAwakenReward', taintedMaxBarrier: maxBarrier };
		const label = labelFor(command, state as never, 'Red', frozen);
		const result = applyGameCommand(state, actor, command, frozen);
		if (!result.ok) throw new Error(result.error.message);
		const after = result.state.players.Red!;
		return { tiers: after.attackDice.map((d) => d.tier).join(','), maxBarrier: after.maxBarrier, label };
	};
	it('gives Basic dice, one per Cursed Spirit', () => {
		const all = claim(0);
		expect(all.tiers).toBe('basic,basic');
		expect(all.label).toContain('2 Basic dice');
		expect(CURSED_SPIRIT_DICE_TIER).toBe('basic');
	});
	it('keeps the choice of Max Barrier', () => {
		expect(claim(1)).toMatchObject({ tiers: 'basic', maxBarrier: 7 });
	});
});

describe('Hero Zarek: a fight gives no attack dice and (since 15 December 2026) no Max Barrier', () => {
	const fire = (combat: { dealt: number; overkill: number; killed: boolean }) => {
		const p = makePlayer({ spirits: [spirit(1, { 'Hero Zarek': 1 })] });
		const before = p.maxBarrier;
		applyTrigger(makeState(p), 'Red', 'onMonsterKill', [], { combat });
		return { dice: p.attackDice.map((d) => d.tier).join(','), maxBarrier: p.maxBarrier - before };
	};
	it('a failed kill gives nothing, and so does a kill with damage to spare', () => {
		expect(fire({ dealt: 1, overkill: 0, killed: false })).toEqual({ dice: '', maxBarrier: 0 });
		expect(fire({ dealt: 9, overkill: 2, killed: true })).toEqual({ dice: '', maxBarrier: 0 });
		expect(fire({ dealt: 8, overkill: 1, killed: true })).toEqual({ dice: '', maxBarrier: 0 });
		expect(fire({ dealt: 7, overkill: 0, killed: true })).toEqual({ dice: '', maxBarrier: 0 });
	});
});

describe('Fighter and Cultivator: 1 / 2 / 3 / 5 at 2 / 3 / 4 / 5', () => {
	const fighters = (n: number) => makePlayer({ spirits: [spirit(1, { Fighter: n })] });
	const cultivators = (n: number) => makePlayer({ maxBarrier: 0, barrier: 0, spirits: [spirit(1, { Cultivator: n })] });
	const restDice = (n: number) => { const p = fighters(n); applyRest(makeState(p), 'Red', []); return p.attackDice.length; };
	const maxBarrier = (n: number) => { const p = cultivators(n); applyRest(makeState(p), 'Red', []); return p.maxBarrier; };
	it('Fighter on Rest: 1, 2, 3, 5 Basic dice at 2, 3, 4, 5 (the Spirit Augment at 5 stays)', () => {
		expect([1, 2, 3, 4, 5].map((n) => restDice(n))).toEqual([0, 1, 2, 3, 5]);
		const p = fighters(5), log: string[] = [];
		applyRest(makeState(p), 'Red', log);
		expect(p.attackDice.every((d) => d.tier === 'basic')).toBe(true);
		expect(log.join(' ')).toMatch(/augment/i);
	});
	it('Cultivator on Rest (since 2026-12-17): 1, 2, 3, 5 Max Barrier at 2, 3, 4, 5', () => {
		expect([1, 2, 3, 4, 5].map((n) => maxBarrier(n))).toEqual([0, 1, 2, 3, 5]);
	});
	it('the class texts in the game data say so', () => {
		expect(classText('Fighter', 4)).toBe('When you Rest, gain 3 Basic Attack Dice.');
		expect(classText('Fighter', 5)).toContain('gain 5 Basic Attack Dice and 1 of any [Spirit Augment]');
		expect(classText('Cultivator', 4)).toBe('When you Rest, gain 3 [Barrier] tokens.');
		expect(classText('Cultivator', 5)).toBe('When you Rest, gain 5 [Barrier] tokens and 1 [Rune] of your choice.');
	});
});

describe('Elementalist: on Cultivate, 1 / 2 / 3 / 5 upgrades at 2 / 3 / 4 / 5', () => {
	type Act = typeof applyCultivate;
	/** Dice above Basic after one `act` (each upgrade lifts one Basic die to Enchanted while Basic dice remain). */
	const after = (n: number, act: Act, mats: never[] = []) => {
		const p = makePlayer({ attackDice: tenBasic(), spirits: [spirit(1, { Elementalist: n })], mats });
		act(makeState(p), 'Red', []);
		return p.attackDice.filter((d) => d.tier !== 'basic').length;
	};
	it('a Cultivate upgrades 1 / 2 / 3 / 5 at 2 / 3 / 4 / 5 Elementalists, none at 1; a Rest upgrades nothing', () => {
		expect([1, 2, 3, 4, 5, 6].map((n) => after(n, applyCultivate))).toEqual([0, 1, 2, 3, 5, 5]);
		expect([2, 3, 4, 5].map((n) => after(n, applyRest))).toEqual([0, 0, 0, 0]);
		expect(ELEMENTALIST_UPGRADES).toEqual([1, 2, 3, 5]);
	});
	it('the step at 5 needs no held item (Michael, 2026-12-03): 5 upgrades with a rune, and with nothing', () => {
		expect(after(5, applyCultivate)).toBe(5);
		expect(after(5, applyCultivate, [rune])).toBe(5);
		expect(after(4, applyCultivate)).toBe(3);
	});
	it('a monster kill upgrades nothing', () => {
		const p = makePlayer({ attackDice: tenBasic(), spirits: [spirit(1, { Elementalist: 5 })] });
		applyTrigger(makeState(p), 'Red', 'onMonsterKill', [], { combat: { dealt: 5, overkill: 0, killed: true, monsterDifficulty: 3 } });
		expect(p.attackDice.every((d) => d.tier === 'basic')).toBe(true);
	});
	it('upgrades the lowest die first', () => {
		const p = makePlayer({ attackDice: dice('basic', 'enchanted', 'enchanted', 'exalted'), spirits: [spirit(1, { Elementalist: 3 })] });
		applyCultivate(makeState(p), 'Red', []);
		// Two upgrades: the Basic die first, then one of the Enchanted dice.
		expect(p.attackDice.map((d) => d.tier).sort()).toEqual(['enchanted', 'enchanted', 'exalted', 'exalted']);
	});
	it('ten Basic dice are ten Exalted dice after 4 Cultivates at 5 Elementalists', () => {
		const p = makePlayer({ attackDice: tenBasic(), spirits: [spirit(1, { Elementalist: 5 })] });
		for (let i = 0; i < 3; i++) applyCultivate(makeState(p), 'Red', []);
		expect(p.attackDice.every((d) => d.tier === 'exalted')).toBe(false);
		applyCultivate(makeState(p), 'Red', []);
		expect(p.attackDice.every((d) => d.tier === 'exalted')).toBe(true);
	});
	it('Stone Keeper has 2 Elementalist traits (Michael, 2026-12-23: "stone keeper should have 2 elementalist traits instead of one")', () => {
		const spirits = JSON.parse(readFileSync('data/hex_spirits.json', 'utf8')) as { name: string; traits: { class_ids: string[] } }[];
		const elementalist = (JSON.parse(readFileSync('data/classes.json', 'utf8')) as { id: string; name: string }[]).find((c) => c.name === 'Elementalist')!.id;
		expect(spirits.find((s) => s.name === 'Stone Keeper')!.traits.class_ids).toEqual([elementalist, elementalist]);
		expect(spirits.find((s) => s.name === 'Mushroom Druid')!.traits.class_ids).toEqual([elementalist]);
	});
	it('Hearth Spirit has 2 Cultivator traits (Michael, 2026-12-25: "give heart spirit 2 cultiuvator traits instead of 1")', () => {
		const spirits = JSON.parse(readFileSync('data/hex_spirits.json', 'utf8')) as { name: string; traits: { class_ids: string[] } }[];
		const cultivator = (JSON.parse(readFileSync('data/classes.json', 'utf8')) as { id: string; name: string }[]).find((c) => c.name === 'Cultivator')!.id;
		expect(spirits.find((s) => s.name === 'Hearth Spirit')!.traits.class_ids).toEqual([cultivator, cultivator]);
		expect(spirits.find((s) => s.name === 'River Guide')!.traits.class_ids).toEqual([cultivator]);
	});
	it('the class texts in the game data say Cultivate', () => {
		expect(classText('Elementalist', 2)).toBe('When you [Cultivate], upgrade your weakest attack dice.');
		expect(classText('Elementalist', 4)).toBe('When you [Cultivate], upgrade your weakest attack dice 3 times.');
		expect(classText('Elementalist', 5)).toBe('When you [Cultivate], upgrade your weakest attack dice 5 times.');
	});
});

describe('a card with a restore ability restores Barrier after a fight it survives (Difficulty 3 from 22 Nov to 20 Dec 2026; no card has it now)', () => {
	const d3 = (hp: number, restore?: number) => ({ ...(monster(hp, 5, 100) as object), difficulty: 3, ...(restore ? { restoreAfterCombat: restore } : {}) }) as never;
	/** A player with `beast` Beast traits and no dice deals exactly `beast` damage; Barrier 20 so the hit of 5 never corrupts. */
	const fighter = (beast: number, card: never) => makePlayer({ barrier: 20, maxBarrier: 20, spirits: [spirit(1, { Beast: beast })], monsterHand: [card] });
	it('only the damage beyond 5 stays on the card: 9 damage needs three fights against Barrier 16', () => {
		const p = fighter(9, d3(16, 5)), state = makeState(p);
		const first = fightMonster(state, 'Red')!;
		expect(first.killed).toBe(false);
		expect(first.fought!.hp).toBe(12); // 16 - 9 = 7, then 5 back
		expect(first.log.some((l) => l.includes('restores 5 Barrier (12/16)'))).toBe(true);
		expect(p.monsterHand![0].hp).toBe(12);
		expect(fightMonster(state, 'Red')!.fought!.hp).toBe(8);
		expect(fightMonster(state, 'Red')!.killed).toBe(true);
		expect(p.monsterHand).toHaveLength(0);
	});
	it('a fight that deals 5 or less makes no progress, and the Barrier never goes above the printed one', () => {
		const p = fighter(5, d3(16, 5)), state = makeState(p);
		expect(fightMonster(state, 'Red')!.fought!.hp).toBe(16);
		const q = fighter(3, d3(16, 5));
		expect(fightMonster(makeState(q), 'Red')!.fought!.hp).toBe(16);
	});
	it('a card without the ability keeps all its damage', () => {
		const p = fighter(9, d3(16));
		expect(fightMonster(makeState(p), 'Red')!.fought!.hp).toBe(7);
	});
	it('no card has the ability since 20 December 2026 (Difficulty 3 has Barrier 30 in its place); the players read nothing about it', () => {
		const m = (stage: number, permanent = false) => ({ id: `m${stage}`, name: 'M', damage: 5, barrier: 16, rewardTrack: [], dicePool: [], chooseAmount: 0, stage, order: 1, ...(permanent ? { permanent: true } : {}) }) as never;
		expect(difficulty3Restore(3)).toBe(0);
		expect(difficulty3Restore(2)).toBe(0);
		expect(monsterCardFromCatalog(m(3), frozen).restoreAfterCombat).toBeUndefined();
		expect(monsterCardFromCatalog(m(2), frozen).restoreAfterCombat).toBeUndefined();
		expect(monsterCardFromCatalog(m(3, true), frozen).restoreAfterCombat).toBeUndefined();
		expect(monsterLine(monsterCardFromCatalog(m(3), frozen))).not.toContain('restores');
		expect(monsterLine(monsterCardFromCatalog(m(2), frozen))).not.toContain('restores');
		expect(buildRulesBrief(frozen)).not.toContain('DIFFICULTY 3 ABILITY');
	});
});

describe('Hero Nyra: on Rest, 1 Spirit Augment or 3 spirits for 1 Exalted die (Michael, 2026-12-21)', () => {
	it('Cultivate offers nothing; Rest makes the card', () => {
		const aug = (slot: number, runeId: string) => ({ spiritSlotIndex: slot, runeId, className: 'Beast', classId: 'beast' }) as never;
		const p = makePlayer({ spirits: [spirit(1, { 'Hero Nyra': 1 })], spiritAugmentAttachments: [aug(1, 'r1')] });
		const state = makeState(p);
		applyCultivate(state, 'Red', []);
		expect(p.pendingDecisions).toHaveLength(0);
		applyRest(state, 'Red', []);
		expect(p.pendingDecisions.filter((d) => d.kind === 'nyraRest')).toHaveLength(1);
	});
	it('the class text in the game data says it', () => {
		expect(classText('Hero Nyra', 1)).toBe('If you are Good, when you [Rest], you may discard 1 [Spirit Augment] or 3 spirits to gain 1 Exalted Attack Dice.');
	});
});

describe('Fairy awakening cost: 1 rune of its own type (Michael, 2026-12-20), with another player in the location (2026-12-26)', () => {
	const RUNES: Record<string, string> = {
		'Fire Fairy': '480cd5f7-adea-481d-8ea9-aad776599d7b',
		'Forest Fairy': '34b2a963-f8c6-4fc0-8272-ddc50b0036a8',
		'Water Fairy': '5eba8681-16b8-4563-b017-22c80a84b35b'
	};
	it('each Fairy in the game data discards one rune of its type while another player is in the location, not Cultivate', () => {
		const spirits = JSON.parse(readFileSync(new URL('../../../data/hex_spirits.json', import.meta.url), 'utf8')) as { name: string; awaken_condition: unknown }[];
		const fairies = spirits.filter((s) => s.name in RUNES);
		expect(fairies).toHaveLength(3);
		for (const f of fairies)
			expect(f.awaken_condition).toEqual({ type: 'text', text: `Discard 1 ${f.name.split(' ')[0]} Rune while you are in the same location as another player.` });
	});
	it('no Arcane spirit but the Fairies awakens for fewer than 2 runes (Michael, 2026-12-21: "increase the min rune cost of all arcane spirits to 2", "except for fairies")', () => {
		const spirits = JSON.parse(readFileSync(new URL('../../../data/hex_spirits.json', import.meta.url), 'utf8')) as { name: string; cost: number; awaken_condition: { type: string; rune_ids?: string[] } | null }[];
		const cheap = spirits.filter((s) => !(s.name in RUNES) && s.cost >= 7 && s.awaken_condition?.type === 'rune_cost' && (s.awaken_condition.rune_ids ?? []).length < 2);
		expect(cheap.map((s) => s.name)).toEqual([]);
	});
});

describe('Star Aligner (Aureate Mage until 2026-12-26): 1 Arcane die on its awakening (Michael, 2026-12-26: "on awaken gain 1 arcane attack"; 2 from 2026-12-03: "remove 1 dice from aureate mage"; 3 since 2026-11-22)', () => {
	it('gives no die since 27 December 2026 ("remove the arcane attack dice that it gives"); the class text has no such sentence', () => {
		const p = makePlayer({ attackDice: [], spirits: [spirit(1, { 'Star Aligner': 1 })] });
		applyTrigger(makeState(p), 'Red', 'awakening', [], { command: { type: 'awakenSpirit', slotIndex: 1 } as never });
		expect(p.attackDice).toEqual([]);
		expect(MAGE_AWAKEN_ARCANE_DICE).toBe(0);
		expect(classText('Star Aligner', 1)).toBe("In [Combat], when your side's rolled attack dice values sum to an even number, double your side's dice damage.");
	});
});

describe('the sacrifice of a corruption is read from the status token: Pure 1, Tainted 2, Corrupt 3, Fallen 4 (Michael, 2026-12-30, on Nox: "3 spirits, as on the token"; 2026-11-26: "after the last sacriface, it stops at 4")', () => {
	/** A player at `statusLevel` with `spirits` spirits and `count` corruptions so far takes a hit that corrupts: points lost and spirits owed. */
	const corruptAgain = (count: number, spirits: number, statusLevel = 3) => {
		const p = makePlayer({
			statusLevel, statusToken: STATUS_LADDER[statusLevel], barrier: 2, maxBarrier: 6, victoryPoints: 20, corruptionCount: count,
			spirits: Array.from({ length: spirits }, (_, i) => spirit(i + 1, { 'Hero Mintyheart': 1 }))
		} as never);
		const log: string[] = [];
		const r = takeDamage(p, 9, undefined, log);
		return { corrupted: r.corrupted, lost: 20 - p.victoryPoints, owed: p.pendingCorruptionDiscard?.count ?? 0, count: p.corruptionCount };
	};
	it('a Fallen player owes 4 every time, whatever the number of corruptions before', () => {
		expect(corruptAgain(3, 0)).toEqual({ corrupted: true, lost: 4, owed: 0, count: 4 });
		expect(corruptAgain(4, 0)).toEqual({ corrupted: true, lost: 4, owed: 0, count: 5 });
		expect(corruptAgain(5, 0)).toEqual({ corrupted: true, lost: 4, owed: 0, count: 6 });
		// Spirits are paid first: 3 spirits and 4 owed leave 1 point to lose.
		expect(corruptAgain(5, 3)).toEqual({ corrupted: true, lost: 1, owed: 3, count: 6 });
		expect(corruptAgain(1, 7)).toEqual({ corrupted: true, lost: 0, owed: 4, count: 2 });
	});
	it('before Fallen the token of the status decides, not the count: Pure 1, Tainted 2, Corrupt 3', () => {
		expect(corruptAgain(0, 7, 0)).toEqual({ corrupted: true, lost: 0, owed: 1, count: 1 });
		expect(corruptAgain(1, 7, 1)).toEqual({ corrupted: true, lost: 0, owed: 2, count: 2 });
		expect(corruptAgain(2, 7, 2)).toEqual({ corrupted: true, lost: 0, owed: 3, count: 3 });
		// Nox starts Corrupt with no corruption behind it: 3 at the first one, and 4 from then on.
		expect(corruptAgain(0, 7, 2)).toEqual({ corrupted: true, lost: 0, owed: 3, count: 1 });
		expect(corruptAgain(1, 7, 3)).toEqual({ corrupted: true, lost: 0, owed: 4, count: 2 });
		// A status that was lowered again (a count of 3, but Pure): the Pure token, 1.
		expect(corruptAgain(3, 7, 0)).toEqual({ corrupted: true, lost: 0, owed: 1, count: 4 });
		// Before Fallen, a part that cannot be paid is forgiven: no points lost.
		expect(corruptAgain(0, 1, 2)).toEqual({ corrupted: true, lost: 0, owed: 1, count: 1 });
	});
	it('the rules text says so', () => {
		const brief = buildRulesBrief(frozen);
		expect(brief).toContain('1 if you were Pure, 2 if Tainted, 3 if Corrupt, 4 if Fallen (it is not a count of your corruptions)');
		expect(brief).toContain("Nox's first corruption happens while Corrupt, so it costs 3 spirits, and every later one (Fallen) costs 4.");
		// Nox's Barrier is the usual 4/4; the line must not say "every other player" (Myrtle starts 6/6, Illumina 1/1).
		expect(brief).toContain('with Barrier 4/4 (Max Barrier 4), the usual start,');
		expect(brief).not.toContain('like every other player');
	});
});

describe('a Difficulty 3 monster takes 2 less damage from a Corrupt player and 5 less from a Fallen player (Michael, 2026-12-05)', () => {
	const actor: GameActor = { memberId: 'host', role: 'host', displayName: 'Host', seatColor: 'Red' };
	const FIGHT: GameCommand = { type: 'startCombat', handIndex: 0 };
	const STATUS = ['Pure', 'Tainted', 'Corrupt', 'Fallen'] as const;
	const OTHER_SEATS = ['Blue', 'Green', 'Yellow'] as const;
	/** A catalog card of Difficulty `stage` (Barrier 16, hit 5); `permanent`: the Abyss Lurker. */
	const m = (stage: number, permanent = false) => ({ id: `m${stage}`, name: 'M', damage: 5, barrier: 16, rewardTrack: [], dicePool: [], chooseAmount: 0, stage, order: 1, ...(permanent ? { permanent: true } : {}) }) as never;
	const card = (stage: number, permanent = false) => monsterCardFromCatalog(m(stage, permanent), frozen);
	/** The same card without its Barrier restore, so the Barrier it is left with shows the damage of the fight. */
	const bare = (stage: number, permanent = false) => {
		const { restoreAfterCombat: _, ...rest } = card(stage, permanent);
		return rest as ReturnType<typeof card>;
	};
	/** Red at the Arcane Abyss in the Location step, `beast` Beast traits and no dice (exactly `beast` damage), holding `held`.
	 *  `others`: the statuses of the other players (Blue, Green, Yellow), by default one Pure player. */
	const atAbyss = (
		statusLevel: number,
		held: ReturnType<typeof card>,
		opts: { barrier?: number; mystic?: boolean; beast?: number; others?: number[] } = {}
	) => {
		const spirits = [spirit(1, { Beast: opts.beast ?? 9 }), ...(opts.mystic ? [spirit(2, { Mystic: 2 })] : [])];
		const p = makePlayer({ barrier: opts.barrier ?? 20, maxBarrier: 20, statusLevel, statusToken: STATUS[statusLevel], spirits, monsterHand: [held], navigationDestination: 'Arcane Abyss' });
		const others = Object.fromEntries(
			(opts.others ?? [0]).map((level, i) => [OTHER_SEATS[i], makePlayer({ playerColor: OTHER_SEATS[i], statusLevel: level, statusToken: STATUS[level] })])
		);
		const state = makeState(p, others);
		Object.assign(state, { status: 'active', phase: 'location', round: 1, seats: {}, bags: { monsters: { contents: [] } } });
		return state;
	};
	const fight = (state: ReturnType<typeof atAbyss>) => applyGameCommand(state, actor, FIGHT, frozen);

	it('the reduction by status: Pure 0, Tainted 0, Corrupt 2, Fallen 5; only on a card that carries the rule', () => {
		expect(DIFFICULTY_3_STATUS_REDUCTION).toEqual([0, 0, 2, 5]);
		expect([0, 1, 2, 3].map((level) => difficulty3DamageReduction(level, card(3)))).toEqual([0, 0, 2, 5]);
		expect([0, 1, 2, 3].map((level) => difficulty3DamageReduction(level, card(2)))).toEqual([0, 0, 0, 0]);
		expect(difficulty3DamageReduction(3, null)).toBe(0);
	});
	it('the card carries the rule: Difficulty 3 deck cards only, not Difficulty 1 and 2, not the permanent monster', () => {
		expect(card(3).statusDamageReduction).toBe(true);
		expect(card(1).statusDamageReduction).toBeUndefined();
		expect(card(2).statusDamageReduction).toBeUndefined();
		expect(card(3, true).statusDamageReduction).toBeUndefined();
		expect('fallenCannotFight' in card(3)).toBe(false);
	});
	it('9 damage: Pure and Tainted deal 9, Corrupt 7, Fallen 4, with a log line', () => {
		const dealt = [0, 1, 2, 3].map((level) => fightMonster(atAbyss(level, bare(3)), 'Red', frozen)!);
		expect(dealt.map((r) => r.playerDamage)).toEqual([9, 9, 7, 4]);
		expect(dealt.map((r) => r.fought!.hp)).toEqual([7, 7, 9, 12]);
		expect(dealt[2].log).toContain('M: you are Corrupt — you deal 2 less damage to it (9 becomes 7).');
		expect(dealt[3].log).toContain('M: you are Fallen — you deal 5 less damage to it (9 becomes 4).');
		expect(dealt[0].log.some((l) => l.includes('less damage'))).toBe(false);
	});
	it('through the real command (no restore since 20 December 2026): Corrupt 16 → 9, Fallen 16 → 12', () => {
		const hpAfter = (level: number) => {
			const result = fight(atAbyss(level, card(3)));
			expect(result.ok).toBe(true);
			return result.ok ? result.state.players.Red!.monsterHand![0].hp : -1;
		};
		expect([0, 1, 2, 3].map(hpAfter)).toEqual([7, 7, 9, 12]);
	});
	it('never below 0: a Fallen player with 3 damage deals 0', () => {
		const r = fightMonster(atAbyss(3, bare(3), { beast: 3 }), 'Red', frozen)!;
		expect(r.playerDamage).toBe(0);
		expect(r.fought!.hp).toBe(16);
		expect(r.log).toContain('M: you are Fallen — you deal 5 less damage to it (3 becomes 0).');
	});
	it('the status at the start of the fight counts: a Corrupt player made Fallen by this fight deals 2 less, not 5', () => {
		// Barrier 3 against a hit of 5: corrupted. Mystic (2): 1 initiative, so both attack at the same time.
		const state = atAbyss(2, bare(3), { barrier: 3, mystic: true });
		const r = fightMonster(state, 'Red', frozen)!;
		expect(r.corrupted).toBe(true);
		expect(state.players.Red!.statusLevel).toBe(3);
		expect(r.playerDamage).toBe(7);
		expect(r.log).toContain('M: you are Corrupt — you deal 2 less damage to it (9 becomes 7).');
	});
	it('the permanent monster and a Difficulty 2 card take full damage from a Fallen player', () => {
		for (const held of [bare(2), bare(3, true)]) {
			const r = fightMonster(atAbyss(3, held), 'Red', frozen)!;
			expect(r.playerDamage).toBe(9);
			expect(r.fought!.hp).toBe(7);
		}
	});
	it('a card without any field (an older saved game) takes full damage; a card with the former mark takes the reduction', () => {
		const { statusDamageReduction: _, ...old } = bare(3);
		expect(fightMonster(atAbyss(3, old as ReturnType<typeof card>), 'Red', frozen)!.playerDamage).toBe(9);
		const marked = { ...old, fallenCannotFight: true as const };
		expect(fightMonster(atAbyss(3, marked as ReturnType<typeof card>), 'Red', frozen)!.playerDamage).toBe(4);
	});
	it('everyone may start the fight: a Fallen player with Good players in the game fights a Difficulty 3 card', () => {
		for (const others of [[0], [1, 0], [2, 3], []]) {
			const state = atAbyss(3, card(3), { others });
			expect(canApply(state, actor, FIGHT, frozen)).not.toBe(false);
			expect(agentLegalCommands(state, 'Red', frozen).commands.some((c) => c.type === 'startCombat')).toBe(true);
			const result = fight(state);
			expect(result.ok).toBe(true);
		}
	});
	it('the kill estimates count it: no kill for a Fallen player 9 against Barrier 6, a sure kill for a Pure one', () => {
		const small = { ...bare(3), hp: 6, maxHp: 6 };
		expect(computeKillProbability(atAbyss(0, small), 'Red', frozen, { monster: small })).toBe(1);
		expect(computeKillProbability(atAbyss(3, small), 'Red', frozen, { monster: small })).toBe(0);
		expect(computeKillProbability(atAbyss(2, small), 'Red', frozen, { monster: small })).toBe(1);
	});
	it('the players are told: the card line, the briefing, the engine facts and the seat view', () => {
		expect(monsterLine(card(3))).toContain('; a Corrupt player deals 2 less damage to it, a Fallen player 5 less (not while every player is Evil)');
		expect(monsterLine(card(2))).not.toContain('less damage');
		expect(monsterLine(card(3, true))).not.toContain('less damage');
		const brief = buildRulesBrief(frozen);
		expect(brief).toContain(
			'DIFFICULTY 3 AND EVIL: a Difficulty 3 monster takes 2 less damage from a Corrupt player and 5 less from a Fallen player in each fight (your status at the start of the fight; never below 0). Pure and Tainted players deal their full damage. While EVERY player is Evil (Corrupt or Fallen) this reduction is off: everyone deals full damage. This status reduction is only on Difficulty 3 cards; the permanent monster takes full damage from everyone.'
		);
		expect(brief).not.toContain('Apocalypse');
		expect(brief).not.toContain('APOCALYPSE');
		const facts = monsterFactLines(atAbyss(3, card(3)), 'Red', frozen);
		expect(facts).toHaveLength(1);
		expect(facts[0]).toContain('you defeat it in');
		expect(facts[0]).toContain('at your status you deal 5 less damage to it');
		expect(monsterFactLines(atAbyss(0, card(3)), 'Red', frozen)[0]).not.toContain('less damage');
		const seatView = (state: ReturnType<typeof atAbyss>) =>
			renderSeatView({ ...state, market: [], monsterDecks: [], bagCounts: { hexSpirits: 0, monsters: 0, abyssFallen: 0, stageDeck: 0 } } as never, 'Red', frozen);
		expect(seatView(atAbyss(3, card(3)))).toContain('— you deal 5 less damage to it at your status');
		expect(seatView(atAbyss(2, card(3)))).toContain('— you deal 2 less damage to it at your status');
		const pure = seatView(atAbyss(0, card(3)));
		expect(pure).not.toContain('less damage to it at your status');
		expect(pure).not.toContain('Apocalypse');
	});
});
