/**
 * Does the player's location still have something to show?
 *
 * The board passes the Location step for a player once nothing is left there (auto-pass).
 * This is the test it uses: any unused interaction row (affordable or NOT), a draw or a
 * reward still to resolve, a trade someone may be composing, or at the Arcane Abyss a card
 * that can still be drawn or fought. Affordability is deliberately NOT a factor: the menu
 * shows an unaffordable trade as a greyed "Can't afford" card, and hiding the whole location
 * (so the player "couldn't do anything") was the bug this replaced.
 *
 * A pure function of what this seat sees.
 */
import type { PlayerProjection, SpectatorProjection } from '$lib/play/types';
import type { SeatAffordances } from '$lib/play/viewV2';
import {
	buildLocationInteractions,
	isAbyssSummonRow,
	monsterDrawsLeft
} from '$lib/play/locationInteractions';
import { getLocationConfig } from '$lib/play/locations';
import { cannotFightWhileFallen, MONSTER_HAND_LIMIT } from '$lib/play/rules';
import type { getAssetState } from '$lib/stores/assetStore.svelte';

export function locationHasContent(input: {
	room: SpectatorProjection;
	player: PlayerProjection | null;
	/** What the seat may still do at the Abyss (the server's affordance, or the same function
	 *  on the room this seat sees). */
	abyss: SeatAffordances['abyss'] | null | undefined;
	/** No battle action is left this round. */
	combatUsed: boolean;
	gameLocations: ReturnType<typeof getAssetState>['gameLocations'];
}): boolean {
	const { room, player, abyss, combatUsed, gameLocations } = input;
	const dest = player?.navigationDestination ?? null;
	if (room.phase !== 'location' || !player || !dest) return false;
	if (player.pendingDraw || player.pendingReward) return true; // must resolve these
	// A prospective trade is a real available action for both players. Keep counterparts at
	// the location until they explicitly pass, so auto-pass cannot silently reject a proposal
	// that is still being composed.
	if (
		room.activeSeats.some((seat) => {
			const peer = room.players[seat];
			return (
				peer?.navigationDestination === dest &&
				(peer.navigationPowerTradeEnabled || peer.pendingNavigationTrade)
			);
		})
	) {
		return true;
	}
	const loc = gameLocations.get(dest) ?? null;
	const used = player.actionsUsedThisRound ?? [];
	if (getLocationConfig(dest)?.combatOnly) {
		// Monster cards: an open reveal, an unused draw, or a card in hand that can still be
		// fought this round are all real options; never auto-pass past them.
		if (player.pendingMonsterDraw?.cards.length) return true;
		const hand = player.monsterHand ?? [];
		const decksLeft = (room.monsterDecks ?? []).some((deck) => (deck.count ?? 0) > 0);
		// A full hand may still draw from a deck when the drawn card can take a held card's
		// place (one-card draws); the permanent monster always needs room in the hand.
		const canDraw =
			monsterDrawsLeft(player, room.round) > 0 &&
			((decksLeft && (hand.length < MONSTER_HAND_LIMIT || !!abyss?.canReturnDraw)) ||
				(!!room.permanentMonster &&
					!room.permanentMonsterHeldBy &&
					hand.length < MONSTER_HAND_LIMIT));
		// While a Good player is left, a Fallen player cannot fight a Difficulty 3 card: holding one is not an option by itself.
		const canFight = !combatUsed && hand.some((card) => card.hp > 0 && !cannotFightWhileFallen(player, card, room.players));
		// The Abyss's own location action (the Arcane Abyss Summon), while it is unused and,
		// where it uses a battle action, while one is left.
		const canAct = buildLocationInteractions(loc?.reward_rows, dest).some(
			(it) =>
				(it.kind === 'trade' || !used.includes(`row:${it.rowIndex}`)) &&
				!(isAbyssSummonRow(it) && !!abyss?.summonUsesBattleAction && abyss.battleActionsLeft <= 0)
		);
		return canFight || canDraw || canAct;
	}
	return buildLocationInteractions(loc?.reward_rows, dest).some(
		(it) => it.kind === 'trade' || !used.includes(`row:${it.rowIndex}`)
	);
}
