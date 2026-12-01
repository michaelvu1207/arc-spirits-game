/**
 * What a Rest would restore for a player right now, without applying it.
 *
 * Mirrors `applyRest` (effects/apply.ts): Rest restores `restBarrier(statusLevel)` Barrier
 * (4 / 4 / 3 / 2 at Pure / Tainted / Corrupt / Fallen), never above Max Barrier, then fires
 * the `onRest` class abilities. Of those, only Healer touches Barrier, and only as an opt-in
 * ("you may restore 3") while the player has 10 Max Barrier, so it is reported apart.
 *
 * Uses public player fields only (barrier, maxBarrier, statusLevel, spirits, augments), so it
 * works for any seat in a projection.
 */
import type { PrivatePlayerState } from './types';
import { restBarrier } from './rules';
import { awakenedClassCounts } from './effects/apply';

/** Healer: "On rest, if you have 10 max barrier, you may restore 3 barrier." */
export const HEALER_REST_RESTORE = 3;
export const HEALER_REST_MAX_BARRIER = 10;

export interface RestPreview {
	/** Barrier a Rest restores at this status before the Max Barrier cap. */
	base: number;
	/** Barrier a Rest would really restore now (after the cap). */
	restored: number;
	/** True when the cap at Max Barrier cuts the restore below `base`. */
	capped: boolean;
	/** Extra Barrier the player may choose to restore after that (Healer), after the cap; 0 if none. */
	optionalExtra: number;
}

type RestPlayer = Pick<PrivatePlayerState, 'barrier' | 'maxBarrier' | 'statusLevel'> &
	Partial<Pick<PrivatePlayerState, 'spirits' | 'spiritAugmentAttachments'>>;

export function restPreview(player: RestPlayer): RestPreview {
	const base = restBarrier(player.statusLevel ?? 0);
	const room = Math.max(0, player.maxBarrier - player.barrier);
	const restored = Math.min(base, room);
	let optionalExtra = 0;
	const counts = awakenedClassCounts({
		spirits: player.spirits ?? [],
		spiritAugmentAttachments: player.spiritAugmentAttachments ?? []
	} as unknown as PrivatePlayerState);
	if ((counts['Hero Mintyheart'] ?? 0) > 0 && player.maxBarrier >= HEALER_REST_MAX_BARRIER) {
		optionalExtra = Math.min(HEALER_REST_RESTORE, room - restored);
	}
	return { base, restored, capped: restored < base, optionalExtra };
}
