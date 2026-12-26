/**
 * Read compatibility for class labels stored under an earlier name.
 *
 * Saved games and the live catalog keep class names (not ids) in `spirit.classes`, so a
 * rename in the database must be mapped here. Each entry maps a previous name to the name
 * that the SAME class row (same id) carries next; {@link currentClassName} follows the chain
 * (for example Aquamaiden → Tide Warden → Shorekeeper), so an old save resolves to today's name.
 */
export const LEGACY_CLASS_NAMES: Record<string, string> = {
	// October 2026 rename (pre-August labels → August labels).
	'Dark Assassin': 'Aegis Weaver',
	Purifier: 'Growth Warden',
	'Ancient Magus': 'Relic Warden',
	Infiltrator: 'Cursed Fighter',
	'Child Prodigy': 'Wayfarer',
	'Blood Hunter': 'Woundreaver',
	'Arc Mage': 'Arcane Alchemist',
	Undercover: 'Relic Envoy',
	'Adaptive Fighter': 'Battle Adept',
	'World Guardian': 'Relic Sentinel',
	'Tree of Growth': 'Growth Warden',
	Firekeeper: 'Emberguard',
	'Fairy Droid': 'Runebound Vessel',
	'Mod Injector': 'Runic Duplicator',
	'Dark Fighter': 'Fatestriker',
	'Deep Sea Hunter': 'Tide Stalker',
	Ironmane: 'Monster Hunter',
	Strategist: 'Runic Bulwark',
	Aquamaiden: 'Tide Warden',
	'Dragon Warrior': 'Arcane Vanguard',
	'Golem of Wishes': 'Living Bastion',
	'Arcane Advisor': 'Arcane Ascendant',
	'Origin Channeler': 'Fairy',
	Counterguard: 'Disruptor',
	'Abyss Harbinger': 'The Corruptor',
	Vanguard: 'Sharpshooter',
	Hexblade: 'Cursed Fighter',
	'Dawn Sovereign': 'Golden Ruler',
	Spellforger: 'Elementalist',

	// November 2026 catalog (same class ids, new names; ~/ArcSpiritsArt/game/classes.json).
	// Mapped BY CLASS ID, so a saved spirit keeps the class row that the catalog gives it now.
	'Abyss Summoner': 'Summoner',
	'Relic Warden': 'Cleric',
	'Arcane Ascendant': 'Sorcerer',
	Wayfarer: 'Nomad',
	'Aegis Weaver': 'Paladin',
	Fatestriker: 'Assassin',
	'Tide Stalker': 'Huntress',
	Disruptor: 'Monk',
	'Arcane Vanguard': 'Spellblade',
	'Runebound Vessel': 'Herder',
	Emberguard: 'Sentinel',
	'Golden Ruler': 'King',
	'Living Bastion': 'Titan',
	'Cursed Fighter': 'Ram',
	'Runic Duplicator': 'Smith',
	'Growth Warden': 'Druid',
	'Rune Mage': 'Mage',
	'Soul Weaver': 'Mystic',
	'Spirit Animal': 'Beast',
	'Runic Bulwark': 'Bastion',
	// 'The Corruptor' → Corruptor was here; 'The Corruptor' is today's name again (2 December
	// 2026, below), so that entry is gone and an old 'The Corruptor' reads as today's.
	'Void Sovereign': 'Queen',
	// Interim labels that the database carried before the November rename.
	Knight: 'Monk',
	Golem: 'Herder',
	Berserker: 'Ram',
	// 2026-11-12: the Traveling Trader's class (Michael).
	Wayfinder: 'Trader',

	// 1 December 2026 (Michael: "for arcane spirits, we should officially remove the idea of class
	// name being different than spirit name"; "heros should follow the same rule"): the class of an
	// arcane spirit or a hero has the spirit's name. 'Tide Warden' was a class name until November
	// (Tide Warden → Warden) and is the name again, so that entry is gone. Fairy is not here: it
	// became three classes: the row that kept the class id is Fire Fairy (so the name alone reads
	// as Fire Fairy), and a spirit's own class is resolved with the spirit, see {@link fairyClassFor}.
	Fairy: 'Fire Fairy',
	Acolyte: 'Veiled Acolyte',
	'Arcane Alchemist': 'Hero Nyra',
	Assassin: 'Moonrend',
	Bastion: 'Elk Guardian',
	'Battle Adept': 'Hero Zarek',
	Captain: 'Hero Captain',
	Chorus: 'Dawn Chorus',
	Cleric: 'Solar Cleric',
	Corruptor: 'Nhal',
	Cultist: 'Moon Cultist',
	Druid: 'Root Druid',
	Falconer: 'Eagle Keeper',
	Feral: 'Feral Beast',
	Firetail: 'Fire Fox',
	Gardener: 'Sunflower Maiden',
	Healer: 'Hero Mintyheart',
	Herder: 'Young Shepherd',
	Hunter: 'Snow Hunter',
	Huntress: 'Tide Huntress',
	King: 'Aurelion',
	Mage: 'Star Aligner',
	Master: 'Old Master',
	Monk: 'Mountain Monk',
	'Monster Hunter': 'Hero Ironmane',
	Nomad: 'Dawnborn',
	Paladin: 'Ash Paladin',
	Prince: 'Cocky Fighter',
	Princess: 'Ocean Princess',
	Queen: 'Vespera',
	Ram: 'Mountain Goat',
	Rider: 'Wolf Rider',
	Salamander: 'Fire Salamander',
	Sentinel: 'Twin Flame Keeper',
	Sharpshooter: 'Hero Ivern',
	Shieldbearer: 'Dawn Knight',
	Smith: 'Rune Smith',
	Sorcerer: 'The Argent Loom',
	Spellblade: 'Ocean King',
	Summoner: 'Hollowbloom',
	Titan: 'Caldera',
	Trader: 'Traveling Trader',
	Wanderer: 'Fox Wanderer',
	Warden: 'Tide Warden',
	Wildling: 'Jungle Girl',
	Witch: 'Night Witch',

	// 2 December 2026 (Michael: "i changed the name of a lot of spirits in the data editor,
	// propagate that name"): 14 arcane spirits have a new name, and their classes (same class ids)
	// carry it. The entries above that end at one of these names follow on to the new name.
	Vespera: 'Overseer',
	'Tide Warden': 'Shorekeeper',
	Dawnborn: 'Star Traveler',
	Caldera: 'Fire Queen',
	'Twin Flame Keeper': 'Raged Berserker',
	'The Argent Loom': 'Dark Mystic',
	Nhal: 'The Corruptor',
	'Solar Cleric': 'Solar Guardian',
	Hollowbloom: 'Forest Queen',
	Moonrend: 'Shadow Fighter',
	'Cocky Fighter': 'Fire Assassin',
	'Dawn Chorus': 'Sun Chorus',
	'Veiled Acolyte': 'Moon Traitor',

	// 2 December 2026, later (Michael: "remoe the names from the queens and kings, like floralithy the
	// forest qween becomes forest queen"): the three capstones are Storm King, Fire Queen, Forest Queen.
	'Zac, the Storm King': 'Ocean King',
	'Caldera, the Fire Queen': 'Fire Queen',
	'Florality, the Forest Queen': 'Forest Queen',

	// 15 December 2026 (Michael): Storm King is Ocean King, Yak Herder is Young Shepherd, Fallen
	// Princess is Moon Traitor.
	'Storm King': 'Ocean King',
	'Yak Herder': 'Young Shepherd',
	'Fallen Princess': 'Moon Traitor',

	// 18 December 2026 (Michael: "rename moon mercenary to shadow fighter").
	'Moon Mercenary': 'Shadow Fighter',

	// 23 December 2026 (Michael: "rename rune smith to blacksmith").
	'Rune Smith': 'Blacksmith',

	// 23 December 2026 (Michael: "rename overseer to World Ender"). The same class row was named
	// World Ender before October 2026, so that old name has no entry any more: it is today's name.
	Overseer: 'World Ender',

	// 24 December 2026 (Michael: "rename moon traitor to exiled princess").
	'Moon Traitor': 'Exiled Princess',

	// 26 December 2026 (Michael: "rename fairy queen to apothecary fairy").
	'Fairy Queen': 'Apothecary Fairy',

	// 26 December 2026 (Michael: "rename aureate mage to Star Aligner").
	'Aureate Mage': 'Star Aligner',

	// 26 December 2026 (Michael: "rename dark loom to dark mystic"). The class Mystic is another
	// class: Dark Mystic gives no Mystic trait.
	'Dark Loom': 'Dark Mystic'
};

/** Classes that left the game on 1 December 2026 (Michael: "just remove them"). An old save that
 *  still has one reads its name and plays it as a class with no ability. */
export const REMOVED_CLASS_NAMES = ['Relic Envoy', 'Relic Sentinel', 'Woundreaver'] as const;

/**
 * A spirit or class name as one item of a list joined with ", " or "; ". Since 2 December 2026
 * some names have a comma ("Ocean King", "Fire Queen"); such a name is
 * quoted, so the list still reads as one name per item.
 */
export function listedName(name: string): string {
	return /[,;]/.test(name) ? `"${name}"` : name;
}

export function currentClassName(name: string): string {
	let current = name;
	// Follow the chain; the guard stops a (never expected) cycle.
	for (let hops = 0; hops < 8 && LEGACY_CLASS_NAMES[current]; hops += 1) {
		current = LEGACY_CLASS_NAMES[current];
	}
	return current;
}

/**
 * The three Fairy classes (1 December 2026, Michael: "three sep abilities for fairies"). Until
 * then the three fairy spirits shared one class named Fairy; the rule is the same for all three.
 */
export const FAIRY_CLASS_NAMES = ['Fire Fairy', 'Forest Fairy', 'Water Fairy'] as const;

/** Origin names as the engine and older catalogs wrote them (Fire Region, Floral Patch, …). */
function fairyClassOfOrigin(origin: string): string | null {
	if (/fire|cyber/i.test(origin)) return 'Fire Fairy';
	if (/forest|floral/i.test(origin)) return 'Forest Fairy';
	if (/water/i.test(origin)) return 'Water Fairy';
	return null;
}

/** How many Fairy classes these counts hold (the three names together). */
export function fairyCount(classes: Record<string, number> | null | undefined): number {
	let total = 0;
	for (const name of FAIRY_CLASS_NAMES) total += classes?.[name] ?? 0;
	return total;
}

/**
 * Today's name for the old shared class "Fairy" on one spirit: the spirit's own name when it is
 * a fairy, else the fairy of its origin, else Fire Fairy (the row that kept the old class id).
 */
export function fairyClassFor(spirit?: { name?: string | null; origins?: Record<string, number> | null }): string {
	const own = FAIRY_CLASS_NAMES.find((name) => name === spirit?.name);
	if (own) return own;
	for (const origin of Object.keys(spirit?.origins ?? {})) {
		const byOrigin = fairyClassOfOrigin(origin);
		if (byOrigin) return byOrigin;
	}
	return 'Fire Fairy';
}

/** `spirit` (name and origins) is only needed to resolve the old shared class "Fairy". */
export function currentClassCounts(
	counts: Record<string, number>,
	spirit?: { name?: string | null; origins?: Record<string, number> | null }
): Record<string, number> {
	const result: Record<string, number> = {};
	for (const [name, count] of Object.entries(counts)) {
		// the old shared class, under its own name or an earlier one (Origin Channeler)
		const sharedFairy = name === 'Fairy' || LEGACY_CLASS_NAMES[name] === 'Fairy';
		const current = sharedFairy ? fairyClassFor(spirit) : currentClassName(name);
		result[current] = (result[current] ?? 0) + count;
	}
	return result;
}
