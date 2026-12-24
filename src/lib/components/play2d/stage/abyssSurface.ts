/**
 * The Arcane Abyss's own location actions (a free Arcane Abyss Summon), as the ghost buttons
 * AbyssStage shows beside the monster cards. Pure functions of what this seat sees.
 *
 * A plain free gain resolves in one tap; a row that needs a payment or a choice opens the
 * regular interaction menu instead (`abyssRowNeedsMenu`).
 */
import type { PlayerProjection, SeatColor, SpectatorProjection } from '$lib/play/types';
import {
	DIFFICULTY_2_ENRAGED_KILLS,
	difficulty2Enraged,
	difficulty3DamageReduction,
	monsterFightContext
} from '$lib/play/rules';
import type { SeatAffordances } from '$lib/play/viewV2';
import {
	isAbyssSummonRow,
	locationCostRequiresSelection,
	locationRowAllowance,
	meaningFor,
	type LocationInteraction
} from '$lib/play/locationInteractions';
import type { getAssetState } from '$lib/stores/assetStore.svelte';
import { iconPoolUrl } from '../helpers';
import type { AbyssAction } from './AbyssStage.svelte';

/** The next fight, not the one that earned the last kill. Active status
 * reduction can change when someone ELSE turns Evil, even between draws. */
export function monsterDeckProgress(
	room: Pick<SpectatorProjection, 'activeSeats' | 'players'>,
	seat: SeatColor | null
) {
	const player = seat ? room.players[seat] : null;
	const fight = monsterFightContext(room, seat);
	const reward = (difficulty: 1 | 2) => {
		const card = { difficulty, enragedAfterKills: DIFFICULTY_2_ENRAGED_KILLS };
		return {
			kills: player?.[`difficulty${difficulty}Kills`] ?? 0,
			debuff: difficulty2Enraged(card, fight) ? 'Only 1 Arcane Abyss Summon. No VP.' : null
		};
	};
	const reduction = difficulty3DamageReduction(
		player?.statusLevel,
		{ difficulty: 3, statusDamageReduction: true },
		fight
	);
	return {
		1: reward(1),
		2: reward(2),
		3: {
			kills: player?.difficulty3Kills ?? 0,
			debuff: reduction
				? `${player?.statusLevel === 3 ? 'Fallen' : 'Corrupt'}: You deal ${reduction} less damage.`
				: null
		}
	};
}

/** The row asks the player something (which rune to gain, what to pay with). */
export function abyssRowNeedsMenu(
	row: LocationInteraction,
	player: PlayerProjection | null
): boolean {
	return (
		row.gains.some((g) => g.type === 'chooseRune') ||
		locationCostRequiresSelection(row.cost, player?.mats ?? [])
	);
}

/** The buttons for the rows still usable this round. */
export function abyssActionButtons(input: {
	rows: LocationInteraction[];
	player: PlayerProjection | null;
	affordances: SeatAffordances | null;
	assets: ReturnType<typeof getAssetState>;
	/** Battle actions left, and whether the Arcane Abyss Summon uses one. */
	battle: { left: number; summonUsesOne: boolean };
}): AbyssAction[] {
	const { rows, player, assets, battle } = input;
	const used = player?.actionsUsedThisRound ?? [];
	// Star Traveler gives no second use at the Arcane Abyss; an effect that works everywhere does.
	const allowance = locationRowAllowance(player, 'Arcane Abyss');
	const affordances = new Map(
		(input.affordances?.locationInteractions ?? []).map((a) => [a.rowIndex, a])
	);
	return rows.flatMap((row) => {
		const left =
			row.kind === 'trade'
				? Infinity
				: allowance - used.filter((a) => a === `row:${row.rowIndex}`).length;
		if (left <= 0) return [];
		const token = row.gainTokens.find((t): t is string => typeof t === 'string');
		const label =
			row.gainTokens
				.map((t) => (typeof t === 'string' ? meaningFor(t)?.label : 'Choose one'))
				.filter(Boolean)
				.join(' + ') || 'Location action';
		const usesBattleAction = battle.summonUsesOne && isAbyssSummonRow(row);
		return [
			{
				key: String(row.rowIndex),
				label: Number.isFinite(left) && left > 1 ? `${label} ×${left}` : label,
				icon: token ? iconPoolUrl(assets.iconPool, token) : null,
				// The Arcane Abyss Summon action uses a battle action: without affordances yet,
				// the battle actions left decide.
				disabled:
					affordances.get(row.rowIndex)?.affordable === false ||
					(usesBattleAction && battle.left <= 0),
				...(usesBattleAction
					? { note: battle.left > 0 ? 'uses your battle action' : 'no battle action left' }
					: {}),
				testid: `interaction-${row.rowIndex}`
			}
		];
	});
}
