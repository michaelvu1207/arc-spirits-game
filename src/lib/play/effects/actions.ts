/**
 * Action handlers: the executable half of the declarative effect registry.
 *
 * `runAction` dispatches one {@link EffectAction} against an {@link EffectContext},
 * mutating `ctx.player`/`ctx.state` in place. The `multiplier` carries the `'1+'`
 * per-trait scaling from `selectBreakpoint`: numeric amounts are multiplied by it
 * (a numeric breakpoint always passes `multiplier = 1`, so the original
 * Fighter/Elementalist ladders are unchanged).
 */

import { DICE_TIER_ORDER, isEvilAlignment, MAX_ATTACK_DICE } from '../types';
import type { DiceTier, PendingAugment, PrivatePlayerState, PublicGameState } from '../types';
import { nextId } from '../rng';
import { offerDiceReplacement, permanentDiceCount } from '../diceReplacement';
import type { EffectAction, EffectCondition } from './registry';
import type { EffectContext } from './context';

/**
 * Synthetic rune id for a generic, classless Spirit Augment gained via `gainAugment`
 * (Captain, Herder, Strategist, Cursed-Spirit Fallen). It has no catalog icon,
 * so the placement UI shows the name-letter fallback; placement binds it with no
 * className, so it adds capacity-occupying weight but no class trait.
 */
export const GENERIC_AUGMENT_RUNE_ID = 'generic-spirit-augment';

/**
 * The ONE path for gaining Spirit Augments (class abilities, location and Falconer trades,
 * monster/claim rewards, navigation Powers): the augments go to the to-place pouch.
 *
 * Smith — "When you gain a Spirit Augment, you may gain 1 more of the same type." (Michael,
 * 15 December 2026: "rune smith should give you one more of the same type"; until then the extra
 * one was of the owner's choice.) With an awakened Smith, each augment gained here adds a copy of
 * itself (the owner may discard it: "you may"). A gained augment of the owner's choice gives one
 * more of the owner's choice. The copy is not tied to a spirit slot. The extras are pushed
 * directly, so they never call this again. Returns the number of Smith extras.
 */
export function gainSpiritAugments(
	player: PrivatePlayerState,
	augments: PendingAugment[],
	log?: string[]
): number {
	if (augments.length === 0) return 0;
	player.unplacedAugments ??= [];
	player.unplacedAugments.push(...augments);
	if (!hasAwakenedClass(player, 'Blacksmith')) return 0;
	for (const augment of augments) {
		const { boundSlotIndex: _slot, boundLabel: _label, ...sameType } = augment;
		player.unplacedAugments.push({ ...sameType });
	}
	log?.push(
		augments.length === 1
			? 'Blacksmith: gained 1 more Spirit Augment of the same type (you may discard it).'
			: `Blacksmith: gained ${augments.length} more Spirit Augments of the same types (you may discard them).`
	);
	return augments.length;
}

export function upgradeDice(
	player: PrivatePlayerState,
	times: number,
	log: string[],
	from?: DiceTier,
	to?: DiceTier
): void {
	let upgraded = 0;

	// Tier-targeted conversion (e.g. Sorcerer: exalted → arcane). Convert up
	// to `times` dice that sit at exactly the `from` tier into the `to` tier.
	if (from && to) {
		for (let t = 0; t < times; t += 1) {
			const target = player.attackDice.find((d) => d.tier === from);
			if (!target) break;
			target.tier = to;
			upgraded += 1;
		}
		if (upgraded > 0) log.push(`Upgraded ${upgraded} ${from} attack dice to ${to}.`);
		return;
	}

	// Default ladder (Elementalist): step the lowest basic/enchanted die up one tier.
	// This caps at EXALTED — arcane attack dice can only be obtained through specific
	// methods (the targeted `from`/`to` conversions above, e.g. Sorcerer), never
	// the generic upgrade ladder. So only basic/enchanted dice are ever targeted.
	for (let t = 0; t < times; t += 1) {
		let target: (typeof player.attackDice)[number] | undefined;
		for (const tier of DICE_TIER_ORDER) {
			if (tier === 'exalted') break;
			const die = player.attackDice.find((d) => d.tier === tier);
			if (die) {
				target = die;
				break;
			}
		}
		if (!target) break;
		const idx = DICE_TIER_ORDER.indexOf(target.tier);
		target.tier = DICE_TIER_ORDER[idx + 1];
		upgraded += 1;
	}
	if (upgraded > 0) log.push(`Upgraded ${upgraded} attack dice to a higher tier.`);
}

/** Max Barrier never goes above this. */
export const MAX_BARRIER = 10;
/** "1 Barrier token", "2 Barrier tokens": how every text names Max Barrier that is gained (Michael, 27 December 2026:
 *  "reword to gaining 1 barrier token"). Max Barrier itself stays the name of the value. */
export const barrierTokens = (n: number): string => `${n} Barrier token${n === 1 ? '' : 's'}`;

/** Restore one player's barrier (capped at max barrier); keeps broken barrier consistent. */
function restoreOne(
	player: PrivatePlayerState,
	amount: number,
	log: string[],
	who?: string
): void {
	const before = player.barrier;
	player.barrier = Math.min(player.maxBarrier, player.barrier + amount);
	player.brokenBarrier = Math.max(0, player.maxBarrier - player.barrier);
	const restored = player.barrier - before;
	if (restored > 0) {
		log.push(who ? `${who} restored ${restored} barrier.` : `Restored ${restored} barrier.`);
	}
}

/** Evaluate a declarative {@link EffectCondition} against the context. */
function evalCondition(ctx: EffectContext, cond: EffectCondition): boolean {
	switch (cond.kind) {
		case 'isEvil':
			return isEvilAlignment(ctx.player.statusLevel);
		case 'isGood':
			return !isEvilAlignment(ctx.player.statusLevel);
		case 'killed':
			return ctx.combat?.killed === true;
		case 'notKilled':
			return ctx.combat?.killed !== true;
		case 'overkillAtLeast':
			return (ctx.combat?.overkill ?? 0) >= cond.amount;
		case 'statusAtLeast':
			return ctx.player.statusLevel >= cond.level;
		case 'hasColocated':
			return ctx.colocated.length > 0;
		case 'hasAttackDice':
			return ctx.player.attackDice.length >= cond.amount;
		case 'becameTainted':
			return ctx.player.becameTaintedThisRound === true;
		case 'becameCorrupt':
			return ctx.player.becameCorruptThisRound === true;
		case 'becameFallen':
			return ctx.player.becameFallenThisRound === true;
		case 'corruptedThisRound':
			return ctx.player.corruptedThisRound === true;
		case 'vpAtLeast':
			return ctx.player.victoryPoints >= cond.amount;
	}
}

/** True when an awakened spirit, or a Spirit Augment on an awakened spirit, gives `cls`. */
export function hasAwakenedClass(player: PrivatePlayerState, cls: string): boolean {
	if (player.spirits.some((s) => !s.isFaceDown && (s.classes?.[cls] ?? 0) > 0)) return true;
	return (player.spiritAugmentAttachments ?? []).some(
		(att) =>
			att.className === cls &&
			player.spirits.some((s) => s.slotIndex === att.spiritSlotIndex && !s.isFaceDown)
	);
}

/**
 * Apply one effect action. `multiplier` scales numeric "amount" kinds (1 for the
 * classic numeric ladder; the trait count for a `'1+'` breakpoint).
 */
export function runAction(ctx: EffectContext, action: EffectAction, multiplier = 1): void {
	const { state, player, log } = ctx;
	const scaled = (n: number) => n * multiplier;
	switch (action.kind) {
		case 'gainAttackDice': {
			const want = Math.max(0, Math.trunc(scaled(action.amount)));
			const room = Math.max(0, MAX_ATTACK_DICE - permanentDiceCount(player));
			const added = Math.min(want, room);
			for (let i = 0; i < added; i += 1) {
				player.attackDice.push({ instanceId: nextId(state.rng, 'die'), tier: action.tier });
			}
			if (added > 0) log.push(`Gained ${added} ${action.tier} attack dice.`);
			if (offerDiceReplacement(state, player, action.tier, want - added)) {
				log.push(`Attack dice full. Choose whether to replace dice with ${want - added} ${action.tier}.`);
			} else if (added === 0) {
				log.push(`Attack-dice pool is already at the cap (${MAX_ATTACK_DICE}).`);
			}
			break;
		}
		case 'gainMaxBarrier': {
			const amount = Math.max(0, Math.trunc(scaled(action.amount)));
			const oldMax = player.maxBarrier;
			player.maxBarrier = Math.min(MAX_BARRIER, player.maxBarrier + amount);
			const grew = player.maxBarrier - oldMax;
			// A new maximum barrier token arrives intact: increase both capacity and
			// current barrier, so 1/6 becomes 2/7 rather than 1/7.
			player.barrier = Math.min(player.maxBarrier, player.barrier + grew);
			// At the limit, each Max Barrier that cannot be gained restores 1 Barrier instead (Michael,
			// 2026-12-24: "if you are at max barrier, gaining 1 max barrier may restore 1 barrier
			// instead."). Readings, not his words: counted for each point, so a gain that passes the
			// limit is split (at 9, a gain of 3 is 1 Max Barrier and 2 restores); and it is done without
			// a question, since no card gains from a Broken Barrier.
			const restored = Math.min(amount - grew, player.maxBarrier - player.barrier);
			player.barrier += restored;
			player.brokenBarrier = Math.max(0, player.maxBarrier - player.barrier);
			if (grew > 0 || restored === 0) log.push(`Gained ${barrierTokens(grew)}.`);
			if (restored > 0) log.push(`Max Barrier is at ${MAX_BARRIER}: restored ${restored} barrier instead.`);
			break;
		}
		case 'upgradeDice': {
			// An upgrade is not a gain: it does not trigger Druid.
			upgradeDice(player, scaled(action.times), log, action.from, action.to);
			break;
		}
		case 'restoreBarrier': {
			const amount = scaled(action.amount);
			restoreOne(player, amount, log);
			if (action.includeColocated) {
				for (const ally of ctx.colocated) restoreOne(ally, amount, log, ally.playerColor);
			}
			break;
		}
		case 'gainRune': {
			// Rune Traveler's per-turn doubleRunes flag doubles any rune gained.
			const amount = scaled(action.amount) * (player.doubleRunes ? 2 : 1);
			for (let i = 0; i < amount; i += 1) {
				player.mats.push({
					slotIndex: player.mats.length + 1,
					hasRune: true,
					name: 'Rune',
					type: 'rune'
				});
			}
			log.push(`Gained ${amount} rune(s).`);
			break;
		}
		case 'gainVP': {
			const amount = scaled(action.amount);
			player.victoryPoints += amount;
			log.push(`Gained ${amount} VP.`);
			break;
		}
		case 'gainInitiative': {
			// Initiative is a die rolled in combat (combat.ts); no effect gives an initiative number.
			break;
		}
		case 'reduceIncomingDamage': {
			const amount = scaled(action.amount);
			player.damageReduction += amount;
			log.push(`Reduced incoming damage by ${amount}.`);
			break;
		}
		case 'deflect': {
			const amount = scaled(action.amount);
			player.deflect += amount;
			log.push(`Will deflect ${amount} damage.`);
			break;
		}
		case 'combatBonus': {
			const amount = scaled(action.amount);
			player.combatDamageBonus += amount;
			log.push(`Gained +${amount} combat damage.`);
			break;
		}
		case 'combatBonusFromBrokenBarrier': {
			// Live-pool bonus: +1 damage per broken barrier, capped at `max` (Woundreaver).
			// Broken barrier is the corrupted side of the max barrier pool (maxBarrier − barrier).
			const brokenBarrier = player.maxBarrier - player.barrier;
			const amount = Math.min(brokenBarrier, action.max);
			if (amount > 0) {
				player.combatDamageBonus += amount;
				log.push(`Gained +${amount} combat damage from broken barrier.`);
			}
			break;
		}
		case 'gainAugment': {
			const amount = scaled(action.amount);
			// A gained Spirit Augment must be PLACEABLE — it goes into the to-place pouch
			// (unplacedAugments) so the AugmentPlacement drag-modal lets the owner attach it
			// to a spirit (counting toward capacity), exactly like reward/awaken augments.
			// These are generic (no classId): the owner picks the type at placement — matching
			// "gain any Spirit Augment". Smith's extra is added by gainSpiritAugments.
			if (amount <= 0) break;
			log.push(
				amount === 1
					? 'Gained a Spirit Augment — place it on a spirit.'
					: `Gained ${amount} Spirit Augments — place them on a spirit.`
			);
			gainSpiritAugments(
				player,
				Array.from({ length: amount }, () => ({ runeId: GENERIC_AUGMENT_RUNE_ID, name: 'Spirit Augment' })),
				log
			);
			break;
		}
		case 'restoreBrokenBarrier': {
			const brokenBarrier = player.maxBarrier - player.barrier;
			const amount =
				action.fraction === 'halfRoundUp'
					? Math.ceil(brokenBarrier / 2)
					: scaled(action.amount ?? 0);
			const before = player.barrier;
			player.barrier = Math.min(player.maxBarrier, player.barrier + amount);
			player.brokenBarrier = player.maxBarrier - player.barrier;
			const removed = player.barrier - before;
			if (removed > 0) log.push(`Restored ${removed} broken barrier.`);
			break;
		}
		case 'setStunImmune':
			if (!player.stunImmune) {
				player.stunImmune = true;
				log.push('You cannot be stunned.');
			}
			break;
		case 'discardAttackDice': {
			const want = scaled(action.amount);
			let discarded = 0;
			for (let i = 0; i < want && player.attackDice.length > 0; i += 1) {
				player.attackDice.pop();
				discarded += 1;
			}
			if (discarded > 0) log.push(`Discarded ${discarded} attack dice.`);
			break;
		}
		case 'discardAttackDiceByIds': {
			const remove = new Set(action.instanceIds);
			const before = player.attackDice.length;
			player.attackDice = player.attackDice.filter((d) => !remove.has(d.instanceId));
			const discarded = before - player.attackDice.length;
			if (discarded > 0) log.push(`Discarded ${discarded} attack dice.`);
			break;
		}
		case 'conditional': {
			const branch = evalCondition(ctx, action.when) ? action.then : action.else ?? [];
			for (const next of branch) runAction(ctx, next, multiplier);
			break;
		}
		case 'extraAction': {
			const amount = scaled(action.amount);
			player.extraActions[action.actionKey] = (player.extraActions[action.actionKey] ?? 0) + amount;
			log.push(`Gained ${amount} extra ${action.actionKey} action(s).`);
			break;
		}
		case 'setDoubleRunes': {
			if (!player.doubleRunes) {
				player.doubleRunes = true;
				log.push('Runes gained this turn are doubled.');
			}
			if (action.includeColocated) {
				for (const ally of ctx.colocated) {
					if (!ally.doubleRunes) {
						ally.doubleRunes = true;
						log.push(`${ally.playerColor}'s runes this turn are doubled.`);
					}
				}
			}
			break;
		}
		case 'manual':
			player.manualPrompts.push({ id: nextId(state.rng, 'mp'), source: 'class', text: action.prompt });
			break;
		case 'choose':
			player.pendingDecisions.push({
				id: nextId(state.rng, 'dec'),
				source: 'class',
				kind: action.decisionKind,
				prompt: action.prompt,
				options: action.options.map((o) => ({ id: o.id, label: o.label }))
			});
			log.push(`Decision: ${action.prompt}`);
			break;
	}
}

/** Re-export for callers wanting the bare state type. */
export type { PublicGameState };
