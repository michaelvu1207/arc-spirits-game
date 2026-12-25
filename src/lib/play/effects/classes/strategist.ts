import { isEvilAlignment, type PrivatePlayerState } from '../../types';
import { augmentContributions } from '../../augments';
import { runAction } from '../actions';
import type { ClassAbility } from './types';

/** Monk's per-hit damage reduction while its condition holds. */
export const MONK_DAMAGE_REDUCTION = 2;

/**
 * "Have a Cursed Spirit": any owned spirit — face-down included — that has the Cursed Spirit
 * class, on its own card or through a Cursed Spirit augment placed on it (Michael, 2026-11-28:
 * "make sure the monk counts for the cursed spirit augments"). An augment still in the to-place
 * pouch is on no spirit and does not count.
 */
export function hasCursedSpirit(player: PrivatePlayerState): boolean {
	if ((player.spirits ?? []).some((s) => (s.classes?.['Cursed Spirit'] ?? 0) > 0)) return true;
	return augmentContributions(player).some((a) => a.className === 'Cursed Spirit');
}

// Monk — "In [Combat], while you are not Evil and have no Cursed Spirits, take 2 less damage." Checked each
// time a combat starts (`inCombat`, monster and PvP), so a change of alignment or of the spirit
// line-up between two combats is picked up. Like Titan: the reduction comes off each hit taken in
// that combat. Monk gives no initiative.
export const ability: ClassAbility[] = [
	{
		on: 'inCombat',
		run(ctx) {
			if (isEvilAlignment(ctx.player.statusLevel) || hasCursedSpirit(ctx.player)) return;
			runAction(ctx, { kind: 'reduceIncomingDamage', amount: MONK_DAMAGE_REDUCTION });
		}
	}
];
