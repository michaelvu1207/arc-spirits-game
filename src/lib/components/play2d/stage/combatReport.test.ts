import { describe, expect, it } from 'vitest';
import { fightMonster, LOG_CORRUPTED_BEFORE_ATTACK } from '$lib/play/combat';
import { makePlayer, makeState, spirit } from '$lib/play/effects/classes/testHelpers';
import { testMonsterCard } from '$lib/play/testing/monsterCards';
import type { CombatState, MonsterState, PrivatePlayerState } from '$lib/play/types';
import { latestSeatCombat, monsterReport } from './combatReport';

function battle(
	seed: number,
	player: Partial<PrivatePlayerState> = {},
	card: Partial<MonsterState> = {}
) {
	const red = makePlayer({
		attackDice: [{ instanceId: 'd', tier: 'basic' }],
		barrier: 1,
		monsterHand: [testMonsterCard(null, { hp: 5, maxHp: 5, damage: 2, ...card })],
		...player
	});
	const state = makeState(red, { Blue: makePlayer({ playerColor: 'Blue' }) }, seed);
	const result = fightMonster(state, 'Red')!;
	const combat: CombatState = {
		id: 'fight',
		kind: 'monster',
		step: 'resolved',
		killed: result.killed,
		log: result.log,
		sides: [
			{
				seat: 'Red',
				initiative: result.initiative,
				opponentInitiative: result.monsterInitiative,
				rolled: result.attacked,
				damageDealt: result.playerDamage,
				corrupted: result.corrupted
			}
		],
		monster: result.fought,
		monsterOutcome: result.monsterOutcome
	};
	return { combat, red, report: monsterReport(combat)! };
}

describe('monster damage report', () => {
	// Synthetic seeds reproduce the initiative rolls and damage of the reported
	// Arcane Synthesizer sequence. The middle fight is a real tie, not a free Mystic hit.
	it.each([
		{ seed: 22170, reroll: 12, status: 2, hp: 14, barrier: 2, after: 14, attacked: false },
		{ seed: 13856, reroll: 8, status: 3, hp: 14, barrier: 10, after: 5, attacked: true },
		{ seed: 12297, reroll: 11, status: 3, hp: 5, barrier: 2, after: 5, attacked: false }
	])(
		'Mystic reroll $reroll: Arcane Synthesizer $hp → $after',
		({ seed, reroll, status, hp, barrier, after, attacked }) => {
			const { combat, red, report } = battle(
				seed,
				{
					statusLevel: status,
					statusToken: status === 2 ? 'Corrupt' : 'Fallen',
					barrier,
					maxBarrier: 10,
					spirits: [spirit(1, { Mystic: 2, Beast: 5 })],
					attackDice: Array.from({ length: 7 }, (_, i) => ({
						instanceId: String(i),
						tier: 'exalted'
					}))
				},
				{ name: 'Arcane Synthesizer', difficulty: 3, hp, maxHp: 30, damage: 8, statusDamageReduction: true }
			);
			expect(combat.log.join(' ')).toContain(`You reroll the initiative die: ${reroll} `);
			expect(red.monsterHand?.[0].hp).toBe(after);
			expect(report.barrier).toBe(`${hp} → ${after}`);
			expect(combat.sides[0].rolled).toBe(attacked);
			expect(report.initiative).toBe(
				attacked
					? 'Initiative 0–0 · Both attacked at the same time'
					: 'Initiative 0–1 · Monster attacked first'
			);
			expect(report.damage).toBe(attacked ? '9 attack damage' : 'No attack');
			expect(report.detail).toBe(
				attacked ? '14 attack − 5 (Fallen)' : 'Corrupted before you could strike'
			);
			// Before this patch even a suppressed strike was stored as rolled: true.
			delete combat.monsterOutcome;
			combat.sides[0].rolled = true;
			expect(monsterReport(combat)).toMatchObject({
				damage: report.damage,
				initiative: report.initiative
			});
		}
	);

	it('distinguishes a blank from a stopped attack, a hit and an empty pool', () => {
		const blank = battle(1);
		expect(blank.combat.sides[0].corrupted).toBe(true);
		expect(blank.report).toMatchObject({
			damage: '0 attack damage',
			detail: 'Attack die rolled 0',
			barrier: '5 → 5'
		});
		expect(battle(9).report).toMatchObject({ damage: '1 attack damage', barrier: '5 → 4' });
		expect(battle(1, { attackDice: [] }).report.detail).toBe('No attack dice or bonus');
		expect(battle(2, { barrier: 3 }).report).toMatchObject({
			initiative: 'Initiative 0–1 · Monster attacked first',
			damage: '0 attack damage',
			detail: 'Attack die rolled 0'
		});
	});

	it('records the actual capped reduction at the status before corruption', () => {
		const { report, red } = battle(
			9,
			{ statusLevel: 2, statusToken: 'Corrupt' },
			{ difficulty: 3, statusDamageReduction: true }
		);
		expect(red.statusToken).toBe('Fallen');
		expect(report).toMatchObject({
			damage: '0 attack damage',
			detail: '1 attack − 1 (Corrupt)',
			barrier: '5 → 5'
		});
	});

	it.each([1, 69])(
		'a tied lethal hit still lands and counts only remaining Barrier (seed %i)',
		(seed) => {
			const { combat, red, report } = battle(
				seed,
				{ spirits: [spirit(1, { 'Feral Beast': 1 })] },
				{ hp: 2, damage: 4 }
			);
			expect(combat.sides[0].corrupted).toBe(true);
			expect(combat.killed).toBe(true);
			expect(red.monsterHand).toHaveLength(0);
			expect(report.initiative).toContain('at the same time');
			expect(report).toMatchObject({
				barrier: '2 → 0',
				damage: '3 attack damage',
				detail: '1 overkill'
			});
		}
	);

	it('explains a restored hit and passive deflection separately from attack damage', () => {
		const { combat, report } = battle(9, {}, { restoreAfterCombat: 3 });
		expect(report).toMatchObject({ barrier: '5 → 5', detail: 'Monster restored 1 Barrier' });
		combat.monsterOutcome!.deflected = 2;
		combat.monsterOutcome!.barrierLost += 2;
		combat.monster!.hp -= 2;
		expect(monsterReport(combat)).toMatchObject({
			damage: '1 attack damage',
			barrier: '5 → 3',
			detail: '2 deflected · Monster restored 1 Barrier'
		});
	});

	it('handles legacy initiative and an instant defeat without inventing a roll', () => {
		const { combat } = battle(2);
		delete combat.monsterOutcome;
		delete combat.sides[0].opponentInitiative;
		combat.sides[0].rolled = true;
		expect(combat.log).toContain(LOG_CORRUPTED_BEFORE_ATTACK);
		expect(monsterReport(combat)).toMatchObject({
			initiative: 'Monster attacked first',
			damage: 'No attack'
		});
		combat.log = [
			'You roll the initiative die: 4 (Pure needs 8 or less of 12) — gains the initiative.'
		];
		expect(monsterReport(combat)?.initiative).toBe('Both attacked at the same time');
		combat.sides[0].rolled = false;
		combat.killed = true;
		combat.log = ['Abyssal Execution: defeated the monster without battle.'];
		expect(monsterReport(combat)).toMatchObject({
			initiative: '',
			damage: 'Defeated without combat'
		});
	});

	it('uses the latest fight per seat, not the first participant or the last global fight', () => {
		const { combat } = battle(1);
		const group: CombatState = {
			id: 'group',
			kind: 'pvp',
			step: 'resolved',
			monster: null,
			killed: false,
			log: [],
			sides: [{ ...combat.sides[0], seat: 'Blue' }, combat.sides[0]]
		};
		const other: CombatState = {
			...combat,
			id: 'other',
			sides: [{ ...combat.sides[0], seat: 'Green' }]
		};
		const fights = [group, combat, other];
		expect(latestSeatCombat(fights, 'Red')).toBe(combat);
		expect(latestSeatCombat(fights, 'Blue')).toBe(group);
		expect(latestSeatCombat(fights, 'Green')).toBe(other);
		expect(latestSeatCombat(fights, null)).toBeNull();
		expect(monsterReport(group)).toBeNull();
	});
});
