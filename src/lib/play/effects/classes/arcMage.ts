import { nextId } from '../../rng';
import type { PendingDecision, PrivatePlayerState } from '../../types';
import { runAction } from '../actions';
import type { ClassAbility, ClassDecisions } from './types';

export const NYRA_REST_KIND = 'nyraRest';
/** What one use costs: 1 placed Spirit Augment, or this many spirits. */
export const NYRA_SPIRIT_COST = 3;
/** Exalted Attack Dice one use gives. */
export const NYRA_DICE = 1;

// Generic tokens keep their rune id even after being assigned different classes.
// Count copies *within* each slot/rune pair in placement order, not by absolute
// array index. The first keeps its old wire id; rune ids can contain colons.
function augmentIds(pending: PendingDecision[] = []) {
	const groups = new Map<string, { existing: string[]; next: number }>();
	function groupFor(base: string) {
		let group = groups.get(base);
		if (!group) {
			group = { existing: [], next: 0 };
			groups.set(base, group);
		}
		return group;
	}
	// A second Rest can be pending when the first spends a token. Keep the
	// surviving buttons' ids in placement order, even if a copy is now missing.
	for (const card of pending) {
		if (card.kind !== NYRA_REST_KIND) continue;
		for (const { id } of card.options) {
			const match = /^aug-copy:(\d+):/.exec(id);
			const base = match ? id.slice(match[0].length) : id;
			if (!base.startsWith('aug:')) continue;
			const group = groupFor(base);
			if (!group.existing.includes(id)) group.existing.push(id);
			group.next = Math.max(group.next, Number(match?.[1] ?? 0) + 1);
		}
	}
	return (base: string) => {
		const group = groupFor(base);
		const existing = group.existing.shift();
		if (existing) return existing;
		const copy = group.next++;
		return copy === 0 ? base : `aug-copy:${copy}:${base}`;
	};
}

/** Only class-linked attachments are placed Spirit Augments. */
function placedAugments(player: PrivatePlayerState) {
	const augmentId = augmentIds(player.pendingDecisions);
	return (player.spiritAugmentAttachments ?? []).flatMap((a, index) =>
		a.classId || a.className
			? [{ a, index, id: augmentId(`aug:${a.spiritSlotIndex}:${a.runeId}`) }]
			: []
	);
}

/** Old saves listed the same options in the same order, but with repeated ids.
 * Only repair collisions, without adding options for tokens placed since Rest. */
export function upgradeNyraOptions(decision: PendingDecision): void {
	if (decision.kind !== NYRA_REST_KIND) return;
	const augmentId = augmentIds();
	for (const option of decision.options) {
		if (!option.id.startsWith('aug:')) continue;
		const id = augmentId(option.id);
		if (id !== option.id) option.id = id;
	}
}

// Hero Nyra — "If you are Good, when you Rest, you may discard 1 Spirit Augment or 3 spirits to gain
// 1 Exalted Attack Dice." (Michael, 2026-12-21: "on rest, you discard a spirit augment or 3 spirits
// to gain 1 exalted attack dice".) Before: 1 Arcane die for a spirit with an augment replaced by a
// summon (2026-12-20, one test); 3 augments for 2 Arcane dice on Cultivate (2026-12-16).
// Each Rest makes one card: every placed Spirit Augment, every set of three spirits, and "No".
// Readings, not his words: the augment is a placed one; any three spirits count, Hero Nyra too and
// face-down ones too; one use for each Rest. The spirits are discarded by the runtime through the
// normal discard (their discard effects fire): the answer leaves their
// slots in `queuedSpiritDiscards`.
export const ability: ClassAbility[] = [
	{
		on: 'onRest',
		run(ctx) {
			const augments = placedAugments(ctx.player);
			const spirits = [...ctx.player.spirits].sort((a, b) => a.slotIndex - b.slotIndex);
			if (augments.length === 0 && spirits.length < NYRA_SPIRIT_COST) return;
			const name = (slot: number) => ctx.player.spirits.find((s) => s.slotIndex === slot)?.name ?? `slot ${slot}`;
			const options: { id: string; label: string }[] = augments.map(({ a, id }) => ({
				id,
				label: `Discard the ${a.className ?? a.name ?? 'Spirit'} augment on ${name(a.spiritSlotIndex)} → ${NYRA_DICE} Exalted Attack Dice`
			}));
			for (let i = 0; i < spirits.length; i += 1)
				for (let j = i + 1; j < spirits.length; j += 1)
					for (let k = j + 1; k < spirits.length; k += 1) {
						const three = [spirits[i], spirits[j], spirits[k]];
						options.push({
							id: `spirits:${three.map((s) => s.slotIndex).join(',')}`,
							label: `Discard ${three.map((s) => `${s.name} (slot ${s.slotIndex})`).join(', ')} → ${NYRA_DICE} Exalted Attack Dice`
						});
					}
			(ctx.player.pendingDecisions ??= []).push({
				id: nextId(ctx.state.rng, 'dec'),
				source: 'class',
				kind: NYRA_REST_KIND,
				sourceLabel: 'Hero Nyra',
				prompt: 'Hero Nyra: you Rested. You may discard 1 Spirit Augment or 3 spirits to gain 1 Exalted Attack Dice.',
				options: [...options, { id: 'no', label: 'No' }]
			});
			ctx.log.push('Decision: Hero Nyra — discard 1 Spirit Augment or 3 spirits for 1 Exalted Attack Dice?');
		}
	}
];

export const decisions: ClassDecisions = {
	[NYRA_REST_KIND](ctx, optionId) {
		if (optionId.startsWith('aug:') || optionId.startsWith('aug-copy:')) {
			const target = placedAugments(ctx.player).find(({ id }) => id === optionId);
			if (!target) {
				ctx.log.push('Hero Nyra: that augment is no longer there.');
				return;
			}
			const what = target.a.className ?? target.a.name ?? 'Spirit';
			ctx.player.spiritAugmentAttachments.splice(target.index, 1);
			for (const card of ctx.player.pendingDecisions ?? []) {
				if (card.kind === NYRA_REST_KIND) card.options = card.options.filter((o) => o.id !== optionId);
			}
			ctx.log.push(`Hero Nyra: discarded the ${what} augment for ${NYRA_DICE} Exalted Attack Dice.`);
			runAction(ctx, { kind: 'gainAttackDice', tier: 'exalted', amount: NYRA_DICE });
			return;
		}
		if (optionId.startsWith('spirits:')) {
			const slots = optionId.slice(8).split(',').map(Number);
			const all = slots.length === NYRA_SPIRIT_COST && new Set(slots).size === NYRA_SPIRIT_COST && slots.every((slot) => ctx.player.spirits.some((s) => s.slotIndex === slot));
			if (!all) {
				ctx.log.push('Hero Nyra: those spirits are no longer there.');
				return;
			}
			ctx.player.queuedSpiritDiscards = [...(ctx.player.queuedSpiritDiscards ?? []), ...slots];
			ctx.log.push(`Hero Nyra: discarded ${NYRA_SPIRIT_COST} spirits for ${NYRA_DICE} Exalted Attack Dice.`);
			runAction(ctx, { kind: 'gainAttackDice', tier: 'exalted', amount: NYRA_DICE });
		}
	}
};
