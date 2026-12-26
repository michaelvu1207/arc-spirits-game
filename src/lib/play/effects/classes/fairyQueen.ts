import { nextId } from '../../rng';
import { runAction } from '../actions';
import type { ClassAbility, ClassDecisions } from './types';

/** The card a player answers for each Arcane spirit awakened while Apothecary Fairy is awake. */
export const FAIRY_QUEEN_KIND = 'fairyQueenAwaken';
/** Max Barrier never goes above this (the same cap as `gainMaxBarrier`). */
const MAX_BARRIER_CAP = 10;
/** Arcane spirits are the spirits of the Arcane Abyss bag: cost 7 to 9 (bags.ts). */
const isArcane = (s: { cost?: number }) => (s.cost ?? 0) >= 7 && (s.cost ?? 0) <= 9;

// Apothecary Fairy (an Arcane spirit with no element, cost 9, one copy). Named Fairy Queen until
// 26 December 2026 (Michael: "rename fairy queen to apothecary fairy"); the file and the code names
// keep the old name, and classNames.ts reads the old class name in old records.
//
// Card text since 2026-12-23 (evening): "When you [Cultivate], awaken all your spirits. When you
// awaken an Arcane spirit, gain 1 VP, 1 Max [Barrier], or 1 Arcane Attack Dice."
// To awaken, since 2026-12-25: "Have 3 awakened Fairy Spirits." (Forest Fairy, Fire Fairy, Water
// Fairy; awakenHandlers.ts, `FAIRY_QUEEN_FAIRIES`). From 23 to 25 December: "Rest while you have
// Arcane spirits of 6 different elements."
//
// Michael's words, 2026-12-23, in the Figma thread:
//  - first version: "to awaken the fairy queen, you need 1 fire 1 plant 1 water and 1 mountain rune.
//    Her ability is that on cultivate, awaken all your spirits. When you encounter another player,
//    un-corrupt them and gain 2 VP." Then in the balance thread: "fairy queen should un-corrupt all
//    players at their location, gaining 2 vp for every uncorruption", "including themselves".
//  - evening: "What do you think of changing the Fairy Queen's awakening requirements to instead be
//    to discard 1 arcane spirit of every element type in one turn." / "Maybe change it to: "You don't
//    have to discard but just rest with."" / "I would actually remove the uncorrupting stuff in
//    regards to the Fairy Queen, I feel like it's just kind of a messy mechanic when it's applied to
//    other people have it such that when you awaken an Arcane Spirit, you can get 1 point, 1 max
//    barrier, or 1 Arcane attack dice."
// So the un-corrupting is gone (nothing in the game moves a status toward Pure any more), the
// Cultivate half stays (he did not name it), and the reward for awakening Arcane spirits is new.
//
//  - Cultivate: every face-down spirit of the owner is put in `queuedFreeAwakens`; the runtime
//    turns each face-up right after the Cultivate, at no cost, and fires its awakening (its "When
//    I awaken" text works as always). It is not a choice.
//  - Reward: for each Arcane spirit of the owner that awakens while Apothecary Fairy is awake, a card
//    with the three gains. An unanswered card gives the 1 VP at Cleanup.
//
// Readings, not his words (the Figma session put them to him; he may change them):
//  - the reward counts every way an Arcane spirit awakens: runes, a written condition, a summon
//    that awakens, and her own Cultivate (one card for each spirit it awakens);
//  - her own awakening gives nothing: she is the one spirit the text does not count;
//  - with Max Barrier at 10 the card offers only the VP and the die;
//  - "all your spirits": also the ones with a written condition (the Queens, the Moon spirits).
//    So The Corruptor held face-down awakens too: it sets the owner to Fallen and replaces the
//    Spirit World spirits.
export const ability: ClassAbility[] = [
	{
		on: 'onCultivate',
		run(ctx) {
			const asleep = ctx.player.spirits.filter((s) => s.isFaceDown).sort((a, b) => a.slotIndex - b.slotIndex);
			if (asleep.length === 0) return;
			ctx.player.queuedFreeAwakens = [...(ctx.player.queuedFreeAwakens ?? []), ...asleep.map((s) => s.slotIndex)];
			ctx.log.push(`Apothecary Fairy: you Cultivated — ${asleep.map((s) => s.name).join(', ')} awaken${asleep.length === 1 ? 's' : ''} at no cost.`);
		}
	},
	{
		on: 'awakening',
		run(ctx) {
			const slot = (ctx.command as { slotIndex?: number } | undefined)?.slotIndex;
			if (slot == null) return;
			const woken = ctx.player.spirits.find((s) => s.slotIndex === slot);
			if (!woken || woken.isFaceDown || !isArcane(woken)) return;
			if ((woken.classes?.['Apothecary Fairy'] ?? 0) > 0) return; // her own awakening
			const options = [
				{ id: 'vp', label: 'Gain 1 VP' },
				// At 10 Max Barrier the option restores 1 Barrier instead (2026-12-24); with 10 Barrier it would do nothing.
				...(ctx.player.maxBarrier < MAX_BARRIER_CAP
					? [{ id: 'barrier', label: 'Gain 1 Max Barrier' }]
					: ctx.player.barrier < MAX_BARRIER_CAP
						? [{ id: 'barrier', label: 'Gain 1 Max Barrier (at 10: restore 1 Barrier instead)' }]
						: []),
				{ id: 'die', label: 'Gain 1 Arcane Attack Dice' }
			];
			(ctx.player.pendingDecisions ??= []).push({
				id: nextId(ctx.state.rng, 'dec'),
				source: 'class',
				kind: FAIRY_QUEEN_KIND,
				sourceLabel: 'Apothecary Fairy',
				prompt: `Apothecary Fairy: you awakened ${woken.name}, an Arcane spirit. Gain 1 VP, 1 Max Barrier, or 1 Arcane Attack Dice.`,
				options,
				expiryOptionId: 'vp'
			});
			ctx.log.push(`Decision: Apothecary Fairy — 1 VP, 1 Max Barrier or 1 Arcane Attack Dice for awakening ${woken.name}.`);
		}
	}
];

export const decisions: ClassDecisions = {
	[FAIRY_QUEEN_KIND](ctx, optionId) {
		if (optionId === 'barrier' && ctx.player.barrier < MAX_BARRIER_CAP) runAction(ctx, { kind: 'gainMaxBarrier', amount: 1 });
		else if (optionId === 'die') runAction(ctx, { kind: 'gainAttackDice', tier: 'arcane', amount: 1 });
		else runAction(ctx, { kind: 'gainVP', amount: 1 });
	}
};
