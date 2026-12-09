/**
 * What a player at the Arcane Abyss may do right now, under the rules of the game: battle actions
 * left, how a monster draw works, and whom the player waits for before drawing.
 *
 * One pure function for the server (the per-seat affordances of viewV2.ts) and for a game screen
 * that has no affordances yet (it then calls this with the room projection). It only reads; the
 * reducer in runtime.ts stays the authority on every command.
 */
import { abyssDrawBlockedBy, abyssDrawOrder } from './abyssDrawOrder';
import { ABYSS_SUMMON_USED, battleActionsThisRound, monsterDrawsAllowed, monsterDrawsLeft, monsterFightsLeft } from './locationInteractions';
import type { PublicGameState, SeatColor } from './types';

export interface AbyssAffordance {
	/**
	 * Battle actions the seat has left this round. A fight uses one; the Arcane Abyss Summon action
	 * uses one too.
	 */
	battleActionsLeft: number;
	/** Battle actions the seat has each round: 1, or more with Jungle Girl, Hero Ironmane or an active Tidal Tempo (never Star Traveler). */
	battleActions: number;
	/** Monster draws the seat may make in one visit: 1, or 2 with an active Tidal Tempo (never Star Traveler). */
	draws: number;
	/** Monster draws the seat has left in this visit. */
	drawsLeft: number;
	/** The Arcane Abyss Summon action uses a battle action (always true). */
	summonUsesBattleAction: boolean;
	/** The seat took the Arcane Abyss Summon action this round. */
	summonTaken: boolean;
	/** Cards one draw reveals: always 1. */
	drawReveals: 1 | 2;
	/**
	 * The revealed card may go back on top of its deck, a kept card may take the place of a held
	 * one, and a full hand may still draw (always true).
	 */
	canReturnDraw: boolean;
	/** The players at the Arcane Abyss in drawing order (fewest points first). */
	drawOrder?: SeatColor[];
	/** The seat that draws from the decks before this one, while it has to wait. */
	drawWaitsOn?: SeatColor;
}

type AbyssState = Pick<PublicGameState, 'activeSeats' | 'players' | 'round' | 'phase'>;

/** The Arcane Abyss affordance of `seat`, or undefined when the seat is not at the Arcane Abyss in the Location phase. */
export function abyssAffordance(
	state: AbyssState,
	seat: SeatColor,
	catalog?: unknown
): AbyssAffordance | undefined {
	const player = state.players[seat];
	if (!player || state.phase !== 'location' || player.navigationDestination !== 'Arcane Abyss') return undefined;
	const waitsOn = abyssDrawBlockedBy(catalog, state, seat);
	return {
		battleActionsLeft: Math.max(0, monsterFightsLeft(player, true, state.round)),
		battleActions: battleActionsThisRound(player, state.round),
		draws: monsterDrawsAllowed(player),
		drawsLeft: monsterDrawsLeft(player, state.round),
		summonUsesBattleAction: true,
		summonTaken: (player.actionsUsedThisRound ?? []).includes(ABYSS_SUMMON_USED),
		drawReveals: 1,
		canReturnDraw: true,
		drawOrder: abyssDrawOrder(state),
		...(waitsOn ? { drawWaitsOn: waitsOn } : {})
	};
}
