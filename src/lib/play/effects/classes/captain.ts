import { nextId } from '../../rng';
import { runAction } from '../actions';
import { gainBaseRune, RUNE_CHOICES } from '../runeChoice';
import type { ClassAbility, ClassDecisions } from './types';

/**
 * Captain — "If you are Good, when you defeat a monster other than Abyss Lurker in [Combat], you may gain 1
 * Spirit Augment or 1 rune of your choice." (Worded so on 2026-12-15, with Michael's agreement.) (Michael, 2026-12-15: "if you are good, when you kill a
 * monster, you can gain a spirit augment or one of any rune", then "captain should be class 1 or
 * above monster".)
 *  - Difficulty 1 or higher: a card of the Difficulty 1, 2 or 3 decks. The permanent monster does
 *    not count (reading of "class 1 or above", not Michael's words).
 *  - One card for every awake Captain and every monster defeated. "May": the card has a "Nothing"
 *    option. An unanswered card (bots never answer) gives the Spirit Augment at the Benefits step.
 *  - Good only: an Evil player has no Hero class count (effects/apply.ts awakenedClassCounts).
 * Until 2026-12-15 the class gave 1 more damage in combat for every other awake Hero.
 */
export const CAPTAIN_KILL_KIND = 'captainKill';

export const ability: ClassAbility[] = [
	{
		on: 'onMonsterKill',
		run(ctx) {
			const { player, state, log, combat } = ctx;
			if (!combat?.killed || combat.monsterPermanent) return;
			if ((combat.monsterDifficulty ?? 0) < 1) return;
			for (let i = 0; i < Math.max(1, ctx.traitCount); i += 1) {
				(player.pendingDecisions ??= []).push({
					id: nextId(state.rng, 'dec'),
					source: 'class',
					kind: CAPTAIN_KILL_KIND,
					sourceLabel: 'Hero Captain',
					prompt: 'Hero Captain: you defeated a monster. You may gain one.',
					options: [
						{ id: 'augment', label: 'Gain 1 Spirit Augment of your choice' },
						...RUNE_CHOICES.map(([id, name]) => ({ id, label: `Gain 1 ${name}` })),
						{ id: 'none', label: 'Nothing' }
					],
					expiresAt: 'benefits',
					expiryOptionId: 'augment'
				});
			}
			log.push('Decision: Hero Captain — gain 1 Spirit Augment or 1 rune of your choice.');
		}
	}
];

export const decisions: ClassDecisions = {
	[CAPTAIN_KILL_KIND](ctx, optionId) {
		if (optionId === 'augment') {
			runAction(ctx, { kind: 'gainAugment', amount: 1 });
			return;
		}
		if (!RUNE_CHOICES.some(([id]) => id === optionId)) return;
		const name = gainBaseRune(ctx.player, optionId);
		if (name) ctx.log.push(`Hero Captain: gained ${name}.`);
	}
};
