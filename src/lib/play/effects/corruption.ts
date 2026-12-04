/**
 * Class effects of one corruption event (the barrier is emptied in combat, or a status step up).
 * Called at both corruption sites (`combat.ts` takeDamage and the runtime `adjustStatus`), right
 * after the corruption count goes up. A corruption while already Fallen counts too.
 *  - Cultist: "When you become Corrupted, you sacrifice no spirits." (Michael, 2026-11-28; it was
 *    1 fewer.) The log line is here; the sacrifice itself is skipped in
 *    `setCorruptionDiscardObligation` (types.ts).
 *  - Aurelion: "If you become Corrupted, you must discard me." (Michael, 2026-12-03: "each
 *    awakening phase gain 1 vp, if you corrupt then you must discard".) An awakened Aurelion
 *    leaves at once, on top of the corruption's own sacrifice. The Corruptor's status change is
 *    not a corruption and does not discard it.
 */
import type { PrivatePlayerState } from '../types';
import { hasAwakenedClass } from './actions';

export function applyCorruptionEffects(
	player: PrivatePlayerState,
	log?: string[],
	_opts: { wasFallen?: boolean; catalog?: unknown } = {}
): void {
	if (hasAwakenedClass(player, 'Moon Cultist')) {
		log?.push('Moon Cultist: corrupted — no spirits are sacrificed.');
	}
	// Aurelion: "If you become Corrupted, you must discard me." Before the sacrifice is set, so the
	// sacrifice is counted on the spirits that are left; Aurelion does not pay for it.
	for (let i = player.spirits.length - 1; i >= 0; i -= 1) {
		const spirit = player.spirits[i];
		if (spirit.isFaceDown || (spirit.classes?.['Aurelion'] ?? 0) <= 0) continue;
		player.spirits.splice(i, 1);
		log?.push(`Aurelion: you are corrupted — discarded ${spirit.name}.`);
	}
}
