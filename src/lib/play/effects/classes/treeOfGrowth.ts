import { runAction } from '../actions';
import type { ClassAbility } from './types';

// Root Druid — "Each Awakening phase, restore Barrier equal to half the damage you dealt in Combat
// this round (rounded down)." (Michael, 2026-12-23: "in the awakening phase, restore barriers equal
// to half the amount of damage you dealed (rounded down)"; awakening cost 3 Forest runes, it was 4.)
// From 2026-12-15 to that day: one Exalted die from the supply for each die upgraded to Exalted.
// `damageDealtThisRound` (combat.ts) adds the damage of the player's own attack in every combat of
// the round: a monster fight (after the monster's reductions) and an attack between players (the
// player's own roll, once, however many players it hits). It is set to 0 when a round starts
// (phases.ts). Readings, not his words:
//  - the damage is that of this round only;
//  - it is the whole damage of the attack, also the part above the Barrier the target had left;
//  - an attack that did not happen (corrupted before attacking) and deflected damage count nothing;
//  - the damage counts even if Root Druid was still face-down when it was dealt (it awakens in the
//    step after this one, so a Root Druid awakened this round restores from the next round on).
// Uses the engine's `awakeningPhase` event, the same beat as every other "Each Awakening phase" text.
export const ability: ClassAbility[] = [
	{
		on: 'awakeningPhase',
		run(ctx) {
			const dealt = ctx.player.damageDealtThisRound ?? 0;
			const amount = Math.floor(dealt / 2);
			if (amount <= 0) return;
			ctx.log.push(`Root Druid: you dealt ${dealt} damage this round — restore ${amount} Barrier.`);
			runAction(ctx, { kind: 'restoreBarrier', amount });
		}
	}
];
