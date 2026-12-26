/**
 * Which page of the icon guide (InfoLegend) fits what the player is looking at.
 *
 * First match wins. The order of the stage cases is the order MainStage draws them in
 * (stagePriority.ts): a forced discard, then augment placement, then an ability card, then
 * the phase's own content. A pure function, so the mapping can be read in one place.
 */
import type {
	NavigationDestination,
	PlayerProjection,
	SeatColor,
	SpectatorProjection
} from '$lib/play/types';
import { RUNE_CARRY_LIMIT } from '$lib/play/types';
import { navigatesWithAPlayer } from '$lib/play/guardians';
import { showsAugmentPlacement } from '../stage/stagePriority';
import type { InfoContextKey } from './InfoLegend.svelte';

export function infoContextFor(input: {
	room: SpectatorProjection;
	mySeat: SeatColor | null;
	myPlayer: PlayerProjection | null;
	/** Another player's board is shown in the stage. */
	viewedSeat: SeatColor | null;
	bagOpen: boolean;
	settingsOpen: boolean;
	/** On a paged phone layout: the page shown beside the stage, if not the stage. */
	sidePage: 'traits' | 'players' | null;
	navView: 'browse' | 'confirm' | 'reveal' | 'enter' | 'realm';
	navOpen: boolean;
	confirmedDestination: NavigationDestination | null;
	activeAction: 'rest' | 'cultivate' | 'combat' | 'reward' | null;
}): InfoContextKey {
	const { room, myPlayer, activeAction } = input;
	if (room.status === 'finished') return 'postgame';
	if (input.bagOpen) return 'bags';
	if (input.settingsOpen) return 'settings';
	if (input.sidePage) return input.sidePage;
	if (!input.mySeat) return 'spectator';
	if (input.viewedSeat) return 'composition';
	if (input.navView === 'reveal') return 'destinationReveal';
	if (input.navView === 'enter') return 'realmEntry';
	if (input.navOpen && myPlayer?.selectedGuardian && navigatesWithAPlayer(room, input.mySeat)) return 'playerNavigation';
	if (input.navOpen) return input.confirmedDestination ? 'destinationLocked' : 'navigation';

	const pendingCorruptionDiscard = (myPlayer?.pendingCorruptionDiscard?.count ?? 0) > 0;
	const pendingAugments = (myPlayer?.unplacedAugments?.length ?? 0) > 0;
	const pendingDecisions = (myPlayer?.pendingDecisions?.length ?? 0) > 0;
	if (activeAction !== 'combat' && pendingCorruptionDiscard) return 'corruptionDiscard';
	// Same order as MainStage (stagePriority.ts): in Awakening a decision card comes first.
	if (
		pendingAugments &&
		showsAugmentPlacement({
			phase: room.phase,
			activeAction,
			unplacedAugments: myPlayer?.unplacedAugments?.length ?? 0,
			pendingDecisions: myPlayer?.pendingDecisions?.length ?? 0,
			// Petra's reserve never takes the info panel: the stage offers it (MainStage).
			reserve: myPlayer?.selectedGuardian === 'Petra'
		})
	) {
		return 'augmentPlacement';
	}
	if (
		activeAction !== 'combat' &&
		(room.phase === 'location' || room.phase === 'encounter') &&
		pendingDecisions
	) {
		return 'abilityDecision';
	}

	if (room.phase === 'encounter') return myPlayer?.phaseReady ? 'waiting' : 'encounter';
	if (room.phase === 'location') {
		if (myPlayer?.pendingDraw) return 'draw';
		if (activeAction === 'combat') return myPlayer?.pendingReward ? 'reward' : 'combat';
		if (myPlayer?.pendingReward) return 'reward';
		if (activeAction === 'rest' || activeAction === 'cultivate' || activeAction === 'reward') {
			return 'actionResult';
		}
		if (myPlayer?.phaseReady) return 'waiting';
		if (myPlayer?.navigationDestination === 'Arcane Abyss') return 'abyssActions';
		return 'locationActions';
	}
	if (room.phase === 'benefits') return myPlayer?.phaseReady ? 'waiting' : 'benefits';
	if (room.phase === 'awakening') return myPlayer?.phaseReady ? 'waiting' : 'awakening';
	if (room.phase === 'cleanup') {
		// Held runes over the carry limit must be discarded before cleanup can end.
		if ((myPlayer?.mats ?? []).filter((r) => r.hasRune).length > RUNE_CARRY_LIMIT)
			return 'runeCleanup';
		return myPlayer?.phaseReady ? 'waiting' : 'cleanup';
	}
	return 'overview';
}
