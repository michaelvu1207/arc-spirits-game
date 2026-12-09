import { SPIRIT_WORLD_REPEAT } from '../../locationInteractions';
import type { ClassAbility } from './types';

// Star Traveler (Nomad) — "In the [Location] phase, you may do each location interaction up to two
// times, except at the Arcane Abyss." A +1 per-row allowance at the three Spirit World locations,
// via extraActions[SPIRIT_WORLD_REPEAT] (read by `locationRowAllowance`), re-granted onNavigate.
// Since 2026-12-05 (Michael: "star traveler cannot double actions in the arcane abyss btw") it
// gives nothing at the Arcane Abyss: no second monster draw, no second battle action, no second
// Arcane Abyss Summon. (Until 2026-11-28 a Nomad also gained 1 Any Rune in the Awakening Phase;
// Michael removed that.)
export const ability: ClassAbility[] = [
	{
		on: 'onNavigate',
		breakpoints: [{ count: 1, actions: [{ kind: 'extraAction', actionKey: SPIRIT_WORLD_REPEAT, amount: 1 }] }]
	}
];
