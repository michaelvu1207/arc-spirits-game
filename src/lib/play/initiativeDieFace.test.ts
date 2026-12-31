import { describe, expect, it } from 'vitest';
import {
	PRINTED_INITIATIVE_SIDES,
	dieFaceLabel,
	displayCombatLine,
	monsterDieFace,
	parseInitiativeRoll,
	playerDieFace,
	rolledDieFace,
	statusBolt
} from './initiativeDieFace';
import { INITIATIVE_DIE_SIDES, INITIATIVE_HITS, MONSTER_INITIATIVE_HITS } from './rules';
import { STATUS_LADDER } from './types';

const ROLLS = Array.from({ length: INITIATIVE_DIE_SIDES }, (_, i) => i + 1);

describe('the printed side of an initiative roll', () => {
	it.each(STATUS_LADDER.map((name, level) => [name, INITIATIVE_HITS[level]] as const))(
		'%s: a side with the status exactly when the roll hits, each side once',
		(name, hits) => {
			const status = statusBolt(name)!;
			const faces = ROLLS.map((roll) => playerDieFace(status, roll)!);
			faces.forEach((face, i) => {
				expect(face.bolts.includes(status)).toBe(ROLLS[i] <= hits);
				expect(face.bolts).toEqual(PRINTED_INITIATIVE_SIDES[face.side - 1]);
			});
			expect(faces.map((face) => face.side).sort((a, b) => a - b)).toEqual(ROLLS);
			expect(PRINTED_INITIATIVE_SIDES.filter((side) => side.includes(status))).toHaveLength(hits);
		}
	);

	it('prints opposite sides alike', () => {
		for (const roll of ROLLS) {
			expect(PRINTED_INITIATIVE_SIDES[roll - 1]).toEqual(
				PRINTED_INITIATIVE_SIDES[INITIATIVE_DIE_SIDES - roll]
			);
		}
	});

	it('shows the monster bolt on its hits, else a blank side', () => {
		for (const roll of ROLLS) {
			expect(monsterDieFace(roll)).toEqual({
				side: roll,
				bolts: roll <= MONSTER_INITIATIVE_HITS ? ['monster'] : []
			});
		}
	});

	it('has no side for a roll that is not on the die', () => {
		for (const roll of [0, INITIATIVE_DIE_SIDES + 1]) {
			expect(playerDieFace('pure', roll)).toBeNull();
			expect(monsterDieFace(roll)).toBeNull();
		}
	});

	it('names what a side shows', () => {
		expect(dieFaceLabel({ side: 3, bolts: ['pure', 'corrupt'] })).toBe('Pure bolt, Corrupt bolt');
		expect(dieFaceLabel({ side: 1, bolts: ['monster'] })).toBe('Monster bolt');
		expect(dieFaceLabel({ side: 6, bolts: [] })).toBe('blank side');
	});
});

const HIT = 'You roll the initiative die: 4 (Tainted is on sides 1 to 6 of 12) — shows Tainted, 1 initiative.';
const MISS = 'Red rolls the initiative die: 9 (Corrupt is on sides 1 to 4 of 12) — does not show Corrupt.';

describe('initiative log lines', () => {
	it('reads the status from the line, in older wordings too', () => {
		expect(parseInitiativeRoll(HIT)).toMatchObject({ who: 'You', roll: 4, status: 'tainted', hit: true });
		expect(parseInitiativeRoll(MISS)).toMatchObject({ who: 'Red', roll: 9, status: 'corrupt', hit: false });
		expect(
			parseInitiativeRoll('You roll the initiative die: 4 (Pure needs 8 or less of 12) — gains the initiative.')
		).toMatchObject({ roll: 4, status: 'pure', hit: true });
	});

	it('draws no side when the status is unknown or the stored result had other odds', () => {
		const die = { monster: false, roll: 6, status: 'corrupt', hit: false } as const;
		expect(rolledDieFace(die)).not.toBeNull();
		expect(rolledDieFace({ ...die, hit: true })).toBeNull();
		expect(rolledDieFace({ ...die, status: null })).toBeNull();
	});

	it.each([
		['hit', HIT, 'You roll the initiative die: shows your bolt: 1 initiative.'],
		['miss', MISS, 'Red rolls the initiative die: no initiative.'],
		[
			'reroll',
			'Red rerolls the initiative die: 2 (Fallen is on sides 1 to 2 of 12) — shows Fallen, 1 initiative.',
			"Red rerolls the initiative die: shows Red's bolt: 1 initiative."
		],
		[
			'another die',
			'You roll another initiative die: 11 (Pure is on sides 1 to 8 of 12) — does not show Pure.',
			'You roll another initiative die: no initiative.'
		],
		[
			'monster hit',
			'Abyss Lurker rolls the monster initiative die: 7 (1 initiative on sides 1 to 9 of 12) — 1 initiative.',
			'Abyss Lurker rolls the monster initiative die: shows its bolt: 1 initiative.'
		],
		[
			'monster miss',
			'Abyss Lurker rolls the monster initiative die: 12 (1 initiative on sides 1 to 9 of 12) — no initiative.',
			'Abyss Lurker rolls the monster initiative die: no initiative.'
		],
		['another line', 'Mystic (5): you gain 1 initiative.', 'Mystic (5): you gain 1 initiative.']
	])('rewrites for display: %s', (_name, line, shown) => {
		expect(displayCombatLine(line)).toBe(shown);
	});

	it('calls my own seat’s bolt mine in a player fight', () => {
		const line = 'Red rolls the initiative die: 1 (Pure is on sides 1 to 8 of 12) — shows Pure, 1 initiative.';
		expect(displayCombatLine(line, 'Red')).toBe('Red rolls the initiative die: shows your bolt: 1 initiative.');
		expect(displayCombatLine(line, 'Blue')).toBe("Red rolls the initiative die: shows Red's bolt: 1 initiative.");
	});
});
