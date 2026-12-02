import { nextId } from '../../rng';
import { gainChosenRelic, relicChoiceOptions } from './cultivator';
import type { ClassAbility, ClassDecisions, ClassHandler } from './types';

/**
 * Cleric (Solar Guardian) — "On this spirit's Awakening, gain 1 relic of your choice. For every unique
 * Relic you hold, reduce incoming damage by 3." (3 since 2026-11-30, Michael: "have solar cleric
 * reduce damage by 3 per relic"; it was 2.)
 *
 * Bespoke `onTakeDamage` handler: it counts the UNIQUE relics the player holds
 * (`player.mats` entries with `type === 'relic'`, deduped by `name`) and raises
 * `player.damageReduction` by 3 per unique relic. `takeDamage` later consumes
 * `damageReduction` against the incoming hit, exactly like the declarative
 * `reduceIncomingDamage` action does for Aquamaiden/Firekeeper — so this surfaces
 * as a passive combat number plus a log line.
 *
 * Counting unique relics requires reading `player.mats` (not a fixed amount), so
 * this can't be expressed by the declarative `reduceIncomingDamage` action and is
 * implemented as a `run` handler instead.
 *
 * The relic on awakening: when the awakened spirit itself is a Cleric, the same relic choice
 * card as Cultivator (5) (`clericRelic`).
 */

/** Cleric: the damage taken off for each unique relic held. */
export const CLERIC_REDUCTION_PER_RELIC = 3;

/** Count distinct relics held, deduped by name (un-named relics each count once). */
function uniqueRelicCount(runes: { type?: string; name?: string; slotIndex: number }[]): number {
	const seen = new Set<string>();
	for (const slot of runes) {
		if (slot.type !== 'relic') continue;
		// Dedupe by name; fall back to the slot index so an un-named relic still counts.
		const key = slot.name ?? `__slot_${slot.slotIndex}`;
		seen.add(key);
	}
	return seen.size;
}

const reduceByRelics: ClassHandler = (ctx) => {
	const unique = uniqueRelicCount(ctx.player.mats);
	if (unique <= 0) return;
	const amount = unique * CLERIC_REDUCTION_PER_RELIC;
	ctx.player.damageReduction += amount;
	ctx.log.push(
		`Solar Guardian: reduced incoming damage by ${amount} (${unique} unique relic${unique === 1 ? '' : 's'}).`
	);
};

const relicOnOwnAwakening: ClassHandler = (ctx) => {
	const slot = (ctx.command as { slotIndex?: number } | undefined)?.slotIndex;
	const awakened = slot == null ? undefined : ctx.player.spirits.find((s) => s.slotIndex === slot);
	if (!awakened || (awakened.classes?.['Solar Guardian'] ?? 0) <= 0) return;
	ctx.player.pendingDecisions.push({
		id: nextId(ctx.state.rng, 'dec'),
		source: 'class',
		kind: 'clericRelic',
		prompt: 'Solar Guardian: choose any relic.',
		options: relicChoiceOptions()
	});
	ctx.log.push('Solar Guardian: choose 1 relic.');
};

export const ability: ClassAbility[] = [
	{ on: 'onTakeDamage', run: reduceByRelics },
	{ on: 'awakening', run: relicOnOwnAwakening }
];

export const decisions: ClassDecisions = {
	clericRelic(ctx, optionId) {
		gainChosenRelic(ctx, optionId, 'Solar Guardian');
	}
};
