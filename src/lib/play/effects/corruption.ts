/**
 * Class effects of one corruption event (the barrier is emptied in combat, or a status step up).
 * Called at both corruption sites (`combat.ts` takeDamage and the runtime `adjustStatus`), right
 * after the corruption count goes up. A corruption while already Fallen counts too.
 *  - Moon Cultist: "When you become Corrupted, discard 2 fewer spirits." (Michael, 2026-12-22;
 *    it was no sacrifice at all, and before that 1 fewer.) The log line is here; the sacrifice
 *    itself is reduced in `setCorruptionDiscardObligation` (types.ts).
 *  - Aurelion is no longer discarded when its holder is not Good (Michael, 2026-12-24: "no need
 *    for the discarding"; from 2026-12-06 it was "If you are not Good, discard me."). An Evil
 *    holder keeps it and gets no point (phases.ts `collectBenefitGrants`).
 */
import type { PrivatePlayerState } from '../types';
import { hasAwakenedClass } from './actions';

export function applyCorruptionEffects(
	player: PrivatePlayerState,
	log?: string[],
	_opts: { wasFallen?: boolean; catalog?: unknown } = {}
): void {
	if (hasAwakenedClass(player, 'Moon Cultist')) {
		log?.push('Moon Cultist: corrupted — 2 fewer spirits are discarded.');
	}
}
