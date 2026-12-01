import { describe, expect, test } from 'vitest';
import type { PlayerProjection, SeatColor, SpectatorProjection } from '$lib/play/types';
import { encounterTargetSeats, encounterVoters } from './encounterSurface';

/** Status level 3 is Fallen (Evil); 0 is Pure. */
const seat = (destination: string, statusLevel: number, vote: string | null = null) => ({
	navigationDestination: destination,
	statusLevel,
	encounterVote: vote,
	displayName: `${destination}-${statusLevel}`
});
const room = (players: Record<string, ReturnType<typeof seat>>) =>
	({ activeSeats: Object.keys(players) as SeatColor[], players, seats: {} }) as unknown as SpectatorProjection;

describe('the encounter surface', () => {
	const players = {
		Red: seat('Forest Region', 3),
		Blue: seat('Forest Region', 0),
		Green: seat('Forest Region', 3, 'attack'),
		Yellow: seat('Water Region', 0)
	};
	const me = players.Red as unknown as PlayerProjection;

	test('without the engine list, an Evil player targets the Good players at their location', () => {
		expect(encounterTargetSeats(room(players), 'Red', me, null)).toEqual(['Blue']);
	});

	test('a Good player, and anyone at the Arcane Abyss, has no targets', () => {
		expect(encounterTargetSeats(room(players), 'Blue', players.Blue as unknown as PlayerProjection, null)).toEqual([]);
		const abyss = { Red: seat('Arcane Abyss', 3), Blue: seat('Arcane Abyss', 0) };
		expect(encounterTargetSeats(room(abyss), 'Red', abyss.Red as unknown as PlayerProjection, null)).toEqual([]);
	});

	test('the engine list is used as it is', () => {
		const work = { eligibleTargets: ['Yellow'], votesPending: ['Red'] } as never;
		expect(encounterTargetSeats(room(players), 'Red', me, work)).toEqual(['Yellow']);
	});

	test('the voters are the Evil players here; a vote is read from the engine when it says', () => {
		const fromRoom = encounterVoters(room(players), 'Red', me, null);
		expect(fromRoom.map((v) => [v.seat, v.voted, v.isMe])).toEqual([
			['Red', false, true],
			['Green', true, false]
		]);
		const work = { eligibleTargets: ['Blue'], votesPending: ['Green'] } as never;
		const fromEngine = encounterVoters(room(players), 'Red', me, work);
		expect(fromEngine.map((v) => [v.seat, v.voted])).toEqual([
			['Red', true],
			['Green', false]
		]);
	});
});
