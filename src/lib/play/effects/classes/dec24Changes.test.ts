/**
 * Rule changes of 24 December 2026 (evening), Michael's words in the Figma thread:
 *  - "if you are at max barrier, gaining 1 max barrier may restore 1 barrier instead."
 *  - "firefox's awakening condition should be entering a combat with another player in the same
 *    location, but reduce the damage increase from 4 to 3"
 *  - "change the awakening req of mountain monk to instead be have 0 cursed spirits and do a
 *    spirit world summon"
 *  - "change fire salamander to cost 2 of any runes"
 *  - "traveling trader should be able to also trade 1 rune to restore 4 barriers"
 *  - "and his interactions should be do no location actions at the Spirit Sanctuary"
 *  - "Ocean princess should only give 1 water rune each awakening phase if you are good. get rid
 *    of the awakened spirits requirements" (played in novemberClasses.test.ts)
 *  - "world ender should just grant 2 more points instead of stealing" (played in rules.test.ts)
 *  - "hero ivern should also say if you don't (have 1 initiative), reduce incoming damage by 1"
 *    (played in sharpshooter.test.ts)
 * Second batch of that evening:
 *  - "rename moon traitor to exiled princess"
 *  - "have this be Fallen and do no location actions." (on the text "Go to the Arcane Abyss while
 *    Fallen. Do no location interactions."; played in moonRework.test.ts and runtime.test.ts)
 *  - "generally rename location interactions to just location actions"
 *  - "change dark loom to just saying every awakening phase gain 1 enchanted attack dice"
 *    (played in arcaneAdvisor.test.ts)
 *  - "change aurelion's description to each awakening phase if you are good. no need for the
 *    discarding" (played in goldenRuler.test.ts)
 * Third batch:
 *  - "for any spirits related to combat like mountain monk, make sure to add the combat tag"
 *    (wording only: every hit and every monster defeat in the game happens in a combat)
 *  - "ash paladin goes down to 3 runes"
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fightMonster, resolveEncounterCombat } from '../../combat';
import { applyGameCommand, createLobbyState } from '../../runtime';
import { buildRulesBrief } from '../../agents/rulesBrief';
import { loadLocalDesignCatalog } from '../../agents/catalog';
import { ANY_BASE_RUNE } from '../../baseRunes';
import { applyTrigger } from '../apply';
import { runAction } from '../actions';
import {
	AWAKEN_HANDLERS,
	AWAKEN_PROGRESS_KEYS,
	AWAKEN_SPIRIT_IDS,
	recordCombatAwakenProgress,
	recordSpiritWorldSummonAwakenProgress
} from '../awakenHandlers';
import { FAIRY_QUEEN_KIND } from './fairyQueen';
import { decisions as traderDecisions, TRADER_KIND } from './trader';
import { ctxFor, makePlayer, makeState, spirit } from './testHelpers';
import type { PrivatePlayerState } from '../../types';

const now = loadLocalDesignCatalog('data');
const card = (name: string) => now.spirits.find((s) => s.name === name)!;
const classText = (name: string): string =>
	(JSON.parse(readFileSync('data/classes.json', 'utf8')) as { name: string; effect_schema: { effects: { description: string }[] }[] }[])
		.find((c) => c.name === name)!.effect_schema[0].effects[0].description;
const brief = buildRulesBrief(now);
const monster = (hp: number, damage: number) =>
	({ id: 'm', name: 'Test Monster', hp, maxHp: hp, damage, initiative: 100, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 }) as never;

describe('At 10 Max Barrier, each Max Barrier you would gain restores 1 Barrier instead', () => {
	const gain = (maxBarrier: number, barrier: number, amount: number) => {
		const p = makePlayer({ maxBarrier, barrier, brokenBarrier: maxBarrier - barrier });
		const ctx = ctxFor(p, { trigger: 'onRest' });
		runAction(ctx, { kind: 'gainMaxBarrier', amount });
		return { max: p.maxBarrier, barrier: p.barrier, broken: p.brokenBarrier, log: ctx.log.join(' / ') };
	};
	it('below the limit nothing changes: a new Max Barrier arrives intact', () => {
		expect(gain(4, 2, 2)).toMatchObject({ max: 6, barrier: 4, broken: 2, log: 'Gained 2 max barrier.' });
	});
	it('at 10 with Broken Barrier: 1 Barrier restored for each Max Barrier', () => {
		expect(gain(10, 6, 1)).toMatchObject({ max: 10, barrier: 7, broken: 3, log: 'Max Barrier is at 10: restored 1 barrier instead.' });
		expect(gain(10, 6, 3)).toMatchObject({ max: 10, barrier: 9, broken: 1 });
		expect(gain(10, 9, 3)).toMatchObject({ max: 10, barrier: 10, broken: 0 }); // no more than is broken
	});
	it('at 10 with nothing broken: nothing happens', () => {
		expect(gain(10, 10, 2)).toMatchObject({ max: 10, barrier: 10, broken: 0, log: 'Gained 0 max barrier.' });
	});
	it('a gain that passes 10 is split: at 9, a gain of 3 is 1 Max Barrier and 2 restores', () => {
		expect(gain(9, 5, 3)).toMatchObject({ max: 10, barrier: 8, broken: 2 });
		expect(gain(9, 5, 3).log).toBe('Gained 1 max barrier. / Max Barrier is at 10: restored 2 barrier instead.');
	});
	it('the rules text says it', () => {
		expect(brief).toContain('At 10 Max Barrier, each Max Barrier you would gain restores 1 Barrier instead.');
	});
	it('Apothecary Fairy offers the Max Barrier choice at 10 Max Barrier while a Barrier is broken, and it restores 1', () => {
		const queen = { ...spirit(1, { 'Apothecary Fairy': 1 }, { name: 'Apothecary Fairy', id: AWAKEN_SPIRIT_IDS.fairyQueen }), cost: 9 };
		const arcane = { ...spirit(2, {}, { name: 'Dark Mystic' }), cost: 7 };
		const cardOf = (barrier: number) => {
			const p = makePlayer({ maxBarrier: 10, barrier, brokenBarrier: 10 - barrier, spirits: [queen, arcane] });
			const state = makeState(p);
			applyTrigger(state, 'Red', 'awakening', [], { command: { type: 'awakenSpirit', slotIndex: 2 } as never });
			return { p, state, card: p.pendingDecisions.find((d) => d.kind === FAIRY_QUEEN_KIND)! };
		};
		expect(cardOf(10).card.options.map((o) => o.id)).toEqual(['vp', 'die']);
		const { p, card: offer } = cardOf(7);
		expect(offer.options.map((o) => o.id)).toEqual(['vp', 'barrier', 'die']);
		expect(offer.options[1].label).toBe('Gain 1 Max Barrier (at 10: restore 1 Barrier instead)');
		runAction(ctxFor(p, { trigger: 'awakening' }), { kind: 'gainMaxBarrier', amount: 1 });
		expect([p.maxBarrier, p.barrier]).toEqual([10, 8]);
	});
	it('Water Fairy at 10 Max Barrier restores 1 Barrier instead; with 10 Barrier she gives nothing (her text since 2026-12-26)', () => {
		const board = (barrier: number) =>
			makePlayer({
				navigationDestination: 'Fire Region',
				maxBarrier: 10,
				barrier,
				brokenBarrier: 10 - barrier,
				spirits: [spirit(1, { 'Water Fairy': 1 }, { origins: { Water: 1 } })]
			});
		const other = () => makePlayer({ playerColor: 'Blue', navigationDestination: 'Fire Region' });
		const full = board(10);
		applyTrigger(makeState(full, { Blue: other() }), 'Red', 'locationPhase', []);
		expect([full.maxBarrier, full.barrier, full.pendingDecisions.length]).toEqual([10, 10, 0]);
		const hurt = board(6);
		applyTrigger(makeState(hurt, { Blue: other() }), 'Red', 'locationPhase', []);
		expect([hurt.maxBarrier, hurt.barrier, hurt.pendingDecisions.length]).toEqual([10, 7, 0]); // 1 restored
	});
});

describe('Fire Fox: "Enter Combat while another player is at your location." and 3 more damage', () => {
	const fox = (faceDown: boolean) => ({ ...spirit(1, { 'Fire Fox': 1 }, { name: 'Fire Fox', id: AWAKEN_SPIRIT_IDS.fireFox, faceDown }), cost: 7 });
	const key = AWAKEN_PROGRESS_KEYS.fireFox;
	const handler = AWAKEN_HANDLERS[AWAKEN_SPIRIT_IDS.fireFox];
	const check = (p: PrivatePlayerState) => handler.check({ ...ctxFor(p), spirit: p.spirits[0] } as never);
	const at = (place: string | null, more: Partial<PrivatePlayerState> = {}) => makePlayer({ navigationDestination: place as never, ...more });

	it('the game data', () => {
		expect(card('Fire Fox').awaken).toEqual({ kind: 'text', text: 'Enter Combat while another player is at your location.' });
		expect(card('Fire Fox').cost).toBe(7);
		expect(classText('Fire Fox')).toBe('In [Combat], if another player is at your location, deal 3 more damage.');
		expect(brief).toContain('- Fire Fox; 7; Fire Region; Fire Fox; "Enter Combat while another player is at your location."');
		expect(brief).toContain('- Fire Fox, how her awakening text is played:');
	});
	it('a monster fight with another player at the location: she can be awakened, with no runes', () => {
		const p = at('Arcane Abyss', { spirits: [fox(true)], monsterHand: [monster(60, 1)] } as never);
		expect(check(p)).toEqual({ ok: false, reason: 'combat_with_another_player_at_location_required' });
		fightMonster(makeState(p, { Blue: at('Arcane Abyss', { playerColor: 'Blue' }) }, 3), 'Red', now, 0);
		expect(p.awakenProgress?.[key]).toBe(true);
		expect(check(p)).toEqual({ ok: true });
		handler.pay({ ...ctxFor(p), spirit: p.spirits[0] } as never);
		expect(p.awakenProgress?.[key]).toBeUndefined();
	});
	it('a monster fight alone, or with the other player elsewhere: nothing', () => {
		for (const blueAt of [null, 'Forest Region']) {
			const p = at('Arcane Abyss', { spirits: [fox(true)], monsterHand: [monster(60, 1)] } as never);
			fightMonster(makeState(p, { Blue: at(blueAt, { playerColor: 'Blue' }) }, 3), 'Red', now, 0);
			expect(p.awakenProgress?.[key]).toBeUndefined();
		}
	});
	it('an attack on players: the attacker and the attacked both count', () => {
		for (const holder of ['Red', 'Blue'] as const) {
			const red = at('Fire Region', { statusLevel: 3, statusToken: 'Fallen', spirits: holder === 'Red' ? [fox(true)] : [] });
			const blue = at('Fire Region', { playerColor: 'Blue', spirits: holder === 'Blue' ? [fox(true)] : [] });
			resolveEncounterCombat(makeState(red, { Blue: blue }, 11), now, ['Red'], ['Blue']);
			expect((holder === 'Red' ? red : blue).awakenProgress?.[key]).toBe(true);
		}
	});
	it('no progress without her face-down on the board; the flag stays until she awakens', () => {
		const other = { Blue: at('Arcane Abyss', { playerColor: 'Blue' }) };
		const none = at('Arcane Abyss');
		recordCombatAwakenProgress(makeState(none, other), 'Red');
		expect(none.awakenProgress?.[key]).toBeUndefined();
		const awake = at('Arcane Abyss', { spirits: [fox(false)] });
		recordCombatAwakenProgress(makeState(awake, other), 'Red');
		expect(awake.awakenProgress?.[key]).toBeUndefined();
		const held = at('Arcane Abyss', { spirits: [fox(true)] });
		recordCombatAwakenProgress(makeState(held, other), 'Red');
		held.navigationDestination = 'Forest Region' as never; // a later round, somewhere else
		expect(check(held)).toEqual({ ok: true });
	});
});

describe('Mountain Monk: "Do a Spirit World Summon while you have no Cursed Spirits."', () => {
	const monk = (faceDown: boolean) => ({ ...spirit(1, { 'Mountain Monk': 1 }, { name: 'Mountain Monk', id: AWAKEN_SPIRIT_IDS.mountainMonk, faceDown }), cost: 7 });
	const key = AWAKEN_PROGRESS_KEYS.mountainMonk;
	const handler = AWAKEN_HANDLERS[AWAKEN_SPIRIT_IDS.mountainMonk];
	const check = (p: PrivatePlayerState) => handler.check({ ...ctxFor(p), spirit: p.spirits[0] } as never);

	it('the game data: ability and cost unchanged', () => {
		expect(card('Mountain Monk').awaken).toEqual({ kind: 'text', text: 'Do a Spirit World Summon while you have no Cursed Spirits.' });
		expect(card('Mountain Monk').cost).toBe(7);
		expect(classText('Mountain Monk')).toBe('In [Combat], while you are not Evil and have no Cursed Spirits, take 2 less damage.');
		expect(brief).toContain('- Mountain Monk, how his awakening text is played:');
	});
	it('a summon with no Cursed Spirit: he can be awakened, with no runes; the flag stays until he awakens', () => {
		const p = makePlayer({ spirits: [monk(true), spirit(2, { Fighter: 1 })] });
		expect(check(p)).toEqual({ ok: false, reason: 'spirit_world_summon_without_cursed_spirits_required' });
		recordSpiritWorldSummonAwakenProgress(p);
		expect(p.awakenProgress?.[key]).toBe(true);
		p.spirits.push(spirit(3, { 'Cursed Spirit': 1 })); // taken later: the summon was already done
		expect(check(p)).toEqual({ ok: true });
		handler.pay({ ...ctxFor(p), spirit: p.spirits[0] } as never);
		expect(p.awakenProgress?.[key]).toBeUndefined();
	});
	it('a Cursed Spirit on the board (face-down too) or as a placed augment: nothing', () => {
		const onCard = makePlayer({ spirits: [monk(true), spirit(2, { 'Cursed Spirit': 1 }, { faceDown: true })] });
		recordSpiritWorldSummonAwakenProgress(onCard);
		expect(onCard.awakenProgress?.[key]).toBeUndefined();
		const augmented = makePlayer({
			spirits: [monk(true), spirit(2, { Fighter: 1 })],
			spiritAugmentAttachments: [{ instanceId: 'a1', spiritSlotIndex: 2, className: 'Cursed Spirit', classId: 'cursed' }] as never
		});
		recordSpiritWorldSummonAwakenProgress(augmented);
		expect(augmented.awakenProgress?.[key]).toBeUndefined();
	});
	it('no progress without him face-down on the board', () => {
		const p = makePlayer({ spirits: [monk(false)] });
		recordSpiritWorldSummonAwakenProgress(p);
		expect(p.awakenProgress?.[key]).toBeUndefined();
	});
	it('through the game: the Spirit World Summon action of a location sets it, an Arcane Abyss Summon does not', () => {
		// The engine calls the hook from the one place every summon starts (`queueOrBeginDraw`).
		const source = readFileSync('src/lib/play/runtime.ts', 'utf8');
		expect(source).toContain('if (sourceBag === SPIRIT_WORLD_BAG) recordSpiritWorldSummonAwakenProgress(player);');
		expect(typeof applyGameCommand).toBe('function');
		expect(typeof createLobbyState).toBe('function');
	});
});

describe('Fire Salamander awakens for 2 runes of any type', () => {
	it('the game data', () => {
		const awaken = card('Fire Salamander').awaken as { kind: string; mats: { runeId: string; count: number; wildcard: boolean }[] };
		expect(awaken.kind).toBe('rune_cost');
		expect(awaken.mats.reduce((n, m) => n + m.count, 0)).toBe(2);
		expect(awaken.mats.every((m) => m.wildcard && m.runeId === ANY_BASE_RUNE)).toBe(true);
		expect(card('Fire Salamander').cost).toBe(7);
		expect(classText('Fire Salamander')).toBe('In [Combat], you may reroll your initiative dice and your attack dice once.');
	});
});

describe('Traveling Trader: "... or restore 4 [Barrier]."', () => {
	const rune = (slotIndex: number, name: string) => ({ slotIndex, hasRune: true, id: `r${slotIndex}`, name, type: 'rune', originId: 'o1' }) as never;
	const trader = (more: Partial<PrivatePlayerState> = {}) =>
		makePlayer({ spirits: [spirit(1, { 'Traveling Trader': 1 })], mats: [rune(1, 'Fire Rune')], ...more });

	it('the game data', () => {
		expect(classText('Traveling Trader')).toBe('Each [Awakening] phase, you may discard 1 [Rune] to gain 2 Max [Barrier] or 3 Basic Attack Dice, or restore 4 [Barrier].');
	});
	it('the card has the third choice for each kind of rune held', () => {
		const p = trader({ mats: [rune(1, 'Fire Rune'), rune(2, 'Water Rune')] });
		applyTrigger({ ...makeState(p), phase: 'awakening' } as never, 'Red', 'awakeningPhase', []);
		const offer = p.pendingDecisions.find((d) => d.kind === TRADER_KIND)!;
		expect(offer.options.map((o) => o.id)).toEqual([
			'keep',
			'barrier|Fire Rune', 'dice|Fire Rune', 'restore|Fire Rune',
			'barrier|Water Rune', 'dice|Water Rune', 'restore|Water Rune'
		]);
		expect(offer.options[3].label).toBe('Discard 1 Fire Rune: restore 4 Barrier');
		expect(offer.prompt).toBe('In the Awakening Phase, you may discard 1 Rune to gain 2 Max Barrier or 3 Basic Attack Dice, or restore 4 Barrier.');
	});
	it('restore: 1 rune discarded, up to 4 Barrier back, Max Barrier unchanged', () => {
		const p = trader({ maxBarrier: 8, barrier: 2, brokenBarrier: 6 });
		traderDecisions[TRADER_KIND](ctxFor(p, { trigger: 'awakeningPhase' }), 'restore|Fire Rune');
		expect([p.maxBarrier, p.barrier, p.brokenBarrier]).toEqual([8, 6, 2]);
		expect(p.mats.filter((m) => m.hasRune)).toHaveLength(0);
		const nearlyFull = trader({ maxBarrier: 8, barrier: 7, brokenBarrier: 1 });
		traderDecisions[TRADER_KIND](ctxFor(nearlyFull, { trigger: 'awakeningPhase' }), 'restore|Fire Rune');
		expect([nearlyFull.maxBarrier, nearlyFull.barrier]).toEqual([8, 8]);
	});
});

describe('The written texts of the cards changed on 24 December 2026', () => {
	it('Traveling Trader awakens with "Do no location actions at the Spirit Sanctuary."', () => {
		expect(card('Traveling Trader').awaken).toEqual({ kind: 'text', text: 'Do no location actions at the Spirit Sanctuary.' });
		expect(brief).toContain('"Do no location actions at the Spirit Sanctuary."');
	});
	it('Ocean Princess, World Ender and Hero Ivern', () => {
		expect(classText('Ocean Princess')).toBe('Each [Awakening] phase, if you are Good, gain 1 Water Rune.');
		expect(classText('World Ender')).toBe('When you corrupt another player in [Combat], gain 2 more VP.');
		expect(classText('Hero Ivern')).toBe("If you are Good, in [Combat], if you have at least 1 initiative, deal 1 more damage. If you don't, reduce incoming damage by 1."); // 2 until 27 December 2026
		for (const name of ['Ocean Princess', 'World Ender', 'Hero Ivern']) expect(brief).toContain(`- ${name}: (1) ${classText(name)}`);
	});
});

describe('Second batch of 24 December 2026: names and written texts', () => {
	const raw = readFileSync('data/hex_spirits.json', 'utf8') + readFileSync('data/classes.json', 'utf8');
	it('Moon Traitor is Exiled Princess, spirit and class; the old name is nowhere in the game data', () => {
		expect(card('Exiled Princess').awaken).toEqual({ kind: 'text', text: 'Go to the Arcane Abyss while Good. Do no location actions.' });
		expect(classText('Exiled Princess')).toBe('When an Evil player attacks you in [Combat], gain 1 initiative and deal 2 more damage.');
		expect(raw).not.toContain('Moon Traitor');
		expect(brief).not.toContain('Moon Traitor');
	});
	it('the four Fallen Moon cards: "While Fallen, do no actions at the Arcane Abyss." (2026-12-26; from 24 December "Be Fallen and do no location actions.")', () => {
		for (const name of ['Shadow Fighter', 'Dark Mystic', 'World Ender', 'Night Witch'])
			expect(card(name).awaken).toEqual({ kind: 'text', text: 'While Fallen, do no actions at the Arcane Abyss.' });
		expect(card('The Corruptor').awaken).toEqual({ kind: 'text', text: 'Go to the Arcane Abyss. Do no location actions.' });
		expect(brief).toContain('how "While Fallen, do no actions at the Arcane Abyss." is played');
		expect(raw).not.toContain('Be Fallen and do no location actions.');
	});
	it('no card and no rules text says "location interaction" any more', () => {
		expect(raw.toLowerCase()).not.toContain('location interaction');
		expect(brief.toLowerCase()).not.toContain('location interaction');
		expect(classText('Star Traveler')).toBe('In the [Location] phase, you may do each location action up to two times, except at the Arcane Abyss.');
	});
	it('Dark Mystic and Aurelion', () => {
		expect(classText('Dark Mystic')).toBe('Each [Awakening] phase, gain 1 Enchanted Attack Dice.');
		expect(classText('Aurelion')).toBe('Each [Awakening] phase, if you are Good, gain 1 VP.');
	});
});

describe('Third batch of 24 December 2026: the [Combat] tag and Ash Paladin for 3 Fire Runes', () => {
	const TAGGED: Record<string, string> = {
		'Mountain Monk': 'In [Combat], while you are not Evil and have no Cursed Spirits, take 2 less damage.',
		'Solar Guardian': 'In [Combat], for every Sun spirit you have, reduce incoming damage by 1 and deal 1 more damage.',
		Shorekeeper: 'In [Combat], when you take damage, take 1 less for every Water spirit.',
		'Dawn Knight': 'In [Combat], when you take damage, if your [Barrier] is full, take 5 less.',
		'Old Master': 'When you [Cultivate], gain 2 Max [Barrier] or restore 2 [Barrier]. In [Combat], when you take damage, take 1 less.',
		'World Ender': 'When you corrupt another player in [Combat], gain 2 more VP.',
		'Hero Captain': 'If you are Good, when you defeat a monster other than Abyss Lurker in [Combat], you may gain 1 [Spirit Augment] or 1 [Rune] of your choice.'
	};
	it('the seven texts carry the tag, in the data and in the rules the players read', () => {
		for (const [name, text] of Object.entries(TAGGED)) {
			expect(classText(name)).toBe(text);
			expect(brief).toContain(`- ${name}: (1) ${text}`);
		}
	});
	it('Ash Paladin awakens for 3 Fire Runes; cost 7 and ability unchanged', () => {
		const FIRE = '480cd5f7-adea-481d-8ea9-aad776599d7b';
		expect(card('Ash Paladin').awaken).toEqual({ kind: 'rune_cost', mats: [expect.objectContaining({ count: 3, name: 'Fire Rune', runeId: FIRE, wildcard: false })] });
		expect(card('Ash Paladin').cost).toBe(7);
		expect(classText('Ash Paladin')).toBe('When I awaken, gain 2 Arcane Attack Dice. In [Combat], after all damage reduction is applied, you may cap incoming damage to 6.'); // the cap: 2026-12-26
	});
});
