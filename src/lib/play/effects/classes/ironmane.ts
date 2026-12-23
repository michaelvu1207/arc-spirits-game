import { nextId } from '../../rng';
import type { PrivatePlayerState } from '../../types';
import type { ClassAbility, ClassDecisions } from './types';

// Monster Hunter (Hero Ironmane) — "If you are Good, when you Rest, you may discard 4 other spirits
// to gain 1 Initiative Die permanently (once a game)." (Michael, 2026-12-23: "change ironmane's dice
// discard to only need to discard 4 other spirits on a rest action".) From 2026-12-15 it was 5 or
// more spirits discarded in one round, by any discard outside corruption, counted by the game.
// Each Rest makes one card while the die is not yet gained: every set of four other spirits, and
// "No". Readings, not his words:
//  - "other" spirits are every spirit that is not a Hero Ironmane, awake or face-down;
//  - the die is gained once for each awake Hero Ironmane (`ironmaneDiceGained`), as before, and it
//    stays for the rest of the game, like Ash Paladin's.
// The spirits are discarded by the runtime through the normal discard (their augments go with them,
// their discard effects fire): the answer leaves their slots in `queuedSpiritDiscards`.
// A Hero gives no class count while the player is Evil (apply.ts), so the card comes to Good
// players only.
// Until 2026-12-15: at the Arcane Abyss a monster draw could be used as a battle action
// (`DRAW_AS_BATTLE` in locationInteractions.ts; nothing sets that key any more).

export const IRONMANE_REST_KIND = 'ironmaneRest';
/** Other spirits one use costs. */
export const IRONMANE_DISCARDS = 4;

const isIronmane = (s: { classes?: Record<string, number> }) => (s.classes?.['Hero Ironmane'] ?? 0) > 0;

/** Initiative Dice Hero Ironmane can still give: one for each awake copy, less the ones given. */
function diceDue(player: PrivatePlayerState): number {
	const awake = player.spirits.filter((s) => !s.isFaceDown && isIronmane(s)).length;
	return awake - (player.ironmaneDiceGained ?? 0);
}

/** Every set of `size` items of `list`, in order. */
function sets<T>(list: T[], size: number): T[][] {
	if (size === 0) return [[]];
	const out: T[][] = [];
	for (let i = 0; i + size <= list.length; i += 1)
		for (const rest of sets(list.slice(i + 1), size - 1)) out.push([list[i], ...rest]);
	return out;
}

export const ability: ClassAbility[] = [
	{
		on: 'onRest',
		run(ctx) {
			if (diceDue(ctx.player) <= 0) return;
			const others = ctx.player.spirits.filter((s) => !isIronmane(s)).sort((a, b) => a.slotIndex - b.slotIndex);
			if (others.length < IRONMANE_DISCARDS) return;
			const options = sets(others, IRONMANE_DISCARDS).map((four) => ({
				id: `spirits:${four.map((s) => s.slotIndex).join(',')}`,
				label: `Discard ${four.map((s) => `${s.name} (slot ${s.slotIndex})`).join(', ')} → 1 Initiative Die for the rest of the game`
			}));
			(ctx.player.pendingDecisions ??= []).push({
				id: nextId(ctx.state.rng, 'dec'),
				source: 'class',
				kind: IRONMANE_REST_KIND,
				sourceLabel: 'Hero Ironmane',
				prompt: `Hero Ironmane: you Rested. You may discard ${IRONMANE_DISCARDS} other spirits to gain 1 Initiative Die permanently (once a game).`,
				options: [...options, { id: 'no', label: 'No' }]
			});
			ctx.log.push(`Decision: Hero Ironmane — discard ${IRONMANE_DISCARDS} other spirits for 1 Initiative Die?`);
		}
	}
];

export const decisions: ClassDecisions = {
	[IRONMANE_REST_KIND](ctx, optionId) {
		if (!optionId.startsWith('spirits:')) return;
		if (diceDue(ctx.player) <= 0) {
			ctx.log.push('Hero Ironmane: there is no Initiative Die to gain any more.');
			return;
		}
		const slots = optionId.slice(8).split(',').map(Number);
		const all =
			slots.length === IRONMANE_DISCARDS &&
			new Set(slots).size === IRONMANE_DISCARDS &&
			slots.every((slot) => ctx.player.spirits.some((s) => s.slotIndex === slot && !isIronmane(s)));
		if (!all) {
			ctx.log.push('Hero Ironmane: those spirits are no longer there.');
			return;
		}
		ctx.player.queuedSpiritDiscards = [...(ctx.player.queuedSpiritDiscards ?? []), ...slots];
		ctx.player.ironmaneDiceGained = (ctx.player.ironmaneDiceGained ?? 0) + 1;
		ctx.player.extraInitiativeDice = (ctx.player.extraInitiativeDice ?? 0) + 1;
		ctx.log.push(
			`Hero Ironmane: discarded ${IRONMANE_DISCARDS} other spirits — gained 1 Initiative Die for the rest of the game (${1 + ctx.player.extraInitiativeDice} initiative dice now).`
		);
	}
};
