import { runAction } from '../actions';
import { PALADIN_AWAKEN_ARCANE_DICE, PALADIN_INITIATIVE_DICE } from '../../rules';
import type { ClassAbility } from './types';

// Paladin — "On this spirit's Awakening, gain 1 Initiative Die permanently and 2 Arcane Attack Dice."
// (The dice: Michael, 2026-11-29: "the paladin should also grant 2 arcane attack dice". The die: Michael, 2026-11-28:
// "paladin should be reworked, paladin should gain 1 initiative dice permanently when awakened".)
// The die comes once, when the awakened spirit itself is a Paladin, and stays with the player for
// the rest of the game (also when the spirit is discarded later). Every initiative die is rolled in
// each combat and each one that hits is 1 initiative (combat.ts `rollInitiativeDice`). The old
// tie-break ("the same initiative: your side attacks first") is gone.
export const ability: ClassAbility[] = [
	{
		on: 'awakening',
		run(ctx) {
			const slot = (ctx.command as { slotIndex?: number } | undefined)?.slotIndex;
			const awakened = slot == null ? undefined : ctx.player.spirits.find((s) => s.slotIndex === slot);
			if (!awakened || (awakened.classes?.['Ash Paladin'] ?? 0) <= 0) return;
			ctx.player.extraInitiativeDice = (ctx.player.extraInitiativeDice ?? 0) + PALADIN_INITIATIVE_DICE;
			const dice = 1 + ctx.player.extraInitiativeDice;
			ctx.log.push(`Ash Paladin: gained 1 Initiative Die for the rest of the game (${dice} initiative dice now).`);
			// Like Mage's dice: gained through the action, so "when you gain attack dice" abilities see them.
			runAction(ctx, { kind: 'gainAttackDice', tier: 'arcane', amount: PALADIN_AWAKEN_ARCANE_DICE });
		}
	}
];
