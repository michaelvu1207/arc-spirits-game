/**
 * Class effects of one corruption event (the barrier is emptied in combat, or a status step up).
 * Called at both corruption sites (`combat.ts` takeDamage and the runtime `adjustStatus`), right
 * after the corruption count goes up. A corruption while already Fallen counts too.
 *  - Moon Cultist: "When you become Corrupted, discard 2 fewer spirits." (Michael, 2026-12-22;
 *    it was no sacrifice at all, and before that 1 fewer.) The log line is here; the sacrifice
 *    itself is reduced in `setCorruptionDiscardObligation` (types.ts).
 *  - Aurelion: "If you are not Good, discard me." (Michael, 2026-12-06: "for aurelion, you must
 *    be good, otherwise discard".) Good is Pure or Tainted. A corruption that leaves the holder
 *    Corrupt or Fallen discards an awakened Aurelion at once, on top of the corruption's own
 *    sacrifice; a corruption from Pure to Tainted keeps it. `discardAurelionIfNotGood` also runs
 *    at the start of the Awakening phase (phases.ts), which covers an Aurelion awakened by an
 *    Evil player and a status change that is not a corruption (the Corruptor).
 */
import { isEvilAlignment, type PrivatePlayerState } from '../types';
import { hasAwakenedClass } from './actions';

export function applyCorruptionEffects(
	player: PrivatePlayerState,
	log?: string[],
	_opts: { wasFallen?: boolean; catalog?: unknown } = {}
): void {
	if (hasAwakenedClass(player, 'Moon Cultist')) {
		log?.push('Moon Cultist: corrupted — 2 fewer spirits are discarded.');
	}
	// Before the sacrifice is set, so the sacrifice is counted on the spirits that are left;
	// Aurelion does not pay for it.
	discardAurelionIfNotGood(player, log);
}

/** Aurelion: "If you are not Good, discard me." Removes every awakened Aurelion of a Corrupt or
 *  Fallen player. Returns the number discarded. */
export function discardAurelionIfNotGood(player: PrivatePlayerState, log?: string[]): number {
	if (!isEvilAlignment(player.statusLevel ?? 0)) return 0;
	let gone = 0;
	for (let i = player.spirits.length - 1; i >= 0; i -= 1) {
		const spirit = player.spirits[i];
		if (spirit.isFaceDown || (spirit.classes?.['Aurelion'] ?? 0) <= 0) continue;
		player.spirits.splice(i, 1);
		gone += 1;
		log?.push(`Aurelion: you are not Good — discarded ${spirit.name}.`);
	}
	return gone;
}
