import { nextId } from '../../rng';
import { BERSERKER_NO_INITIATIVE_DAMAGE } from '../../rules';
import type { ClassAbility, ClassDecisions, ClassHandler } from './types';

// Raged Berserker — "In [Combat], you may choose to not roll your initiative dice. If so, deal 3
// more damage." (Michael, 2026-12-24: "rework raged berserker. you may choose to not roll your
// intiative dice, if so, deal 3 more damage. the cost of this spirit should just be 2 fire runes."
// Until then: "Before you roll in [Combat], you may discard attack dice. For each dice that you
// discard, deal 1 more damage.", awakened by 2 Fire Runes or 5 attack dice.)
//
// Combat resolves in one step, so the owner chooses in advance: in each Awakening Phase an
// awakened Raged Berserker's owner gets a card, "do not roll" or "roll as usual". The answer
// (`player.berserkerNoInitiative`) holds for every combat, monster or players, until the owner
// answers the card again; an unanswered card leaves the earlier answer. Without an answer the
// dice are rolled.
// In a combat with the choice on (`inCombat`, before the initiative roll): the owner's initiative
// dice are not rolled (`skipInitiativeRoll`, read by combat.ts `rollInitiativeDice`), so they give
// 0 initiative, and the owner deals 3 more damage. Initiative from another card (Exiled Princess)
// still counts. In a combat between players the owner adds nothing to the side's initiative.
// READINGS, NOT HIS WORDS: the rework replaces the old ability; the choice is made ahead of the
// combat and holds until changed; all the owner's initiative dice stay unrolled.

export const BERSERKER_KIND = 'berserkerNoInitiative';

const offerChoice: ClassHandler = (ctx) => {
	const { player, state, log } = ctx;
	if (state.phase === 'cleanup') return; // the final-scoring pass of a finished game
	player.pendingDecisions = (player.pendingDecisions ?? []).filter((d) => d.kind !== BERSERKER_KIND);
	const now = player.berserkerNoInitiative === true;
	player.pendingDecisions.push({
		id: nextId(state.rng, 'dec'),
		source: 'class',
		kind: BERSERKER_KIND,
		prompt:
			`Raged Berserker: in your combats, you may choose to not roll your initiative dice. If so, deal ${BERSERKER_NO_INITIATIVE_DAMAGE} more damage. Your answer holds until you answer again.` +
			` (Now: ${now ? 'you do not roll them' : 'you roll them'}.)`,
		options: [
			{ id: 'roll', label: 'Roll my initiative dice as usual' },
			{ id: 'skip', label: `Do not roll my initiative dice: deal ${BERSERKER_NO_INITIATIVE_DAMAGE} more damage` }
		]
	});
	log.push('Decision: Raged Berserker — roll your initiative dice in your combats, or not.');
};

export const ability: ClassAbility[] = [
	{ on: 'awakeningPhase', run: offerChoice },
	{
		on: 'inCombat',
		run(ctx) {
			if (ctx.player.berserkerNoInitiative !== true) return;
			ctx.player.skipInitiativeRoll = true;
			ctx.player.combatDamageBonus += BERSERKER_NO_INITIATIVE_DAMAGE;
			ctx.log.push(
				`Raged Berserker: the initiative dice are not rolled — ${BERSERKER_NO_INITIATIVE_DAMAGE} more damage.`
			);
		}
	}
];

export const decisions: ClassDecisions = {
	[BERSERKER_KIND](ctx, optionId) {
		ctx.player.berserkerNoInitiative = optionId === 'skip';
		ctx.log.push(
			optionId === 'skip'
				? `Raged Berserker: you will not roll your initiative dice in your combats (+${BERSERKER_NO_INITIATIVE_DAMAGE} damage).`
				: 'Raged Berserker: you will roll your initiative dice as usual.'
		);
	}
};
