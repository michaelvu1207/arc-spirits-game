import { LOCATIONS } from '../../locations';
import type { NavigationDestination, SeatColor } from '../../types';
import type { EffectContext } from '../context';
import type { ClassAbility, ClassDecisions } from './types';

// Spellblade — "On Navigation Reveal, flip 2 Barriers of all other players at your location (this
// cannot be reduced). Then you may change your destination." The Barrier flip is in phases.ts
// (`spellbladeBarrierFlip`, right after this trigger); this file holds the change of destination.
// Spellblade gives no initiative (it did until 2026-11-29).
export const ability: ClassAbility[] = [
	{
		on: 'onNavigate',
		breakpoints: [
			{
				count: 1,
				actions: [
					{
						kind: 'choose',
						decisionKind: 'deepSeaHunterRedirect',
						prompt: 'On Navigation Reveal, you may change your destination.',
						options: [
							{ id: 'keep', label: 'Keep my destination' },
							{ id: 'Forest Region', label: 'Move to Forest Region' },
							{ id: 'Mountain Region', label: 'Move to Mountain Region' },
							{ id: 'Water Region', label: 'Move to Water Region' },
							{ id: 'Fire Region', label: 'Move to Fire Region' },
							{ id: 'Arcane Abyss', label: 'Move to Arcane Abyss' }
						]
					}
				]
			}
		]
	}
];

function rebuildOccupancy(ctx: EffectContext): void {
	const occ: Partial<Record<NavigationDestination, SeatColor[]>> = {};
	for (const seat of ctx.state.activeSeats) {
		const dest = ctx.state.players[seat]?.navigationDestination as NavigationDestination | null;
		if (dest) (occ[dest] ??= []).push(seat);
	}
	ctx.state.locationOccupancy = occ;
}

export const decisions: ClassDecisions = {
	deepSeaHunterRedirect(ctx, optionId) {
		if (optionId === 'keep' || !(optionId in LOCATIONS)) return;
		const dest = optionId as NavigationDestination;
		if (ctx.player.navigationDestination === dest) return;
		ctx.player.navigationDestination = dest;
		ctx.player.pendingDestination = dest;
		rebuildOccupancy(ctx);
		ctx.log.push(`Zac, the Storm King: changed destination to ${dest}.`);
	}
};
