import { runAction } from '../actions';
import type { ClassAbility } from './types';

// Monster Hunter (Hero Ironmane) — "While you have the fewest Victory Points, you have 1 extra
// battle action each round." (Michael, 2026-11-28: "for hero ironmane, their ability only applies
// if they have the least victory points".) Checked once a round at Navigation Reveal, where the
// allowance of the round is granted (extraActions['combat']): no other player may have fewer
// Victory Points then (a tie for the fewest counts).
export const ability: ClassAbility[] = [
	{
		on: 'onNavigate',
		run(ctx) {
			const mine = ctx.player.victoryPoints ?? 0;
			const fewer = ctx.state.activeSeats.some(
				(seat) => seat !== ctx.seat && (ctx.state.players[seat]?.victoryPoints ?? mine) < mine
			);
			if (fewer) {
				ctx.log.push('Monster Hunter: another player has fewer Victory Points — no extra battle action this round.');
				return;
			}
			runAction(ctx, { kind: 'extraAction', actionKey: 'combat', amount: 1 });
		}
	}
];
