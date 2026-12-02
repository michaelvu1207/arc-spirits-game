import { runAction } from '../actions';
import { nextId } from '../../rng';
import type { ClassAbility, ClassDecisions } from './types';

// Healer (Hero Mintyheart) — "When you Train, if at 10 Max Barrier, restore 3 Barrier. When
// discarded, restore 2 Barrier." No point (Michael, 2026-11-18). Rest was renamed Train
// (Michael, 2026-12-01), so the opt-in now fires on Train.
//
// The discard restore fires on `onSpiritDiscard` while an awakened Healer is in play. The on-Train
// opt-in (a bespoke `run` handler gated on the full 10 max barrier) offers the restore of 3 via
// the `healerRestore` resolver.
export const ability: ClassAbility[] = [
	{
		on: 'onSpiritDiscard',
		breakpoints: [{ count: 1, actions: [{ kind: 'restoreBarrier', amount: 2 }] }]
	},
	{
		on: 'onTrain',
		run(ctx) {
			const { player, log, state } = ctx;
			// Gate: the reward is only available at the full 10 max barrier breakpoint.
			if (player.maxBarrier < 10) {
				// No-silent-no-op: a player below 10 max barrier simply isn't offered the
				// choice. We leave a log breadcrumb so the gate stays observable.
				log.push('Hero Mintyheart: need 10 max barrier to restore barrier.');
				return;
			}
			player.pendingDecisions.push({
				id: nextId(state.rng, 'dec'),
				source: 'class',
				kind: 'healerRestore',
				prompt: 'When you Train, you may restore 3 barrier.',
				options: [
					{ id: 'yes', label: 'Restore 3 barrier' },
					{ id: 'no', label: 'No' }
				]
			});
			log.push('Decision: When you Train, restore 3 barrier?');
		}
	}
];

// Resolver for the opt-in card: restore 3 barrier (self only).
export const decisions: ClassDecisions = {
	healerRestore(ctx, optionId) {
		if (optionId !== 'yes') return;
		runAction(ctx, { kind: 'restoreBarrier', amount: 3 });
	}
};
