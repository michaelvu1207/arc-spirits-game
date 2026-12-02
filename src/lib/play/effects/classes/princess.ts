import { offerRuneOfChoice, RUNE_CHOICE_KIND } from '../runeChoice';
import { isEvilAlignment } from '../../types';
import type { ClassAbility } from './types';

// Princess — "In the Awakening Phase, if you are not Evil and all your spirits are awakened,
// gain 1 Any basic Rune." Checked when the Awakening Phase effects fire (the Benefits step). No
// point (balance test, 2026-11-18; Michael: "the Princess should just do something else
// entirely"). The rune is a placeholder effect chosen for the test, not Michael's wording.
export const ability: ClassAbility[] = [
	{
		on: 'awakeningPhase',
		run(ctx) {
			const { player, log } = ctx;
			if (isEvilAlignment(player.statusLevel)) return;
			if (player.spirits.length === 0 || player.spirits.some((s) => s.isFaceDown)) return;
			if (ctx.state.phase === 'cleanup') return; // the final-scoring pass of a finished game
			// A rune of the player's choice, chosen now (2 December 2026: nobody holds a wild rune).
			if ((player.pendingDecisions ?? []).some((d) => d.kind === RUNE_CHOICE_KIND && d.sourceLabel === 'Ocean Princess')) return;
			log.push('Ocean Princess: not Evil and every spirit awakened — gain 1 rune of your choice.');
			offerRuneOfChoice(ctx.state, player, 'Ocean Princess', log);
		}
	}
];
