/**
 * Runtime resolver map for player-decision cards (the `choose` effect action).
 *
 * Each `PendingDecision.kind` maps to a resolver. Resolvers now live COLOCATED with
 * their class in `./classes/<name>.ts` (exported as `decisions`); `abilities.ts`
 * merges them into {@link CLASS_DECISIONS}. This module simply exposes that merged
 * map as `DECISION_RESOLVERS`, the name the runtime's `resolveDecision` command
 * looks resolvers up by — so adding a "may" choice is a single-file change.
 */

import type { EffectContext } from './context';
import { CLASS_DECISIONS } from './abilities';
import { decisions as RUNE_CHOICE_DECISIONS } from './runeChoice';
import { EMBERS_KIND, PETRA_KIND, PIXIA_GAIN_KIND, PIXIA_NAVIGATE_KIND, resolveEmbersBurn, resolvePetraTake, resolvePixiaGain, resolvePixiaNavigate } from '../guardians';

export const DECISION_RESOLVERS: Record<
	string,
	(ctx: EffectContext, optionId: string, selectedInstanceIds?: string[]) => void
> = {
	...CLASS_DECISIONS,
	// "Gain a rune of your choice" (Ocean Princess; a player mat with no rune of its own type).
	...RUNE_CHOICE_DECISIONS,
	// Embers (guardian): runes discarded at the reveal for more damage this round.
	[EMBERS_KIND]: (ctx, optionId) => resolveEmbersBurn(ctx.player, optionId, ctx.log),
	// Petra (guardian): take a Spirit Augment off a spirit into the reserve.
	[PETRA_KIND]: (ctx, optionId) => resolvePetraTake(ctx.state, ctx.seat, optionId, ctx.log),
	// Pixia (guardian): the player she navigates with; her gain when the Location step begins.
	[PIXIA_NAVIGATE_KIND]: (ctx, optionId) => resolvePixiaNavigate(ctx.state, ctx.seat, optionId, ctx.log),
	[PIXIA_GAIN_KIND]: (ctx, optionId) => resolvePixiaGain(ctx, optionId)
};
