import type { ClassAbility } from './types';

// Salamander — "In combat, roll again each attack dice that shows 0, once. When you discard me,
// gain 2 Enchanted Attack Dice." (Michael, 2026-12-15: "if you discard me, gain 2 enchanted attack
// dice", then "it should be in addition to the re-rolling zeros".)
//  - The reroll arms a per-combat flag that `rollAttack` (combat.ts) reads per die.
//  - `onSpiritDiscard` fires with the class counts of the spirit that leaves, and only for an awake
//    spirit: the discard action, a spirit replaced by a summon, and a spirit sacrificed to
//    corruption (a reading: every way the owner discards it).
export const SALAMANDER_DISCARD_DICE = 2;

export const ability: ClassAbility[] = [
	{
		on: 'inCombat',
		run(ctx) {
			ctx.player.rerollZeroDice = true;
			ctx.log.push('Attack dice that show 0 are rolled again, once.');
		}
	},
	{
		on: 'onSpiritDiscard',
		breakpoints: [
			{ count: 1, actions: [{ kind: 'gainAttackDice', tier: 'enchanted', amount: SALAMANDER_DISCARD_DICE }] }
		]
	}
];
