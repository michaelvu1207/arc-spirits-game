/**
 * Class effects of one corruption event (the barrier is emptied in combat, or a status step up).
 * Called at both corruption sites (`combat.ts` takeDamage and the runtime `adjustStatus`), right
 * after the corruption count goes up. A corruption while already Fallen counts too.
 *  - Cultist: "When you become Corrupted, you sacrifice no spirits." (Michael, 2026-11-28; it was
 *    1 fewer.) The log line is here; the sacrifice itself is skipped in
 *    `setCorruptionDiscardObligation` (types.ts).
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
}
