import { nextId } from '../../rng';
import type { PrivatePlayerState } from '../../types';
import { runAction } from '../actions';
import type { ClassAbility, ClassDecisions } from './types';

export const ALCHEMIST_AUGMENT_KIND = 'alchemistAugment';

/** The placed Spirit Augments of a player (attachments that carry a class). */
function placedAugments(player: PrivatePlayerState) {
	return (player.spiritAugmentAttachments ?? []).filter((a) => a.classId || a.className);
}

/** Spirit Augments one conversion takes (Michael, 2026-12-06: "hero nyra should take up 2 spirit
 *  augments instead of 1"). */
export const NYRA_AUGMENT_COST = 2;

const augKey = (a: { spiritSlotIndex: number; runeId: string }) => `${a.spiritSlotIndex}:${a.runeId}`;

// Hero Nyra — "When you Cultivate, you may convert 2 of your Spirit Augments into 1 Arcane Attack
// Dice (once a round)." (1 augment until 2026-12-06; once a round: Michael, 2026-11-22.) A card
// lists every pair of placed augments; the chosen two are removed from their spirits. A player
// converts at most once a round, however often they Cultivate in it.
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
			const pairs: { id: string; label: string }[] = [];
			for (let i = 0; i < augments.length; i += 1)
				for (let j = i + 1; j < augments.length; j += 1)
					pairs.push({
						id: `aug:${augKey(augments[i])}|${augKey(augments[j])}`,
						label: `Convert ${where(augments[i])} and ${where(augments[j])} → 1 Arcane Attack Dice`
					});
			ctx.player.pendingDecisions.push({
				id: nextId(ctx.state.rng, 'dec'),
				source: 'class',
				kind: ALCHEMIST_AUGMENT_KIND,
				prompt: 'When you Cultivate, you may convert 2 of your Spirit Augments into 1 Arcane Attack Dice.',
				options: [...pairs, { id: 'no', label: 'No' }]
			});
			ctx.log.push('Decision: convert 2 Spirit Augments into an Arcane Attack Dice?');
		}
	}
];

export const decisions: ClassDecisions = {
	[ALCHEMIST_AUGMENT_KIND](ctx, optionId) {
		const match = /^aug:(\d+):([^|]+)\|(\d+):(.+)$/.exec(optionId);
		if (!match) return;
		const list = ctx.player.spiritAugmentAttachments ?? [];
		const find = (slot: string, rune: string, skip = -1) =>
			list.findIndex((a, i) => i !== skip && a.spiritSlotIndex === Number(slot) && a.runeId === rune && (a.classId || a.className));
		const first = find(match[1], match[2]);
		const second = first < 0 ? -1 : find(match[3], match[4], first);
		if (first < 0 || second < 0) {
			ctx.log.push('Hero Nyra: those augments are no longer there.');
			return;
		}
		if (ctx.player.alchemistConvertedRound != null && ctx.player.alchemistConvertedRound === ctx.state.round) {
			ctx.log.push('Hero Nyra: already converted augments this round.');
			return;
		}
		ctx.player.alchemistConvertedRound = ctx.state.round;
		const names = [first, second].map((i) => list[i].className ?? list[i].name ?? 'Spirit');
		for (const i of [first, second].sort((a, b) => b - a)) list.splice(i, 1);
		ctx.log.push(`Hero Nyra: converted the ${names[0]} and ${names[1]} augments into 1 Arcane Attack Dice.`);
		runAction(ctx, { kind: 'gainAttackDice', tier: 'arcane', amount: 1 });
	}
};
