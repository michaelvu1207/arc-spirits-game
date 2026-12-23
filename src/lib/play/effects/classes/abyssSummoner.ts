import { ARCANE_ABYSS_COST_MAX, ARCANE_ABYSS_COST_MIN } from '../../bags';
import type { ClassAbility } from './types';

// Summoner (Forest Queen) — "When you [Cultivate], gain 1 VP for every awakened Arcane Forest spirit you have."
// (Michael, 22 December 2026, late: "no foreest queen should give 1 vp per arcane forest spirit".
// Earlier that day she counted every awakened Forest spirit, also those of the Spirit World; in
// Test 77 that paid about 6 VP on a Cultivate. Until then she paid a fixed number when you
// Cultivated with 6 awakened Forest spirits: 4 VP from 2 December 2026, 3 VP from 15 December,
// 4 VP again earlier on 22 December.)
// Awakened Arcane Forest spirits = your face-up spirits of the Arcane Abyss bag (cost 7 to 9, see
// bags.ts) with the Forest Region origin; the Forest Queen herself is one of them (she is awake
// when this fires). There is no minimum number. It pays on every Cultivate, also a second one in
// a round (Twin Rhythm, Tidal Tempo, Star Traveler).
// Until 2 December 2026: "In the Awakening Phase, gain 5 VP." (2026-11-30). Before that: "When you
// Cultivate with at least 7 Forest spirits, gain 2 points."

export const SUMMONER_VP_PER_FOREST = 1;

/** The player's awakened Arcane Forest spirits: awake, from the Arcane Abyss bag, Forest Region origin. */
export function awakenedArcaneForestCount(player: {
	spirits: { cost?: number; isFaceDown?: boolean; origins?: Record<string, number> }[];
}): number {
	return player.spirits.filter(
		(s) =>
			!s.isFaceDown &&
			(s.cost ?? 0) >= ARCANE_ABYSS_COST_MIN &&
			(s.cost ?? 0) <= ARCANE_ABYSS_COST_MAX &&
			(s.origins?.['Forest Region'] ?? 0) > 0
	).length;
}

export const ability: ClassAbility[] = [
	{
		on: 'onCultivate',
		run(ctx) {
			const forest = awakenedArcaneForestCount(ctx.player);
			const vp = forest * SUMMONER_VP_PER_FOREST;
			if (vp <= 0) return;
			ctx.player.victoryPoints += vp;
			ctx.log.push(
				`Forest Queen: Cultivated with ${forest} awakened Arcane Forest ${forest === 1 ? 'spirit' : 'spirits'} — gain ${vp} VP.`
			);
		}
	}
];
