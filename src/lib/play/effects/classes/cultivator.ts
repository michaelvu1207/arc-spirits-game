import type { ClassAbility } from './types';

// Cultivator — the max barrier engine: on Rest (Michael, 2026-12-17: "move the cultivator class to be
// only at the rest location"; on Cultivate before), 2 / 3 / 4 / 5 Cultivators give
// 1 / 2 / 3 / 5 Max Barrier. A lone Cultivator grants nothing. gainMaxBarrier is capped at 10.
// (The relic of 5 Cultivators went out with all relics on 2026-12-14.)
export const ability: ClassAbility[] = [
	{
		on: 'onRest',
		breakpoints: [
			{ count: 2, actions: [{ kind: 'gainMaxBarrier', amount: 1 }] },
			{ count: 3, actions: [{ kind: 'gainMaxBarrier', amount: 2 }] },
			{ count: 4, actions: [{ kind: 'gainMaxBarrier', amount: 3 }] },
			{ count: 5, actions: [{ kind: 'gainMaxBarrier', amount: 5 }] }
		]
	}
];
