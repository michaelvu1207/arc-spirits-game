import { describe, expect, it } from 'vitest';
import { ctxFor, makePlayer, spirit } from './testHelpers';
import { runAction, upgradeDice } from '../actions';
import { decisions as riderDecisions } from './rider';
import type { AttackDie } from '../../types';

// Root Druid — "When you upgrade an attack dice to an Exalted Attack Dice, you may gain 1 Exalted
// Attack Dice from the supply." (Michael, 2026-12-15. Until then: one more when an Exalted die was
// gained, which nothing in the game does.)
const dice = (...tiers: AttackDie['tier'][]): AttackDie[] => tiers.map((tier, i) => ({ instanceId: `d${i}`, tier }));
const druid = (attackDice: AttackDie[], faceDown = false) =>
	makePlayer({ spirits: [spirit(1, { 'Root Druid': 1 }, { faceDown })], attackDice });
const tiers = (player: { attackDice: AttackDie[] }) => player.attackDice.map((d) => d.tier);

describe('Root Druid', () => {
	it('an upgrade to Exalted gives 1 Exalted die from the supply', () => {
		const player = druid(dice('enchanted'));
		const log: string[] = [];
		upgradeDice(player, 1, log);
		expect(tiers(player)).toEqual(['exalted', 'exalted']);
		expect(log).toContain('Root Druid: gained 1 Exalted Attack Dice from the supply.');
	});

	it('an upgrade from Basic to Enchanted gives nothing', () => {
		const player = druid(dice('basic'));
		upgradeDice(player, 1, []);
		expect(tiers(player)).toEqual(['enchanted']);
	});

	it('one die for each die that becomes Exalted (Elementalist upgrading several times)', () => {
		const player = druid(dice('enchanted', 'enchanted', 'basic'));
		// Weakest first: Basic -> Enchanted, then two Enchanted -> Exalted.
		upgradeDice(player, 3, []);
		expect(tiers(player).filter((t) => t === 'exalted')).toHaveLength(4);
		expect(player.attackDice).toHaveLength(5);
	});

	it('the die from the supply is not upgraded, so it gives no further die', () => {
		const player = druid(dice('enchanted'));
		upgradeDice(player, 5, []);
		expect(tiers(player)).toEqual(['exalted', 'exalted']);
	});

	it('Wolf Rider\'s upgrade counts too', () => {
		const player = makePlayer({
			spirits: [spirit(1, { 'Root Druid': 1 }), spirit(2, { 'Wolf Rider': 1 })],
			attackDice: dice('enchanted', 'basic')
		});
		riderDecisions.riderRest(ctxFor(player), 'upgrade');
		expect(tiers(player).sort()).toEqual(['enchanted', 'exalted', 'exalted']);
	});

	it('gaining an Exalted die directly gives no more (the old rule is gone)', () => {
		const player = druid([]);
		runAction(ctxFor(player), { kind: 'gainAttackDice', tier: 'exalted', amount: 1 });
		expect(player.attackDice).toHaveLength(1);
	});

	it('is inactive while the Druid spirit is face-down', () => {
		const player = druid(dice('enchanted'), true);
		upgradeDice(player, 1, []);
		expect(tiers(player)).toEqual(['exalted']);
	});

	it('at the dice cap: no die from the supply', () => {
		const player = druid(dice('enchanted', ...Array.from({ length: 9 }, () => 'basic' as const)));
		const log: string[] = [];
		// Nine upgrades move the nine Basic dice; the tenth makes the first Exalted one.
		upgradeDice(player, 10, log);
		expect(player.attackDice).toHaveLength(10);
		expect(log.some((l) => l.startsWith('Root Druid'))).toBe(false);
	});
});
