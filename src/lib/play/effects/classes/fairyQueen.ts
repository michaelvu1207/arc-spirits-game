import { STATUS_LADDER } from '../../types';
import type { PublicGameState, SeatColor } from '../../types';
import { hasAwakenedClass } from '../actions';
import type { ClassAbility } from './types';

/** VP the owner gains for each player she un-corrupts. */
export const FAIRY_QUEEN_VP = 2;

// Fairy Queen (a new Arcane spirit with no element, cost 9, one copy; awakens for 1 Fire, 1 Forest,
// 1 Water and 1 Mountain rune) — "When you Cultivate, awaken all your spirits. When you encounter
// another player, un-corrupt them and gain 2 VP."
// Michael, 2026-12-23, in the Figma thread: "to awaken the fairy queen, you need 1 fire 1 plant 1
// water and 1 mountain rune. Her ability is that on cultivate, awaken all your spirits. When you
// encounter another player, un-corrupt them and gain 2 VP." A narrower version (one spirit, only
// while Good, 2 VP a round) was put to him; he said "yes for 1. yes for 2, yes for 3. yes for 4,
// 9 cost" and then: "no fairy queen's ability should be how i said it. no need for while you are
// good." So his own rule stands, at any status and with no limit for each round. Cost 9 is his.
//  - Cultivate: every face-down spirit of the owner is put in `queuedFreeAwakens`; the runtime
//    turns each face-up right after the Cultivate, at no cost, and fires its awakening (its "When
//    I awaken" text works as always). It is not a choice.
//  - Encounter: `fairyQueenEncounter`, called when the Location step begins, that is after every
//    attack of the round (he said yes to "after"), also in a round or at a location with no attack.
// Later on 2026-12-23 he reworded the second part: "fairy queen should un-corrupt all players at their location,
// gaining 2 vp for every uncorruption", then "including themselves". So the owner herself is un-corrupted too
// and that pays 2 VP like any other, and no other player is needed. Card text since then: "In the [Location]
// phase, un-corrupt all players at your location, including yourself, and gain 2 VP for every un-corruption."
// Readings, not his words (the Figma session showed them to him):
//  - when: once a round, when the Location step begins (the words "In the [Location] phase" are the balance
//    session's);
//  - "un-corrupt": one status step toward Pure; the 2 VP are for each player who really moved, a
//    Pure player gives nothing;
//  - "all your spirits": also the ones with a written condition (the Queens, the Moon spirits).
//    So The Corruptor held face-down awakens too: it sets the owner to Fallen and replaces the
//    Spirit World spirits;
//  - un-corrupting changes the status only: the count of corruptions (what the next corruption
//    costs), Barrier and spirits stay as they are.
export const ability: ClassAbility[] = [
	{
		on: 'onCultivate',
		run(ctx) {
			const asleep = ctx.player.spirits.filter((s) => s.isFaceDown).sort((a, b) => a.slotIndex - b.slotIndex);
			if (asleep.length === 0) return;
			ctx.player.queuedFreeAwakens = [...(ctx.player.queuedFreeAwakens ?? []), ...asleep.map((s) => s.slotIndex)];
			ctx.log.push(`Fairy Queen: you Cultivated — ${asleep.map((s) => s.name).join(', ')} awaken${asleep.length === 1 ? 's' : ''} at no cost.`);
		}
	}
];

/**
 * "Un-corrupt all players at your location, including yourself, and gain 2 VP for every un-corruption." For each
 * player with an awake Fairy Queen: every player at her location who is not Pure, the owner too, moves one status
 * step toward Pure, and the owner gains 2 VP for each player who moved. Returns one line for each owner
 * who un-corrupted someone.
 */
export function fairyQueenEncounter(
	state: PublicGameState,
	statusChanged?: (seat: SeatColor, oldStatus: number, newStatus: number) => void
): string[] {
	const lines: string[] = [];
	for (const seat of state.activeSeats) {
		const owner = state.players[seat];
		if (!owner || !owner.navigationDestination || !hasAwakenedClass(owner, 'Fairy Queen')) continue;
		const moved: string[] = [];
		for (const other of state.activeSeats) {
			const p = state.players[other];
			if (!p || p.navigationDestination !== owner.navigationDestination) continue; // the owner too
			const old = p.statusLevel ?? 0;
			if (old <= 0) continue;
			p.statusLevel = old - 1;
			p.statusToken = STATUS_LADDER[old - 1];
			statusChanged?.(other, old, old - 1);
			moved.push(`${other} (${STATUS_LADDER[old]} to ${STATUS_LADDER[old - 1]})`);
		}
		if (moved.length === 0) continue;
		const vp = FAIRY_QUEEN_VP * moved.length;
		owner.victoryPoints = (owner.victoryPoints ?? 0) + vp;
		lines.push(`Fairy Queen (${seat}): un-corrupted ${moved.join(', ')} — ${seat} gains ${vp} VP.`);
	}
	return lines;
}
