/**
 * Origin rewards of a Cultivate (origins.json `calling_card`):
 *   3+ spirits of an origin → on Cultivate, 1 rune of that origin.
 * All spirits of the origin count, awakened or not (origin is always active).
 *
 * Relics were removed from the game on 2026-12-14 (Michael: "remove relics from the game
 * entirely"). Before that, 5+ spirits of a land origin offered the origin's relic instead of the
 * rune, one time. Now 5+ spirits give the rune, like 3+.
 */

import type { PlaySpirit } from '../types';

/** The Cultivate rewards of the four land origins (engine origin names). */
export const ORIGIN_REWARDS: Record<string, { runeAt: number }> = {
	'Fire Region': { runeAt: 3 },
	'Forest Region': { runeAt: 3 },
	'Mountain Region': { runeAt: 3 },
	'Water Region': { runeAt: 3 }
};

/**
 * Sun and Moon (Michael, 2026-11-28): 3+ Sun spirits → 1 Sun Rune, 3+ Moon spirits → 1 Moon
 * Rune. Kept as its own table because the land origins are listed first in logs and texts.
 */
export const RUNE_ONLY_ORIGINS: Record<string, { runeAt: number }> = {
	Sun: { runeAt: 3 },
	Moon: { runeAt: 3 }
};

/** Number of SPIRITS (not traits) per origin, awakened or not. */
export function spiritsByOrigin(spirits: Pick<PlaySpirit, 'origins'>[]): Record<string, number> {
	const counts: Record<string, number> = {};
	for (const spirit of spirits) {
		for (const [origin, n] of Object.entries(spirit.origins ?? {})) {
			if ((typeof n === 'number' ? n : 1) > 0) counts[origin] = (counts[origin] ?? 0) + 1;
		}
	}
	return counts;
}
