import { expect, it } from 'vitest';
import { makePlayer } from '$lib/play/effects/classes/testHelpers';
import { monsterDeckProgress } from './abyssSurface';

it('counts only this player and applies the reward threshold separately by deck', () => {
	const room = {
		activeSeats: ['Red', 'Blue'] as ('Red' | 'Blue')[],
		players: {
			Red: makePlayer({ difficulty1Kills: 1, difficulty2Kills: 2, difficulty3Kills: 4 }),
			Blue: makePlayer({ playerColor: 'Blue', difficulty1Kills: 5 })
		}
	};
	expect(monsterDeckProgress(room, 'Red')).toEqual({
		1: { kills: 1, debuff: null },
		2: { kills: 2, debuff: 'Only 1 Arcane Abyss Summon. No VP.' },
		3: { kills: 4, debuff: null }
	});
	expect(monsterDeckProgress(room, 'Blue')).toEqual({
		1: { kills: 5, debuff: 'Only 1 Arcane Abyss Summon. No VP.' },
		2: { kills: 0, debuff: null },
		3: { kills: 0, debuff: null }
	});
});
it.each([
	[0, null],
	[1, null],
	[2, 'Corrupt: You deal 2 less damage.'],
	[3, 'Fallen: You deal 5 less damage.']
] as const)(
	'uses the next fight’s actual Difficulty III reduction at status %s',
	(statusLevel, expected) => {
		const room = {
			activeSeats: ['Red', 'Blue'] as ('Red' | 'Blue')[],
			players: {
				Red: makePlayer({ statusLevel }),
				Blue: makePlayer({ playerColor: 'Blue', statusLevel: 0 })
			}
		};
		expect(monsterDeckProgress(room, 'Red')[3]).toEqual({ kills: 0, debuff: expected });
		room.players.Blue.statusLevel = 3;
		expect(monsterDeckProgress(room, 'Red')[3]).toEqual({ kills: 0, debuff: null });
	}
);
