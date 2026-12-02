import { BASE_RUNES } from '../baseRunes';
import { nextId } from '../rng';
import type { PrivatePlayerState, PublicGameState } from '../types';
import type { ClassDecisions } from './classes/types';

// "Gain a rune of your choice" (Michael, 2 December 2026: "question mark means rune of your choice.
// there should not be a physical any rune piece"). Nobody holds a wild rune any more: a gain that
// used to put the Any Rune on the board is now one card, answered with a real rune.
// The choice is among the four land runes (Fire, Forest, Mountain, Water), as the monster reward's
// rune of choice. An unanswered card is answered with its first rune at the next Benefits step, so
// the rune is never lost.

export const RUNE_CHOICE_KIND = 'runeOfChoice';

const LAND_RUNE_NAMES = ['Fire Rune', 'Forest Rune', 'Mountain Rune', 'Water Rune'];
/** The runes a "rune of your choice" may be: [rune id, name]. */
export const RUNE_CHOICES: [string, string][] = LAND_RUNE_NAMES.flatMap((name) =>
	Object.entries(BASE_RUNES)
		.filter(([, rune]) => rune.name === name)
		.map(([id, rune]): [string, string] => [id, rune.name])
);

/** Put the rune `runeId` (a basic rune of BASE_RUNES) on the player's board. */
export function gainBaseRune(player: PrivatePlayerState, runeId: string): string | null {
	const rune = BASE_RUNES[runeId];
	if (!rune) return null;
	player.mats.push({
		slotIndex: player.mats.length + 1,
		hasRune: true,
		id: runeId,
		name: rune.name,
		type: 'rune',
		originId: rune.originId
	});
	return rune.name;
}

/** The basic rune of an origin (a player mat's type), or null when that origin has no rune. */
export function runeIdOfOrigin(originId: string | null | undefined): string | null {
	if (!originId) return null;
	return Object.entries(BASE_RUNES).find(([, rune]) => rune.originId === originId)?.[0] ?? null;
}

export function offerRuneOfChoice(
	state: PublicGameState,
	player: PrivatePlayerState,
	sourceLabel: string,
	log: string[]
): void {
	player.pendingDecisions = player.pendingDecisions ?? [];
	player.pendingDecisions.push({
		id: nextId(state.rng, 'dec'),
		source: 'class',
		kind: RUNE_CHOICE_KIND,
		sourceLabel,
		prompt: 'Gain 1 rune of your choice.',
		options: RUNE_CHOICES.map(([id, name]) => ({ id, label: name })),
		expiresAt: 'benefits',
		expiryOptionId: RUNE_CHOICES[0]?.[0]
	});
	log.push(`Decision: ${sourceLabel} — gain 1 rune of your choice.`);
}

export const decisions: ClassDecisions = {
	[RUNE_CHOICE_KIND](ctx, optionId) {
		const name = RUNE_CHOICES.some(([id]) => id === optionId) ? gainBaseRune(ctx.player, optionId) : null;
		if (name) ctx.log.push(`Gained ${name}.`);
	}
};
