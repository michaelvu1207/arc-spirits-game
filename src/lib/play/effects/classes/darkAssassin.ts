import { runAction } from '../actions';
import { PALADIN_AWAKEN_ARCANE_DICE } from '../../rules';
import type { ClassAbility } from './types';

// Ash Paladin — "When I awaken, gain 2 Arcane Attack Dice."
// (The dice: Michael, 2026-11-29: "the paladin should also grant 2 arcane attack dice".)
// No Initiative Die any more: Michael, 2026-12-24: "remove the initiative dice from ash paladi".
// From 28 November to 24 December 2026 her awakening also gave 1 Initiative Die for the rest of the
// game. Nothing grants an extra initiative die now; the engine still rolls `extraInitiativeDice`
// (combat.ts `rollInitiativeDice`) for a player who holds one from a room started before the change.
// The dice come once, when the awakened spirit itself is Ash Paladin.
// She awakens for 3 Fire Runes (data/hex_spirits.json; Michael, 2026-12-24: "ash paladin goes down
// to 3 runes"; 4 until then).
export const ability: ClassAbility[] = [
	{
		on: 'awakening',
		run(ctx) {
			const slot = (ctx.command as { slotIndex?: number } | undefined)?.slotIndex;
			const awakened = slot == null ? undefined : ctx.player.spirits.find((s) => s.slotIndex === slot);
			if (!awakened || (awakened.classes?.['Ash Paladin'] ?? 0) <= 0) return;
			// Like Mage's dice: gained through the action, so "when you gain attack dice" abilities see them.
			runAction(ctx, { kind: 'gainAttackDice', tier: 'arcane', amount: PALADIN_AWAKEN_ARCANE_DICE });
		}
	}
];
