import { runAction } from '../actions';
import { DRAW_AS_BATTLE } from '../../locationInteractions';
import type { ClassAbility } from './types';

// Monster Hunter (Hero Ironmane) — "At the Arcane Abyss, instead of drawing a monster card, you may
// take a battle action." (Michael, 2026-12-05: "instead of drawing a monster card, you may instead
// do a battle action in place of this action"; Powers leave the game, so "1 extra battle action
// when you use a Power" is gone.) The Arcane Abyss gives one monster draw a visit and one battle
// action a round (a fight or the Arcane Abyss Summon). With Hero Ironmane awake at the Navigation
// Reveal, a draw that is not made can be used as a battle action: `locationInteractions.ts` counts
// it (`monsterFightsLeft`, `monsterDrawsLeft`).
export const ability: ClassAbility[] = [
	{
		on: 'onNavigate',
		run(ctx) {
			if ((ctx.player.extraActions?.[DRAW_AS_BATTLE] ?? 0) > 0) return;
			runAction(ctx, { kind: 'extraAction', actionKey: DRAW_AS_BATTLE, amount: 1 });
		}
	}
];
