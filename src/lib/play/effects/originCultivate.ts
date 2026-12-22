/**
 * The origin reward of a Cultivate: 3+ spirits of an origin → its rune, one reward per origin
 * and per Cultivate (2 runes when doubled). No card: the rune is given at once. (Until
 * 2026-12-14, 5+ spirits offered the origin's relic instead; relics are out of the game.)
 */

import { originRuneForName } from '../locationInteractions';
import { spiritsByOrigin } from './originRewards';
import type { PrivatePlayerState } from '../types';

/** Put `count` runes of the origin on the player's mat (the Cultivate rune reward). */
export function gainOriginRunes(
	player: PrivatePlayerState,
	origin: string,
	count: number,
	log: string[]
): void {
	const rune = originRuneForName(origin);
	if (!rune) return;
	for (let i = 0; i < count; i += 1) {
		player.mats.push({
			slotIndex: player.mats.length + 1,
			hasRune: true,
			id: rune.runeId,
			name: rune.name,
			type: rune.type,
			originId: rune.originId ?? undefined,
			classId: rune.classId ?? undefined,
			special: rune.special
		});
	}
	const spirits = spiritsByOrigin(player.spirits)[origin] ?? 0;
	log.push(`Cultivated ${count} ${rune.name}${count === 1 ? '' : 's'} (${spirits} ${origin} spirits).`);
}
