import { nextId } from '../../rng';
import { DICE_TIER_ORDER } from '../../types';
import type { PrivatePlayerState } from '../../types';
import { druidAfterUpgrade, runAction } from '../actions';
import type { ClassAbility, ClassDecisions } from './types';

// Wolf Rider — "When you Rest, gain 1 [Spirit Augment] or upgrade the weakest 3 attack dice."
// (Michael, 3 December 2026: "reword wolf rider to, when you rest, gain 1 spirit augment or upgrade
// the weakest 3 attack dice.")
//
// Each Rest (Forest Region since 2026-12-05, `onRest`) gives one card with the two options. The Spirit Augment is
// of the player's choice, as before. The upgrade takes the three weakest attack dice that can still
// go up and moves each of them one step (Basic -> Enchanted -> Exalted); as with every general
// upgrade, a die never becomes Arcane this way. "Choose one" is not optional: an unanswered card
// (bots never answer) expires when the Benefits step starts and the engine applies `auto`.
// Until 3 December 2026: on arriving at the Mountain Region from a different location, choose one
// of restore 3 Barrier, 3 Max Barrier, 3 Basic Attack Dice or 1 Spirit Augment.

/** How many attack dice one Wolf Rider upgrade moves up a step. */
export const RIDER_UPGRADE_DICE = 3;

type RiderOption = 'augment' | 'upgrade';

/** The attack dice a Wolf Rider upgrade would move: the weakest ones that can still go up. */
export function riderUpgradeTargets(player: Pick<PrivatePlayerState, 'attackDice'>): PrivatePlayerState['attackDice'] {
	const top = DICE_TIER_ORDER.indexOf('exalted');
	return player.attackDice
		.map((die, index) => ({ die, index, rank: DICE_TIER_ORDER.indexOf(die.tier) }))
		.filter((d) => d.rank >= 0 && d.rank < top)
		.sort((a, b) => a.rank - b.rank || a.index - b.index)
		.slice(0, RIDER_UPGRADE_DICE)
		.map((d) => d.die);
}

/** The engine's pick for an unanswered card: the upgrade when a die can go up, else the augment. */
export function riderDefaultOption(player: Pick<PrivatePlayerState, 'attackDice'>): RiderOption {
	return riderUpgradeTargets(player).length > 0 ? 'upgrade' : 'augment';
}

export const ability: ClassAbility[] = [
	{
		on: 'onRest',
		run(ctx) {
			const { player, state } = ctx;
			(player.pendingDecisions ??= []).push({
				id: nextId(state.rng, 'dec'),
				source: 'class',
				kind: 'riderRest',
				prompt: 'Wolf Rider: you Rested. Choose one.',
				options: [
					{ id: 'augment', label: 'Gain 1 Spirit Augment of your choice' },
					{ id: 'upgrade', label: `Upgrade your weakest ${RIDER_UPGRADE_DICE} attack dice` }
				],
				expiresAt: 'benefits',
				expiryOptionId: 'auto'
			});
		}
	}
];

export const decisions: ClassDecisions = {
	riderRest(ctx, optionId) {
		const choice: RiderOption =
			optionId === 'auto' ? riderDefaultOption(ctx.player) : (optionId as RiderOption);
		if (optionId === 'auto') ctx.log.push('Wolf Rider: no choice made — the engine picks one.');
		if (choice === 'augment') {
			runAction(ctx, { kind: 'gainAugment', amount: 1 });
			return;
		}
		const targets = riderUpgradeTargets(ctx.player);
		for (const die of targets) die.tier = DICE_TIER_ORDER[DICE_TIER_ORDER.indexOf(die.tier) + 1];
		druidAfterUpgrade(ctx.player, targets.filter((die) => die.tier === 'exalted').length, ctx.log);
		ctx.log.push(
			targets.length > 0
				? `Wolf Rider: upgraded ${targets.length} attack ${targets.length === 1 ? 'die' : 'dice'} by one step.`
				: 'Wolf Rider: no attack dice can be upgraded.'
		);
	}
};
