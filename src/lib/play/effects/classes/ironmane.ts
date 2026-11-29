import { runAction } from '../actions';
import type { ClassAbility } from './types';

// Monster Hunter (Hero Ironmane) — "When you use a Power, you have 1 extra battle action this
// round." (Michael, 2026-11-29: "rework monster hunter such that if you use a power this turn, then
// you can attack again". From 2026-11-28 until then: only while its owner had the fewest Victory
// Points.) Checked once a round at Navigation Reveal, where the allowance of the round is granted
// (extraActions['combat']): a Power is used when it was played with the destination, and the reveal
// has put it in `navigationPower` before this trigger fires.
export const ability: ClassAbility[] = [
	{
		on: 'onNavigate',
		run(ctx) {
			if (!ctx.player.navigationPower) {
				ctx.log.push('Monster Hunter: no Power used this round — no extra battle action.');
				return;
			}
			runAction(ctx, { kind: 'extraAction', actionKey: 'combat', amount: 1 });
		}
	}
];
