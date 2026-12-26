import { runAction } from '../actions';
import { PALADIN_AWAKEN_ARCANE_DICE, PALADIN_DAMAGE_CAP } from '../../rules';
import type { ClassAbility } from './types';

// Ash Paladin — "When I awaken, gain 2 Arcane Attack Dice. In [Combat], after all damage reduction
// is applied, you may cap incoming damage to 6."
// The cap: Michael, 2026-12-26 (BALANCE thread): "add an ability to ash paladin. incombat, after
// all damage reduction is applied, you may cap incoming damage to 6." For each hit her owner takes
// while she is awake (`onTakeDamage`), the damage that is left after every reduction, deflection
// and halving is at most 6 (combat.ts `takeDamage`, `incomingDamageCap`). A hit of 6 or less is
// unchanged. A hit that still empties the Barrier corrupts as always.
// READING, NOT HIS WORDS: the cap is applied every time, with no card to answer (Michael was told
// so the same day). A combat is resolved in one step, so a real choice would be a card in every
// round, as Raged Berserker has; less damage is what the owner wants in nearly every case.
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
	},
	{
		on: 'onTakeDamage',
		run(ctx) {
			ctx.player.incomingDamageCap = Math.min(ctx.player.incomingDamageCap ?? PALADIN_DAMAGE_CAP, PALADIN_DAMAGE_CAP);
		}
	}
];
