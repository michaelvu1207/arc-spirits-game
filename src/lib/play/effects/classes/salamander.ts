import type { ClassAbility } from './types';

// Salamander — "When you discard me, gain 2 Enchanted Attack Dice." (Michael, 2026-12-15: "if you
// discard me, gain 2 enchanted attack dice".) `onSpiritDiscard` fires with the class counts of the
// spirit that leaves, and only for an awake spirit: the discard action, a spirit replaced by a
// summon, and a spirit sacrificed to corruption (a reading: every way the owner discards it).
// Until 2026-12-15: "In combat, roll again each attack dice that shows 0, once." (the
// `rerollZeroDice` flag in combat.ts; nothing sets it any more).
export const SALAMANDER_DISCARD_DICE = 2;

export const ability: ClassAbility[] = [
	{
		on: 'onSpiritDiscard',
		breakpoints: [
			{ count: 1, actions: [{ kind: 'gainAttackDice', tier: 'enchanted', amount: SALAMANDER_DISCARD_DICE }] }
		]
	}
];
