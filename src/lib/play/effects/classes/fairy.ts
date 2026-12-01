import { runAction } from '../actions';
import { FAIRY_DICE_TIER } from '../../rules';
import type { ClassAbility, ClassHandler, ClassModule } from './types';

/**
 * "When Awakened, gain 1 Enchanted Attack for every spirit matching this Fairy's origin."
 * Per-awakening + origin-aware: only grants when the spirit that just awakened
 * (ctx.command.slotIndex) is itself a Fairy; counts every spirit whose origin overlaps that
 * Fairy's. A Fairy with no origin grants no dice.
 * Since 1 December 2026 the class has three names (Fire Fairy, Forest Fairy, Water Fairy), one
 * for each fairy spirit; the rule is this one for all three. Each name has its own handler that
 * answers only for an awakened spirit of that class, so a player with two fairies gets the dice
 * once, as before.
 */
const fairyAwakening = (className: string): ClassHandler => (ctx) => {
	const slot = (ctx.command as { slotIndex?: number } | undefined)?.slotIndex;
	if (slot == null) return;
	const fairy = ctx.player.spirits.find((s) => s.slotIndex === slot);
	if (!fairy || (fairy.classes?.[className] ?? 0) <= 0) return;
	const fairyOrigins = Object.keys(fairy.origins ?? {});
	if (fairyOrigins.length > 0) {
		const matching = ctx.player.spirits.filter((s) =>
			Object.keys(s.origins ?? {}).some((o) => fairyOrigins.includes(o))
		).length;
		if (matching > 0) runAction(ctx, { kind: 'gainAttackDice', tier: FAIRY_DICE_TIER, amount: matching });
	}
};

/** The class module of one Fairy class (abilities.ts registers the three names). */
export function fairyModule(className: string): ClassModule {
	return { ability: [{ on: 'awakening', run: fairyAwakening(className) }] satisfies ClassAbility[] };
}
