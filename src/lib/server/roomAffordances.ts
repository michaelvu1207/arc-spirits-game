/**
 * HTTP-path affordances threading (plans/ux-overhaul.md §5). The WS room server
 * already ships RoomView v2 (projection + per-seat affordances); the HTTP `/view`
 * and `/commands` responses were still v1. This decorates a RoomView with the
 * SAME `affordances` block so affordance-driven UI (pass-turn legality, §5.2
 * location interactions) works identically on both transports.
 *
 * Lives in routes-land (not src/lib/play/**): it only composes the engine's
 * exported entry points, never re-derives a rule.
 */
import type { RoomView } from '$lib/play/server/service';
import { loadRawRoomState } from '$lib/play/server/service';
import { loadPlayCatalog } from '$lib/play/server/catalog';
import { computeAffordances, type SeatAffordances } from '$lib/play/viewV2';
import type { PlayCatalog, PublicGameState, SeatColor } from '$lib/play/types';

export type RoomViewWithAffordances = RoomView & {
	affordances: Partial<Record<SeatColor, SeatAffordances>>;
};

/**
 * Compute and attach the viewer's own affordances from an already-loaded
 * `PublicGameState` (zero extra DB queries and zero revision-drift race).
 */
export async function attachAffordancesFromState(
	view: RoomView,
	state: PublicGameState,
	catalog?: PlayCatalog | null
): Promise<RoomViewWithAffordances> {
	const seat = view.member.seatColor;
	if (!seat || view.projection.status !== 'active') return { ...view, affordances: {} };
	try {
		const resolvedCatalog = catalog ?? (await loadPlayCatalog());
		return { ...view, affordances: { [seat]: computeAffordances(state, seat, resolvedCatalog) } };
	} catch {
		return { ...view, affordances: {} };
	}
}

/**
 * Attach the viewer's own affordances (secrecy: only their seat) to a RoomView.
 * When the view already carries affordances computed in-band from the loaded
 * state, returns it directly without re-reading Postgres.
 */
export async function withAffordances(
	roomCode: string,
	view: RoomView & { affordances?: Partial<Record<SeatColor, SeatAffordances>> }
): Promise<RoomViewWithAffordances> {
	if (view.affordances !== undefined) {
		return view as RoomViewWithAffordances;
	}
	const seat = view.member.seatColor;
	if (!seat || view.projection.status !== 'active') return { ...view, affordances: {} };
	try {
		const [state, catalog] = await Promise.all([loadRawRoomState(roomCode), loadPlayCatalog()]);
		if (state.revision !== view.projection.revision) return { ...view, affordances: {} };
		return { ...view, affordances: { [seat]: computeAffordances(state, seat, catalog) } };
	} catch {
		return { ...view, affordances: {} };
	}
}
