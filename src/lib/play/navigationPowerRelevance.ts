/**
 * Whether a Navigation Power can do anything at a destination, for the Power picker only.
 * It never changes what is legal: the server accepts any held Power with any destination.
 *
 * A Power is "not relevant" only when the rules make it certain that it does nothing at that
 * destination (read from `resolveNavigationPowerReveal`, `summonDrawSizes` and the fight
 * command). Anything that depends on who else comes, what they hold, or a PvP battle (possible
 * at every destination, `pvpAllowedAt`) stays relevant. Unknown ids are relevant.
 *
 *   npx vitest run src/lib/play/navigationPowerRelevance.test.ts
 */
import type { NavigationDestination } from './types';

/**
 * The only destination where each location-bound Power has an effect. Every Power not listed
 * here may matter anywhere.
 *  - Region Powers check `region(destination)` (or the exact destination) in the reveal.
 *  - Tidal Calling is read by `summonDrawSizes` only with destination 'Water Region'.
 *  - Abyssal Execution checks destination 'Arcane Abyss' (monster cards are fought only there).
 * Older Powers (out of the pool, still in old saves) are listed too, from the same code.
 * The Mountain Region Powers name a location that left the map (2026-12-05), so they are
 * relevant at no destination (all Powers are out of play since 2026-12-05).
 */
const ONLY_AT: Readonly<Record<string, NavigationDestination | 'Mountain Region'>> = {
	// In the pool (2026-11-13 set)
	'mountains-wealth': 'Mountain Region',
	'cinder-awakening-2': 'Fire Region',
	'forest-bounty-2': 'Forest Region',
	'mountain-bastion-2': 'Mountain Region',
	'tidal-calling': 'Water Region',
	'abyssal-execution-2': 'Arcane Abyss',
	// Older Powers
	'fires-rhythm': 'Fire Region',
	'forests-rhythm': 'Forest Region',
	'cinder-awakening': 'Fire Region',
	'abyssal-execution': 'Arcane Abyss',
	'forest-bounty': 'Forest Region',
	'mountain-bastion': 'Mountain Region',
	'tidal-arsenal': 'Water Region'
};

/** Can `powerId` have any effect when committed with `destination`? When in doubt, true. */
export function isNavigationPowerRelevant(
	powerId: string,
	destination: NavigationDestination
): boolean {
	const only = ONLY_AT[powerId];
	return !only || only === destination;
}

/** The one destination a location-bound Power works at, or null if it may work anywhere. */
export function navigationPowerOnlyDestination(
	powerId: string
): NavigationDestination | 'Mountain Region' | null {
	return ONLY_AT[powerId] ?? null;
}
