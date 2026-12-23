import type { ClassAbility } from './types';

// Fire Salamander — "In Combat, you may reroll your initiative dice and your attack dice once."
// (Michael, 2026-12-21: "fire salamander should be able to reroll your initiative dice and your
// attack dice", "not just if they're zero"; 2026-12-23: "remove the discard part and gain 2
// enchnated dice part of the salamander class". From 2026-12-15 to that day a discarded Fire
// Salamander gave 2 Enchanted Attack Dice.)
//  - Attack dice: a per-combat flag that `rollAttack` (combat.ts) reads for each die. The game uses
//    the reroll as well as it can be used: a die that shows less than its own average is rolled
//    again once (a reading: he did not say who chooses the dice).
//  - Initiative dice: `hasInitiativeReroll` (combat.ts), the same reroll as Mystic (2); the two do
//    not add up.
export const ability: ClassAbility[] = [
	{
		on: 'inCombat',
		run(ctx) {
			ctx.player.rerollAttackDice = true;
			ctx.log.push('Fire Salamander: attack dice that show less than their average are rolled again, once.');
		}
	}
];
