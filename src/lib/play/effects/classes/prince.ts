import { PRINCE_DAMAGE } from '../../rules';
import type { PlaySpirit, PrivatePlayerState } from '../../types';
import type { ClassAbility } from './types';

// Prince (Fire Assassin) — "Deal 5 more damage. After a combat in which you defeat an enemy,
// discard this spirit." (Michael, 2026-11-30: "rename stubborn prince to Cocky Fighter, have it
// deal 5 damage but discard after a combat in which this kills the opponent.")
//  - The 5 damage is in every combat, against a monster and against a player; it no longer needs
//    more initiative than the enemy (that was 3 damage, until 2026-11-30).
//  - An enemy is defeated when the monster is defeated, or when a player of the other side is
//    corrupted in a combat in which the owner attacked (the same reading as Assassin).
//  - The discard is done by the reducer after the combat (runtime.ts `discardSpentPrinces`),
//    because discarding a spirit lives there.
export const ability: ClassAbility[] = [
	{
		on: 'inCombat',
		run(ctx) {
			ctx.player.combatDamageBonus += PRINCE_DAMAGE;
			ctx.log.push(`Fire Assassin: ${PRINCE_DAMAGE} more damage.`);
		}
	}
];

/** The awakened spirits whose own card has the Prince class (an augment has no spirit to discard). */
export function awakePrinceSpirits(player: PrivatePlayerState): PlaySpirit[] {
	return (player.spirits ?? []).filter((s) => !s.isFaceDown && (s.classes?.['Fire Assassin'] ?? 0) > 0);
}
