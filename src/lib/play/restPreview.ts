/**
 * What a Rest would restore for a player right now, without applying it.
 *
 * Mirrors `applyRest` (effects/apply.ts): Rest restores `restBarrier(statusLevel)` Barrier
 * (4 / 4 / 3 / 2 at Pure / Tainted / Corrupt / Fallen), never above Max Barrier. The class
 * benefits Rest fires after that are not counted: Hero Mintyheart's restore is an opt-in card.
 *
 * Uses public player fields only (barrier, maxBarrier, statusLevel), so it works for any seat in
 * a projection.
 */
import type { PrivatePlayerState } from './types';
import { restBarrier } from './rules';

export interface RestPreview {
	/** Barrier a Rest restores at this status before the Max Barrier cap. */
	base: number;
	/** Barrier a Rest would really restore now (after the cap). */
	restored: number;
	/** True when the cap at Max Barrier cuts the restore below `base`. */
	capped: boolean;
}

type RestPlayer = Pick<PrivatePlayerState, 'barrier' | 'maxBarrier' | 'statusLevel'>;

export function restPreview(player: RestPlayer): RestPreview {
	const base = restBarrier(player.statusLevel ?? 0);
	const room = Math.max(0, player.maxBarrier - player.barrier);
	const restored = Math.min(base, room);
	return { base, restored, capped: restored < base };
}
