import { BASE_RUNES, migrateNormalizedAwaken } from './baseRunes';
import type { GameLocationRewardRow } from '../types';
import type { PublicGameState, NormalizedAwaken } from './types';
import { normalizeRegionContent, regionText } from './regions';

export const POWER_ICON = 'navigation-power';
export const REPLACE_POWER_ICON = 'replace-navigation-power';
/**
 * Train (Forest Region): the action that used to be called Rest, renamed (Michael, 2026-12-01:
 * "throughout the game, change rest to train"). It keeps the old Rest icon row (icon pool
 * `rare_search_artifact`) and every "When you Train" trigger, but restores no Barrier. Its picture
 * is the bundled /icons/train.svg (the storage row still holds the old picture).
 */
export const TRAIN_ICON = 'bdded3f5-e405-4b68-b63a-9f5c2139beea';
export const ANY_RUNE_ICON = '36aab6c9-b98c-4e84-b097-e743f45dde82';
/** Rest (Mountain Region): restores Barrier by status, then fires `onRest` (Wolf Rider).
 *  App-defined token with no icon_pool row; its picture is the bundled /icons/rest.svg. */
export const REST_ICON = 'rest';
const SUMMON = '76e58219-e805-4b94-acf4-6d62dfe4c515';
const CULTIVATE = '60e40dd5-c3cc-4f26-9aa3-2043b4106ade';
const CURSED_SPIRIT = 'faa39f61-98ec-4f63-a873-766dc4e111f3';

/** The actions of each region, independent of legacy DB rows. Since 2026-12-05 no action gives or
 *  replaces a Power (Michael: "completely get rid of power cards"): the Forest and the Mountain
 *  Region have one action each. */
const REGION_ACTIONS: Record<string, GameLocationRewardRow[]> = {
	'Forest Region': [
		{ type: 'gain', gain_icon_ids: [TRAIN_ICON] }
	],
	'Water Region': [
		{ type: 'gain', gain_icon_ids: [SUMMON] },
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
	'Mountain Region': [
		{ type: 'gain', gain_icon_ids: [REST_ICON] }
	],
	'Fire Region': [
		{ type: 'gain', gain_icon_ids: [CULTIVATE] },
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
	for (const mat of normalized.mats ?? []) mat.name = BASE_RUNES[mat.id]?.name ?? mat.name;
	for (const spirit of normalized.spirits ?? []) spirit.awaken = migrateNormalizedAwaken(spirit.awaken);
	for (const loc of normalized.locations ?? [])
		loc.rewardRows = regionRewardRows(loc.name, loc.rewardRows);
	return normalized;
}

/** Bundled glyphs for app-defined reward tokens, which have no database icon row. */
export function powerIconUrl(id: string): string | null {
	if (id === POWER_ICON) return '/icons/navigation-power.svg';
	if (id === REPLACE_POWER_ICON) return '/icons/replace-navigation-power.svg';
	if (id === TRAIN_ICON) return '/icons/train.svg';
	if (id === REST_ICON) return '/icons/rest.svg';
	return null;
}

export const REGION_ACTIONS_VERSION = 5;
/**
 * Old row index -> new row index, per Region, for each step of the action list. Version 3 had
 * Rest at Forest row 0 and the replace trade at Mountain row 0; version 4 renames that Forest
 * action Train (same row) and puts the new Rest before the replace trade at the Mountain.
 * Version 5 drops the two Power trades (Forest row 1, Mountain row 1).
 */
const UPGRADE_STEPS: { to: number; indexes: Record<string, Record<number, number>> }[] = [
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
	}
];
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
	}
	state.regionActionsVersion = REGION_ACTIONS_VERSION;
}
