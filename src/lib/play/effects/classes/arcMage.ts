import { runAction } from '../actions';
import type { ClassAbility } from './types';

/** Arcane Attack Dice Hero Nyra gives for one replaced spirit that carried a Spirit Augment. */
export const NYRA_DICE = 1;

// Hero Nyra — "If you are Good, when you summon a spirit and discard a spirit with a Spirit
// Augment on it, gain 1 Arcane Attack Dice (once a round)." (Michael, 2026-12-20: "when you summon
// spirits, if you discard a spirit with an augment on it, gain 1 arcane attack dice"; once a round
// is the wording he said yes to the same day.) Until then: discard 3 placed augments for 2 Arcane
// dice when you Cultivate (2026-12-16).
// Only a summon that takes the place of a spirit counts (the board is full, the summon names the
// spirit to discard): not a summon into an open slot, a discard by hand or a corruption sacrifice.
export const ability: ClassAbility[] = [
	{
		on: 'onSpiritSummonReplacement',
		run(ctx) {
			if (!ctx.summon?.replacedHadAugment) return;
			if (ctx.player.nyraReplacementRound != null && ctx.player.nyraReplacementRound === ctx.state.round) return;
			ctx.player.nyraReplacementRound = ctx.state.round;
			runAction(ctx, { kind: 'gainAttackDice', tier: 'arcane', amount: NYRA_DICE });
			ctx.log.push(`Hero Nyra: a spirit with a Spirit Augment was replaced: gained ${NYRA_DICE} Arcane Attack Dice.`);
		}
	}
];
