import type { ClassAbility } from './types';

// Fire Salamander — "In Combat, you may reroll your initiative dice and your attack dice once. When
// you discard me, gain 2 Enchanted Attack Dice." (Michael, 2026-12-21: "fire salamander should be
// able to reroll your initiative dice and your attack dice", "not just if they're zero". Until then:
// only the attack dice that showed 0. The dice on discard: 2026-12-15.)
//  - Attack dice: a per-combat flag that `rollAttack` (combat.ts) reads for each die. The game uses
//    the reroll as well as it can be used: a die that shows less than its own average is rolled
//    again once (a reading: he did not say who chooses the dice).
//  - Initiative dice: `hasInitiativeReroll` (combat.ts), the same reroll as Mystic (2); the two do
//    not add up.
//  - `onSpiritDiscard` fires with the class counts of the spirit that leaves, and only for an awake
//    spirit: the discard action, a spirit replaced by a summon, and a spirit sacrificed to
//    corruption (a reading: every way the owner discards it).
export const SALAMANDER_DISCARD_DICE = 2;

export const ability: ClassAbility[] = [
	{
		on: 'inCombat',
		run(ctx) {
			ctx.player.rerollAttackDice = true;
			ctx.log.push('Fire Salamander: attack dice that show less than their average are rolled again, once.');
		}
	},
	{
		on: 'onSpiritDiscard',
		breakpoints: [
			{ count: 1, actions: [{ kind: 'gainAttackDice', tier: 'enchanted', amount: SALAMANDER_DISCARD_DICE }] }
		]
	}
];
