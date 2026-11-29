import { nextId } from '../../rng';
import type { NavigationDestination, SeatColor } from '../../types';
import type { EffectContext } from '../context';
import type { ClassAbility, ClassDecisions } from './types';

// Witch — "On Navigation Reveal, you may move to the location of the player with the most VP.
// If you do, that player gains 1 less VP this round." (Michael, 2026-11-28: "for night witch, on
// navigation reveal, you may move to the location that the player with most VP navigated to, and
// reduce their VP gained by their turn by 1". The old text, taking a player's best attack die
// for a combat, is gone.)
//  - The player with the most VP: every other player who has the highest VP in the game. When the
//    Witch's owner alone has the most, there is nobody to follow and no card is made.
//  - The card is made at Navigation Reveal and ends when the Benefits step starts.
//  - The point comes off when the round closes (phases.ts tryAdvanceFromCleanup), only from VP the
//    player gained this round.

export const WITCH_FOLLOW_KIND = 'witchFollow';

/** The other players who have the most VP in the game (none when `seat` alone leads). */
export function witchTargets(ctx: Pick<EffectContext, 'state' | 'seat'>): SeatColor[] {
	const seats = ctx.state.activeSeats.filter((s) => ctx.state.players[s]);
	const most = Math.max(...seats.map((s) => ctx.state.players[s]!.victoryPoints ?? 0));
	return seats.filter(
		(s) =>
			s !== ctx.seat &&
			(ctx.state.players[s]!.victoryPoints ?? 0) === most &&
			!!ctx.state.players[s]!.navigationDestination
	);
}

export const ability: ClassAbility[] = [
	{
		on: 'onNavigate',
		run(ctx) {
			const targets = witchTargets(ctx);
			if (targets.length === 0) return;
			const { player, state } = ctx;
			if ((player.pendingDecisions ?? []).some((d) => d.kind === WITCH_FOLLOW_KIND)) return;
			player.pendingDecisions = player.pendingDecisions ?? [];
			player.pendingDecisions.push({
				id: nextId(state.rng, 'dec'),
				source: 'class',
				kind: WITCH_FOLLOW_KIND,
				sourceLabel: 'Witch',
				prompt: 'On Navigation Reveal, you may move to the location of the player with the most VP. That player then gains 1 less VP this round.',
				options: [
					{ id: 'keep', label: 'Keep my destination' },
					...targets.map((seat) => {
						const dest = state.players[seat]!.navigationDestination;
						const there = dest === player.navigationDestination;
						return {
							id: `follow|${seat}`,
							label: `${there ? `Stay at ${dest} with ${seat}` : `Move to ${dest}, where ${seat} went`}: ${seat} gains 1 less VP this round`
						};
					})
				],
				expiresAt: 'benefits'
			});
			ctx.log.push('Decision: follow the player with the most VP.');
		}
	}
];

export const decisions: ClassDecisions = {
	witchFollow(ctx, optionId) {
		const [what, seat] = optionId.split('|') as [string, SeatColor];
		if (what !== 'follow') return;
		const target = ctx.state.players[seat];
		const dest = target?.navigationDestination as NavigationDestination | null | undefined;
		if (!target || !dest || seat === ctx.seat) return;
		// Only before the Witch's owner has acted at its location this round.
		if ((ctx.player.actionsUsedThisRound ?? []).length > 0) {
			ctx.log.push('Witch: too late to move this round.');
			return;
		}
		if (ctx.player.navigationDestination !== dest) {
			ctx.player.navigationDestination = dest;
			ctx.player.pendingDestination = dest;
			const occ: Partial<Record<NavigationDestination, SeatColor[]>> = {};
			for (const s of ctx.state.activeSeats) {
				const d = ctx.state.players[s]?.navigationDestination as NavigationDestination | null;
				if (d) (occ[d] ??= []).push(s);
			}
			ctx.state.locationOccupancy = occ;
			ctx.log.push(`Witch: moved to ${dest}, where ${seat} went.`);
		}
		target.vpGainReductionThisRound = (target.vpGainReductionThisRound ?? 0) + 1;
		ctx.log.push(`Witch: ${seat} gains 1 less VP this round.`);
	}
};
