/**
 * Which in-stage screen comes first for the local player. Shared by MainStage (the stage)
 * and GameBoard2D (the info panel), so both agree.
 *
 * Play test 2 (2026-11-12): in the Awakening step the "Place augments" screen covered a
 * pending relic-tool card. A pending decision card now comes first in that step; the
 * augments wait and show again when the cards are answered.
 */
export interface StagePriorityInput {
	phase: string;
	activeAction: string | null | undefined;
	unplacedAugments: number;
	pendingDecisions: number;
	/** Petra: the unplaced augments are her reserve, which may stay unplaced. */
	reserve?: boolean;
	/** Petra: one of the reserve augments has a spirit to go on. */
	reservePlaceable?: boolean;
	/** Petra: she chose "Keep in reserve" this round. */
	reserveKept?: boolean;
}

/** True when the augment placement screen is the screen to show now. */
export function showsAugmentPlacement(input: StagePriorityInput): boolean {
	if (input.activeAction === 'combat' || input.unplacedAugments <= 0) return false;
	// Petra's reserve is offered once a round, in the Awakening step, while it can be placed.
	if (input.reserve)
		return input.phase === 'awakening' && !!input.reservePlaceable && !input.reserveKept && input.pendingDecisions <= 0;
	return !(input.phase === 'awakening' && input.pendingDecisions > 0);
}

/**
 * The moments that take the whole centre of the screen, in the order they are shown.
 * Only ONE owns the centre at a time; a later one waits until the earlier one is done.
 *
 * Michael, 2026-11-29: at game start the "Choose a Power" box was drawn on top of the
 * starting-spirits show. Each of these was its own floating layer with its own show rule,
 * so nothing decided whose turn it was. Every such moment is listed here, and the board
 * asks this one function which to draw.
 */
export const STAGE_MOMENTS = [
	'startCutscene',
	'destinationReveal',
	'realmEnter',
	'powerChoice'
] as const;
export type StageMoment = (typeof STAGE_MOMENTS)[number];

/** Which moments want the centre now. */
export type StageMomentInput = Record<StageMoment, boolean>;

/** The one moment that owns the centre now, or null when the normal stage shows. */
export function stageMoment(input: StageMomentInput): StageMoment | null {
	return STAGE_MOMENTS.find((moment) => input[moment]) ?? null;
}
