/**
 * What the encounter step shows an Evil player who shares a location with Good players:
 * who can be attacked, and who has voted. Pure functions of the room this seat sees.
 *
 * Targets and votes are ENGINE-OWNED (§5.4 `SeatAffordances.encounter`; it is voluntary, so
 * it rides beside pendingWork). The fallback mirrors the set the old chips worked out from
 * the projection, for a view that predates the affordance.
 */
import {
	isEvilAlignment,
	type PlayerProjection,
	type SeatColor,
	type SpectatorProjection
} from '$lib/play/types';
import type { SeatAffordances } from '$lib/play/viewV2';
import type { getAssetState } from '$lib/stores/assetStore.svelte';
import { playerRing, storageUrl } from '../helpers';

type Assets = ReturnType<typeof getAssetState>;
type EncounterWork = SeatAffordances['encounter'] | null | undefined;

/** The Good players this seat may attack here (empty when it has no such choice). */
export function encounterTargetSeats(
	room: SpectatorProjection,
	mySeat: SeatColor | null,
	myPlayer: PlayerProjection | null,
	work: EncounterWork
): SeatColor[] {
	if (work) return work.eligibleTargets;
	const destination = myPlayer?.navigationDestination ?? null;
	const amEvil = myPlayer ? isEvilAlignment(myPlayer.statusLevel) : false;
	if (!amEvil || !destination || destination === 'Arcane Abyss') return [];
	return room.activeSeats.filter(
		(s) =>
			s !== mySeat &&
			room.players[s]?.navigationDestination === destination &&
			!isEvilAlignment(room.players[s]?.statusLevel ?? 0)
	);
}

/** A target as the stage draws it: name, seat colour and guardian portrait. */
export function encounterTargetCards(
	room: SpectatorProjection,
	assets: Assets,
	seats: SeatColor[]
) {
	return seats.map((seat) => {
		const guardianName = room.players[seat]?.selectedGuardian;
		const guardian = guardianName ? assets.guardianAssets.get(guardianName) : null;
		return {
			seat,
			name: room.players[seat]?.displayName ?? seat,
			accent: playerRing(room, seat),
			art: storageUrl(guardian?.icon_image_path ?? guardian?.chibi_image_path ?? null)
		};
	});
}

/** Every Evil player here (this seat included): the set whose unanimous "attack" fires the
 *  strike. `voted`: has cast the attack vote. */
export function encounterVoters(
	room: SpectatorProjection,
	mySeat: SeatColor | null,
	myPlayer: PlayerProjection | null,
	work: EncounterWork
) {
	const destination = myPlayer?.navigationDestination ?? null;
	if (!destination) return [];
	// Eclipse's own attack on the more corrupt player here: only Eclipse chooses.
	if (work?.eclipseDuel && mySeat)
		return [
			{
				seat: mySeat,
				name: myPlayer?.displayName ?? mySeat,
				accent: playerRing(room, mySeat),
				voted: (myPlayer?.encounterVote ?? null) === 'attack',
				isMe: true
			}
		];
	const evilHere = room.activeSeats.filter(
		(s) =>
			room.players[s]?.navigationDestination === destination &&
			isEvilAlignment(room.players[s]?.statusLevel ?? 0)
	);
	const pending = work?.votesPending;
	return evilHere.map((seat) => ({
		seat,
		name: room.players[seat]?.displayName ?? seat,
		accent: playerRing(room, seat),
		voted: pending
			? !pending.includes(seat)
			: (room.players[seat]?.encounterVote ?? null) === 'attack',
		isMe: seat === mySeat
	}));
}
