import type { ClassAbility } from './types';

// Nomad — "You may do ALL location interactions up to two times." A +1 per-row allowance via
// extraActions['locationInteraction'], re-granted onNavigate. (Until 2026-11-28 a Nomad also
// gained 1 Any Rune in the Awakening Phase; Michael removed that.)
export const ability: ClassAbility[] = [
	{
		on: 'onNavigate',
		breakpoints: [{ count: 1, actions: [{ kind: 'extraAction', actionKey: 'locationInteraction', amount: 1 }] }]
	}
];
