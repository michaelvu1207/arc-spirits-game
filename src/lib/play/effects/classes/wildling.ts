import { runAction } from '../actions';
import type { ClassAbility } from './types';

// Wildling (Jungle Girl) — "Once a round, when you defeat a monster, you have 1 extra battle
// action." (Michael, 2026-11-29: "change the ability of Wildling such that Once a turn when you
// kill a monster, you gain another Monster Attack action.")
//  - The extra action is a battle action (`extraActions['combat']`, the same as Monster Hunter's):
//    the allowance of the round is read when the player starts a fight, so it can be used at once.
//  - Once a round: `wildlingActionUsed` is set here and cleared when the next round starts.
// Until 2026-11-29 the class gave 1 Exalted Attack Dice with every gain of attack dice; that is gone.
export const ability: ClassAbility[] = [
	{
		on: 'onMonsterKill',
		run(ctx) {
			if (!ctx.combat?.killed || ctx.player.wildlingActionUsed) return;
			ctx.player.wildlingActionUsed = true;
			ctx.log.push('Jungle Girl: defeated a monster — 1 extra battle action this round.');
			runAction(ctx, { kind: 'extraAction', actionKey: 'combat', amount: 1 });
		}
	}
];
