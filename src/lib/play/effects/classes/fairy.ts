import { nextId } from '../../rng';
import { runAction } from '../actions';
import { FAIRY_DICE_TIER } from '../../rules';
import type { ClassAbility, ClassDecisions, ClassHandler, ClassModule } from './types';

export const FAIRY_AWAKEN_KIND = 'fairyAwaken';
const MAX_BARRIER_CAP = 10;

/**
 * "When I awaken, gain 1 Enchanted Attack Dice or 1 Max Barrier for every <Fire / Forest / Water>
 * spirit you have." (Michael, 2026-12-18: "fairy can also give 1 max barrier instead of an
 * enchanted attack dice"; the card names the Fairy's own element since the same day.)
 * Per-awakening + origin-aware: only grants when the spirit that just awakened
 * (ctx.command.slotIndex) is itself a Fairy; counts every spirit whose origin overlaps that
 * Fairy's. A Fairy with no origin grants nothing.
 * The choice is made for each spirit counted (a reading, not Michael's words): a card offers
 * every split, from all dice to as much Max Barrier as fits under the cap of 10. With Max Barrier
 * at the cap there is no choice and the dice come at once. An unanswered card (bots never answer)
 * gives all dice at Cleanup, as the class did before.
 * Since 1 December 2026 the class has three names (Fire Fairy, Forest Fairy, Water Fairy), one
 * for each fairy spirit; the rule is this one for all three. Each name has its own handler that
 * answers only for an awakened spirit of that class, so a player with two fairies gets the gain
 * once, as before.
 */
const fairyAwakening = (className: string): ClassHandler => (ctx) => {
	const slot = (ctx.command as { slotIndex?: number } | undefined)?.slotIndex;
	if (slot == null) return;
	const fairy = ctx.player.spirits.find((s) => s.slotIndex === slot);
	if (!fairy || (fairy.classes?.[className] ?? 0) <= 0) return;
	const fairyOrigins = Object.keys(fairy.origins ?? {});
	if (fairyOrigins.length === 0) return;
	const matching = ctx.player.spirits.filter((s) =>
		Object.keys(s.origins ?? {}).some((o) => fairyOrigins.includes(o))
	).length;
	if (matching <= 0) return;
	// Max Barrier that would do something: up to the limit, and at the limit each one restores 1
	// Barrier instead (2026-12-24), so the room is what is missing to 10 Barrier.
	const room = Math.max(0, Math.min(matching, MAX_BARRIER_CAP - ctx.player.barrier));
	if (room === 0) {
		runAction(ctx, { kind: 'gainAttackDice', tier: FAIRY_DICE_TIER, amount: matching });
		return;
	}
	const options = [];
	for (let barrier = 0; barrier <= room; barrier += 1) {
		const dice = matching - barrier;
		const parts = [
			dice > 0 ? `${dice} Enchanted Attack Dice` : '',
			barrier > 0 ? `${barrier} Max Barrier` : ''
		].filter(Boolean);
		options.push({ id: `split:${matching}:${barrier}`, label: `Gain ${parts.join(' and ')}` });
	}
	(ctx.player.pendingDecisions ??= []).push({
		id: nextId(ctx.state.rng, 'dec'),
		source: 'class',
		kind: FAIRY_AWAKEN_KIND,
		sourceLabel: className,
		prompt: `${className} awakened: gain 1 Enchanted Attack Dice or 1 Max Barrier for each of ${matching} spirits.`,
		options,
		expiryOptionId: `split:${matching}:0`
	});
	ctx.log.push(`Decision: ${className} — Enchanted Attack Dice or Max Barrier for ${matching} spirits.`);
};

export const decisions: ClassDecisions = {
	[FAIRY_AWAKEN_KIND](ctx, optionId) {
		const match = /^split:(\d+):(\d+)$/.exec(optionId);
		if (!match) return;
		const total = Number(match[1]);
		const barrier = Math.min(Number(match[2]), total);
		if (barrier > 0) runAction(ctx, { kind: 'gainMaxBarrier', amount: barrier });
		if (total - barrier > 0) runAction(ctx, { kind: 'gainAttackDice', tier: FAIRY_DICE_TIER, amount: total - barrier });
	}
};

/** The class module of one Fairy class (abilities.ts registers the three names). */
export function fairyModule(className: string): ClassModule {
	return { ability: [{ on: 'awakening', run: fairyAwakening(className) }] satisfies ClassAbility[], decisions };
}
