import { runAction } from '../actions';
import type { ClassAbility, ClassHandler } from './types';

/** Tide Huntress: Arcane Attack Dice gained when the spirit awakens (3 until 2026-12-03;
 *  Michael: "remove 1 dice from tide huntress"). */
export const HUNTRESS_AWAKEN_ARCANE_DICE = 2;

// Tide Huntress — "When this spirit awakens, gain 2 Arcane Attack Dice." It gives no initiative.
// The awakening grant fires only when the spirit that just awakened is itself a Huntress
// (`ctx.command.slotIndex`), not on every later awakening while a Huntress is in play.
const huntressAwakening: ClassHandler = (ctx) => {
	const slot = (ctx.command as { slotIndex?: number } | undefined)?.slotIndex;
	if (slot == null) return;
	const spirit = ctx.player.spirits.find((s) => s.slotIndex === slot);
	if (!spirit || (spirit.classes?.['Tide Huntress'] ?? 0) <= 0) return;
	runAction(ctx, { kind: 'gainAttackDice', tier: 'arcane', amount: HUNTRESS_AWAKEN_ARCANE_DICE });
};

export const ability: ClassAbility[] = [{ on: 'awakening', run: huntressAwakening }];
