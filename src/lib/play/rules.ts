/**
 * The numbers of the Arc Spirits rules that more than one file reads.
 *
 * There is one ruleset and there are no rule switches (Michael, 2026-11-27: "have all experimental
 * changes be the official ruleset in the engine, no more flags"; "the current state of the game is the
 * full and only game"). A rule is changed by changing the code and the game data. How the rules of
 * November 2026 came about, switch by switch, is kept in docs/rules-history-2026-11.md.
 */
import { VP_TO_WIN, type DiceTier, type SeatColor } from './types';

/** Victory Points that win the game. */
export { VP_TO_WIN };

/** The tier of the attack dice a Fairy gives when it awakens. */
export const FAIRY_DICE_TIER: DiceTier = 'enchanted';
/** The tier of the attack dice of Cursed Spirit's Tainted reward. */
export const CURSED_SPIRIT_DICE_TIER: DiceTier = 'basic';

/** The Barrier a Rest restores at Pure, Tainted, Corrupt and Fallen (never above the Max Barrier). */
// Tainted 3 since 23 December 2026 (Michael: "reduce tainted's rest barrier by 1"; it was 4, like Pure).
export const REST_BARRIER_BY_STATUS: readonly [number, number, number, number] = [4, 3, 3, 2];
/** The Barrier a Rest restores at status `statusLevel` (0 Pure, 1 Tainted, 2 Corrupt, 3 Fallen). */
export function restBarrier(statusLevel: number): number {
	return REST_BARRIER_BY_STATUS[Math.min(3, Math.max(0, statusLevel))];
}

/** Prince (Fire Assassin): extra damage in every combat. */
export const PRINCE_DAMAGE = 5;
/** Paladin: initiative dice gained for good when the spirit awakens. */
export const PALADIN_INITIATIVE_DICE = 1;
/** Sharpshooter: more damage in a round when its owner uses a Power (Michael, 2026-11-29). */
export const IVERN_INITIATIVE_DAMAGE = 2;
/** Paladin: Arcane attack dice gained on its awakening (Michael, 2026-11-29: "the paladin should also grant 2 arcane attack dice"). */
export const PALADIN_AWAKEN_ARCANE_DICE = 2;

/** Attack dice upgrades for each Cultivate at 2, 3, 4 and 5 Elementalists. */
export const ELEMENTALIST_UPGRADES: readonly [number, number, number, number] = [1, 2, 3, 5];

/** Sentinel: damage for each attack die discarded before the roll. */
export const SENTINEL_DAMAGE_PER_DIE = 1;
/** Aureate Mage: Arcane attack dice gained on its awakening (3 until 2026-12-03; Michael: "remove 1 dice from aureate mage"). */
export const MAGE_AWAKEN_ARCANE_DICE = 2;

/** Initiative is one die for each player, with this many sides. */
export const INITIATIVE_DIE_SIDES = 12;
/** The monster's initiative die (Michael, 2026-12-17: "add a monster initiative dice ... a 9/12 chance of having
 *  the initiative"): in every fight the monster rolls one die of {@link INITIATIVE_DIE_SIDES} sides and has
 *  1 initiative on this many of them, 0 on the rest. Until then every monster had 1 initiative. */
export const MONSTER_INITIATIVE_HITS = 9;
/** Sides of the initiative die that hit at Pure, Tainted, Corrupt and Fallen (a roll of that number or less hits).
 *  Reversed on 2026-12-05 (was 4 / 6 / 7 / 8; Michael: "you have higher initiative if you're good", "i'm completely reversing the dice"),
 *  first to 8 / 7 / 6 / 4, then the same day to 8 / 6 / 4 / 2 (Michael: "tainted should now be 6, corrupt 4, fallen 2"). */
export const INITIATIVE_HITS: readonly [number, number, number, number] = [8, 6, 4, 2];
/** How many sides of the initiative die hit at status `statusLevel` (0 Pure, 1 Tainted, 2 Corrupt, 3 Fallen). */
export function initiativeHits(statusLevel: number): number {
	return INITIATIVE_HITS[Math.min(3, Math.max(0, statusLevel))];
}

/** The most spirits one corruption costs: the 1st costs 1, the 2nd 2, the 3rd 3, and from the 4th on every corruption costs 4. */
export const SACRIFICE_MAX = 4;
/** A corruption that takes a player from Pure to Tainted or from Tainted to Corrupt costs this many spirits fewer
 *  (Michael, 2026-12-23: "reduce the spirits sacrificed by 1 for pure -> tainted and tainted -> corrupt"). So the
 *  usual descent costs 0, then 1, then 3 (Corrupt to Fallen), then 4 for each corruption while Fallen. */
export const EARLY_CORRUPTION_FEWER_SACRIFICES = 1;
/** Spirits fewer that a corruption from status level `oldStatus` (0 Pure, 1 Tainted, 2 Corrupt, 3 Fallen) costs. */
export function earlyCorruptionFewer(oldStatus: number): number {
	return oldStatus <= 1 ? EARLY_CORRUPTION_FEWER_SACRIFICES : 0;
}

/** Barrier a Difficulty 3 monster restores after a fight it survives. 0 since 20 December 2026: no restore
 *  (Michael: "i just want less reading, i could just increase the hp of the monster"); the Difficulty 3 cards have
 *  Barrier 30 in place of 24 (data/monsters_v2.json). It was 5. */
export const DIFFICULTY_3_RESTORE = 0;
/**
 * Damage a Difficulty 3 monster does not take from a player at Pure, Tainted, Corrupt and Fallen, in each fight
 * (Michael, 2026-12-05: "i think a corrupt player should do 2 less damage, and a fallen player should deal 5 less
 * damage"). It replaced the rule that a Fallen player could not fight a Difficulty 3 monster while a Good player was left.
 * 7 December 2026: "For class 3 monsters, the damage reduction should be removed if all players are evil": while every
 * player is Corrupt or Fallen, nobody's damage is reduced (MonsterFightContext.allEvil).
 */
export const DIFFICULTY_3_STATUS_REDUCTION: readonly [number, number, number, number] = [0, 0, 2, 5];

/**
 * Damage `card` does not take from a player at `statusLevel` (0 Pure, 1 Tainted, 2 Corrupt, 3 Fallen) in one fight:
 * {@link DIFFICULTY_3_STATUS_REDUCTION} on a card that carries the rule, else 0. The card carries it
 * (`MonsterState.statusDamageReduction`, written on Difficulty 3 deck cards, never on the permanent monster), so a card
 * from an older saved game without it plays as before. A card from a save of 5 December 2026 that still has the
 * former `fallenCannotFight` mark was a Difficulty 3 card under the earlier rule, so it takes the reduction too. The
 * status is the one at the start of the fight; the reduction comes off the player's attack (after all its bonuses,
 * never below 0), not off damage deflected back at the monster.
 */
export function difficulty3DamageReduction(
	statusLevel: number | undefined,
	card: { statusDamageReduction?: boolean; fallenCannotFight?: boolean; enragedAfterKills?: number; difficulty?: number } | null | undefined,
	fight?: MonsterFightContext
): number {
	if (!card?.statusDamageReduction && !card?.fallenCannotFight) return 0;
	// No reduction while every player is Evil (Michael, 2026-12-07).
	if (fight?.allEvil) return 0;
	return DIFFICULTY_3_STATUS_REDUCTION[Math.min(3, Math.max(0, statusLevel ?? 0))];
}

/**
 * What a monster fight depends on besides the card and the fighter's status ({@link monsterFightContext}):
 * whether every player is Evil, and how many Difficulty 2 deck cards the fighter has defeated.
 */
export interface MonsterFightContext {
	allEvil?: boolean;
	difficulty2Kills?: number;
	/** Difficulty 1 deck cards the fighter has defeated (the same ability on Difficulty 1 cards, 12 December 2026). */
	difficulty1Kills?: number;
}

/**
 * The ability of a Difficulty 2 card (Michael, 2026-12-07: "for class 2 monsters, there should be a
 * speical ability on them. if you have killed 2 or more class 2 monsters, this monster gains +4 DMG and
 * reduces incoming damage by 4"). It is on against a player who has defeated that many Difficulty 2 deck
 * cards before this fight (the permanent monster does not count and does not have it). The card carries
 * the number (`MonsterState.enragedAfterKills`), so a card from an older saved game plays as before.
 */
export const DIFFICULTY_2_ENRAGED_KILLS = 2;
// 12 December 2026 (Michael): first "difficulty 1+2 monsters both have this 2 or more debuff, and will take 7 less damage",
// then "actually you can just have it such that after 2 or more kills, this monster only rewards an arcane abyss summon
// (no VP)". So the ability is now about the reward alone: a Difficulty 1 or 2 deck card defeated by a player who had
// already defeated 2 or more cards of that Difficulty gives only an Arcane Abyss Summon. Its damage and Barrier are as
// printed. `difficulty2Enraged` keeps its name: it says whether the ability is on against the fighter.
/** The fighter's defeats that count for the ability of `card`: only deck cards of the card's own Difficulty (Michael,
 *  19 December 2026: "for class 1: it's only 2 or more difficulty 1 and for class 2 it's 2 or more difficulty 2. It's
 *  not if I kill 2 class 1, then I can't kill/get stuff for class 2"). From 12 to 19 December the two were counted
 *  together, which was a misreading. */
export function enragedKills(
	card: { difficulty?: number } | null | undefined,
	fight: MonsterFightContext | undefined
): number {
	if (card?.difficulty === 1) return fight?.difficulty1Kills ?? 0;
	// Difficulty 2, and a marked card that names no Difficulty (the ability began on Difficulty 2 cards).
	return fight?.difficulty2Kills ?? 0;
}
export function difficulty2Enraged(
	card: { enragedAfterKills?: number; difficulty?: number } | null | undefined,
	fight: MonsterFightContext | undefined
): boolean {
	return !!card?.enragedAfterKills && enragedKills(card, fight) >= card.enragedAfterKills;
}
/** Damage `card` deals to this fighter: the printed damage (the ability of Difficulty 1 and 2 cards no longer changes it). */
export function monsterDamageAgainst(
	card: { damage: number; enragedAfterKills?: number; difficulty?: number },
	fight: MonsterFightContext | undefined
): number {
	void fight;
	return card.damage;
}

/** The fight context of `seat` now. Evil is Corrupt or Fallen (status 2 or 3). */
export function monsterFightContext(
	state: {
		activeSeats?: readonly SeatColor[];
		players: Partial<Record<SeatColor, { statusLevel?: number; difficulty2Kills?: number; difficulty1Kills?: number } | undefined>>;
	},
	seat: SeatColor | null | undefined
): MonsterFightContext {
	const seats = state.activeSeats ?? [];
	return {
		allEvil: seats.length > 0 && seats.every((s) => (state.players[s]?.statusLevel ?? 0) >= 2),
		difficulty2Kills: (seat && state.players[seat]?.difficulty2Kills) || 0,
		difficulty1Kills: (seat && state.players[seat]?.difficulty1Kills) || 0
	};
}

/** Barrier a monster card of `difficulty` restores after a fight it survives (0: none). */
export function difficulty3Restore(difficulty: number | undefined): number {
	return difficulty === 3 ? DIFFICULTY_3_RESTORE : 0;
}

/** Whether an Evil player may attack Good players at this destination: at every location, the Arcane Abyss too. */
export function pvpAllowedAt(dest: string | null | undefined): boolean {
	return !!dest;
}

/**
 * Monster cards a player may hold (Michael, 2026-11-28: "the amount of monsters a player can hold
 * should be 1 monster only"; it was 3). A player who holds a card may still draw from a deck: the
 * drawn card can take the held card's place, or go back on top of its deck.
 */
export const MONSTER_HAND_LIMIT = 1;

/**
 * The permanent monster (the Abyss Lurker) is ONE card (Michael, 2026-11-28: "the lurker should be
 * 1 monster card that once taken by one player, its gone from the pool. then one the player kills
 * it, it can go back"). With four players there are two such cards (permanentMonsterCopies).
 * Returns a seat that holds one when EVERY copy is held (nobody can take one now), or null while a
 * copy is in the pool. A copy is back in the pool as soon as it leaves a hand: defeated, or given
 * up for a drawn card.
 */
export function permanentMonsterHolder(state: PermanentHolders): SeatColor | null {
	const holders = permanentMonsterHolders(state);
	return holders.length >= permanentMonsterCopies(state.activeSeats?.length ?? 0) ? holders[0] : null;
}

type PermanentHolders = {
	activeSeats?: readonly SeatColor[];
	players: Partial<Record<SeatColor, { monsterHand?: { permanent?: boolean }[] } | undefined>>;
};

/**
 * Copies of the permanent monster in the game (Michael, 2026-12-07: "in 4 player games, can you
 * have two abyss lurkers?"): two with four players, one with fewer. A player holds at most one
 * (the hand holds one card), so with four players two of them can hold a Lurker at once.
 */
export const permanentMonsterCopies = (players: number): number => (players >= 4 ? 2 : 1);

/** Every seat that holds a copy of the permanent monster now, in seat order. */
export function permanentMonsterHolders(state: PermanentHolders): SeatColor[] {
	return (state.activeSeats ?? []).filter((seat) => state.players[seat]?.monsterHand?.some((card) => card.permanent === true));
}
