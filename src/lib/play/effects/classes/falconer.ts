import { offerRuneOfChoice } from '../runeChoice';
import type { ClassAbility } from './types';

// Falconer (Eagle Keeper) — "When you Rest, you may gain 1 [Rune] of your choice." (Michael,
// 2026-12-15: "when you rest you may gain one of any rune".) Each Rest gives one card with the
// four land runes; an unanswered card gives its first rune at the Benefits step.
// From 2026-11-30 until then: a rune of the region the owner navigated to.
export const ability: ClassAbility[] = [
	{
		on: 'onRest',
		run(ctx) {
			offerRuneOfChoice(ctx.state, ctx.player, 'Eagle Keeper', ctx.log);
		}
	}
];
