import { offerRuneOfChoice } from '../runeChoice';
import type { ClassAbility } from './types';

// Cultivator — the max barrier engine: on Rest (Michael, 2026-12-17: "move the cultivator class to be
// only at the rest location"; on Cultivate before), 2 / 3 / 4 / 5 Cultivators give
// 1 / 2 / 3 / 5 Max Barrier. A lone Cultivator grants nothing. gainMaxBarrier is capped at 10; at 10 each point restores 1 Barrier instead (2026-12-24).
// 5 Cultivators also give 1 rune of your choice on each Rest (Michael, 2026-12-21: "for 5 cultivator,
// gain 1 of any rune", "in addition"): one card with the four land runes, as every rune of choice.
// (The relic of 5 Cultivators went out with all relics on 2026-12-14.)
export const CULTIVATOR_RUNE_COUNT = 5;
export const ability: ClassAbility[] = [
	{
		on: 'onRest',
		breakpoints: [
			{ count: 2, actions: [{ kind: 'gainMaxBarrier', amount: 1 }] },
			{ count: 3, actions: [{ kind: 'gainMaxBarrier', amount: 2 }] },
			{ count: 4, actions: [{ kind: 'gainMaxBarrier', amount: 3 }] },
			{ count: 5, actions: [{ kind: 'gainMaxBarrier', amount: 5 }] }
		]
	},
	{
		on: 'onRest',
		run(ctx) {
			if (ctx.traitCount >= CULTIVATOR_RUNE_COUNT) offerRuneOfChoice(ctx.state, ctx.player, 'Cultivator', ctx.log);
		}
	}
];
