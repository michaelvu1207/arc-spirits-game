import { runAction } from '../actions';
import type { ClassAbility } from './types';

// Wildling (Jungle Girl) — "At the Arcane Abyss, you have 1 more battle action." (Michael,
// 2026-12-15: "gain one monster battle action in the arcane abyss".)
//  - Given at the Navigation reveal of every round in which the owner's destination is the Arcane
//    Abyss (`extraActions['combat']`, cleared when the next round starts). No kill is needed.
//  - Not at the Great Plains: the paid fight there stays at the owner's normal battle actions.
// Until 2026-12-15: once a round, 1 extra battle action after defeating a monster.
export const ability: ClassAbility[] = [
	{
		on: 'onNavigate',
		run(ctx) {
			if (ctx.player.navigationDestination !== 'Arcane Abyss') return;
			ctx.log.push('Jungle Girl: at the Arcane Abyss — 1 more battle action this round.');
			runAction(ctx, { kind: 'extraAction', actionKey: 'combat', amount: ctx.traitCount > 0 ? ctx.traitCount : 1 });
		}
	}
];
