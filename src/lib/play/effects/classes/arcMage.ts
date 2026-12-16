import { nextId } from '../../rng';
import type { PrivatePlayerState } from '../../types';
import { runAction } from '../actions';
import type { ClassAbility, ClassDecisions } from './types';

export const ALCHEMIST_AUGMENT_KIND = 'alchemistAugment';

/** The placed Spirit Augments of a player (attachments that carry a class). */
function placedAugments(player: PrivatePlayerState) {
	return (player.spiritAugmentAttachments ?? []).filter((a) => a.classId || a.className);
}

/** Spirit Augments one conversion takes and Arcane Attack Dice it gives (Michael, 2026-12-16:
 *  "Hero nyra should be discard 3 spirit augments and gain 2 arcane attack"; 2 for 1 since
 *  2026-12-06, 1 for 1 before). */
export const NYRA_AUGMENT_COST = 3;
export const NYRA_DICE = 2;

const augKey = (a: { spiritSlotIndex: number; runeId: string }) => `${a.spiritSlotIndex}:${a.runeId}`;

// Hero Nyra — "When you Cultivate, you may discard 3 of your Spirit Augments to gain 2 Arcane
// Attack Dice (once a round)." (once a round: Michael, 2026-11-22.) A card lists every set of
// three placed augments; the chosen three are removed from their spirits. A player converts at
// most once a round, however often they Cultivate in it.
export const ability: ClassAbility[] = [
	{
		on: 'onCultivate',
		run(ctx) {
			if (ctx.player.alchemistConvertedRound != null && ctx.player.alchemistConvertedRound === ctx.state.round) return;
			const augments = placedAugments(ctx.player);
			if (augments.length < NYRA_AUGMENT_COST) return;
			const where = (a: (typeof augments)[number]) => {
				const spirit = ctx.player.spirits.find((sp) => sp.slotIndex === a.spiritSlotIndex);
				return `the ${a.className ?? a.name ?? 'Spirit'} augment on ${spirit?.name ?? `slot ${a.spiritSlotIndex}`}`;
			};
			const sets: { id: string; label: string }[] = [];
			for (let i = 0; i < augments.length; i += 1)
				for (let j = i + 1; j < augments.length; j += 1)
					for (let k = j + 1; k < augments.length; k += 1)
						sets.push({
							id: `aug:${augKey(augments[i])}|${augKey(augments[j])}|${augKey(augments[k])}`,
							label: `Discard ${where(augments[i])}, ${where(augments[j])} and ${where(augments[k])} → 2 Arcane Attack Dice`
						});
			ctx.player.pendingDecisions.push({
				id: nextId(ctx.state.rng, 'dec'),
				source: 'class',
				kind: ALCHEMIST_AUGMENT_KIND,
				prompt: 'When you Cultivate, you may discard 3 of your Spirit Augments to gain 2 Arcane Attack Dice.',
				options: [...sets, { id: 'no', label: 'No' }]
			});
			ctx.log.push('Decision: discard 3 Spirit Augments for 2 Arcane Attack Dice?');
		}
	}
];

export const decisions: ClassDecisions = {
	[ALCHEMIST_AUGMENT_KIND](ctx, optionId) {
		if (!optionId.startsWith('aug:')) return;
		const keys = optionId.slice(4).split('|');
		if (keys.length !== NYRA_AUGMENT_COST) return;
		const list = ctx.player.spiritAugmentAttachments ?? [];
		const found: number[] = [];
		for (const key of keys) {
			const cut = key.indexOf(':');
			const slot = Number(key.slice(0, cut));
			const rune = key.slice(cut + 1);
			const at = list.findIndex((a, i) => !found.includes(i) && a.spiritSlotIndex === slot && a.runeId === rune && (a.classId || a.className));
			if (cut < 0 || at < 0) {
				ctx.log.push('Hero Nyra: those augments are no longer there.');
				return;
			}
			found.push(at);
		}
		if (ctx.player.alchemistConvertedRound != null && ctx.player.alchemistConvertedRound === ctx.state.round) {
			ctx.log.push('Hero Nyra: already converted augments this round.');
			return;
		}
		ctx.player.alchemistConvertedRound = ctx.state.round;
		const names = found.map((i) => list[i].className ?? list[i].name ?? 'Spirit');
		for (const i of [...found].sort((a, b) => b - a)) list.splice(i, 1);
		ctx.log.push(`Hero Nyra: discarded the ${names[0]}, ${names[1]} and ${names[2]} augments for ${NYRA_DICE} Arcane Attack Dice.`);
		runAction(ctx, { kind: 'gainAttackDice', tier: 'arcane', amount: NYRA_DICE });
	}
};
