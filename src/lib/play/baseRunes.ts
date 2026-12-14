import type { AwakenCondition, MatSlotSnapshot } from '../types';
import type { AwakenMatRequirement, NormalizedAwaken, PublicGameState } from './types';

export const ANY_BASE_RUNE = '7ca279f0-1ca8-484a-a86e-0a87aaa7b312';
export const BASE_RUNES: Record<string, { name: string; originId: string }> = {
	'480cd5f7-adea-481d-8ea9-aad776599d7b': {
		name: 'Fire Rune',
		originId: '178449e9-cc6b-45ab-8522-5183fe1d9307'
	},
	'34b2a963-f8c6-4fc0-8272-ddc50b0036a8': {
		name: 'Forest Rune',
		originId: 'ad555f03-9b89-4a71-a47c-464fd67d2c05'
	},
	'356f3ad2-4cac-4b69-a3cc-7559f8891d8e': {
		name: 'Mountain Rune',
		originId: 'fa7db249-d99d-4c1d-a37d-9027c9f5a31e'
	},
	'5eba8681-16b8-4563-b017-22c80a84b35b': {
		name: 'Water Rune',
		originId: '294cee31-a7ac-4292-9b61-d4293c05c146'
	},
	// Sun and Moon runes (Michael, 2026-11-28): basic runes like the four above (they pay an
	// "Any Rune" cost), gained only by a Cultivate with 3+ Sun or 3+ Moon spirits.
	'3547273a-079a-476e-a619-48780c681a8c': {
		name: 'Sun Rune',
		originId: '1c54a70b-5ab2-4fca-b8b9-6e0cce2fefdc'
	},
	'1834defc-5e10-4f4e-9171-8120d548adba': {
		name: 'Moon Rune',
		originId: '03c098a9-ff2e-46a7-8405-09aa8ece70b3'
	}
};
/** The id of the removed "Any Relic" wildcard item (relics left the game on 2026-12-14). */
export const REMOVED_ANY_RELIC_ID = '19d72567-4ac8-4214-a21f-596bc88de8f7';
/** Ids of the removed relics → the basic rune that old data (saved games, old costs) gets instead. */
export const RELIC_TO_RUNE: Record<string, string> = {
	'8a0d54ca-aeab-405c-9e5c-1c1425d1aa86': '480cd5f7-adea-481d-8ea9-aad776599d7b',
	'690a7e3b-5737-4494-bb8a-b58bee13f473': '34b2a963-f8c6-4fc0-8272-ddc50b0036a8',
	'ee1486a0-8b61-499c-809b-b4de9920aa8f': '356f3ad2-4cac-4b69-a3cc-7559f8891d8e',
	'a6111d01-2c55-4b1f-854a-32887d92b8e1': '5eba8681-16b8-4563-b017-22c80a84b35b',
	'19d72567-4ac8-4214-a21f-596bc88de8f7': ANY_BASE_RUNE
};
export const canonicalAwakenRuneId = (id: string): string => RELIC_TO_RUNE[id] ?? id;

export function migrateAwakenCondition(
	condition: AwakenCondition | null | undefined
): AwakenCondition | null | undefined {
	if (condition?.type === 'rune_cost')
		return { ...condition, rune_ids: condition.rune_ids.map(canonicalAwakenRuneId) };
	if (condition?.type === 'text')
		return {
			...condition,
			text: condition.text.replace(
				/discard\s+2\s+unique\s+relics\.?/gi,
				'Discard 2 Runes of different types.'
			)
		};
	return condition;
}

export function migrateNormalizedAwaken(
	awaken: NormalizedAwaken | undefined
): NormalizedAwaken | undefined {
	if (awaken?.kind === 'text')
		return {
			...awaken,
			text: awaken.text.replace(
				/discard\s+2\s+unique\s+relics\.?/gi,
				'Discard 2 Runes of different types.'
			)
		};
	if (awaken?.kind !== 'rune_cost') return awaken;
	const grouped = new Map<string, AwakenMatRequirement>();
	for (const mat of awaken.mats) {
		const runeId = canonicalAwakenRuneId(mat.runeId);
		const info = BASE_RUNES[runeId];
		const migrated: AwakenMatRequirement =
			info || runeId === ANY_BASE_RUNE
				? {
						...mat,
						runeId,
						name: info?.name ?? 'Any Rune',
						kind: 'rune',
						wildcard: runeId === ANY_BASE_RUNE
					}
				: { ...mat };
		const previous = grouped.get(runeId);
		if (previous) previous.count += migrated.count;
		else grouped.set(runeId, migrated);
	}
	return { ...awaken, mats: [...grouped.values()] };
}

/** The basic runes only (the four land runes, Sun and Moon). Legacy name-only saves remain readable. */
export function baseRuneIdForSlot(
	slot: Pick<MatSlotSnapshot, 'id' | 'name' | 'originId' | 'classId' | 'type'>
): string | null {
	if (slot.classId || slot.type === 'augment') return null;
	if (slot.id && BASE_RUNES[slot.id]) return slot.id;
	const byOrigin = Object.entries(BASE_RUNES).find(([, rune]) => rune.originId === slot.originId);
	if (byOrigin) return byOrigin[0];
	if (slot.id) return null;
	const name = (slot.name ?? '')
		.toLowerCase()
		.replace(/\s+(region|rune)s?/g, '')
		.trim();
	const aliases: Record<string, string> = {
		fire: 'Fire Rune',
		'lantern lights': 'Fire Rune',
		forest: 'Forest Rune',
		'floral patch': 'Forest Rune',
		mountain: 'Mountain Rune',
		'cyber city': 'Mountain Rune',
		water: 'Water Rune',
		'tidal tribe': 'Water Rune',
		'moon tide': 'Water Rune',
		sun: 'Sun Rune',
		moon: 'Moon Rune'
	};
	return Object.entries(BASE_RUNES).find(([, rune]) => rune.name === aliases[name])?.[0] ?? null;
}

/** Old saves: every held named relic (relic tools included, since relics left the game on
 *  2026-12-14) becomes the basic rune of its origin, one for one. */
export function upgradeRelicRuneSlots(state: PublicGameState): void {
	for (const player of Object.values(state.players ?? {})) {
		if (!player) continue;
		for (const slot of player.mats ?? []) {
			const names: Record<string, string> = {
				Firecracker: '480cd5f7-adea-481d-8ea9-aad776599d7b',
				Flower: '34b2a963-f8c6-4fc0-8272-ddc50b0036a8',
				Magnet: '356f3ad2-4cac-4b69-a3cc-7559f8891d8e',
				Teapot: '5eba8681-16b8-4563-b017-22c80a84b35b'
			};
			const runeId = slot.id ? RELIC_TO_RUNE[slot.id] : names[slot.name ?? ''];
			const info = runeId ? BASE_RUNES[runeId] : undefined;
			if (!runeId || !info) {
				// A relic with no rune of its own (the old Fairy, Crown): it is no longer an item.
				if ((slot.type as string) === 'relic') slot.hasRune = false;
				continue;
			}
			Object.assign(slot, {
				id: runeId,
				name: info.name,
				type: 'rune',
				originId: info.originId,
				special: false
			});
			delete slot.classId;
			delete (slot as { relicTool?: boolean }).relicTool;
		}
	}
}
