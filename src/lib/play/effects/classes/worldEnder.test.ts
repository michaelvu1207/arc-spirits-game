import { describe, it, expect } from 'vitest';
import { makePlayer, makeState, spirit } from './testHelpers';
import { WORLD_ENDER_VP, ability, worldEnderVp } from './worldEnder';
import { applyTrigger } from '../apply';
import { buildEffectContext } from '../context';
import { DECISION_RESOLVERS } from '../decisions';

// World Ender (named Overseer until 2026-12-23) — "When you corrupt another player in
// [Combat], gain 2 more VP."
// (Michael, 2026-12-24: "world ender should just grant 2 more points instead of stealing"; on
// 2026-12-23 the 2 VP were stolen from the corrupted player.) Until 2026-12-23: when it awakened,
// every player turned one awakened spirit face-down. The combat between players that uses it is
// played in rules.test.ts.
describe('World Ender: 2 more VP for each player you corrupt', () => {
	it('an awake World Ender gives 2; a face-down one, or none, gives nothing', () => {
		expect(WORLD_ENDER_VP).toBe(2);
		expect(ability).toEqual([]);
		expect(worldEnderVp(makePlayer({ spirits: [spirit(1, { 'World Ender': 1 })] }))).toBe(2);
		expect(worldEnderVp(makePlayer({ spirits: [spirit(1, { 'World Ender': 1 }, { faceDown: true })] }))).toBe(0);
		expect(worldEnderVp(makePlayer({ spirits: [spirit(1, { Beast: 1 })] }))).toBe(0);
	});

	it('its awakening makes no card any more: no player turns a spirit face-down', () => {
		const red = makePlayer({ spirits: [spirit(1, { 'World Ender': 1 }), spirit(2, {}, { name: 'Red Two' })] });
		const blue = makePlayer({ playerColor: 'Blue', spirits: [spirit(1, {}, { name: 'Blue One' })] });
		const state = makeState(red, { Blue: blue });
		applyTrigger(state, 'Red', 'awakening', [], { command: { type: 'awakenSpirit', slotIndex: 1 } });
		expect(red.pendingDecisions).toEqual([]);
		expect(blue.pendingDecisions).toEqual([]);
		applyTrigger(state, 'Red', 'awakeningPhase', []);
		expect(red.victoryPoints).toBe(0);
	});
});

// Summoner (Michael, 2026-11-18).
// Summoner (Forest Queen): "In the Awakening Phase, gain 5 VP." since 2026-11-30; see abyssSummoner.test.ts.

// Cultist (Michael, 2026-11-18).
describe('Moon Cultist: no point when corrupted', () => {
	it('a corruption gives the Cultist no point', async () => {
		const { applyCorruptionEffects } = await import('../corruption');
		const p = makePlayer({ spirits: [spirit(1, { 'Moon Cultist': 1 })] });
		const log: string[] = [];
		applyCorruptionEffects(p, log);
		expect(p.victoryPoints).toBe(0);
		expect(log).toContain('Moon Cultist: corrupted — 2 fewer spirits are discarded.');
	});
});

// Hero reworks and Healer (Michael, 2026-11-18).
describe('Captain, Arcane Alchemist and Healer reworks', () => {
	const kill = (killed: boolean) => {
		const p = makePlayer({ spirits: [spirit(1, { 'Hero Captain': 1 })] });
		applyTrigger(makeState(p), 'Red', 'onMonsterKill', [], { combat: { dealt: 5, overkill: 0, killed } });
		return (p.powerInventory ?? []).length;
	};
	it('Hero Captain: no Power after a kill (since 2026-12-05; see captain.test.ts)', () => {
		expect(kill(true)).toBe(0);
		expect(kill(false)).toBe(0);
	});
	it('Hero Captain: no augment on Cultivate', () => {
		const hero = () => spirit(1, { 'Hero Captain': 1 }, { origins: { 'Human Enclave': 1 } });
		const p = makePlayer({ spirits: [hero(), { ...hero(), slotIndex: 2, classes: {} }, { ...hero(), slotIndex: 3, classes: {} }] });
		applyTrigger(makeState(p), 'Red', 'onCultivate', []);
		expect(p.unplacedAugments ?? []).toHaveLength(0);
	});
	it('Hero Nyra: Cultivate offers nothing; on Rest she offers a placed Spirit Augment for 1 Exalted die', () => {
		const p = makePlayer({
			spirits: [spirit(1, { 'Hero Nyra': 1 }), spirit(2, {}, { name: 'Carrier' })],
			spiritAugmentAttachments: [{ runeId: 'aug-fighter', spiritId: 's2', spiritSlotIndex: 2, className: 'Fighter', classId: 'c-fighter' }]
		});
		const state = makeState(p);
		applyTrigger(state, 'Red', 'onCultivate', []);
		expect(p.pendingDecisions).toEqual([]);
		applyTrigger(state, 'Red', 'onRest', []);
		const card = p.pendingDecisions.find((d) => d.kind === 'nyraRest')!;
		expect(card.options.map((o) => o.id)).toEqual(['aug:2:aug-fighter', 'no']);
		const ctx = buildEffectContext({ state, seat: 'Red', player: p, trigger: 'onRest', log: [], traitCount: 0 });
		DECISION_RESOLVERS.nyraRest(ctx, 'aug:2:aug-fighter');
		expect(p.spiritAugmentAttachments).toEqual([]);
		expect(p.attackDice.map((d) => d.tier)).toEqual(['exalted']);
	});
	it('Hero Nyra: no card on Rest with one spirit and no placed augment, even with 4 attack dice', () => {
		const p = makePlayer({
			spirits: [spirit(1, { 'Hero Nyra': 1 })],
			attackDice: Array.from({ length: 4 }, (_, i) => ({ instanceId: `d${i}`, tier: 'basic' as const }))
		});
		applyTrigger(makeState(p), 'Red', 'onRest', []);
		expect(p.pendingDecisions.filter((d) => d.kind === 'nyraRest')).toEqual([]);
	});
	it('Hero Mintyheart: the Rest card gives no point', () => {
		const p = makePlayer({ spirits: [spirit(1, { 'Hero Mintyheart': 1 })], maxBarrier: 10, barrier: 5, brokenBarrier: 5 });
		const state = makeState(p);
		applyTrigger(state, 'Red', 'onRest', []);
		const ctx = buildEffectContext({ state, seat: 'Red', player: p, trigger: 'onRest', log: [], traitCount: 0 });
		DECISION_RESOLVERS.healerRestore(ctx, 'yes');
		expect([p.victoryPoints, p.barrier]).toEqual([0, 8]);
	});
});

describe('Captain discard clause', () => {
	it('a discarded Captain gives no Enchanted Attack', () => {
		const p = makePlayer({ spirits: [spirit(1, { 'Hero Captain': 1 })] });
		applyTrigger(makeState(p), 'Red', 'onSpiritDiscard', [], { counts: { 'Hero Captain': 1 } });
		expect(p.attackDice).toHaveLength(0);
	});
});

describe('Princess gives a rune, not a point', () => {
	const phase = (extra: object = {}) => {
		const p = makePlayer({ spirits: [spirit(1, { 'Ocean Princess': 1 })], ...extra });
		applyTrigger(makeState(p), 'Red', 'awakeningPhase', []);
		return [p.victoryPoints, p.mats.filter((m) => m.hasRune).map((m) => m.name).join(','), p.pendingDecisions.length];
	};
	// 24 December 2026: 1 Water Rune while Good, at once (until then a card for a rune of your choice).
	it('a Water Rune on the board and no point; Evil: nothing', () => {
		expect(phase()).toEqual([0, 'Water Rune', 0]);
		expect(phase({ statusLevel: 3 })).toEqual([0, '', 0]);
	});
});
