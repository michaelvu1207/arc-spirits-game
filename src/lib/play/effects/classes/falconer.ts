import { originRuneForName } from '../../locationInteractions';
import { locationLabel } from '../../locations';
import type { ClassAbility } from './types';

// Falconer (Eagle Keeper) — "When you navigate to a region, gain 1 rune of that region."
// (Michael, 2026-11-30: "For eagle keeper, have it such that when they navigate to any region,
// gain a rune of that location's type. (excluding the arcane abyss), it should cost 3 runes.")
//  - A region is the Forest, Water or Fire Region (the Mountain Region left the map on
//    2026-12-05); the Arcane Abyss gives nothing.
//  - The rune is given at Navigation Reveal, for the destination the owner revealed.
// Until 2026-11-30 the class doubled the rewards of one monster kill and was then discarded; that
// is gone.
export const FALCONER_REGIONS = ['Forest Region', 'Water Region', 'Fire Region'];

export const ability: ClassAbility[] = [
	{
		on: 'onNavigate',
		run(ctx) {
			const region = String(ctx.player.navigationDestination ?? '');
			if (!FALCONER_REGIONS.includes(region)) return;
			const rune = originRuneForName(region);
			if (!rune) return;
			ctx.player.mats.push({
				slotIndex: ctx.player.mats.length + 1,
				hasRune: true,
				id: rune.runeId,
				name: rune.name,
				type: rune.type,
				originId: rune.originId ?? undefined,
				classId: rune.classId ?? undefined,
				special: rune.special
			});
			ctx.log.push(`Eagle Keeper: navigated to the ${locationLabel(region)} — gained 1 ${rune.name}.`);
		}
	}
];
