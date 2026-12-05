/**
 * Which Navigation Powers the picker shows for each destination.
 *
 *   npx vitest run src/lib/play/navigationPowerRelevance.test.ts
 */
import { describe, expect, it } from 'vitest';
import { ALL_DESTINATIONS, type NavigationDestination } from './types';
import { navigationPowerPool } from './navigationPowers';
import { isNavigationPowerRelevant } from './navigationPowerRelevance';

/** `only` may name the retired Mountain Region location: such a Power is hidden everywhere. */
type Row = { only: NavigationDestination | 'Mountain Region' | null; why: string };

/** Every Power in play. `only`: the one destination where it can do anything (null: anywhere). */
const TABLE: Record<string, Row> = {
	'battle-guard': { only: null, why: 'Any battle: a monster at the Abyss or PvP, which can happen at any location.' },
	'battle-fury': { only: null, why: 'Any battle: a monster at the Abyss or PvP at any location.' },
	'unbroken-assault-2': { only: null, why: '"If you battle this round": PvP can happen at any location.' },
	'duelists-prize-2': { only: null, why: '"If you battle this round": PvP can happen at any location.' },
	'ember-charge-2': { only: null, why: '"When destinations are revealed, restore 5 Barrier": no location in it.' },
	'mountains-wealth': { only: 'Mountain Region', why: '"If you travel to the Mountain region this turn".' },
	'watchful-eye-2': { only: null, why: '"When destinations are revealed, gain 1 Rune": no location in it.' },
	'thorn-ward': { only: null, why: '"If another player enters your location": depends on the others, any location.' },
	'tidal-tempo': { only: null, why: '"If another player enters your location": depends on the others, any location.' },
	'stone-shelter': { only: null, why: '"If another player enters your location": depends on the others, any location.' },
	'underdogs-oath': { only: null, why: '"When destinations are revealed, gain 1 VP per player ahead": no location.' },
	'cinder-awakening-2': { only: 'Fire Region', why: '"If you travel to the Fire Region this round".' },
	'forest-bounty-2': { only: 'Forest Region', why: '"If you travel to the Forest Region this round".' },
	'mountain-bastion-2': { only: 'Mountain Region', why: '"If you travel to the Mountain Region this round".' },
	'tidal-calling': { only: 'Water Region', why: '"If you travel to the Water Region this round" (summonDrawSizes).' },
	'abyssal-execution-2': { only: 'Arcane Abyss', why: '"If you travel to the Arcane Abyss this round".' },
	'sudden-strike': { only: null, why: '"In your battles this round": PvP can happen at any location.' },
	'tempered-dice': { only: null, why: '"When destinations are revealed, upgrade your Attack Dice": no location.' },
	'soul-ward': { only: null, why: '"The first time you are Corrupted": PvP at any location.' },
	'abyssal-reckoning-2': { only: null, why: '"When destinations are revealed, gain VP for your status": no location.' },
	'twin-rhythm': { only: null, why: '"Train once and Cultivate once, wherever you are".' }
};

describe('isNavigationPowerRelevant', () => {
	const pool = navigationPowerPool();

	it('the table covers every Power in play (add a row for a new Power)', () => {
		const missing = pool.map((p) => p.id).filter((id) => !(id in TABLE));
		expect(missing).toEqual([]);
		const extra = Object.keys(TABLE).filter((id) => !pool.some((p) => p.id === id));
		expect(extra).toEqual([]);
	});

	for (const power of pool) {
		const row = TABLE[power.id];
		for (const destination of ALL_DESTINATIONS) {
			const expected = !row || row.only === null || row.only === destination;
			it(`${power.name} at ${destination}: ${expected ? 'shown' : 'hidden'}`, () => {
				expect(row, `no table row for ${power.id}`).toBeDefined();
				expect(isNavigationPowerRelevant(power.id, destination), row?.why).toBe(expected);
			});
		}
	}

	it('a location-bound Power names its location in its text', () => {
		const word: Record<NavigationDestination | 'Mountain Region', RegExp> = {
			'Forest Region': /Forest Region/i,
			'Mountain Region': /Mountain Region/i,
			'Water Region': /Water Region/i,
			'Fire Region': /Fire Region/i,
			'Arcane Abyss': /Arcane Abyss/i
		};
		for (const power of pool) {
			const only = TABLE[power.id]?.only;
			if (only) expect(power.text, power.id).toMatch(word[only]);
		}
	});

	it('unknown ids stay relevant', () => {
		for (const destination of ALL_DESTINATIONS)
			expect(isNavigationPowerRelevant('not-a-power', destination)).toBe(true);
	});
});
