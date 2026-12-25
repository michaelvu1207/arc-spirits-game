import { gainBaseRune } from '../runeChoice';
import { isEvilAlignment } from '../../types';
import type { ClassAbility } from './types';

/** The rune Ocean Princess gives: the Water Rune (data/runes.json). */
export const PRINCESS_RUNE_ID = '5eba8681-16b8-4563-b017-22c80a84b35b';
// Ocean Princess — "Each [Awakening] phase, if you are Good, gain 1 Water Rune."
// Michael, 2026-12-24: "Ocean princess should only give 1 water rune each awakening phase if you
// are good. get rid of the awakened spirits requirements". Until then: "if you are not Evil and
// all your spirits are awakened, gain 1 [Rune] of your choice" (a card with the four land runes).
// Good = Pure or Tainted, the same as "not Evil". The rune comes at once, with no card. Checked
// when the Awakening Phase effects fire: the engine does that once a round, when the Benefits
// step starts (phases.ts `enterBenefits`).
export const ability: ClassAbility[] = [
	{
		on: 'awakeningPhase',
		run(ctx) {
			const { player, log } = ctx;
			if (isEvilAlignment(player.statusLevel)) return;
			if (ctx.state.phase === 'cleanup') return; // the final-scoring pass of a finished game
			const name = gainBaseRune(player, PRINCESS_RUNE_ID);
			if (name) log.push(`Ocean Princess: you are Good — gained 1 ${name}.`);
		}
	}
];
