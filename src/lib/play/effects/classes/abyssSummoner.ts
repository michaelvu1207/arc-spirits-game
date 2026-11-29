import type { ClassAbility } from './types';

// Summoner — "When you Cultivate with at least 7 Forest spirits, gain 2 points." (Michael,
// 2026-11-18; 7 spirits since 2026-11-28, it was 5) and nothing else: no Arcane Abyss draw on a Spirit World summon, no points for a
// discarded Arcane Abyss spirit. Forest spirits = every spirit you hold with the Forest Region
// origin, awakened or not (origins always count).

export const SUMMONER_FOREST_NEED = 7;
export const SUMMONER_CULTIVATE_VP = 2;

export const ability: ClassAbility[] = [
	{
		on: 'onCultivate',
		run(ctx) {
			const forest = ctx.player.spirits.filter((s) => (s.origins?.['Forest Region'] ?? 0) > 0).length;
			if (forest < SUMMONER_FOREST_NEED) {
				ctx.log.push(`Summoner: ${forest} Forest spirits (needs ${SUMMONER_FOREST_NEED}) — no points.`);
				return;
			}
			ctx.player.victoryPoints += SUMMONER_CULTIVATE_VP;
			ctx.log.push(`Summoner: Cultivated with ${forest} Forest spirits — gain ${SUMMONER_CULTIVATE_VP} VP.`);
		}
	}
];
