import { nextId } from '../../rng';
import type { PrivatePlayerState } from '../../types';
import { barrierTokens, runAction } from '../actions';
import type { ClassAbility, ClassDecisions } from './types';

// Master — "On Cultivate, gain 2 Max Barrier or restore 2 Barrier." (New Max Barrier arrives
// intact.) The two differ only while some Barrier is broken and Max Barrier is below its cap, so
// a card is made only then:
//  - Barrier full ⇒ Max Barrier (a restore would give nothing);
//  - Max Barrier at the cap ⇒ restore;
//  - otherwise the player chooses. An unanswered card (bots never answer) gives Max Barrier
//    when the Benefits step starts (or at Cleanup for a later Cultivate).

export const MASTER_CULTIVATE_KIND = 'masterCultivate';
export const MASTER_AMOUNT = 2;
/** Damage Old Master takes off each hit in a combat (Michael, 2026-12-21: "old master should be able
 *  to reduce incoming damage by 1"). In addition to the Cultivate ability; a reading. */
export const MASTER_DAMAGE_REDUCTION = 1;
const MAX_BARRIER_CAP = 10;

type MasterOption = 'maxBarrier' | 'restore';

/** What each option would give right now. */
export function masterGains(player: Pick<PrivatePlayerState, 'maxBarrier' | 'barrier'>): {
	max: number;
	restore: number;
} {
	return {
		max: Math.max(0, Math.min(MASTER_AMOUNT, MAX_BARRIER_CAP - player.maxBarrier)),
		restore: Math.max(0, Math.min(MASTER_AMOUNT, player.maxBarrier - player.barrier))
	};
}

/** The pick when there is no real choice, and for an unanswered card. */
export function masterDefaultOption(
	player: Pick<PrivatePlayerState, 'maxBarrier' | 'barrier'>
): MasterOption {
	const gains = masterGains(player);
	return gains.max > 0 || gains.restore === 0 ? 'maxBarrier' : 'restore';
}

export const ability: ClassAbility[] = [
	{
		on: 'inCombat',
		breakpoints: [{ count: 1, actions: [{ kind: 'reduceIncomingDamage', amount: MASTER_DAMAGE_REDUCTION }] }]
	},
	{
		on: 'onCultivate',
		run(ctx) {
			const { player, state } = ctx;
			const gains = masterGains(player);
			if (gains.max === 0 || gains.restore === 0) {
				// No real choice: one of the two would give nothing.
				if (masterDefaultOption(player) === 'restore') {
					runAction(ctx, { kind: 'restoreBarrier', amount: MASTER_AMOUNT });
				} else {
					runAction(ctx, { kind: 'gainMaxBarrier', amount: MASTER_AMOUNT });
				}
				return;
			}
			player.pendingDecisions = player.pendingDecisions ?? [];
			player.pendingDecisions.push({
				id: nextId(state.rng, 'dec'),
				source: 'class',
				kind: MASTER_CULTIVATE_KIND,
				prompt: 'Old Master: you Cultivated. Choose one.',
				options: [
					{ id: 'maxBarrier', label: `Gain ${barrierTokens(MASTER_AMOUNT)}` },
					{ id: 'restore', label: `Restore ${MASTER_AMOUNT} Barrier` }
				],
				expiresAt: 'benefits',
				expiryOptionId: 'auto'
			});
		}
	}
];

export const decisions: ClassDecisions = {
	[MASTER_CULTIVATE_KIND](ctx, optionId) {
		const choice: MasterOption =
			optionId === 'restore' ? 'restore' : optionId === 'maxBarrier' ? 'maxBarrier' : masterDefaultOption(ctx.player);
		if (choice === 'restore') runAction(ctx, { kind: 'restoreBarrier', amount: MASTER_AMOUNT });
		else runAction(ctx, { kind: 'gainMaxBarrier', amount: MASTER_AMOUNT });
	}
};
