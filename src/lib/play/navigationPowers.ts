import { isWildRune, WILDCARD_MAT_IDS } from './awakenConditions';
import { REMOVED_ANY_RELIC_ID } from './baseRunes';

/** Consumable powers committed alongside a navigation destination. */
export const NAVIGATION_POWERS = [
	{
		id: 'thorn-ward',
		name: 'Thorn Ward',
		text: 'If another player is at your location at the Navigation reveal, you may deal 1 damage to each other player there. Gain 1 VP for each player damaged.'
	},
	{
		id: 'ember-charge',
		name: 'Ember Charge',
		text: 'If another player enters your location this round, you may restore 4 Barrier.'
	},
	{
		id: 'stone-shelter',
		name: 'Stone Shelter',
		text: 'If another player is at your location at the Navigation reveal, you may steal 1 Rune from each other player there. They choose the Rune.'
	},
	{
		id: 'tidal-tempo',
		name: 'Tidal Tempo',
		text: 'If another player is at your location at the Navigation reveal, you may use each Location action one more time this round.'
	},
	{
		id: 'shared-current',
		name: 'Shared Current',
		text: 'If another player enters your location this round, you may trade Spirits or Runes with another player there.'
	},
	{
		id: 'watchful-eye',
		name: 'Watchful Eye',
		text: 'If another player enters your location this round, you may pay 1 Rune to gain 2 Runes of the same type.'
	},
	{
		id: 'augment-relay',
		name: 'Augment Relay',
		text: 'If another player enters your location this round, you may steal 1 Spirit Augment from an opponent there.'
	},
	{
		id: 'guardians-accord',
		name: 'Guardian’s Accord',
		text: 'If another player enters your location this round, you may deal double damage this turn.'
	},
	{
		id: 'abyssal-reckoning',
		name: 'Abyssal Reckoning',
		text: 'If an Evil player enters your location this round, you may immediately deal damage to all Evil players equal to the number of Arcane Spirits you control.'
	},
	{
		id: 'cinder-awakening',
		name: 'Cinder Awakening',
		text: 'If an Evil player enters the Fire region with you this round, you may awaken 1 of your Spirits.'
	},
	{
		id: 'abyssal-execution',
		name: 'Abyssal Execution',
		text: 'If an Evil player enters the Arcane Abyss with you this round, you may defeat the monster without battling it.'
	},
	{
		id: 'forest-bounty',
		name: 'Forest Bounty',
		text: 'If an Evil player enters the Forest region with you this round, you may gain 3 Spirit Augments of your choice.'
	},
	{
		id: 'mountain-bastion',
		name: 'Mountain Bastion',
		text: 'If an Evil player enters the Mountain region with you this round, you may gain 3 Max Barrier or restore 6 Barrier.'
	},
	{
		id: 'tidal-arsenal',
		name: 'Tidal Arsenal',
		text: 'If an Evil player enters the Water region with you this round, you may gain 3 random Powers.'
	},
	{
		id: 'battle-fury',
		name: 'Battle Fury',
		text: 'In Combat this round, you may roll 2 extra Arcane Attack Dice.'
	},
	{
		id: 'battle-guard',
		name: 'Battle Guard',
		text: 'In Combat this round, you may take 4 less damage.'
	},
	{
		id: 'battle-reward',
		name: 'Battle Reward',
		text: 'If you engage in battle with another player this turn, you may gain 2 VP.'
	},
	{
		id: 'unbroken-assault',
		name: 'Unbroken Assault',
		text: 'If you fail to Corrupt or defeat an opponent this turn, you may gain 4 Max Barrier and restore 4 Barrier.'
	},
	{
		id: 'duelists-prize',
		name: 'Duelist’s Prize',
		text: 'If you fail to Corrupt or defeat an opponent this turn, you may gain 2 VP.'
	},
	{
		id: 'fires-rhythm',
		name: 'Fire’s Rhythm',
		text: 'If you travel to the Fire region this turn, you may Train twice.'
	},
	{
		id: 'forests-rhythm',
		name: 'Forest’s Rhythm',
		text: 'If you travel to the Forest region this turn, you may Cultivate twice.'
	},
	{
		id: 'mountains-wealth',
		name: 'Mountain’s Wealth',
		text: 'If you go to the Mountain Region, you may gain 2 Runes of your choice at the Navigation reveal.'
	}
] as const;

/**
 * The 2026-11-13 Power set, the Powers in play. Half are GENERAL (useful on almost any
 * board, with a trigger the player meets alone or with ordinary company) and half are NICHE
 * (a specific board or situation, but a bigger effect). No Power needs another player to be Evil.
 * A Power whose text changed has a NEW id: the old ids keep their old text and effect, so games
 * recorded before the rework still replay to the recorded state.
 * Source of the needs: experiments/power-rework/DESIGN.md.
 */
export const NAVIGATION_POWERS_V2 = [
	// ── General ────────────────────────────────────────────────────────────────────────
	{ id: 'battle-guard', group: 'general' },
	{ id: 'battle-fury', group: 'general' },
	{
		id: 'unbroken-assault-2',
		group: 'general',
		name: 'Unbroken Assault',
		text: 'If you are in Combat this round and your side does not defeat the opponent’s side, after that fight you may gain 4 Max Barrier and restore 4 Barrier.'
	},
	{
		id: 'duelists-prize-2',
		group: 'general',
		name: 'Duelist’s Prize',
		text: 'If you are in Combat this round and your side does not defeat the opponent’s side, gain 2 VP after that fight.'
	},
	{
		id: 'ember-charge-2',
		group: 'general',
		name: 'Ember Charge',
		text: 'At the Navigation reveal, restore 5 Barrier.'
	},
	{ id: 'mountains-wealth', group: 'general' },
	{
		id: 'watchful-eye-2',
		group: 'general',
		name: 'Watchful Eye',
		text: 'At the Navigation reveal, you may gain 1 Rune of your choice. Then you may change 1 of your Runes into a Rune of your choice.'
	},
	{ id: 'thorn-ward', group: 'general' },
	{ id: 'tidal-tempo', group: 'general' },
	{ id: 'stone-shelter', group: 'general' },
	{
		id: 'underdogs-oath',
		group: 'general',
		name: 'Underdog’s Oath',
		text: 'At the Navigation reveal, gain 1 VP for each player who has more VP than you.'
	},
	// ── Niche ──────────────────────────────────────────────────────────────────────────
	{
		id: 'cinder-awakening-2',
		group: 'niche',
		name: 'Cinder Awakening',
		text: 'If you go to the Fire Region, at the Navigation reveal you may awaken 1 of your face-down spirits that awakens by paying Runes, without paying.'
	},
	{
		id: 'forest-bounty-2',
		group: 'niche',
		name: 'Forest Bounty',
		text: 'If you go to the Forest Region, gain 2 Spirit Augments of your choice at the Navigation reveal.'
	},
	{
		id: 'mountain-bastion-2',
		group: 'niche',
		name: 'Mountain Bastion',
		text: 'If you go to the Mountain Region, at the Navigation reveal gain 3 Max Barrier and restore all your Barrier.'
	},
	{
		id: 'tidal-calling',
		group: 'niche',
		name: 'Tidal Calling',
		text: 'When you make a Spirit World Summon in the Water Region this Location phase, draw 8 instead of 4. You still summon up to 2.'
	},
	{
		id: 'abyssal-execution-2',
		group: 'niche',
		name: 'Abyssal Execution',
		text: 'If you go to the Arcane Abyss, at the Navigation reveal you may defeat a monster card in your hand that is at half its Barrier or less, without a fight. This uses a battle action.'
	},
	{
		id: 'sudden-strike',
		group: 'niche',
		name: 'Sudden Strike',
		text: 'In Combat this round, your side has at least 1 initiative.'
	},
	{
		id: 'tempered-dice',
		group: 'niche',
		name: 'Tempered Dice',
		text: 'At the Navigation reveal, upgrade your weakest attack dice 5 times. An upgrade turns Basic into Enchanted, or Enchanted into Exalted.'
	},
	{
		id: 'soul-ward',
		group: 'niche',
		name: 'Soul Ward',
		text: 'The first time you are corrupted this round, sacrifice no spirits for it.'
	},
	{
		id: 'abyssal-reckoning-2',
		group: 'niche',
		name: 'Abyssal Reckoning',
		text: 'At the Navigation reveal, gain VP for your status: Tainted 1, Corrupt 2, Fallen 4.'
	},
	{
		id: 'twin-rhythm',
		group: 'niche',
		name: 'Twin Rhythm',
		text: 'At the Navigation reveal, you may Train once and Cultivate once, wherever you are.'
	}
] as const;

/**
 * Powers that left the game (Michael, 2026-11-30: "remove dark bargain"). They are not in the
 * pool, so nobody can gain one. The id stays known so that a copy a player already holds in a
 * running game still has its name, its text and its effect.
 */
export const RETIRED_NAVIGATION_POWERS = [
	{
		id: 'dark-bargain',
		group: 'niche',
		name: 'Dark Bargain',
		text: 'The first time you are Corrupted this round, gain 3 VP.'
	}
] as const;

type V2Entry = (typeof NAVIGATION_POWERS_V2)[number];
type V2OnlyId = Extract<V2Entry, { name: string }>['id'];
export type NavigationPowerId =
	| (typeof NAVIGATION_POWERS)[number]['id']
	| V2OnlyId
	| (typeof RETIRED_NAVIGATION_POWERS)[number]['id'];
export type NavigationPowerGroup = 'general' | 'niche';
export interface NavigationPowerDef {
	id: NavigationPowerId;
	name: string;
	text: string;
	group?: NavigationPowerGroup;
}

const V2_DEFS: NavigationPowerDef[] = NAVIGATION_POWERS_V2.map((entry) => {
	if ('name' in entry) return { ...entry };
	const kept = NAVIGATION_POWERS.find((power) => power.id === entry.id)!;
	return { id: kept.id, name: kept.name, text: kept.text, group: entry.group };
});
const ALL_DEFS: NavigationPowerDef[] = [
	...NAVIGATION_POWERS,
	...V2_DEFS.filter((def) => !NAVIGATION_POWERS.some((power) => power.id === def.id)),
	...RETIRED_NAVIGATION_POWERS.map((entry) => ({ ...entry }))
];

/** The Powers in play: the 2026-11-13 set, in the wording of the rules. */
export function navigationPowerPool(
	catalog?: unknown
): readonly NavigationPowerDef[] {
	return V2_DEFS.map((p) => ruleWording(p));
}

/** Sudden Strike in the wording of the rules: it makes a side with 0 initiative have 1 (never "strike first"). */
const SUDDEN_STRIKE_DIE_TEXT = 'In Combat this round, your side has at least 1 initiative.';
const initiativeDieWording = (power: NavigationPowerDef): NavigationPowerDef =>
	power.id === 'sudden-strike' ? { ...power, text: SUDDEN_STRIKE_DIE_TEXT } : power;
/** Abyssal Execution uses a battle action (Michael, 2026-11-27: "worded as using a battle action"). */
const battleActionWording = (power: NavigationPowerDef): NavigationPowerDef =>
	power.id === 'abyssal-execution-2' ? { ...power, text: power.text.replace('This is your battle for the round.', 'This uses a battle action.') } : power;
/** A Power in the wording of the rules. */
const ruleWording = (power: NavigationPowerDef): NavigationPowerDef =>
	battleActionWording(initiativeDieWording(power));

export function isNavigationPowerId(value: unknown): value is NavigationPowerId {
	return typeof value === 'string' && ALL_DEFS.some((power) => power.id === value);
}

export function navigationPowerById(
	id: string | null | undefined,
	catalog?: unknown
): NavigationPowerDef | null {
	const power = ALL_DEFS.find((power) => power.id === id) ?? null;
	return power ? ruleWording(power) : power;
}

/** Real, held Origin currency, including older saves without the explicit kind. */
export function isNavigationPowerRune(rune: {
	hasRune: boolean;
	id?: string;
	type?: string;
	originId?: string;
	classId?: string;
}): boolean {
	if (!rune.hasRune || rune.classId || rune.type === 'relic' || rune.type === 'augment')
		return false;
	if (isWildRune(rune)) return true;
	// The cost marker itself, and the marker of the removed "Any Relic" cost, are never held runes.
	if (rune.id === REMOVED_ANY_RELIC_ID || rune.id === WILDCARD_MAT_IDS.anyRune) return false;
	return rune.type === 'rune' || (!rune.type && !!rune.originId);
}
