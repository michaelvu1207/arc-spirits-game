import type { ClassAbility } from './types';

// Summoner (Forest Queen) — "When you [Cultivate] with 6 awakened Forest spirits, gain 4 VP."
// (4 again since 22 December 2026, Michael: "forest queen should give 4 vp instead of 3". It was 3
// from 15 December 2026: "forest queen should give 3 points/turn instead of 4".)
// (Michael, 2 December 2026: "i thought florality 's ability was gain 4 VP when you cultivate with 6
// awakened forest spirits", then "change the ability for florality to this".)
// Awakened Forest spirits = your face-up spirits with the Forest Region origin; Florality herself is
// one of them (she is awake when this fires). It pays on every Cultivate, also a second one in a
// round (Twin Rhythm, Tidal Tempo, Star Traveler).
// Until 2 December 2026: "In the Awakening Phase, gain 5 VP." (2026-11-30). Before that: "When you
// Cultivate with at least 7 Forest spirits, gain 2 points."

export const SUMMONER_FOREST_NEED = 6;
export const SUMMONER_CULTIVATE_VP = 4;

export const ability: ClassAbility[] = [
	{
		on: 'onCultivate',
		run(ctx) {
			const forest = ctx.player.spirits.filter(
				(s) => !s.isFaceDown && (s.origins?.['Forest Region'] ?? 0) > 0
			).length;
			if (forest < SUMMONER_FOREST_NEED) {
				ctx.log.push(
					`Forest Queen: ${forest} awakened Forest spirits (needs ${SUMMONER_FOREST_NEED}) — no VP.`
				);
				return;
			}
			ctx.player.victoryPoints += SUMMONER_CULTIVATE_VP;
			ctx.log.push(
				`Forest Queen: Cultivated with ${forest} awakened Forest spirits — gain ${SUMMONER_CULTIVATE_VP} VP.`
			);
		}
	}
];
