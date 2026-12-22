import type { PrivatePlayerState } from '../../types';
import type { ClassAbility } from './types';

// Wildling (Jungle Girl) — "At the Arcane Abyss, gain 1 more battle action." (Michael, 2026-12-15:
// "gain one monster battle action in the arcane abyss".)
//  - Given at the Navigation reveal of every round in which the owner's destination is the Arcane
//    Abyss (`extraActions['combat']`, cleared when the next round starts). No kill is needed.
//  - It follows the place the owner really goes to: when Ocean King changes the destination after
//    the reveal, the action is taken back (moved away) or given (moved to the Arcane Abyss)
//    (Michael, 2026-12-15: "if you change location ... you will not get the Jungle Girl ability").
//  - Not at the Great Plains: the paid fight there stays at the owner's normal battle actions.
// Until 2026-12-15: once a round, 1 extra battle action after defeating a monster.

/** `extraActions` key: the battle actions Jungle Girl has given this round. */
export const JUNGLE_GIRL_GIVEN = 'jungleGirlGiven';

/** Set the round's Jungle Girl battle actions to what the current destination gives. */
export function syncJungleGirl(player: PrivatePlayerState, log: string[]): void {
	const awake = player.spirits.filter((s) => !s.isFaceDown && (s.classes?.['Jungle Girl'] ?? 0) > 0).length;
	const due = player.navigationDestination === 'Arcane Abyss' ? awake : 0;
	player.extraActions ??= {};
	const given = player.extraActions[JUNGLE_GIRL_GIVEN] ?? 0;
	if (due === given) return;
	player.extraActions.combat = Math.max(0, (player.extraActions.combat ?? 0) + due - given);
	player.extraActions[JUNGLE_GIRL_GIVEN] = due;
	log.push(
		due > given
			? 'Jungle Girl: at the Arcane Abyss — 1 more battle action this round.'
			: 'Jungle Girl: no longer at the Arcane Abyss — her battle action is gone.'
	);
}

export const ability: ClassAbility[] = [
	{
		on: 'onNavigate',
		run(ctx) {
			syncJungleGirl(ctx.player, ctx.log);
		}
	}
];
