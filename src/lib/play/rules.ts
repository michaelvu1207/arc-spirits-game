/**
 * The numbers of the Arc Spirits rules that more than one file reads.
 *
 * There is one ruleset and there are no rule switches (Michael, 2026-11-27: "have all experimental
 * changes be the official ruleset in the engine, no more flags"; "the current state of the game is the
 * full and only game"). A rule is changed by changing the code and the game data. How the rules of
 * November 2026 came about, switch by switch, is kept in docs/rules-history-2026-11.md.
 */
import { isEvilAlignment, VP_TO_WIN, type DiceTier, type SeatColor } from './types';

/** Victory Points that win the game. */
export { VP_TO_WIN };

/** The tier of the attack dice a Fairy gives when it awakens. */
export const FAIRY_DICE_TIER: DiceTier = 'enchanted';
/** The tier of the attack dice of Cursed Spirit's Tainted reward. */
export const CURSED_SPIRIT_DICE_TIER: DiceTier = 'basic';

/** The Barrier a Rest restores at Pure, Tainted, Corrupt and Fallen (never above the Max Barrier). */
export const REST_BARRIER_BY_STATUS: readonly [number, number, number, number] = [4, 4, 3, 2];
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
/** Feral: initiative gained when a monster or an Evil player attacks its owner. */
export const FERAL_INITIATIVE = 1;
/** Paladin: Arcane attack dice gained on its awakening (Michael, 2026-11-29: "the paladin should also grant 2 arcane attack dice"). */
export const PALADIN_AWAKEN_ARCANE_DICE = 2;

/** Attack dice upgrades for each Cultivate at 2, 3, 4 and 5 Elementalists (no relic needed since 2026-12-03). */
export const ELEMENTALIST_UPGRADES: readonly [number, number, number, number] = [1, 2, 3, 5];

/** Sentinel: damage for each attack die discarded before the roll. */
export const SENTINEL_DAMAGE_PER_DIE = 1;
/** Aureate Mage: Arcane attack dice gained on its awakening (3 until 2026-12-03; Michael: "remove 1 dice from aureate mage"). */
export const MAGE_AWAKEN_ARCANE_DICE = 2;

/** Initiative is one die for each player, with this many sides. */
export const INITIATIVE_DIE_SIDES = 12;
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

/** Barrier a Difficulty 3 monster restores after a fight it survives. */
export const DIFFICULTY_3_RESTORE = 5;
/** The players of a game, seat → player, as far as the Apocalypse needs them: `state.players` (any projection of it). */
export type PlayerStatuses = Partial<Record<SeatColor, { statusLevel?: number } | null | undefined>>;

/** How many players in the game are Good (Pure or Tainted) now. */
export function goodPlayersLeft(players: PlayerStatuses): number {
	return Object.values(players).filter((p) => !!p && !isEvilAlignment(p.statusLevel ?? 0)).length;
}

/**
 * The Apocalypse (Michael, 2026-12-05: "class 3 monster can only be fought by fallen people if there are no good
 * players left ... Apocalypse?"): there is at least one player and no player in the game is Good, so every player is
 * Corrupt or Fallen. Read from the current statuses whenever it is needed; it is not a latch.
 */
export function isApocalypse(players: PlayerStatuses): boolean {
	return Object.values(players).some((p) => !!p) && goodPlayersLeft(players) === 0;
}

/**
 * While a Good player is left, a Fallen player cannot fight a Difficulty 3 monster (Michael, 2026-12-05: "i dont
 * think fallen players should be defeating class 3 monsters"); in the {@link isApocalypse Apocalypse} they can. It is
 * checked when a fight would start: a player who becomes Fallen during a fight finishes that fight. The card carries
 * the rule (`MonsterState.fallenCannotFight`, written on Difficulty 3 deck cards, never on the permanent monster), so
 * a card from an older saved game, without the field, plays as before. Drawing, keeping, holding and putting back
 * such a card are not affected. `players` is every player of the game the fight would start in (`state.players`, of
 * the copy when a preview simulates one); it is required so that no caller can forget the Apocalypse.
 */
export function cannotFightWhileFallen(
	player: { statusLevel?: number } | null | undefined,
	card: { fallenCannotFight?: boolean } | null | undefined,
	players: PlayerStatuses
): boolean {
	return !!card?.fallenCannotFight && (player?.statusLevel ?? 0) >= 3 && !isApocalypse(players);
}
/** The reason given when {@link cannotFightWhileFallen} refuses a fight. */
export const FALLEN_CANNOT_FIGHT_REASON =
	'You are Fallen: while a Good player is left, a Fallen player cannot fight a Difficulty 3 monster.';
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
 * it, it can go back"). The seat that holds it now, or null when it is in the pool. It is back in
 * the pool as soon as it leaves that hand: defeated, or given up for a drawn card.
 */
export function permanentMonsterHolder(state: {
	activeSeats?: readonly SeatColor[];
	players: Partial<Record<SeatColor, { monsterHand?: { permanent?: boolean }[] } | undefined>>;
}): SeatColor | null {
	for (const seat of state.activeSeats ?? []) {
		if (state.players[seat]?.monsterHand?.some((card) => card.permanent === true)) return seat;
	}
	return null;
}
