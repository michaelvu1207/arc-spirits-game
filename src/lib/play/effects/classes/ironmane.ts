import { isEvilAlignment } from '../../types';
import type { PrivatePlayerState } from '../../types';
import type { ClassAbility } from './types';

// Monster Hunter (Hero Ironmane) — "If you are Good, once you have discarded 5 or more spirits in
// one round (not through corruption), gain 1 Initiative Die permanently." (Michael, 2026-12-15:
// "once you discard 5 or more spirits (not through corruption), gain 1 initiative dice", then
// "you have to discard five spirits in 1 turn".)
//  - `spiritsDiscarded` counts every spirit the player discards in the round, awake or not (it is
//    set to 0 when a round starts, phases.ts): the
//    discard action, the spirit a summon replaces, Fire Assassin leaving after a win. Spirits
//    sacrificed to corruption, and Aurelion leaving a player who is no longer Good, do not count.
//  - The die is gained once for each awake Hero Ironmane (`ironmaneDiceGained`), at the moment the
//    count of the round is 5 or more while that Hero is awake and the player is Good: at the fifth
//    discard, or when the Hero awakens later in that round. It stays for the rest of the game, like
//    Ash Paladin's.
// Until 2026-12-15: at the Arcane Abyss a monster draw could be used as a battle action
// (`DRAW_AS_BATTLE` in locationInteractions.ts; nothing sets that key any more).

/** Spirits a player must have discarded for Hero Ironmane's Initiative Die. */
export const IRONMANE_DISCARDS = 5;

/** Count one spirit discarded (not through corruption) and give the die when it is due. */
export function noteSpiritDiscarded(player: PrivatePlayerState, log: string[]): void {
	player.spiritsDiscarded = (player.spiritsDiscarded ?? 0) + 1;
	checkIronmane(player, log);
}

/** Give Hero Ironmane's Initiative Die when it is due and not yet given. */
export function checkIronmane(player: PrivatePlayerState, log: string[]): void {
	if (isEvilAlignment(player.statusLevel ?? 0)) return;
	if ((player.spiritsDiscarded ?? 0) < IRONMANE_DISCARDS) return;
	const awake = player.spirits.filter((s) => !s.isFaceDown && (s.classes?.['Hero Ironmane'] ?? 0) > 0).length;
	const due = awake - (player.ironmaneDiceGained ?? 0);
	if (due <= 0) return;
	player.ironmaneDiceGained = (player.ironmaneDiceGained ?? 0) + due;
	player.extraInitiativeDice = (player.extraInitiativeDice ?? 0) + due;
	log.push(
		`Hero Ironmane: you have discarded ${player.spiritsDiscarded} spirits this round — gained 1 Initiative Die for the rest of the game (${1 + player.extraInitiativeDice} initiative dice now).`
	);
}

export const ability: ClassAbility[] = [
	{
		// A Hero Ironmane that awakens after the fifth discard gives its die at once.
		on: 'awakening',
		run(ctx) {
			checkIronmane(ctx.player, ctx.log);
		}
	}
];
