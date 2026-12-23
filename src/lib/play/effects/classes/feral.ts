import type { PrivatePlayerState } from '../../types';
import { hasAwakenedClass } from '../actions';
import type { ClassAbility } from './types';

/** Feral Beast's extra damage in a combat in which both sides have the same initiative. */
export const FERAL_TIE_DAMAGE = 3;
/** Feral Beast's reduction of each hit in such a combat. */
export const FERAL_TIE_REDUCTION = 3;

// Feral Beast — "In Combat, if you have the same initiative as the other side, deal 3 more damage
// and reduce incoming damage by 3." (Michael, 2026-12-23: "if you have the same initiative as the
// other side, gain 3 damage and reduce incoming damage by 2", then "actually reduce damage by 3";
// awakening cost 2 Water runes, it was 3.) From 2026-11-29 to that day: 1 initiative more when a
// monster or an Evil player attacked.
//  - The initiative is the one of this combat: in a monster fight the player's own against the
//    monster's die; in a fight between players the pooled initiative of each side. 0 against 0 is
//    the same initiative too.
//  - Damage, between players: `onInitiative`, when both sides' initiative is known and before the
//    attack rolls. Against a monster the monster's die is rolled after the player's attack roll,
//    so `fightMonster` adds `feralMonsterTieDamage` once that die is known.
//  - Reduction: `onTakeDamage`, for every hit of that combat (the hit carries the other side's
//    initiative). A hit outside a combat carries none and is not reduced.
// Readings, not his words: any status and any opponent; one Feral Beast (the game has one copy).
export const ability: ClassAbility[] = [
	{
		on: 'onInitiative',
		run(ctx) {
			// A monster fight: `fightMonster` adds the damage after the monster's die.
			if (ctx.opponent === undefined) return;
			const other = ctx.state.players[ctx.opponent];
			if (!other) return;
			if ((ctx.player.initiative ?? 0) !== (other.initiative ?? 0)) return;
			ctx.player.combatDamageBonus += FERAL_TIE_DAMAGE;
			ctx.log.push(`Feral Beast: both sides have the same initiative — ${FERAL_TIE_DAMAGE} more damage.`);
		}
	},
	{
		on: 'onTakeDamage',
		run(ctx) {
			const other = ctx.combat?.opponentInitiative;
			if (other == null) return;
			if ((ctx.player.initiative ?? 0) !== other) return;
			ctx.player.damageReduction += FERAL_TIE_REDUCTION;
			ctx.log.push(`Feral Beast: both sides have the same initiative — take ${FERAL_TIE_REDUCTION} less damage.`);
		}
	}
];

/** Feral Beast's extra damage in a monster fight, known once the monster's initiative die is rolled. */
export function feralMonsterTieDamage(player: PrivatePlayerState, initiative: number, monsterInitiative: number, log: string[]): number {
	if (initiative !== monsterInitiative || !hasAwakenedClass(player, 'Feral Beast')) return 0;
	log.push(`Feral Beast: you and the monster have the same initiative — ${FERAL_TIE_DAMAGE} more damage.`);
	return FERAL_TIE_DAMAGE;
}
