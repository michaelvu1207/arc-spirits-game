import { BASE_RUNES, migrateNormalizedAwaken } from './baseRunes';
import type { GameLocationRewardRow } from '../types';
import { RETIRED_DESTINATIONS, type PublicGameState, type NormalizedAwaken, type NavigationDestination, type SeatColor } from './types';
import { normalizeRegionContent, regionText } from './regions';

export const POWER_ICON = 'navigation-power';
export const REPLACE_POWER_ICON = 'replace-navigation-power';
/**
 * Retired Train icon (icon pool `rare_search_artifact`). Train was a Forest action from
 * 2026-12-01 to 2026-12-05; it merged back into Rest. Old data that still names this icon
 * resolves to Rest (see `locationInteractions.ts` and `powerIconUrl`).
 */
export const TRAIN_ICON = 'bdded3f5-e405-4b68-b63a-9f5c2139beea';
export const ANY_RUNE_ICON = '36aab6c9-b98c-4e84-b097-e743f45dde82';
/** Rest (Forest Region): restores Barrier by status, then fires `onRest` (Fighter, Hero
 *  Mintyheart, Wolf Rider). App-defined token with no icon_pool row; its picture is the bundled
 *  /icons/rest.svg. */
export const REST_ICON = 'rest';
/** Monster Fight (Great Plains, 2026-12-05): fight one monster card from your hand. App-defined token
 *  with no icon_pool row; its picture is the bundled /icons/fight-monster.svg (the Arcane Abyss fight
 *  icon). The row is a trade (2 basic runes) and is resolved by `startCombat` with the card to fight. */
export const MONSTER_FIGHT_ICON = 'monster-fight';
export const SUMMON_ICON = '76e58219-e805-4b94-acf4-6d62dfe4c515';
export const CULTIVATE_ICON = '60e40dd5-c3cc-4f26-9aa3-2043b4106ade';
export const ABYSS_SUMMON_ICON = '12ff8ffe-20cb-4a86-a493-5e4ff8b9dc3e';
const CURSED_SPIRIT = 'faa39f61-98ec-4f63-a873-766dc4e111f3';

/** The actions of each region, independent of legacy DB rows. Since 2026-12-05 no action gives or
 *  replaces a Power (Michael: "completely get rid of power cards"), and the Mountain Region is off
 *  the map: Train and Rest merged into one Rest at the Forest (shown as the Great Plains). The same
 *  day the Great Plains got a second action (Michael: "can you add a monster fight location to the
 *  rest region if you use trade one rune", then "monster fight should be two runes actually"): pay 2
 *  basic runes to fight one monster card from your hand; it uses a battle action. */
const REGION_ACTIONS: Record<string, GameLocationRewardRow[]> = {
	'Forest Region': [
		{ type: 'gain', gain_icon_ids: [REST_ICON] },
		{ type: 'trade', cost_icon_ids: [ANY_RUNE_ICON, ANY_RUNE_ICON], gain_icon_ids: [MONSTER_FIGHT_ICON] }
	],
	'Water Region': [
		{ type: 'gain', gain_icon_ids: [SUMMON_ICON] },
		{
			type: 'trade',
			cost_icon_ids: [ANY_RUNE_ICON],
			gain_icon_ids: [
				{
					kind: 'or',
					icon_ids: [
						'de816c21-aa17-4e41-9217-20511c11e9c9',
						'66525fe8-e375-4473-b1c3-88d3c9fd2b1c',
						'40934631-35fc-4936-943a-c607a9c607be'
					]
				}
			]
		}
	],
	'Fire Region': [
		{ type: 'gain', gain_icon_ids: [CULTIVATE_ICON] },
		{
			type: 'trade',
			cost_icon_ids: [ANY_RUNE_ICON],
			gain_icon_ids: [
				{
					kind: 'or',
					icon_ids: [CURSED_SPIRIT, 'c9b3225f-c8a9-4aa8-8e43-56c39cf68974', '88facdb6-3374-4891-af8a-fca2e81b79ef']
				}
			]
		}
	]
};

/** A location that left the map (the Mountain Region LOCATION; not the Mountain origin). */
export function isRetiredDestination(name: string | null | undefined): boolean {
	return !!name && Object.hasOwn(RETIRED_DESTINATIONS, regionText(name));
}

export function regionRewardRows(
	name: string,
	rows: GameLocationRewardRow[] = []
): GameLocationRewardRow[] {
	return normalizeRegionContent(REGION_ACTIONS[regionText(name)] ?? rows);
}

export function regionCatalog<
	T extends { locations?: { name: string; rewardRows: GameLocationRewardRow[] }[]; spirits?: { awaken?: NormalizedAwaken }[]; mats?: {id:string;name:string}[] }
>(catalog: T): T {
	const normalized = normalizeRegionContent(catalog);
	if (normalized.locations)
		normalized.locations = normalized.locations.filter((loc) => !isRetiredDestination(loc.name));
	for (const mat of normalized.mats ?? []) mat.name = BASE_RUNES[mat.id]?.name ?? mat.name;
	for (const spirit of normalized.spirits ?? []) spirit.awaken = migrateNormalizedAwaken(spirit.awaken);
	for (const loc of normalized.locations ?? [])
		loc.rewardRows = regionRewardRows(loc.name, loc.rewardRows);
	return normalized;
}

// Active Figma components on the Icons page (24 Dec 2026). Use a versioned
// URL so an installed service worker/browser won't show the old hot spring.
export const ACTION_ART = {
	rest: '/icons/rest.svg?v=2',
	cultivate: '/icons/cultivate.svg?v=2',
	spiritSummon: '/icons/spirit-world-summon.svg?v=2',
	abyssSummon: '/icons/arcane-abyss-summon.svg?v=2',
	draw: '/icons/draw-monster-card.svg?v=2',
	fight: '/icons/fight-monster.svg?v=2'
} as const;

/** Use the same action art in the dial, confirmation, location menu and rewards. */
export function powerIconUrl(id: string): string | null {
	switch (id) {
		case TRAIN_ICON:
		case REST_ICON: return ACTION_ART.rest;
		case MONSTER_FIGHT_ICON: return ACTION_ART.fight;
		case SUMMON_ICON: return ACTION_ART.spiritSummon;
		case ABYSS_SUMMON_ICON: return ACTION_ART.abyssSummon;
		case CULTIVATE_ICON: return ACTION_ART.cultivate;
		case POWER_ICON: return '/icons/navigation-power.svg';
		case REPLACE_POWER_ICON: return '/icons/replace-navigation-power.svg';
		default: return null;
	}
}

export const REGION_ACTIONS_VERSION = 7;
/**
 * Old row index -> new row index, per Region, for each step of the action list. Version 3 had
 * Rest at Forest row 0 and the replace trade at Mountain row 0; version 4 renames that Forest
 * action Train (same row) and puts the new Rest before the replace trade at the Mountain.
 * Version 5 drops the two Power trades (Forest row 1, Mountain row 1).
 * Version 6 merges Train (Forest row 0) and Rest (Mountain row 0) into one Rest at Forest row 0
 * and takes the Mountain Region off the map: a player standing there moves to the Forest
 * (`moveTo`), and a used Mountain Rest counts as the used Forest Rest.
 * Version 7 adds the Monster Fight trade at Forest row 1, after Rest: every old row keeps its index.
 */
const UPGRADE_STEPS: {
	to: number;
	indexes: Record<string, Record<number, number>>;
	/** Destinations that leave the map at this step, and where their players stand instead. */
	moveTo?: Record<string, NavigationDestination>;
}[] = [
	{
		to: 3,
		indexes: {
			'Forest Region': { 1: 1, 2: 0 },
			'Water Region': { 0: 0, 1: 1 },
			'Mountain Region': { 1: 0 },
			'Fire Region': { 0: 1, 1: 0 }
		}
	},
	{
		to: 4,
		indexes: {
			'Forest Region': { 0: 0, 1: 1 },
			'Water Region': { 0: 0, 1: 1 },
			'Mountain Region': { 0: 1 },
			'Fire Region': { 0: 0, 1: 1 }
		}
	},
	{
		to: 5,
		indexes: {
			'Forest Region': { 0: 0 },
			'Water Region': { 0: 0, 1: 1 },
			'Mountain Region': { 0: 0 },
			'Fire Region': { 0: 0, 1: 1 }
		}
	},
	{
		to: 6,
		indexes: {
			'Forest Region': { 0: 0 },
			'Water Region': { 0: 0, 1: 1 },
			'Mountain Region': { 0: 0 },
			'Fire Region': { 0: 0, 1: 1 }
		},
		moveTo: { 'Mountain Region': 'Forest Region' }
	},
	{
		to: 7,
		indexes: {
			'Forest Region': { 0: 0 },
			'Water Region': { 0: 0, 1: 1 },
			'Fire Region': { 0: 0, 1: 1 }
		}
	}
];

/** Move every stored destination of a retired location to its replacement (step `moveTo`). */
function moveRetiredDestinations(state: PublicGameState, moveTo: Record<string, NavigationDestination>): void {
	const moved = (value: string | null | undefined) => {
		if (!value) return value;
		const name = regionText(value);
		return Object.hasOwn(moveTo, name) ? moveTo[name] : value;
	};
	for (const player of Object.values(state.players ?? {})) {
		if (!player) continue;
		player.navigationDestination = moved(player.navigationDestination) ?? null;
		player.pendingDestination = (moved(player.pendingDestination) ?? null) as NavigationDestination | null;
		if (player.previousDestination !== undefined)
			player.previousDestination = moved(player.previousDestination) ?? null;
	}
	const occupancy = state.locationOccupancy as Record<string, SeatColor[] | undefined> | undefined;
	if (occupancy) {
		for (const [from, to] of Object.entries(moveTo)) {
			const seats = occupancy[from];
			if (!seats) continue;
			delete occupancy[from];
			const there = occupancy[to] ?? [];
			occupancy[to] = [...there, ...seats.filter((seat) => !there.includes(seat))];
		}
	}
}

/** Keep actions already used in saved rounds attached to the surviving action. */
export function upgradeRegionActionUses(state: PublicGameState): void {
	if (state.regionActionsVersion === REGION_ACTIONS_VERSION) return;
	const from = state.regionActionsVersion ?? 0;
	for (const step of UPGRADE_STEPS) {
		if (from >= step.to) continue;
		for (const player of Object.values(state.players ?? {})) {
			if (!player) continue;
			const map = step.indexes[regionText(player.navigationDestination ?? '')];
			if (!map) continue;
			player.actionsUsedThisRound = (player.actionsUsedThisRound ?? []).flatMap((key) => {
				const match = /^row:(\d+)$/.exec(key);
				if (!match) return [key];
				const index = map[Number(match[1])];
				return index === undefined ? [] : [`row:${index}`];
			});
		}
		if (step.moveTo) moveRetiredDestinations(state, step.moveTo);
	}
	state.regionActionsVersion = REGION_ACTIONS_VERSION;
}
