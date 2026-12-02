import type { ClassAbility } from './types';

// Summoner (Florality, the Forest Queen) — "In the Awakening Phase, gain 5 VP." (Michael, 2026-11-30: "change
// hollowbloom to instead grant 5 VP per turn.") Every round while the Summoner is awake, at the
// same beat as every other "In the Awakening Phase" text (the `awakeningPhase` event, before
// spirits flip: a Summoner that awakens this round pays from the next round on).
// Until 2026-11-30: "When you Cultivate with at least 7 Forest spirits, gain 2 points."

export const SUMMONER_ROUND_VP = 5;

export const ability: ClassAbility[] = [
	{
		on: 'awakeningPhase',
		run(ctx) {
			ctx.player.victoryPoints += SUMMONER_ROUND_VP;
			ctx.log.push(`Florality, the Forest Queen: Awakening Phase — gain ${SUMMONER_ROUND_VP} VP.`);
		}
	}
];
