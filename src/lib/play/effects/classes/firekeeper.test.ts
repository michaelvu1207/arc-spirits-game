import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fire, makePlayer, makeState, spirit, ctxFor } from './testHelpers';
import { BERSERKER_KIND, ability, decisions } from './firekeeper';
import { attackAverage, fightMonster, resolveEncounterCombat } from '../../combat';
import { BERSERKER_NO_INITIATIVE_DAMAGE } from '../../rules';
import { AWAKEN_HANDLERS, AWAKEN_SPIRIT_IDS } from '../awakenHandlers';
import { loadLocalDesignCatalog } from '../../agents/catalog';
import { buildRulesBrief } from '../../agents/rulesBrief';
import type { MonsterState, PrivatePlayerState } from '../../types';

// Raged Berserker — "In [Combat], you may choose to not roll your initiative dice. If so, deal 3
// more damage." (Michael, 2026-12-24: "rework raged berserker. you may choose to not roll your
// intiative dice, if so, deal 3 more damage. the cost of this spirit should just be 2 fire runes.")
// The owner answers a card in the Awakening Phase; the answer holds for every combat until the
// card is answered again. Until that day she discarded attack dice for 1 damage each.
const monster = (hp: number, damage: number): MonsterState =>
	({ id: 'm', name: 'Test Monster', hp, maxHp: hp, damage, rewardTrack: [], chooseAmount: 0, livesRemaining: 1, livesTotal: 1, ladderIndex: 0, ladderMax: 1 }) as unknown as MonsterState;
const berserker = (more: Partial<PrivatePlayerState> = {}, classes: Record<string, number> = {}) =>
	makePlayer({ barrier: 20, maxBarrier: 20, spirits: [spirit(1, { 'Raged Berserker': 1, ...classes })], monsterHand: [monster(99, 0)], ...more });
const SEEDS = Array.from({ length: 80 }, (_, i) => i + 1);

describe('Raged Berserker — the card in the Awakening Phase', () => {
	it('the number, the events and the card: roll as usual, or do not roll', () => {
		expect(BERSERKER_NO_INITIATIVE_DAMAGE).toBe(3);
		expect(ability.map((x) => x.on)).toEqual(['awakeningPhase', 'inCombat']);
		const { player } = fire({ 'Raged Berserker': 1 }, 'awakeningPhase');
		const card = player.pendingDecisions.find((d) => d.kind === BERSERKER_KIND)!;
		expect(card.options).toEqual([
			{ id: 'roll', label: 'Roll my initiative dice as usual' },
			{ id: 'skip', label: 'Do not roll my initiative dice: deal 3 more damage' }
		]);
		expect(card.prompt).toContain('you may choose to not roll your initiative dice. If so, deal 3 more damage.');
		expect(card.prompt).toContain('(Now: you roll them.)');
	});

	it('no card while she is face-down; one card only, also when the phase effects fire again', () => {
		const down = fire({}, 'awakeningPhase', { player: { spirits: [spirit(1, { 'Raged Berserker': 1 }, { faceDown: true })] } });
		expect(down.player.pendingDecisions).toHaveLength(0);
		const p = makePlayer({ spirits: [spirit(1, { 'Raged Berserker': 1 })] });
		const ctx = ctxFor(p, { trigger: 'awakeningPhase' });
		ability[0].run!(ctx);
		ability[0].run!(ctx);
		expect(p.pendingDecisions.filter((d) => d.kind === BERSERKER_KIND)).toHaveLength(1);
	});

	it('the answer is stored and holds; the card shows it the next time', () => {
		const p = makePlayer({ spirits: [spirit(1, { 'Raged Berserker': 1 })] });
		const log: string[] = [];
		decisions[BERSERKER_KIND]({ ...ctxFor(p), log }, 'skip');
		expect(p.berserkerNoInitiative).toBe(true);
		expect(log.at(-1)).toBe('Raged Berserker: you will not roll your initiative dice in your combats (+3 damage).');
		ability[0].run!(ctxFor(p, { trigger: 'awakeningPhase' }));
		expect(p.pendingDecisions.at(-1)!.prompt).toContain('(Now: you do not roll them.)');
		decisions[BERSERKER_KIND]({ ...ctxFor(p), log }, 'roll');
		expect(p.berserkerNoInitiative).toBe(false);
		expect(log.at(-1)).toBe('Raged Berserker: you will roll your initiative dice as usual.');
	});
});

describe('Raged Berserker — in a combat', () => {
	it('choice on: no initiative die is rolled, 0 initiative, 3 more damage, in every fight', () => {
		for (const seed of SEEDS) {
			const p = berserker({ berserkerNoInitiative: true });
			const state = makeState(p, {}, seed);
			const result = fightMonster(state, 'Red', undefined, 0)!;
			expect(result.initiative).toBe(0);
			expect(result.playerDamage).toBe(3);
			expect(p.initiativeRolls).toEqual([]);
			expect(result.log).toContain('Raged Berserker: the initiative dice are not rolled — 3 more damage.');
			expect(result.log).toContain('You do not roll the initiative dice (Raged Berserker): 0 initiative from the dice.');
			expect(result.log.some((l) => /^You (re)?roll (the|another) initiative die/.test(l))).toBe(false);
			// The answer holds: the next fight is the same.
			p.monsterHand = [monster(99, 0)];
			expect(fightMonster(state, 'Red', undefined, 0)!.playerDamage).toBe(3);
		}
	});

	it('choice off, or never answered: the die is rolled as usual and there is no more damage', () => {
		const seen = new Set<number>();
		for (const seed of SEEDS) {
			for (const p of [berserker(), berserker({ berserkerNoInitiative: false })]) {
				const result = fightMonster(makeState(p, {}, seed), 'Red', undefined, 0)!;
				seen.add(result.initiative);
				expect(result.playerDamage).toBe(0);
				expect(p.initiativeRolls).toHaveLength(1);
			}
		}
		expect([...seen].sort()).toEqual([0, 1]);
	});

	it('nothing while she is face-down or gone, whatever the stored answer', () => {
		for (const seed of SEEDS.slice(0, 30)) {
			for (const spirits of [[spirit(1, { 'Raged Berserker': 1 }, { faceDown: true })], [spirit(1, { Fighter: 1 })]]) {
				const p = berserker({ berserkerNoInitiative: true, spirits });
				const result = fightMonster(makeState(p, {}, seed), 'Red', undefined, 0)!;
				expect(result.playerDamage).toBe(0);
				expect(p.initiativeRolls).toHaveLength(1);
			}
		}
	});

	it('cards that ask for initiative see 0: Shadow Fighter adds its 3 (2026-12-26: 3 more damage with 0 initiative), no Hero Ivern damage, Hero Ironmane and Hero Ivern reduce the hit', () => {
		for (const seed of SEEDS.slice(0, 30)) {
			const fighter = berserker({ berserkerNoInitiative: true }, { 'Shadow Fighter': 1 });
			expect(fightMonster(makeState(fighter, {}, seed), 'Red', undefined, 0)!.playerDamage).toBe(6); // 3 Raged Berserker + 3 Shadow Fighter
			const heroes = berserker({ berserkerNoInitiative: true, monsterHand: [monster(99, 6)] }, { 'Hero Ivern': 1, 'Hero Ironmane': 1 });
			const result = fightMonster(makeState(heroes, {}, seed), 'Red', undefined, 0)!;
			expect(result.playerDamage).toBe(3);
			expect(result.barrierLost).toBe(3); // 6 less 2 (Ironmane) less 1 (Ivern)
		}
	});

	it('a combat between players: she adds no initiative to her side, and deals 3 more', () => {
		for (const seed of SEEDS.slice(0, 30)) {
			const red = makePlayer({ statusLevel: 3, statusToken: 'Fallen', barrier: 20, maxBarrier: 20, navigationDestination: 'Fire Region', spirits: [spirit(1, { 'Raged Berserker': 1 })], berserkerNoInitiative: true });
			const blue = makePlayer({ playerColor: 'Blue', barrier: 20, maxBarrier: 20, navigationDestination: 'Fire Region', spirits: [] });
			const state = makeState(red, { Blue: blue }, seed);
			const combat = resolveEncounterCombat(state, undefined, ['Red'], ['Blue']);
			expect(red.initiativeRolls).toEqual([]);
			expect(combat.log).toContain('Red does not roll the initiative dice (Raged Berserker): 0 initiative from the dice.');
			expect(combat.sides.find((s) => s.seat === 'Red')!.damageDealt).toBe(3);
		}
	});

	it('the attack average lists the 3 as damage with a condition', () => {
		expect(attackAverage(berserker()).situational).toContainEqual({ source: 'Raged Berserker', amount: 3, when: 'if you do not roll your initiative dice', short: 'no initiative roll' });
	});
});

describe('Raged Berserker — the game data', () => {
	const now = loadLocalDesignCatalog('data');
	const FIRE = '480cd5f7-adea-481d-8ea9-aad776599d7b';
	it('the text, and 2 Fire Runes to awaken (no written condition, no handler)', () => {
		const text = (JSON.parse(readFileSync('data/classes.json', 'utf8')) as { name: string; effect_schema: { effects: { description: string }[] }[] }[])
			.find((c) => c.name === 'Raged Berserker')!.effect_schema[0].effects[0].description;
		expect(text).toBe('In [Combat], you may choose to not roll your initiative dice. If so, deal 3 more damage.');
		const card = now.spirits.find((s) => s.name === 'Raged Berserker')!;
		expect(card.cost).toBe(7);
		expect(card.awaken).toEqual({ kind: 'rune_cost', mats: [expect.objectContaining({ count: 2, name: 'Fire Rune', runeId: FIRE, wildcard: false })] });
		expect(AWAKEN_HANDLERS[AWAKEN_SPIRIT_IDS.twinPyres]).toBeUndefined();
		expect(buildRulesBrief(now)).toContain(`- Raged Berserker: (1) ${text}`);
	});
});
