import { nextId } from '../../rng';
import { MAX_ATTACK_DICE } from '../../types';
import { runAction } from '../actions';
import type { ClassAbility, ClassDecisions } from './types';

export const WANDERER_KIND = 'foxWanderer';
export const WANDERER_DICE = 2;

// Fox Wanderer — "When you enter a location where you were not last round, gain 2 Basic Attack
// Dice or upgrade one of your weakest attack dice." (The upgrade: Michael, 2026-12-21: "fox wanderer
// should have an 'or upgrade one of your weakest attack dice'".) Checked at Navigation Reveal:
// `previousDestination` is the location of the previous round (set when a new round begins; null
// in round 1, so round 1 counts as a new location).
// The upgrade is one step of the weakest die that can go up (Basic to Enchanted, Enchanted to
// Exalted), as Elementalist's. A card asks only when both halves do something: with no die that
// can go up the dice come at once, and with all 10 attack dice the upgrade is done at once. An
// unanswered card gives the dice at the Benefits step.
export const ability: ClassAbility[] = [
	{
		on: 'onNavigate',
		run(ctx) {
			const here = ctx.player.navigationDestination;
			if (!here || here === (ctx.player.previousDestination ?? null)) return;
			const dice = ctx.player.attackDice ?? [];
			const canUpgrade = dice.some((d) => d.tier === 'basic' || d.tier === 'enchanted');
			const room = dice.length < MAX_ATTACK_DICE;
			if (!canUpgrade) {
				runAction(ctx, { kind: 'gainAttackDice', tier: 'basic', amount: WANDERER_DICE });
				return;
			}
			if (!room) {
				runAction(ctx, { kind: 'upgradeDice', times: 1 });
				return;
			}
			(ctx.player.pendingDecisions ??= []).push({
				id: nextId(ctx.state.rng, 'dec'),
				source: 'class',
				kind: WANDERER_KIND,
				sourceLabel: 'Fox Wanderer',
				prompt: 'Fox Wanderer: you entered a new location. Gain 2 Basic Attack Dice or upgrade one of your weakest attack dice.',
				options: [
					{ id: 'dice', label: `Gain ${WANDERER_DICE} Basic Attack Dice` },
					{ id: 'upgrade', label: 'Upgrade 1 of your weakest attack dice' }
				],
				expiresAt: 'benefits',
				expiryOptionId: 'dice'
			});
			ctx.log.push('Decision: Fox Wanderer — 2 Basic Attack Dice or 1 upgrade of your weakest attack dice.');
		}
	}
];

export const decisions: ClassDecisions = {
	[WANDERER_KIND](ctx, optionId) {
		if (optionId === 'upgrade') runAction(ctx, { kind: 'upgradeDice', times: 1 });
		else if (optionId === 'dice') runAction(ctx, { kind: 'gainAttackDice', tier: 'basic', amount: WANDERER_DICE });
	}
};
