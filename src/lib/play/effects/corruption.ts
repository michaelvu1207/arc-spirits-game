/**
 * Class and awaken effects of one corruption event (the barrier is emptied in combat, or a
 * status step up). Called at both corruption sites (`combat.ts` takeDamage and the runtime
 * `adjustStatus`), right after the corruption count goes up. A corruption while already Fallen
 * counts too.
 *  - Cultist: "When you become Corrupted, you sacrifice no spirits." (Michael, 2026-11-28; it was
 *    1 fewer.) The log line is here; the sacrifice itself is skipped in
 *    `setCorruptionDiscardObligation` (types.ts).
 *  - Night Witch awaken ("Become Corrupted while Fallen."): progress flag when the player was
 *    already Fallen before this corruption (`wasFallen`).
 */
import type { PrivatePlayerState } from '../types';
import { hasAwakenedClass } from './actions';
import { AWAKEN_PROGRESS_KEYS, AWAKEN_SPIRIT_IDS, isFallen, recordAwakenProgress } from './awakenHandlers';

export function applyCorruptionEffects(
	player: PrivatePlayerState,
	log?: string[],
	opts: { wasFallen?: boolean; catalog?: unknown } = {}
): void {
	if (hasAwakenedClass(player, 'Cultist')) {
		log?.push('Cultist: corrupted — no spirits are sacrificed.');
	}
	if (opts.wasFallen) {
		recordAwakenProgress(player, AWAKEN_SPIRIT_IDS.nightWitch, AWAKEN_PROGRESS_KEYS.nightWitch);
	}
}

/** Moon Cultist awaken ("While Fallen, sacrifice a spirit."): a discard that pays a corruption
 *  sacrifice, made while Fallen. */
export function recordSacrifice(player: PrivatePlayerState): void {
	if (!isFallen(player)) return;
	recordAwakenProgress(player, AWAKEN_SPIRIT_IDS.moonCultist, AWAKEN_PROGRESS_KEYS.moonCultist);
}
