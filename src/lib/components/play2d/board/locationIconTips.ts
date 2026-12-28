/**
 * What each icon on a Spirit World location means, in plain words, for the hover box
 * (LocationIconTip.svelte). Names and effects come from the engine wherever it has them
 * (locationInteractions.ts `meaningFor`, baseRunes.ts, rules.ts, navigationPowers.ts), so the
 * box says what the game does. The sentences below are the only new wording; keep them here.
 */
import { BASE_RUNES } from '$lib/play/baseRunes';
import { meaningFor, originRuneOptions, type RewardIconMeaning } from '$lib/play/locationInteractions';
import { navigationPowerPool } from '$lib/play/navigationPowers';
import { MONSTER_HAND_LIMIT, restBarrier } from '$lib/play/rules';
import type { GameLocationRewardRow, IconPoolEntry, RewardIconToken } from '$lib/types';
import { MONSTER_FIGHT_ICON } from '$lib/play/regionRules';
import { PLAINS_DRAW_MARK } from '../helpers';

export interface IconTip {
	/** Location the icon sits on (shown as the eyebrow). */
	place: string;
	/** The icon's name ("Fire Rune", "Rest", "Navigation Power", …). */
	name: string;
	/** One or two sentences on what it is for. */
	about: string;
	/** The meaning of the whole row the icon belongs to. */
	row?: string;
}

/** The three icons of the Arcane Abyss hub: draw a monster card, then fight it or summon. */
export type HubIcon = 'draw' | 'fight' | 'summon';
const HUB_ICONS: readonly HubIcon[] = ['draw', 'fight', 'summon'];

/** Where a hovered element sits: encoded in a `data-tip` attribute by the board views. */
export type TipKey =
	| { place: string; kind: 'hub' }
	| { place: string; kind: 'hubIcon'; icon: HubIcon }
	| { place: string; kind: 'arrow'; row: number }
	| { place: string; kind: 'icon'; row: number; side: 'gain' | 'cost'; token: number; option: number };

export function tipAttr(key: TipKey): string {
	if (key.kind === 'hub') return `${key.place}|hub`;
	if (key.kind === 'hubIcon') return `${key.place}|hubIcon|${key.icon}`;
	if (key.kind === 'arrow') return `${key.place}|arrow|${key.row}`;
	return `${key.place}|icon|${key.row}|${key.side}|${key.token}|${key.option}`;
}

export function parseTipAttr(value: string | null | undefined): TipKey | null {
	if (!value) return null;
	const [place, kind, row, side, token, option] = value.split('|');
	if (kind === 'hub') return { place, kind };
	if (kind === 'hubIcon' && (HUB_ICONS as readonly string[]).includes(row)) return { place, kind, icon: row as HubIcon };
	if (kind === 'arrow') return { place, kind, row: Number(row) };
	if (kind === 'icon' && (side === 'gain' || side === 'cost'))
		return { place, kind, row: Number(row), side, token: Number(token), option: Number(option) };
	return null;
}

const idsOf = (token: RewardIconToken): string[] => (typeof token === 'string' ? [token] : token.icon_ids);

const runeNames = (): string[] => originRuneOptions().map((r) => r.name);
const allBasicRuneNames = (): string[] => Object.values(BASE_RUNES).map((r) => r.name.replace(/ Rune$/, ''));

function orList(names: string[]): string {
	if (names.length <= 1) return names[0] ?? '';
	return `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;
}
function andList(names: string[]): string {
	if (names.length <= 1) return names[0] ?? '';
	return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

const TIER_NAME: Record<string, string> = {
	basic: 'Basic',
	enchanted: 'Enchanted',
	exalted: 'Exalted',
	arcane: 'Arcane'
};

const REST_AMOUNTS = [0, 1, 2, 3].map((level) => restBarrier(level));
const REST_TEXT = REST_AMOUNTS.every((n) => n === REST_AMOUNTS[0])
	? `Restore ${REST_AMOUNTS[0]} Barrier`
	: `Restore Barrier by your status (Pure ${REST_AMOUNTS[0]}, Tainted ${REST_AMOUNTS[1]}, Corrupt ${REST_AMOUNTS[2]}, Fallen ${REST_AMOUNTS[3]})`;

/** The action tokens, in the wording of the Game Guide (InfoLegend.svelte, "Spirit World actions"). */
const ACTION_ABOUT: Record<string, string> = {
	spiritWorldSummon:
		'Draw 4 spirits from the Spirit World, then summon up to 2 onto your board. They arrive awakened: face-up, with their class traits active at once.',
	abyssSummon:
		'Draw 4 spirits from the Arcane Abyss, then summon up to 2. They arrive face-down; awaken them later to switch their traits on. It uses your battle action for the round.',
	cultivate:
		"For each origin with 3 or more of your spirits, gain 1 rune of that origin. Then your Cultivate class abilities trigger.",
	rest: `${REST_TEXT}, never above your Max Barrier. Then your Rest class abilities trigger.`,
	monsterFight: 'Fight a monster from your hand. Uses a battle action.'
};

/** A display name for one icon. */
function nameOf(m: RewardIconMeaning | null, id: string, iconPool: Map<string, IconPoolEntry>): string {
	if (!m) return iconPool.get(id)?.name ?? 'Unknown icon';
	switch (m.kind) {
		case 'navigationPower':
			return m.replace ? 'Replace a Power' : 'Navigation Power';
		case 'action':
			return m.label;
		case 'originRune':
			return BASE_RUNES[m.runeId]?.name ?? `${m.runeName} Rune`;
		case 'specialRune':
			return `${m.runeName} Augment`;
		case 'anyRune':
			return 'Any Basic Rune';
		case 'attackDice':
			return `${TIER_NAME[m.tier] ?? m.tier} Attack Die`;
		case 'victoryPoints':
			return m.amount === 1 ? 'Victory Point' : `${m.amount} Victory Points`;
		case 'restoreBarrier':
			return 'Restore Barrier';
		case 'gainMaxBarrier':
			return 'Barrier token';
		case 'anyAugment':
			return 'Spirit Augment';
	}
}

/** One or two sentences on what an icon is for; `side` = whether it is paid or gained here. */
function aboutOf(m: RewardIconMeaning | null, side: 'gain' | 'cost'): string {
	if (!m) return 'A reward of this location.';
	switch (m.kind) {
		case 'navigationPower':
			return m.replace
				? 'Reveal 3 Powers, then swap one of the Powers you hold for one of them. You need to hold a Power to do this.'
				: `A one-use card you may play when you lock in your destination, for a bonus that round. You get 1 of the ${navigationPowerPool().length} Powers at random.`;
		case 'action':
			return ACTION_ABOUT[m.action] ?? m.label;
		case 'originRune':
			return m.cultivateOnly
				? 'A basic rune: it pays awakening costs and trades. Sun and Moon runes come only from a Cultivate.'
				: 'A basic rune: it pays awakening costs and trades.';
		case 'specialRune':
			return `A Spirit Augment: place it on one of your spirits to give it the ${m.runeName} class trait while that spirit is awakened.`;
		case 'anyRune':
			return side === 'cost'
				? `Pay with any basic rune you hold (${orList(allBasicRuneNames())}).`
				: `Choose one basic rune: ${orList(runeNames())}.`;
		case 'attackDice':
			return `One more ${TIER_NAME[m.tier] ?? m.tier} die to roll in your battles.`;
		case 'victoryPoints':
			return 'Your score. The first player to reach the winning total wins the game.';
		case 'restoreBarrier':
			return 'Turn 1 Broken Barrier back to Barrier.';
		case 'gainMaxBarrier':
			return 'Gain 1 Barrier token (1 more health that absorbs combat damage).';
		case 'anyAugment':
			return 'A Spirit Augment whose class you choose when you place it on one of your spirits.';
	}
}

/** What gaining one token does, as a short verb phrase ("gain 1 Fire Rune"). */
function gainPhrase(token: RewardIconToken, iconPool: Map<string, IconPoolEntry>): string {
	const ids = idsOf(token);
	if (ids.length > 1) {
		const names = ids.map((id) => nameOf(meaningFor(id), id, iconPool));
		// "Fighter, Cultivator or Beast Augment" when every option shares its last word.
		const last = names[0].split(' ').pop() ?? '';
		if (names.every((n) => n.endsWith(` ${last}`)))
			return `gain 1 ${orList(names.map((n) => n.slice(0, -last.length - 1)))} ${last} (your choice)`;
		return `gain 1 of your choice: ${orList(names)}`;
	}
	const id = ids[0];
	const m = meaningFor(id);
	if (!m) return `gain ${nameOf(null, id, iconPool)}`;
	switch (m.kind) {
		case 'navigationPower':
			return m.replace ? 'replace one of your Powers' : 'gain 1 random Power';
		case 'action':
			return `take the ${m.label} action`;
		case 'anyRune':
			return 'gain 1 basic rune of your choice';
		case 'victoryPoints':
			return `gain ${m.amount} Victory Point${m.amount === 1 ? '' : 's'}`;
		case 'restoreBarrier':
			return 'restore 1 Barrier';
		case 'gainMaxBarrier':
			return 'gain 1 Barrier token';
		default:
			return `gain 1 ${nameOf(m, id, iconPool)}`;
	}
}

function costPhrase(tokens: RewardIconToken[], iconPool: Map<string, IconPoolEntry>): string {
	const counts = new Map<string, number>();
	for (const token of tokens) {
		const id = idsOf(token)[0];
		if (!id) continue;
		const m = meaningFor(id);
		// The wildcard reads as "any basic rune"; everything else by its name.
		const name = m?.kind === 'anyRune' ? 'basic rune' : nameOf(m, id, iconPool);
		counts.set(name, (counts.get(name) ?? 0) + 1);
	}
	return andList(
		[...counts].map(([name, n]) => {
			const wild = name === 'basic rune';
			if (wild) return n === 1 ? `any 1 ${name}` : `any ${n} ${name}s`;
			return `${n} ${name}${n === 1 || name.endsWith('s') ? '' : 's'}`;
		})
	);
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The meaning of a whole reward row. */
export function rowSummary(row: GameLocationRewardRow, iconPool: Map<string, IconPoolEntry>): string {
	if (row.type === 'text') return row.text;
	if (row.type === 'trade' && row.gain_icon_ids.includes(MONSTER_FIGHT_ICON))
		return 'Pay 2 basic runes once for one draw and one fight this round. Use them in either order.';
	const gains = andList(row.gain_icon_ids.map((t) => gainPhrase(t, iconPool)));
	if (row.type === 'gain') return `Free: ${gains}. Once each round.`;
	const fight = row.gain_icon_ids.some((t) => typeof t === 'string' && meaningFor(t)?.kind === 'action' && (meaningFor(t) as { action?: string }).action === 'monsterFight');
	return `Pay ${costPhrase(row.cost_icon_ids, iconPool)} to ${gains}. You can repeat this trade as often as you can pay${fight ? ' and have a battle action left' : ''}.`;
}

const HUB_TIP = (place: string): IconTip => ({
	place,
	name: 'The Arcane Abyss',
	about: `Draw monster cards and fight them. Once per visit, reveal the top card of deck I, II or III and keep it or put it back. You hold ${MONSTER_HAND_LIMIT} monster card${MONSTER_HAND_LIMIT === 1 ? '' : 's'} at a time.`,
	row: '1 battle action each round (some classes have more): a fight or the Arcane Abyss Summon. A kill gives you every reward on the card.'
});

/** The battle action: a fight or the Arcane Abyss Summon, not both. */
const BATTLE_ROW = 'Each round you have 1 battle action: fight or summon, not both.';
const HUB_ICON_TIP: Record<HubIcon, (place: string) => IconTip> = {
	draw: (place) => ({
		place,
		name: 'Draw a monster card',
		about: `Once per visit, reveal the top card of deck I, II or III and keep it or put it back. You hold ${MONSTER_HAND_LIMIT} monster card${MONSTER_HAND_LIMIT === 1 ? '' : 's'} at a time.`
	}),
	fight: (place) => ({
		place,
		name: 'Fight',
		about: 'Fight the monster card in your hand. Uses your battle action.',
		row: BATTLE_ROW
	}),
	summon: (place) => ({
		place,
		name: 'Arcane Abyss Summon',
		about: 'Summon from the Arcane Abyss bag instead of fighting. Uses your battle action.',
		row: BATTLE_ROW
	})
};

/** Resolve a hovered element (its `data-tip` key) against that location's reward rows. */
export function resolveTip(
	key: TipKey,
	rows: GameLocationRewardRow[],
	iconPool: Map<string, IconPoolEntry>
): IconTip | null {
	if (key.kind === 'hub') return HUB_TIP(key.place);
	if (key.kind === 'hubIcon') return HUB_ICON_TIP[key.icon](key.place);
	const row = rows[key.row];
	if (!row || row.type === 'text') return null;
	if (key.kind === 'arrow')
		return {
			place: key.place,
			name: 'Trade',
			about: 'You pay what comes before the arrow to get what comes after it.',
			row: rowSummary(row, iconPool)
		};
	const tokens = key.side === 'gain' ? row.gain_icon_ids : row.type === 'trade' ? row.cost_icon_ids : [];
	const token = tokens[key.token];
	if (token === undefined) return null;
	const id = idsOf(token)[key.option];
	if (!id) return null;
	if (id === PLAINS_DRAW_MARK || id === MONSTER_FIGHT_ICON) {
		const draw = id === PLAINS_DRAW_MARK;
		return {
			place: key.place,
			name: draw ? 'Draw Monster' : 'Fight Monster',
			about: draw ? 'Draw from any monster deck or take the Abyss Lurker.' : ACTION_ABOUT.monsterFight,
			row: rowSummary(row, iconPool)
		};
	}
	const m = meaningFor(id);
	return {
		place: key.place,
		name: nameOf(m, id, iconPool),
		about: aboutOf(m, key.side),
		row: capital(rowSummary(row, iconPool))
	};
}
