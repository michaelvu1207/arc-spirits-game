import type { PrivatePlayerState } from '../../types';
import { hasAwakenedClass } from '../actions';
import type { ClassAbility } from './types';

/** VP World Ender gives its owner for each player the owner corrupts, on top of the usual VP. */
export const WORLD_ENDER_VP = 2;

// World Ender (the Moon spirit named Overseer until 2026-12-23) — "When you corrupt another player
// in [Combat], gain 2 more VP." (Michael, 2026-12-24: "world ender should just grant 2 more points instead of
// stealing". On 2026-12-23: "rename overseer to World Ender, and change their ability to such that
// when they corrupt another player, steal 2 more points from them": the corrupted player lost
// those 2 VP. Until that day: when it awakened, every player turned one awakened spirit face-down.)
// Engine-handled where a combat between players is settled (runtime.ts
// `resolveEncounterLocationIfReady`): for each player of the other side corrupted in that combat,
// each owner who attacked in it gains 2 VP. Nothing fires on a trigger here.
// Readings, not his words:
//  - "corrupt another player" is a combat between players in which the owner attacked and a player
//    of the other side was corrupted (several attackers corrupt that player together);
//  - the 2 VP are on top of the VP the attack gives anyway (the VP for the attack and the 1 VP
//    stolen from each player corrupted are as before); the corrupted player loses nothing more;
//  - a corruption by a monster is not the owner's doing and gives nothing.
export const ability: ClassAbility[] = [];

/** VP `player` gains for each player it corrupts through World Ender (0 without an awake one). */
export function worldEnderVp(player: PrivatePlayerState): number {
	return hasAwakenedClass(player, 'World Ender') ? WORLD_ENDER_VP : 0;
}
