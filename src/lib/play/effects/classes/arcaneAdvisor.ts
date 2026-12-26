import { runAction } from '../actions';
import type { ClassAbility } from './types';

// Dark Mystic (Sorcerer; named Dark Loom until 2026-12-26, Michael: "rename dark loom to dark mystic")
// — "Each [Awakening] phase, gain 1 Enchanted Attack Dice."
// Michael, 2026-12-24: "change dark loom to just saying every awakening phase gain 1 enchanted
// attack dice". Until then: "... if you are Evil, gain 1 Enchanted Attack Dice." Fires with the
// other Awakening-Phase effects (the Benefits step). The die goes through the normal gain path
// (at most 10 attack dice, Druid). The old Exalted → Arcane upgrade card is gone.
export const ability: ClassAbility[] = [
	{
		on: 'awakeningPhase',
		run(ctx) {
			runAction(ctx, { kind: 'gainAttackDice', tier: 'enchanted', amount: 1 });
		}
	}
];
