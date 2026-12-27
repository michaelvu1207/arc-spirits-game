/**
 * The rules brief every agent receives (first system message, identical for a whole run so
 * providers can cache it).
 *
 * Two parts:
 *  1. CORE RULES — a short summary written from the engine and the docs. Numbers the engine
 *     exports (VP target, round cap, dice faces, carry limit, spirit slots, bag cost ranges, PvP VP,
 *     origin thresholds) are read from those constants. The few that are not exported (start Barrier
 *     4/4, four starting spirits, one rune of the player mat's type, no Power draft, summon sizes
 *     4/2 and 3/1) are checked against a real game by the "rules brief" tests in `agents.test.ts`,
 *     so an engine change fails the test instead of silently making the brief wrong.
 *  2. CARD TEXT — generated from the catalog and the engine's own card tables: locations and
 *     their actions, monster decks, origins, every class's
 *     printed breakpoints, and every spirit. When the catalog or the card tables change, the
 *     brief changes with them; its sha256 is recorded in each transcript header.
 *
 * Strategy advice is deliberately NOT included: agents get the rules a player at the table
 * knows, not the designer's intentions.
 */

import { createHash } from 'node:crypto';
import {
	ARCANE_ABYSS_COST_MAX,
	ARCANE_ABYSS_COST_MIN,
	SPIRIT_WORLD_COST_MAX,
	SPIRIT_WORLD_COST_MIN
} from '../bags';
import { DICE_TIER_FACES, PVP_VP_ENGAGE, PVP_VP_ENGAGE_FALLEN, PVP_VP_PER_CORRUPTED } from '../combat';
import { EMBERS_DAMAGE_PER_RUNE, EMBERS_MAX_RUNES, TARON_DAMAGE_PER_SPIRIT, ILLUMINA, ILLUMINA_A, ILLUMINA_B, MYRTLE_START_BARRIER, NOX_ATTACK_VP, NOX_CORRUPT_VP, NOX_START_BARRIER, NOX_START_BASIC_DICE, PETRA_PLACE_NAME, STARTING_BASIC_DICE, ECLIPSE_CORRUPT_VP } from '../guardians';
import { ORIGIN_REWARDS, RUNE_ONLY_ORIGINS } from '../effects/originRewards';
import { monsterDifficulty } from '../runtime';
import { listedName } from '../classNames';
import { LOCATION_LABEL } from '../locations';
import { buildMonsterRewards } from '../monsterRewards';
import {
	MAX_ATTACK_DICE,
	MAX_ROUNDS,
	RUNE_CARRY_LIMIT,
	MAX_SPIRITS,
	SPIRIT_WORLD_ONLY,
	STATUS_LADDER,
	type PlayCatalog
} from '../types';
import { costSummary, destinationSummaries, interactionsAt } from './labels';
import { monsterFightTradeAt } from '../locationInteractions';
import {
	INITIATIVE_DIE_SIDES,
	MONSTER_INITIATIVE_HITS,
	MONSTER_HAND_LIMIT,
	difficulty3Restore,
	DIFFICULTY_2_ENRAGED_KILLS,
	initiativeHits,
	restBarrier,
	SACRIFICE_MAX,
	VP_TO_WIN
} from '../rules';

const MAX_BARRIER_CAP = 10;

/** Whether the Arcane Abyss location itself offers an Abyss Summon (older tables did, as a free action). */
function abyssSummonAtAbyss(catalog: PlayCatalog): boolean {
	return interactionsAt(catalog, 'Arcane Abyss').some((i) => i.gains.some((g) => g.type === 'action' && g.action === 'abyssSummon'));
}

/** Classes whose printed text has a Rest effect ("When you Rest"), from the catalog. */
export function restClasses(catalog: PlayCatalog): string[] {
	return catalog.classes
		.filter((k) => /\b(on|when you) rest\b/i.test(schemaText(k.effectSchema)))
		.map((k) => k.name);
}

/** The single Great Plains trade covers two independently chosen actions. */
function plainsFightText(catalog: PlayCatalog): string {
	const trade = monsterFightTradeAt(catalog.locations, 'Forest Region');
	if (!trade) return '';
	const place = LOCATION_LABEL['Forest Region'];
	return ` FIGHTING AT THE ${place.toUpperCase()}: its action ${trade.rowIndex + 1} is a trade: pay ${costSummary(trade)} to draw one monster card (from any Difficulty deck, or the permanent monster) and to fight one monster card from your hand right there (each part is optional; one payment covers one draw and one fight in the round). Draw and Fight are separate choices: either can come first. The first costs the runes; the other is already paid, even if you have no runes left. Drawing or returning a card uses no battle action. Another draw or another fight needs another payment unless already covered; unused draws and fights expire at round end. It is the same fight (initiative, damage, corruption, rewards, class effects) and uses your battle action the same way, so with 1 battle action you fight at most once a round at either place; it repeats only as far as your battle actions allow. The Difficulty 3 damage reduction for Corrupt and Fallen players holds there too. The Arcane Abyss Summon is only at the Arcane Abyss, and so is a monster draw without payment. A fight at the ${place} is a fight for every "do not fight" condition of that round.`;
}

function coreRules(catalog: PlayCatalog): string {
	const faces = (Object.entries(DICE_TIER_FACES) as [string, number[]][])
		.map(([tier, f]) => `${tier} ${f.join(',')}`)
		.join('; ');
	return [
		'# ARC SPIRITS — RULES BRIEF',
		"You are one player at a 2-6 player table of Arc Spirits, a digital board game. You make every decision a human player makes, through text. You see only what your seat can see: other players' secret choices, hands and draws are hidden from you.",
		'',
		'## Goal and end of game',
		`- The first player with ${VP_TO_WIN}+ Victory Points (VP) when a round ends wins (the highest if several).`,
		`- Otherwise the game ends after round ${MAX_ROUNDS}, or when every player is Fallen${(catalog.monsters ?? []).some((m) => m.permanent) ? '' : ', or when every monster card is defeated'}; then the most VP wins (ties: seat order).`,
		'',
		'## A round (6 phases; you act in each, then you finish/yield it)',
		`1. Navigation: every player SECRETLY locks one destination — one of the three Spirit World locations (${SPIRIT_WORLD_ONLY.map((d) => LOCATION_LABEL[d]).join(', ')}) or the Arcane Abyss. All destinations are revealed together.`,
		`2. Encounter: an Evil (Corrupt or Fallen) player at the same location as Good players may attack them all (group PvP), at the Arcane Abyss too. While EVERY player is Evil, Fallen players may attack the Corrupt players at their location in the same way. Everyone else passes. When two or more players at one location may attack, they attack together or not at all: the attack happens only if every one of them chooses to attack. If one of them passes, there is no attack at that location this round and nobody gets VP for it.`,
		'3. Location: use the actions of your location (list below). A "gain" action works once per round; a "trade" action (pay → gain) can be repeated while you can pay. At the Arcane Abyss you draw and fight monster cards instead (below).' + (plainsFightText(catalog) ? ` At the ${LOCATION_LABEL['Forest Region']} one payment covers a monster draw and a fight from your hand (see Fighting).` : ''),
		'4. Benefits: claim Awakening-phase grants (e.g. Cursed Spirit).',
		'5. Awakening: awaken face-down spirits by paying their cost; answer decision cards; place Spirit Augments.',
		`6. Cleanup: keep at most ${RUNE_CARRY_LIMIT} runes (discard the rest); pay any spirit sacrifice you owe.`,
		'Decision cards (class abilities) can appear in any phase; answer them when offered. Several actions per location visit are allowed and often good.',
		'',
		'## Your resources',
		`- Barrier is your health; Max Barrier is its capacity, at most ${MAX_BARRIER_CAP}. A Max Barrier you gain arrives as 1 Barrier too. At ${MAX_BARRIER_CAP} Max Barrier, each Max Barrier you would gain restores 1 Barrier instead. Damage turns Barrier into Broken Barrier.`,
		`- Rest (a ${LOCATION_LABEL['Forest Region']} action) restores Barrier by your status (Pure ${restBarrier(0)}, Tainted ${restBarrier(1)}, Corrupt ${restBarrier(2)}, Fallen ${restBarrier(3)}; never above your Max Barrier), then fires your active "When you Rest" class effects (classes with one: ${restClasses(catalog).map(listedName).join(', ') || 'none'}).`,
		`- Attack dice: at most ${MAX_ATTACK_DICE}. New dice fill empty spaces first. At the limit, you may replace one die of a different tier for each extra die gained, or keep your current dice. Extra dice you do not take are lost. Upgrades still work at the limit. An upgrade raises your lowest Basic or Enchanted die one step (Basic → Enchanted → Exalted); it never makes an Arcane die. Faces: ${faces}. Your combat damage is the sum of your rolled dice plus bonuses.`,
		'- "Any basic rune" costs are paid with one basic rune: any origin rune (e.g. Mountain Rune). Nobody holds a wild rune: a "rune of your choice" is chosen when you gain it, and a cost that names a rune takes that rune only. Spirit Augments and class runes never pay them.',
		'- Location actions: a "gain" action works once per round; a "trade" action repeats while you can pay.',
		`- INITIATIVE decides who attacks first. Every player has ONE initiative die with ${INITIATIVE_DIE_SIDES} sides. No effect gives a second one. At the start of every combat each player in it rolls its initiative die. A die that shows your status is 1 initiative. How many of its sides show a status: ${STATUS_LADDER.map((name, level) => `${name} ${initiativeHits(level)} of ${INITIATIVE_DIE_SIDES} (${Math.round((100 * initiativeHits(level)) / INITIATIVE_DIE_SIDES)} %)`).join(', ')}. Mystic (2) or Fire Salamander: your initiative die, when it does not show your status, is rolled again, once, in every combat (the game does it for you; having both gives one reroll). Fire Salamander also rolls again, once, each of your attack dice that shows less than that die's average. In an attack on players the initiative of a side is the sum of its players' initiative: a player with one die has 0 or 1, two players on the same side whose dice both show their status have 2. A few effects say "your side has at least 1 initiative": a side with 0 initiative then has 1. An effect that says "gain 1 initiative" (Feral) adds 1 to what the dice gave. The side with MORE initiative attacks first, and a player who is corrupted before attacking does not attack; when both sides have the same initiative (0 and 0 too), both attack at the same time and both hits land. A monster rolls its own initiative die in every fight: on ${MONSTER_INITIATIVE_HITS} of its ${INITIATIVE_DIE_SIDES} sides it has 1 initiative, on the other ${INITIATIVE_DIE_SIDES - MONSTER_INITIATIVE_HITS} it has 0, and the same rule holds against it: with more initiative than the monster you attack before it, with the same at the same time, with less after it (see Fighting). Runes pay costs (awakening, trades).`,
		`- Start of game: Barrier 4/4, ${STARTING_BASIC_DICE} Basic attack dice (Nox: ${NOX_START_BASIC_DICE}), four starting spirits, one rune of your player mat type (a mat with no rune of its type: a card, 1 rune of your choice). There are no Navigation Powers in this game.`,
		'',
		'## Guardian abilities (your guardian is your player mat; a guardian not listed has no ability)',
		`- Embers: at the reveal of the destinations (before any attack or action), Embers gets a card: discard up to ${EMBERS_MAX_RUNES} runes; for each, Embers deals ${EMBERS_DAMAGE_PER_RUNE} more damage in every combat of this round (monsters and players). The card must be answered before any other action that round.`,
		`- Myrtle: starts with Barrier ${MYRTLE_START_BARRIER}/${MYRTLE_START_BARRIER} (Max Barrier ${MYRTLE_START_BARRIER}) instead of 4/4.`,
		`- Petra: when Petra is at the ${PETRA_PLACE_NAME} in the Location step and has done no location action there this round, a card lets her take Spirit Augments off her spirits into her hand, as many as she likes (the card comes again after each one). She places an augment from her hand on any of her spirits and chooses its class then, so this is how Petra changes the classes of her augments or moves them to other spirits. If she takes one, she does NO location action at the ${PETRA_PLACE_NAME} that round (no Rest, no trade, no Monster Fight there); if she does a location action first, the card is gone for the round. Petra keeps augments still in her hand from round to round (everyone else loses unplaced augments at the end of the round); they are worth no VP.`,
		`- Taron: while he has as many Sun spirits as Moon spirits on his board (awake or face-down; at least 1 of each), Taron deals ${TARON_DAMAGE_PER_SPIRIT} more damage in every combat for each of those spirits (1 Sun and 1 Moon: +2; 2 and 2: +4; unequal numbers: nothing).`,
		// Illumina A and Illumina B are test-only guardians (27 December 2026): a test that plays one of them shows its line only.
		...(catalog.guardians.some((g) => g.name === ILLUMINA) || !catalog.guardians.some((g) => g.name === ILLUMINA_A || g.name === ILLUMINA_B)
			? [`- Illumina: every time Illumina does a Spirit World Summon (the Spirit Sanctuary action, or one given by a reward), she gains 1 Sun Rune, also when she takes no spirit from the draw. An Arcane Abyss Summon gives nothing. Always exactly 1 rune.`]
			: []),
		...(catalog.guardians.some((g) => g.name === ILLUMINA_A)
			? [`- ${ILLUMINA_A}: every time ${ILLUMINA_A} does an Arcane Abyss Summon (the Arcane Abyss action, or one given by a reward), she gains 1 Sun Rune, also when she takes no spirit from the draw. A Spirit World Summon gives nothing. Always exactly 1 rune.`]
			: []),
		...(catalog.guardians.some((g) => g.name === ILLUMINA_B)
			? [`- ${ILLUMINA_B}: when ${ILLUMINA_B} does a Spirit World Summon (the Spirit Sanctuary action, or one given by a reward) and summons NONE of the drawn spirits (she returns them all), she gains 1 Sun Rune. If she summons 1 or 2 of them, she gains no rune. An Arcane Abyss Summon gives nothing. Always exactly 1 rune.`]
			: []),
		`- Eclipse: when Eclipse is at a location with exactly one other player and that player has a MORE CORRUPT status than Eclipse (further along Pure, Tainted, Corrupt, Fallen; a Pure Eclipse may fight a Tainted player, a Fallen Eclipse nobody), Eclipse may start a combat with them in the Encounter step (an ordinary player combat: both roll initiative and attack). If that player is corrupted in it, Eclipse gains ${ECLIPSE_CORRUPT_VP} VP; Eclipse gets no other VP for it.`,
		`- Pip: the "While you are Good" at the start of every Hero's ability does not apply to Pip. His awake Heroes keep their abilities while he is Corrupt or Fallen too. Every other condition of a Hero stays (10 Attack Dice, 0 initiative, a Rest, and so on). This is for Heroes only: other spirits that need a Good player are not changed, and Pip gets nothing else.`,
		`- Pixia: Pixia has no Realm Navigator and cannot choose a destination. In Navigation she gets a card and chooses one other player to navigate with, in secret; at the reveal she goes to the location that player goes to (if that player changes its destination at the reveal, she goes along). Unanswered, the game picks a player at random. When the Location step begins (after the attacks of the Encounter step), Pixia gets a card: she may gain 1 Basic Attack Dice, 1 Max Barrier or 1 upgrade of her weakest attack die (one step). Only Pixia gains; the other player gets nothing and does not have to agree. She may choose the same player every round.`,
		`- Nox: starts the game Corrupt (Evil, so Nox may attack players from round 1) with Barrier ${NOX_START_BARRIER}/${NOX_START_BARRIER} (Max Barrier ${NOX_START_BARRIER}) instead of 4/4, and with ${NOX_START_BASIC_DICE} Basic attack dice instead of ${STARTING_BASIC_DICE}. In place of the usual VP for an attack, Nox gains ${NOX_ATTACK_VP} VP for making an attack and steals ${NOX_CORRUPT_VP} VP from each player corrupted in it. Everything else about status applies to Nox as to any player.`,
		'',
		'## Corruption and alignment (source: engine combat.ts, docs/rules-v1.2.md)',
		`- When a hit (after damage reduction) is equal to or larger than your current Barrier, your Barrier drops to 0 and you are Corrupted: your status moves one step down (${STATUS_LADDER.join(' → ')}), your Barrier is restored to your Max Barrier, and you must sacrifice spirits of your choice — 1 for your 1st corruption, 2 for the 2nd, 3 for the 3rd, 4 for the 4th (and ${SACRIFICE_MAX} for every corruption after your ${SACRIFICE_MAX}th: it stops growing there). If you are already Fallen and cannot pay in spirits, each missing spirit costs 1 VP, even below 0 (VP can go negative). Before Fallen, a part you cannot pay is forgiven.`,
		`- Spirit slots: ${MAX_SPIRITS} at every status; a status drop costs only that sacrifice, and you may refill to ${MAX_SPIRITS}.`,
		`- Corrupt and Fallen are Evil; Pure and Tainted are Good. Only Evil players can attack players: Good players, or, while every player is Evil, a Fallen player may attack Corrupt players. An Evil attacker gets VP for the attack itself: ${PVP_VP_ENGAGE} VP if the attacker is Corrupt, ${PVP_VP_ENGAGE_FALLEN} VP if the attacker is Fallen (the attacker's status when the attack begins). The attacker also steals ${PVP_VP_PER_CORRUPTED} VP from each opposing player corrupted in it (that player loses it, also below 0 VP; with several Evil attackers each one steals ${PVP_VP_PER_CORRUPTED}). When both sides attack at the same time, both always deal their damage, also a player the other hit corrupts; only a side that attacks first stops the players it corrupts from striking back.`,
		'',
		'## Monsters (Arcane Abyss)',
		`- Monster cards are in 3 decks (Difficulty 1, 2 and 3; the Barrier range of each deck is listed under Monster decks). At the Arcane Abyss, once per visit you may draw from one deck: you look at its TOP card and either keep it or put it back on top of that deck (the next draw from that deck, yours or another player's, reveals the same card). When you keep it you may also give up one card you hold: that card goes back on top of its own deck at full Barrier, so all damage you did to it is lost. You hold at most ${MONSTER_HAND_LIMIT} monster card and every player can see it (a revealed card you have not kept yet is seen only by you); while you hold one you may still draw, but then you can only swap it for the drawn card or put the drawn card back. A defeated card leaves the game; an empty deck cannot be drawn from.`,
		...(difficulty3Restore(3) > 0
			? [`- DIFFICULTY 3 ABILITY: every Difficulty 3 monster restores ${difficulty3Restore(3)} Barrier after a fight it survives (never above its full Barrier). Only the damage beyond ${difficulty3Restore(3)} stays on the card, so a fight that deals ${difficulty3Restore(3)} or less makes no progress, and chipping a Difficulty 3 card down over several fights costs far more hits than its Barrier suggests. Difficulty 1 and 2 cards and the permanent monster have no such ability: all damage stays on them.`]
			: []),
		'- DIFFICULTY 3 AND EVIL: a Difficulty 3 monster takes 2 less damage from a Corrupt player and 5 less from a Fallen player in each fight (your status at the start of the fight; never below 0). Pure and Tainted players deal their full damage. While EVERY player is Evil (Corrupt or Fallen) this reduction is off: everyone deals full damage. This status reduction is only on Difficulty 3 cards; the permanent monster takes full damage from everyone.',
		`- DIFFICULTY 1 AND 2 ABILITY: each Difficulty is counted by itself. The first ${DIFFICULTY_2_ENRAGED_KILLS} Difficulty 1 monsters you defeat give their printed rewards; if you have defeated ${DIFFICULTY_2_ENRAGED_KILLS} or more Difficulty 1 monsters, a further Difficulty 1 monster gives you ONLY an Arcane Abyss Summon: no VP and none of its printed rewards. The same holds for Difficulty 2 with your Difficulty 2 defeats: the first ${DIFFICULTY_2_ENRAGED_KILLS} Difficulty 2 monsters give their printed rewards, further ones only an Arcane Abyss Summon. Difficulty 1 defeats do not count against Difficulty 2 monsters, nor the other way round (your count at the start of the fight). The monster's Barrier and damage do not change. So up to ${DIFFICULTY_2_ENRAGED_KILLS} Difficulty 1 and up to ${DIFFICULTY_2_ENRAGED_KILLS} Difficulty 2 kills give you VP. After that your VP from monsters must come from Difficulty 3 and the permanent monster, which have no such ability and do not count.`,
		'- DRAWING ORDER: the monster decks are shared, so the players at the Arcane Abyss draw from them one after the other: the player with the FEWEST Victory Points at the start of the round first (equal points: table order, starting one seat later each round). You wait until every player ahead of you has drawn or has ended their Location turn. Fights are not ordered: you may fight cards you already hold at any time.' + ((catalog.monsters ?? []).some((m) => m.permanent) ? ' Taking the permanent monster needs no turn, but it is one card: while a player holds it, nobody else can take it.' : ''),
		`- Fighting: choose a card from your hand. A monster rolls its own initiative die in every fight: on ${MONSTER_INITIATIVE_HITS} of its ${INITIATIVE_DIE_SIDES} sides it has 1 initiative, on the other ${INITIATIVE_DIE_SIDES - MONSTER_INITIATIVE_HITS} it has 0 (so it has 1 initiative in ${Math.round((100 * MONSTER_INITIATIVE_HITS) / INITIATIVE_DIE_SIDES)} % of fights). You roll your initiative die: if it shows your status you have 1 initiative. With MORE initiative than the monster (1 against its 0) you attack first, and a monster you defeat with that attack does not attack you at all. With the SAME (1 and 1, or 0 and 0) you and the monster attack at the same time: your damage lands even when its hit corrupts you. With LESS (0 against its 1) the monster attacks first, and if that hit corrupts you, you cannot attack back in this fight. So when a monster's hit (after reductions) is at least your current Barrier, your damage only counts when you have at least as much initiative as the monster.` + ' Your damage lowers the card\'s Barrier; that damage stays on the card between fights. At Barrier 0 the card is defeated and you claim EVERY reward on it. Each fight uses a battle action: you have 1 each round.' + plainsFightText(catalog),
		'',
		'## Spirits, classes, origins',
		`- Spirit World Summon: draw 4 from the Spirit World bag, summon up to 2. All 4 are spirits. Arcane Abyss Summon: draw 4 from the Abyss bag, summon up to 2. Spirit World spirits enter AWAKE; Arcane (Abyss) spirits enter FACE-DOWN and must be awakened. Only awake spirits give their class abilities.`,
		`- Bags: Spirit World = cost ${SPIRIT_WORLD_COST_MIN}-${SPIRIT_WORLD_COST_MAX} spirits; Abyss = every cost ${ARCANE_ABYSS_COST_MIN}-${ARCANE_ABYSS_COST_MAX} (Arcane) spirit of every origin, incl. all Sun and Moon. Arcane spirits come only from an Arcane Abyss Summon (or a draw of Forest Queen).${abyssSummonAtAbyss(catalog) ? (' BATTLE ACTIONS: you have 1 battle action each round. Fighting a monster card uses a battle action. The Arcane Abyss has an Arcane Abyss Summon action, and it uses a battle action too: with 1 battle action you either fight or take that action, never both. Star Traveler\'s second use of each location action does not work at the Arcane Abyss: it gives no extra monster draw, no extra battle action and no second Arcane Abyss Summon (and no battle action anywhere else). Drawing and keeping monster cards uses none. Monster rewards shown as "Abyss Summon" give further summons and use no battle action.') : ' An Arcane Abyss Summon is ONLY a monster reward (shown on the card as "Abyss Summon"): the Arcane Abyss itself has no summon action.'}`,
		`- Apothecary Fairy (an Arcane spirit with no element), how its text is played. To awaken her: have all 3 Fairy spirits awake on your board: Forest Fairy, Fire Fairy and Water Fairy (Arcane spirits, see the next line). While the three are face-up and you hold her face-down, she can be awakened in the Awakening phase, with no runes; a face-down Fairy spirit does not count. "Awaken all your spirits": each time you Cultivate, every face-down spirit you have turns face-up at no cost, also one with a written condition; it is not a choice (a face-down The Corruptor awakens too, which sets you to Fallen and replaces your Spirit World spirits). "When you awaken an Arcane spirit": while she is awake, each time another Arcane spirit of yours awakens, in any way (runes, a written condition, or her own Cultivate), you choose 1 VP, 1 Max Barrier or 1 Arcane Attack Dice, once for each spirit. Her own awakening gives nothing.`,
		'- Forest Fairy, Fire Fairy and Water Fairy, how their texts are played. To awaken one: in the Awakening phase, while you hold it face-down, at least one other player must be at your location (the same destination this round), and you discard 1 rune of its element (Forest Fairy a Forest Rune, Fire Fairy a Fire Rune, Water Fairy a Water Rune). Alone at your location it cannot be awakened, whatever runes you hold. "When you [Encounter] a player at your location" (the Encounter tag): in each round in which at least one other player is at your location, when the Location step begins (after the attacks on players of that round), each awake Fairy you have gives its gain once to all players in your location: you and every other player there. It is not a choice, and it happens once a round for each Fairy, however many players are there. Forest Fairy: each of these players upgrades 1 attack die, their weakest that can go up (Basic to Enchanted, Enchanted to Exalted; never to Arcane). Fire Fairy: each gains 1 Basic Attack Dice. Water Fairy: each gains 1 Max Barrier. The limits hold for each player (10 attack dice, Max Barrier 10). In a round in which you are alone at your location the Fairies give nothing.',
		'- Fire Fox, how her awakening text is played: when a combat you are in starts (a monster fight, or an attack on players as attacker or attacked) while you hold her face-down and another player is at your location, she can be awakened in the Awakening phase of that round or a later one, with no runes.',
		'- Mountain Monk, how his awakening text is played: when you start a Spirit World Summon while you hold him face-down and have no Cursed Spirit (on a spirit of yours, face-down too, or as a placed Spirit Augment), he can be awakened in the Awakening phase of that round or a later one, with no runes.',
		'- Shadow Fighter, Dark Mystic, World Ender and Night Witch, how "While Fallen, do no actions at the Arcane Abyss." is played: go to the Arcane Abyss and end your Location step there while you are Fallen, hold the spirit face-down and did no location action that round (no monster draw, no monster fight, no Arcane Abyss Summon). From then on the spirit can be awakened in the Awakening phase of that round or a later one, with no runes, while you are Fallen. At any other location this does nothing. The Corruptor and Exiled Princess need the same visit to the Arcane Abyss (The Corruptor at any status, Exiled Princess while Good).',
		'- Ash Paladin, how "you may cap incoming damage to 6" is played: while she is awake, each hit you take in a combat (from a monster or from players) is worked out as usual, with every reduction, deflection and halving first; if more than 6 damage is left, you take 6. It is applied for you every time, with no card to answer. A hit of 6 that empties your Barrier still corrupts you.',
		'- Star Aligner, how her text is played: in every combat you are in while she is awake, add up the values your side\'s attack dice show (the dice alone, after rerolls, before any bonus; in a monster fight your side is you, in a combat between players it is every player on your side). If that sum is even, the damage of your side\'s attack dice is doubled: each player of your side deals what their own dice show once more. Flat bonuses (from classes, Guardians and other cards) are NOT doubled. If the sum is odd, nothing changes. About half of all rolls are even.',
		'- Raged Berserker, how her text is played: a combat is resolved in one step, so you choose ahead. In each Awakening phase while she is awake you get a card: "roll my initiative dice as usual" or "do not roll my initiative dice: deal 3 more damage". Your answer holds for all your combats (monsters and players) until you answer the card again; without an answer you roll. While it is "do not roll", your dice give 0 initiative in every combat (initiative from another card still counts; in a combat between players you add nothing to your side) and you deal 3 more damage in it.',
		'- Class abilities trigger at breakpoints of your count of that class among awake spirits plus placed Spirit Augments (texts below).',
		`- Origin names (Forest Region, Water Region, Fire Region, Mountain Region, Sun, Moon) name spirit origins and their runes, never places: the only places you can go to are the four locations under "Locations and their actions" (the ${LOCATION_LABEL['Fire Region']} location is not the Forest Region origin).`,
		`- Origins count every spirit you hold of that origin, awake or not. When you Cultivate, for each origin: ${Object.values(ORIGIN_REWARDS)[0].runeAt}+ spirits → 1 rune of that origin (more spirits of the origin give no more; ${[...Object.keys(ORIGIN_REWARDS), ...Object.keys(RUNE_ONLY_ORIGINS)].join(', ')}). A Sun Rune or Moon Rune is a basic rune: it pays any "Any Rune" cost; it is never a choice of an "Any basic rune" gain. Other origins give nothing. Cultivate also fires On Cultivate class effects and does nothing else: it never adds spirits; only summoning raises an origin count.`,
		'- A Spirit Augment adds one class trait to a spirit (you choose the class when you place it; 1 augment per spirit). Augments not placed by the end of the round are lost (except the reserve of Petra).',
		`- Full board: when all ${MAX_SPIRITS} of your slots hold spirits, a summon may replace one of your spirits (your choice). The replaced spirit is discarded: it goes back to its bag, its augment is lost and its discard effects fire.`,
		''
	].join('\n');
}

function schemaText(schema: unknown): string {
	if (!Array.isArray(schema)) return '';
	return schema
		.map((tier: { count?: unknown; effects?: { description?: string }[] }) => {
			const text = (tier.effects ?? [])
				.map((e) => e.description?.trim())
				.filter(Boolean)
				.join(' ');
			return `(${String(tier.count ?? '?')}) ${text}`;
		})
		.join(' ');
}

function cardText(catalog: PlayCatalog): string {
	const lines: string[] = [
		'# CARD TEXT (generated from the game catalog)',
		'',
		'## Locations and their actions'
	];
	for (const line of destinationSummaries(catalog)) lines.push(`- ${line}`);

	lines.push('', '## Monster decks');
	for (const difficulty of [1, 2, 3] as const) {
		const cards = (catalog.monsters ?? []).filter((m) => !m.permanent && monsterDifficulty(m, catalog) === difficulty);
		if (!cards.length) continue;
		const barrier = cards.map((m) => m.barrier);
		const damage = cards.map((m) => m.damage);
		const vp = cards.map((m) =>
			buildMonsterRewards(m.rewardTrack).reduce(
				(s, o) => s + (o.effect.type === 'vp' ? o.effect.amount : 0),
				0
			)
		);
		lines.push(
			`- Difficulty ${difficulty}: ${cards.length} cards; Barrier ${Math.min(...barrier)}-${Math.max(...barrier)}; damage ${Math.min(...damage)}-${Math.max(...damage)}; VP per kill ${Math.min(...vp)}-${Math.max(...vp)}.`
		);
	}

	const permanent = (catalog.monsters ?? []).find((m) => m.permanent);
	if (permanent) {
		const rewards = buildMonsterRewards(permanent.rewardTrack);
		const vp = rewards.reduce(
			(s, o) => s + (o.effect.type === 'vp' ? o.effect.amount : 0),
			0
		);
		lines.push(
			`- Permanent monster "${permanent.name}": Barrier ${permanent.barrier}, damage ${permanent.damage}, ${rewards.length > 1 ? `each kill gives ONE of these, your choice: ${rewards.map((o) => o.label).join(' OR ')}` : `${vp} VP per kill plus its other rewards`}. It is in no deck. There is ONE such card, and TWO in a game of four players: instead of drawing from a deck you may take one into your hand when one is free and your hand is empty (that is your draw of the visit), then fight it like any card. A player holds at most one. While every such card is in a hand, nobody else can take one; a card is available again when its holder defeats it (or gives it up for a drawn card). Because it always comes back, empty decks do not end the game.`
		);
	}

	const used = new Set<string>();
	for (const spirit of catalog.spirits)
		for (const name of Object.keys(spirit.classes ?? {})) used.add(name);
	lines.push('', '## Classes (count in brackets → effect)');
	for (const klass of catalog.classes) {
		if (!used.has(klass.name)) continue;
		const text = schemaText(klass.effectSchema);
		if (text) lines.push(`- ${klass.name}: ${text}`);
	}

	lines.push('', '## Spirits (name; cost; origin; classes; awaken cost)');
	for (const spirit of catalog.spirits) {
		const origin = Object.keys(spirit.origins ?? {}).join('/') || 'none';
		const classes = Object.entries(spirit.classes ?? {})
			.map(([n, c]) => (c > 1 ? `${listedName(n)}×${c}` : listedName(n)))
			.join(', ');
		const awaken = !spirit.awaken
			? 'none'
			: spirit.awaken.kind === 'text'
				? `"${spirit.awaken.text}"`
				: spirit.awaken.mats.map((m) => `${m.count}× ${m.name}`).join(' + ');
		lines.push(`- ${spirit.name}; ${spirit.cost}; ${origin}; ${classes || '-'}; ${awaken}`);
	}
	return lines.join('\n');
}

const ANSWER_FORMAT = [
	'',
	'# HOW TO ANSWER',
	'Each turn you get the pace (round, your VP, VP per round still needed), your view of the table, recent events, sometimes ENGINE FACTS, and a numbered list of legal actions (ids like a1, a2, …). Choose exactly one.',
	"ENGINE FACTS are computed by the game engine on a copy of your current state: for each destination, what each location action would do for you now or the engine's reason why it is not possible; for monster cards, trial fights with practice dice rolls (not the real future rolls). They are facts, not advice.",
	'Reply with ONE JSON object and nothing else: {"action": "<id>", "reason": "<1-3 short sentences>"}'
].join('\n');

export function buildRulesBrief(catalog: PlayCatalog): string {
	return `${coreRules(catalog)}\n${cardText(catalog)}\n${ANSWER_FORMAT}\n`;
}

export function sha256(text: string): string {
	return createHash('sha256').update(text).digest('hex');
}
