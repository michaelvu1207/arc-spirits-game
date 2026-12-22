import type { ClassAbility } from './types';

// Summoner (Forest Queen) — "When you [Cultivate], gain 1 VP for every awakened Forest spirit you have."
// (Michael, 22 December 2026: "change forest queen to gain 1 vp per awakened forest spirit". Until
// then she paid a fixed number when you Cultivated with 6 awakened Forest spirits: 4 VP from
// 2 December 2026, 3 VP from 15 December, 4 VP again earlier on 22 December.)
// Awakened Forest spirits = your face-up spirits with the Forest Region origin; the Forest Queen
// herself is one of them (she is awake when this fires). There is no minimum number any more. It
// pays on every Cultivate, also a second one in a round (Twin Rhythm, Tidal Tempo, Star Traveler).
// Until 2 December 2026: "In the Awakening Phase, gain 5 VP." (2026-11-30). Before that: "When you
// Cultivate with at least 7 Forest spirits, gain 2 points."

export const SUMMONER_VP_PER_FOREST = 1;

export const ability: ClassAbility[] = [
	{
		on: 'onCultivate',
		run(ctx) {
			const forest = ctx.player.spirits.filter(
				(s) => !s.isFaceDown && (s.origins?.['Forest Region'] ?? 0) > 0
			).length;
			const vp = forest * SUMMONER_VP_PER_FOREST;
			if (vp <= 0) return;
			ctx.player.victoryPoints += vp;
			ctx.log.push(
				`Forest Queen: Cultivated with ${forest} awakened Forest ${forest === 1 ? 'spirit' : 'spirits'} — gain ${vp} VP.`
			);
		}
	}
];
