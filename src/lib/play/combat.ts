import { EMBERS, taronDamage, isGuardian } from './guardians';
import { beforeNavigationPowerCombat, afterNavigationPowerCombat } from './navigationPowerEffects';
/**
 * Combat resolution (pure). Currently covers Arcane Abyss monster combat, fought
 * by each player independently. PvP reuses the same damage/corruption primitives
 * (P2).
 *
 * Determinism: all rolls come from the seeded RNG carried in game state, so a
 * combat replays identically and is unit-testable.
 */

import type {
	CombatSide,
	CombatState,
	MonsterOutcome,
	MonsterState,
	PlayCatalog,
	PrivatePlayerState,
	PublicGameState,
	DiceTier,
	SeatColor
} from './types';
import { STATUS_LADDER, setCorruptionDiscardObligation } from './types';
import { nextInt, nextId } from './rng';
import { applyTrigger, awakenedClassCounts } from './effects/apply';
import { applyStatusChange } from './effects/status';
import { applyCorruptionEffects } from './effects/corruption';
import { ABYSS_SUMMON_ICON } from './locationInteractions';
import type { EffectCombatInfo } from './effects/context';
import { AWAKEN_PROGRESS_KEYS, recordCombatAwakenProgress } from './effects/awakenHandlers';
import { placedAugmentTotal } from './augments';
import { SHADOW_FIGHTER_NO_INITIATIVE_DAMAGE } from './effects/classes/darkFighter';
import { zarekDamage } from './effects/classes/adaptiveFighter';
import { feralMonsterTieDamage } from './effects/classes/feral';
import { FIRETAIL_DAMAGE } from './effects/classes/firetail';
import { FIRE_QUEEN_PER_ARCANE, awakenedArcaneCount } from './effects/classes/golemOfWishes';
import { HUNTER_MONSTER_DAMAGE } from './effects/classes/hunter';
import { SOLAR_GUARDIAN_PER_SUN_SPIRIT, sunSpiritCount } from './effects/classes/ancientMagus';
import {
	difficulty3DamageReduction,
	difficulty2Enraged,
	enragedKills,
	monsterDamageAgainst,
	monsterFightContext,
	INITIATIVE_DIE_SIDES,
	MONSTER_INITIATIVE_HITS,
	initiativeHits,
	MONSTER_HAND_LIMIT,
	PRINCE_DAMAGE,
	SACRIFICE_MAX,
	IVERN_INITIATIVE_DAMAGE,
	BERSERKER_NO_INITIATIVE_DAMAGE,
	MYSTIC_INITIATIVE,
	MYSTIC_INITIATIVE_AT
} from './rules';

/**
 * Per-combat effect flags that class effects (`inCombat`/`onTakeDamage`) set and
 * the combat primitives read. They MUST be cleared at the start of every combat so
 * a bonus/deflect granted in one fight never leaks into the next. `fightMonster`
 * and the PvP path both call this before any roll fires.
 */
export function resetCombatFlags(player: PrivatePlayerState): void {
	player.combatDamageBonus = 0;
	player.deflect = 0;
	player.damageReduction = 0;
	player.combatDamageMultiplier = 1;
	player.attackRollAdvantage = false;
	player.halveIncoming = false;
	player.skipTakeDamage = false;
	player.alwaysAttackFirst = false;
	player.combatInitiativeBonus = 0;
	player.skipInitiativeRoll = false;
	player.incomingDamageCap = undefined;
	player.attackRollSum = undefined;
	player.rerollAttackDice = false;
	player.combatValueThisFight = undefined;
	// No class gives initiative: it is the initiative die, rolled at the start of each combat.
	player.initiative = 0;
	// `stunImmune` is a per-combat passive granted by inCombat effects (Sharpshooter);
	// clear it so it does not persist into a later combat where the class is absent.
	player.stunImmune = false;
	// `stunned` is a per-combat knockout (zero barrier / corrupted); never leaks out.
	player.stunned = false;
}

/**
 * Mystic (2): "You may reroll your initiative dice once in combat" (Michael, 2026-12-14; it replaces
 * "at least 1 initiative against a monster"). Every combat, against monsters and players. A die that
 * shows the player's status is never rolled again and a die that does not is always rolled again, once:
 * that is the best use of the reroll in every case, since more initiative never hurts. So it needs no card.
 * Fire Salamander gives the same reroll (Michael, 2026-12-21: "fire salamander should be able to reroll
 * your initiative dice and your attack dice"). The two do not add up: the dice are rolled again once.
 */
export function hasInitiativeReroll(player: PrivatePlayerState): boolean {
	return initiativeRerollSource(player) !== null;
}

/**
 * Mystic (5) — "In [Combat], gain 1 initiative." (Michael, 2026-12-26.) With 5 or more Mystic
 * traits awake (spirits and placed Spirit Augments), the player has 1 more initiative in every
 * combat, monster or players, on top of what the initiative dice give. Like the other Mystic
 * levels it is done by the engine, here, and not by a class effect.
 */
export function mysticInitiative(player: PrivatePlayerState): number {
	return (awakenedClassCounts(player)['Mystic'] ?? 0) >= MYSTIC_INITIATIVE_AT ? MYSTIC_INITIATIVE : 0;
}

/** Add the Mystic (5) initiative to a player's combat, after the `inCombat` effects. */
function applyMysticInitiative(player: PrivatePlayerState, log: string[], who: string): void {
	const more = mysticInitiative(player);
	if (more <= 0) return;
	player.combatInitiativeBonus = (player.combatInitiativeBonus ?? 0) + more;
	log.push(`Mystic (5): ${who} ${who === 'you' ? 'gain' : 'gains'} ${more} initiative.`);
}

/** The class that gives this player the initiative reroll, for the log and the players' view. */
export function initiativeRerollSource(player: PrivatePlayerState): 'Mystic (2)' | 'Fire Salamander' | null {
	const counts = awakenedClassCounts(player);
	if ((counts['Mystic'] ?? 0) >= 2) return 'Mystic (2)';
	if ((counts['Fire Salamander'] ?? 0) >= 1) return 'Fire Salamander';
	return null;
}

/** What rolling a die of these faces again adds on average when every side below the die's average
 *  is rolled again once (Fire Salamander's attack reroll, used as well as it can be). */
export function rerollGain(faces: number[]): number {
	const mean = faces.reduce((a, b) => a + b, 0) / faces.length;
	return faces.reduce((sum, face) => sum + (face < mean ? mean - face : 0), 0) / faces.length;
}

/** Initiative dice this player rolls in a combat: the one every player has, plus the ones gained for good. */
export function initiativeDiceOf(player: Pick<PrivatePlayerState, 'extraInitiativeDice'>): number {
	return 1 + Math.max(0, Math.floor(player.extraInitiativeDice ?? 0));
}

/**
 * Roll this player's initiative dice and return how many of them show the player's status. Every
 * player has ONE die (Michael, 2026-11-26); a Paladin's owner has more (Michael, 2026-11-28: "paladin
 * should gain 1 initiative dice permanently when awakened"). A die has 12 sides; how many of them show
 * a status depends on the status at the start of the combat (`initiativeHits`: Pure 8, Tainted 6,
 * Corrupt 4, Fallen 2: the sides 1 to that number). Each die that shows it is 1 initiative. With
 * Mystic (2) or Fire Salamander every die that does not show it is rolled again, once
 * ({@link hasInitiativeReroll}).
 * The sides rolled stay on the player for the records (a die rolled again: its second side). `who`
 * starts the log line ("You roll" / "Red rolls"); the line of the first die keeps its wording, a
 * further die says "another".
 */
export function rollInitiativeDice(
	state: PublicGameState,
	player: PrivatePlayerState,
	catalog: unknown,
	log: string[],
	who: string
): number {
	// Raged Berserker: "you may choose to not roll your initiative dice". No die is rolled: 0
	// initiative from the dice (initiative from another card is added by the caller).
	if (player.skipInitiativeRoll) {
		const name = who.replace(/ rolls?$/, '');
		log.push(`${name} ${name === 'You' ? 'do' : 'does'} not roll the initiative dice (Raged Berserker): 0 initiative from the dice.`);
		player.initiativeRoll = undefined;
		player.initiativeRolls = [];
		return 0;
	}
	const needs = initiativeHits(player.statusLevel ?? 0);
	const status = STATUS_LADDER[Math.min(3, Math.max(0, player.statusLevel ?? 0))];
	const rolls: number[] = [];
	const line = (verb: string, die: number, roll: number) =>
		`${verb} ${die === 0 ? 'the' : 'another'} initiative die: ${roll} (${status} is on sides 1 to ${needs} of ${INITIATIVE_DIE_SIDES}) — ${roll <= needs ? `shows ${status}, 1 initiative` : `does not show ${status}`}.`;
	for (let die = 0; die < initiativeDiceOf(player); die += 1) {
		const roll = 1 + nextInt(state.rng, INITIATIVE_DIE_SIDES);
		rolls.push(roll);
		log.push(line(who, die, roll));
	}
	if (hasInitiativeReroll(player) && rolls.some((roll) => roll > needs)) {
		log.push(`${initiativeRerollSource(player)}: the initiative dice that do not show the status are rolled again, once.`);
		// "You roll" → "You reroll", "Red rolls" → "Red rerolls".
		const again = who.replace(/ roll(s?)$/, ' reroll$1');
		for (let die = 0; die < rolls.length; die += 1) {
			if (rolls[die] <= needs) continue;
			rolls[die] = 1 + nextInt(state.rng, INITIATIVE_DIE_SIDES);
			log.push(line(again, die, rolls[die]));
		}
	}
	player.initiativeRoll = rolls[0];
	player.initiativeRolls = rolls;
	return rolls.filter((roll) => roll <= needs).length;
}

/** One player's initiative dice: true when at least one of them shows the player's status. See {@link rollInitiativeDice}. */
export function rollInitiativeDie(
	state: PublicGameState,
	player: PrivatePlayerState,
	catalog: unknown,
	log: string[],
	who: string
): boolean {
	return rollInitiativeDice(state, player, catalog, log, who) > 0;
}

/**
 * The seat/state plumbing the `onTakeDamage` trigger needs. When present,
 * {@link takeDamage} fires the trigger BEFORE applying damage so class effects can
 * set reductions / halving / skip flags for this hit.
 */
export interface TakeDamageContext {
	state: PublicGameState;
	seat: SeatColor;
	catalog?: PlayCatalog;
	/** The opposing seat (PvP) — read by Bastion to compare initiative. */
	opponent?: SeatColor;
	/** The opposing SIDE's pooled initiative (group Encounter). Bastion prefers this
	 *  over the single representative seat's initiative so it judges the whole side. */
	opponentInitiative?: number;
	/** A monster deals this hit (fightMonster). */
	vsMonster?: boolean;
}

/** The faces of the attack dice: Basic averages 0.33, Enchanted 0.5, Exalted 1.5, Arcane 2 (wide swings). */
export const DICE_TIER_FACES: Record<DiceTier, number[]> = {
	basic: [0, 0, 0, 0, 1, 1],
	enchanted: [0, 0, 0, 1, 1, 1],
	exalted: [1, 1, 1, 2, 2, 2],
	arcane: [0, 0, 1, 3, 3, 5]
};

export interface FightResult {
	playerDamage: number;
	attacked: boolean;
	monsterOutcome: MonsterOutcome;
	monsterDamage: number;
	barrierLost: number;
	corrupted: boolean;
	killed: boolean;
	/** The player's initiative in this fight. */
	initiative: number;
	/** What the monster's initiative die gave in this fight: 1 or 0. */
	monsterInitiative: number;
	/** True when the player had more initiative than the monster and attacked before it. */
	attackedFirst: boolean;
	/**
	 * VP granted directly by the fight. Always 0 now — defeating a monster opens a
	 * reward selection (`pendingReward`) where the player claims VP and other
	 * rewards from the monster's reward track instead of a flat kill bonus.
	 */
	vpGained: number;
	log: string[];
	/**
	 * Snapshot of the card as it was fought (ending Barrier; 0 on a kill). The reward
	 * selection and the combat record read THIS, because a kill removes the card from the hand.
	 */
	fought: MonsterState | null;
}

function rollTier(state: PublicGameState, tier: DiceTier): number {
	const faces = DICE_TIER_FACES[tier];
	return faces[nextInt(state.rng, faces.length)];
}

/**
 * Apply `amount` damage to a player: flip barrier tokens to broken barrier; if the damage
 * reduces the player's barrier to ZERO (all tokens flipped to the broken barrier
 * side / 0 barrier), the player Corrupts (status drops one step and all barriers
 * are restored). Returns whether corruption happened.
 */
export function takeDamage(
	player: PrivatePlayerState,
	amount: number,
	ctx?: TakeDamageContext,
	log?: string[],
	/** Catalog for the corruption effects when `ctx` has none. */
	rulesCatalog?: unknown,
	/** `sacrificeCap`: a corruption from this hit owes at most this. `unreducible`: nothing reduces,
	 *  halves, deflects or prevents it (no `onTakeDamage` trigger); it still corrupts at 0 Barrier. */
	opts?: { sacrificeCap?: number; unreducible?: boolean }
): { corrupted: boolean; barrierLost: number; discarded: number; deflected: number } {
	// Fire the onTakeDamage trigger BEFORE applying, so class effects (Aquamaiden,
	// Firekeeper, Bastion, Guardian) can set reductions / halve / skip flags for
	// this hit. The incoming `amount` is exposed via combat.dealt so handlers that
	// branch on the raw hit (Guardian) can see it.
	// Reductions that onTakeDamage effects add (Warden, Shieldbearer) are for THIS hit only:
	// the combat-wide reduction (inCombat: Titan, Monk, …) is restored after the hit.
	const combatReduction = player.damageReduction ?? 0;
	const unreducible = opts?.unreducible === true;
	if (ctx && !unreducible) {
		const combat: EffectCombatInfo = {
			dealt: amount,
			overkill: 0,
			killed: false,
			opponent: ctx.opponent,
			opponentInitiative: ctx.opponentInitiative,
			...(ctx.vsMonster ? { vsMonster: true } : {})
		};
		applyTrigger(ctx.state, ctx.seat, 'onTakeDamage', log ?? [], {
			catalog: ctx.catalog,
			combat,
			opponent: ctx.opponent
		});
	}

	// A cap on this hit (Ash Paladin) is for this hit only, like the reductions above.
	const damageCap = unreducible ? undefined : player.incomingDamageCap;
	player.incomingDamageCap = undefined;

	// Guardian: skip the take-damage step entirely (it would have corrupted).
	if (!unreducible && player.skipTakeDamage) {
		player.damageReduction = combatReduction;
		return { corrupted: false, barrierLost: 0, discarded: 0, deflected: 0 };
	}

	// Mitigation primitives (default 0 ⇒ no change): reduce + deflect before barriers.
	// DEFLECTED damage is not just absorbed — it is dealt BACK to the opponent
	// (Michael's ruling, 2026-07-03): the caller receives `deflected` and applies it
	// (fightMonster counts it as damage dealt to the monster this combat; the PvP
	// strike hits the attacking side's representative). Reduction soaks first; only
	// damage that would have landed can be deflected.
	const deflected = unreducible
		? 0
		: Math.min(player.deflect ?? 0, Math.max(0, amount - (player.damageReduction ?? 0)));
	const mitigation = unreducible ? 0 : (player.damageReduction ?? 0) + (player.deflect ?? 0);
	player.damageReduction = combatReduction;
	amount = Math.max(0, amount - mitigation);
	// 'Elk Guardian': halve the (post-reduction) incoming damage, rounding up.
	if (!unreducible && player.halveIncoming) amount = Math.ceil(amount / 2);
	// Ash Paladin: "after all damage reduction is applied, you may cap incoming damage to 6."
	// Last of all, so it sees what the reductions, the deflection and the halving left.
	if (damageCap !== undefined && amount > damageCap) {
		log?.push(`Incoming damage capped at ${damageCap} (it was ${amount}).`);
		amount = damageCap;
	}
	if (amount <= 0) return { corrupted: false, barrierLost: 0, discarded: 0, deflected };
	const barrierBefore = player.barrier;
	const barrierLost = Math.min(barrierBefore, amount);
	player.barrier = Math.max(0, barrierBefore - amount);
	player.brokenBarrier = Math.max(0, player.maxBarrier - player.barrier);

	// Corruption fires when the hit empties the barrier — all tokens are now on the
	// broken barrier side (0 barrier). NOT on "overkill" (damage strictly exceeding barrier): being
	// ground down to EXACTLY zero must corrupt too, and a hit that only dents the barrier must not.
	// `player.barrier` was just clamped on the line above, so this is the post-hit value.
	const corrupted = player.barrier === 0;
	if (corrupted) {
		const oldStatus = player.statusLevel;
		player.statusLevel = Math.min(STATUS_LADDER.length - 1, player.statusLevel + 1);
		player.statusToken = STATUS_LADDER[player.statusLevel];
		// Corruption INSTANTLY restores all barrier (flip broken barrier back to barrier side) — then
		// bills the escalating SACRIFICE: bump the corruption counter and owe that many forced
		// spirit discards (1st corruption sheds 1, 2nd 2, 3rd 3, …; accumulates across one
		// exchange). The owner picks which spirits to shed; the deadline drain auto-resolves any
		// remainder. This is the single corruption site for combat.
		player.barrier = player.maxBarrier;
		player.brokenBarrier = 0;
		player.corruptionCount = (player.corruptionCount ?? 0) + 1;
		applyCorruptionEffects(player, log, {
			wasFallen: oldStatus === STATUS_LADDER.length - 1,
			catalog: ctx?.catalog ?? rulesCatalog
		});
		const sacrificeCap = opts?.sacrificeCap;
		const vpCharged = setCorruptionDiscardObligation(player, undefined, {
			wasFallen: oldStatus === STATUS_LADDER.length - 1,
			vpBelowZero: true,
			...(sacrificeCap != null ? { maxOwed: sacrificeCap } : {}),
			maxCount: SACRIFICE_MAX
		});
		if (sacrificeCap != null && (player.corruptionCount ?? 0) > sacrificeCap) {
			log?.push(
				`Evil attacker: this corruption costs at most ${sacrificeCap} sacrifice${sacrificeCap === 1 ? '' : 's'}.`
			);
		}
		if (vpCharged > 0) {
			log?.push(
				`Corruption while Fallen: ${vpCharged} owed sacrifice${vpCharged === 1 ? '' : 's'} could not be paid in spirits — ${vpCharged} VP lost instead.`
			);
		}
		// onStatusChange: record the crossed thresholds + fire the trigger (only when
		// we have the state/seat plumbing — `ctx` is absent for bare-player tests).
		if (ctx && player.statusLevel !== oldStatus) {
			applyStatusChange(ctx.state, ctx.seat, oldStatus, player.statusLevel, ctx.catalog, log ?? []);
		}
	}
	// `discarded` is retained for caller back-compat but is always 0 now: corruption no
	// longer auto-trims spirits here — it queues a forced player-chosen discard instead.
	return { corrupted, barrierLost, discarded: 0, deflected };
}

/**
 * Total attack damage from a player's dice pool (rolled via the seeded RNG),
 * plus any flat `combatDamageBonus` (default 0 ⇒ no change). This is the single
 * source of a player's dealt damage, so `fightMonster` inherits the bonus
 * through this call rather than re-adding it.
 */
export function rollAttack(
	state: PublicGameState,
	player: PrivatePlayerState,
	catalog?: unknown
): number {
	const rollOnce = (): number => {
		let total = 0;
		for (const die of player.attackDice) {
			let face = rollTier(state, die.tier);
			// Fire Salamander: "you may reroll your attack dice once". The game rolls again each die
			// that shows less than that die's average (a 0 on every die, also a 1 on an Exalted or an
			// Arcane die): the best use of the reroll for the damage. The second side stands.
			if (player.rerollAttackDice) {
				const faces = DICE_TIER_FACES[die.tier];
				if (face < faces.reduce((a, b) => a + b, 0) / faces.length) face = rollTier(state, die.tier);
			}
			total += face;
		}
		return total;
	};
	// Assassin (Space Invader) rolls the whole attack twice and keeps the higher
	// total ("roll twice, take the higher roll"). Default ⇒ a single roll.
	const total = player.attackRollAdvantage ? Math.max(rollOnce(), rollOnce()) : rollOnce();
	// What the dice alone show (Star Aligner counts whether it is even).
	player.attackRollSum = total;
	// Flat bonus (combatBonus / Woundreaver) added to the rolled dice, then the
	// whole sum scaled by the per-combat multiplier (Paladin's odd-barrier
	// doubling). Default multiplier is 1 ⇒ no change.
	const withBonus = total + (player.combatDamageBonus ?? 0);
	const value = withBonus * (player.combatDamageMultiplier ?? 1);
	player.combatValueThisFight = value;
	return value;
}

/**
 * Star Aligner — "In [Combat], when your side's rolled attack dice values sum to an even number,
 * double your side's dice damage." (Michael, 2026-12-26: "double your side's total damage";
 * 2026-12-27: "star aligner should only double dice damage".)
 * `side` are the players of one side of a combat that have rolled: the one player of a monster
 * fight, or every player of a side in a combat between players. True when a player of the side
 * has Star Aligner awake and the values all the side's attack dice show add up to an even number.
 * The caller adds, for each player of the side, what that player's dice showed once more
 * ({@link starAlignerDiceDamage}): the dice count twice, flat bonuses once.
 * READINGS, NOT HIS WORDS: the dice values are what the dice show after rerolls, before any bonus;
 * 0 is even (then there is nothing to double); with two Star Aligners on a side the dice are doubled once.
 */
export function starAlignerDoubles(side: PrivatePlayerState[]): boolean {
	if (!side.some((p) => (awakenedClassCounts(p)['Star Aligner'] ?? 0) > 0)) return false;
	const sum = side.reduce((total, p) => total + (p.attackRollSum ?? 0), 0);
	return sum % 2 === 0;
}

/** Star Aligner: the damage one player's attack dice add when they are doubled: what the dice showed, times the
 *  player's damage multiplier of this combat (1 unless a card changed it), as the first count of the dice. */
function starAlignerDiceDamage(player: PrivatePlayerState): number {
	return (player.attackRollSum ?? 0) * (player.combatDamageMultiplier ?? 1);
}

/** The sum of the values the attack dice of `side` show, for the log. */
function attackDiceSum(side: PrivatePlayerState[]): number {
	return side.reduce((total, p) => total + (p.attackRollSum ?? 0), 0);
}

/** One part of a player's average attack: a class or power and what it adds. */
export interface AttackPart {
	/** The class or power that gives it. */
	source: string;
	amount: number;
	/** Only for a part that is not in the total: when it applies. */
	when?: string;
	/** `when` in two or three words, for the info row ("vs a monster"). */
	short?: string;
}

/** A player's average attack and where it comes from. See {@link attackAverage}. */
export interface AttackAverage {
	/** Mean of the attack dice alone. */
	dice: number;
	/** What classes and powers add in every combat; all of it is in `total`. */
	parts: AttackPart[];
	/** 2 while Guardians' Accord is in use this round, else 1. */
	multiplier: number;
	/** Average damage of one attack in any combat: (dice + parts) x multiplier. */
	total: number;
	/** More damage that needs a condition (a monster, the initiative, …); not in `total`. */
	situational: AttackPart[];
}

/**
 * The average damage of one attack by this player as the board stands now, with every class that
 * adds damage in every combat (Michael, 2026-11-28: "make sure the titan class or any damage
 * increasing class properly shows in the avg damage"). It follows `rollAttack` and the `inCombat`
 * handlers:
 *  - the mean of each attack die;
 *  - Fire Salamander: a die that shows less than its average is rolled again once ({@link rerollGain});
 *  - Fire Queen +2 for each awakened Arcane spirit; Beast +1 for each Beast trait; Mountain Goat +1 for each placed Spirit Augment;
 *  - a power in use this round: Battle Fury's 2 Arcane dice, Guardians' Accord's doubling.
 * Damage that needs a condition is listed in `situational` and is not in the total: Hunter
 * (a monster), Firetail (another player at the location), Hero Ivern and Shadow Fighter (at least
 * 1 initiative). Sentinel's discard is a choice and is not listed.
 */
export function attackAverage(player: PrivatePlayerState): AttackAverage {
	const counts = awakenedClassCounts(player);
	const has = (cls: string) => (counts[cls] ?? 0) >= 1;
	const tiers: DiceTier[] = (player.attackDice ?? []).map((die) => die.tier);
	const power = player.navigationPowerCombatEnabled ? player.navigationPower : undefined;
	// Battle Fury adds its two Arcane dice when the fight starts; count them before that.
	const furyDice = power === 'battle-fury' && !player.navigationPowerTemporaryDice?.length ? 2 : 0;
	let dice = 0;
	let reroll = 0;
	for (const tier of tiers) {
		const faces = DICE_TIER_FACES[tier];
		const mean = faces.reduce((a, b) => a + b, 0) / faces.length;
		dice += mean;
		reroll += rerollGain(faces);
	}
	const arcane = DICE_TIER_FACES.arcane;
	const arcaneMean = arcane.reduce((a, b) => a + b, 0) / arcane.length;
	const arcaneReroll = rerollGain(arcane);

	const parts: AttackPart[] = [];
	const add = (source: string, amount: number) => {
		if (amount > 0) parts.push({ source, amount });
	};
	if (has('Fire Salamander')) add('Fire Salamander', reroll + furyDice * arcaneReroll);
	// Fire Queen: 2 more damage for every awakened Arcane spirit (herself too), in every combat.
	if (has('Fire Queen')) add('Fire Queen', awakenedArcaneCount(player) * FIRE_QUEEN_PER_ARCANE);
	if (has('Fire Assassin')) add('Fire Assassin', PRINCE_DAMAGE);
	add('Beast', counts['Beast'] ?? 0);
	if (has('Mountain Goat')) add('Mountain Goat', placedAugmentTotal(player));
	// Solar Guardian: 1 more damage for every awake Sun spirit, in every combat.
	if (has('Solar Guardian')) add('Solar Guardian', sunSpiritCount(player) * SOLAR_GUARDIAN_PER_SUN_SPIRIT);
	add('Battle Fury', furyDice * arcaneMean);
	// Hero Zarek: 2 more damage while the player has all 10 attack dice.
	if (has('Hero Zarek')) add('Hero Zarek', zarekDamage(player, counts['Hero Zarek'] ?? 0));
	// The guardian's own damage: Taron's Sun and Moon spirits, Embers' runes discarded this round.
	add('Taron', taronDamage(player));
	if (isGuardian(player, EMBERS)) add('Embers', player.embersDamageThisRound ?? 0);

	const situational: AttackPart[] = [];
	if (has('Hero Ivern'))
		situational.push({ source: 'Hero Ivern', amount: IVERN_INITIATIVE_DAMAGE, when: 'with at least 1 initiative', short: 'with initiative' });
	if (has('Snow Hunter'))
		situational.push({ source: 'Snow Hunter', amount: HUNTER_MONSTER_DAMAGE, when: 'against a monster', short: 'vs a monster' });
	if (has('Fire Fox'))
		situational.push({ source: 'Fire Fox', amount: FIRETAIL_DAMAGE, when: 'with another player at your location', short: 'player at your location' });
	if (has('Raged Berserker'))
		situational.push({ source: 'Raged Berserker', amount: BERSERKER_NO_INITIATIVE_DAMAGE, when: 'if you do not roll your initiative dice', short: 'no initiative roll' });
	if (has('Shadow Fighter'))
		situational.push({ source: 'Shadow Fighter', amount: SHADOW_FIGHTER_NO_INITIATIVE_DAMAGE, when: 'with 0 initiative', short: 'no initiative' });

	const multiplier = power === 'guardians-accord' ? 2 : 1;
	const total = (dice + parts.reduce((sum, part) => sum + part.amount, 0)) * multiplier;
	return { dice, parts, multiplier, total, situational };
}

/** {@link attackAverage} as "Titan +6, Beast +1" and "Hunter +4 against a monster" for a tooltip. */
export function attackAverageText(average: AttackAverage): { included: string; situational: string } {
	const amount = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
	return {
		included: [
			...average.parts.map((part) => `${part.source} +${amount(part.amount)}`),
			...(average.multiplier !== 1 ? [`Guardians' Accord x${average.multiplier}`] : [])
		].join(', '),
		situational: average.situational
			.map((part) => `${part.source} +${amount(part.amount)} ${part.when}`)
			.join(', ')
	};
}

/** {@link attackAverage} as one sentence for a tooltip or a screen reader. */
export function attackAverageTitle(average: AttackAverage): string {
	const text = attackAverageText(average);
	return (
		`Average attack ${average.total.toFixed(1)}: dice ${average.dice.toFixed(1)}` +
		(text.included ? `, ${text.included}` : '') +
		'.' +
		(text.situational ? ` Not included: ${text.situational}.` : '')
	);
}

/**
 * Expected (average) total damage of a player's attack roll: {@link attackAverage}'s total. The
 * info row, the player list, the end screen and the AI seats' view all show this one number.
 */
export function expectedAttack(player: PrivatePlayerState, catalog?: unknown): number {
	return attackAverage(player).total;
}

type EncounterCombatant = { seat: SeatColor; player: PrivatePlayerState };

/**
 * Resolve a single group Encounter (PvP) exchange at one location.
 *
 * EVIL (the co-located Fallen aggressors) and GOOD (co-located non-Fallen players)
 * each pool their initiative and dice. Rules:
 *  • Higher TOTAL initiative side strikes first; EQUAL initiative → both strike at
 *    once: both sides always deal their damage, also a player the other side's hit corrupts
 *    (Michael, 2026-11-28), and nobody is stunned.
 *  • A side's TOTAL rolled damage hits EVERY opposing player in full — no splitting.
 *  • When one side strikes FIRST, a player it reduces to zero barrier OR corrupts is STUNNED
 *    (unless `stunImmune`) and cannot strike back this exchange.
 *  • Single exchange — faster side, then the slower side's survivors. No looping.
 *
 * Pure w.r.t. the seeded RNG (replayable). Mutates the participants; VP and awaken
 * progress for the Evil side are applied by the caller. Returns the CombatState for
 * the overlay.
 */
export function resolveEncounterCombat(
	state: PublicGameState,
	catalog: PlayCatalog | undefined,
	evilSeats: SeatColor[],
	goodSeats: SeatColor[]
): CombatState {
	const collect = (seats: SeatColor[]): EncounterCombatant[] =>
		seats
			.map((seat) => ({ seat, player: state.players[seat] }))
			.filter((c): c is EncounterCombatant => !!c.player);
	const evil = collect(evilSeats);
	const good = collect(goodSeats);

	// Clear per-combat flags, then fire `inCombat` for every participant so class
	// effects (initiative, combatBonus, deflect, stunImmune, …) land before any roll.
	// Each participant is threaded a representative opposing seat (first in seat order)
	// for effects that read the opponent (e.g. Bastion's initiative compare).
	const repGood = good[0]?.seat;
	const repEvil = evil[0]?.seat;
	// The combat log is built up-front so the pre-roll triggers below write into it —
	// otherwise class-buff lines (Beast's +dmg/+init, Paladin's doubling,
	// Assassin's +init) would be discarded and the PvP overlay would show damage
	// change with no explanation (PvE already threads its real log into inCombat).
	const log: string[] = [];
	for (const { player } of [...evil, ...good]) resetCombatFlags(player);
	// Every participant encounters an opposing player before the exchange. Effects
	// such as Infiltrator and Undercover receive a representative opposing seat.
	for (const { seat } of evil)
		applyTrigger(state, seat, 'onPlayerInteraction', log, { catalog, opponent: repGood });
	for (const { seat } of good)
		applyTrigger(state, seat, 'onPlayerInteraction', log, { catalog, opponent: repEvil });
	for (const { seat } of evil)
		applyTrigger(state, seat, 'inCombat', log, { catalog, opponent: repGood });
	for (const { seat } of good)
		applyTrigger(state, seat, 'inCombat', log, { catalog, opponent: repEvil });
	for (const { seat, player } of [...evil, ...good]) applyMysticInitiative(player, log, seat);
	// Fire Fox awakens by entering a combat with another player at the location (attacker or attacked).
	for (const { seat } of [...evil, ...good]) recordCombatAwakenProgress(state, seat);

	for (const { seat } of [...evil, ...good]) beforeNavigationPowerCombat(state, seat, true);
	// Every player rolls its initiative dice (one, more with a Paladin awakened); every die that hits is 1 initiative and a side's
	// initiative is the number of its dice that hit (Michael, 2026-11-27: "in 1 evil vs 2 good, then if
	// 2 good roll 1 initiative, then they will have 2"). "Gain the initiative if your side doesn't"
	// (Sudden Strike: the `alwaysAttackFirst` flag) makes a side with
	// none have 1. The side with more attacks first.
	const diceHit = new Map<SeatColor, number>();
	const sideInitiative = (group: EncounterCombatant[], label: string): number => {
		let hits = 0;
		for (const { seat, player } of group) {
			const own = rollInitiativeDice(state, player, catalog, log, `${seat} rolls`);
			diceHit.set(seat, own);
			// "Gain 1 initiative" (Exiled Princess) adds to what the dice gave.
			const more = player.combatInitiativeBonus ?? 0;
			if (more > 0) log.push(`${seat} gains ${more} initiative from an ability: ${own + more} in all.`);
			hits += own + more;
		}
		if (hits === 0 && group.some(({ player }) => player.alwaysAttackFirst)) {
			hits = 1;
			log.push(`${label} has 1 initiative through an ability.`);
		}
		for (const { player } of group) player.initiative = hits;
		if (group.length > 1) log.push(`${label} has ${hits} initiative in all.`);
		return hits;
	};
	const initE = sideInitiative(evil, 'Evil');
	const initG = sideInitiative(good, 'Good');
	// The initiative is known: abilities that need it (Hero Ivern, Shadow Fighter) land before the roll.
	for (const { seat } of evil) applyTrigger(state, seat, 'onInitiative', log, { catalog, opponent: repGood });
	for (const { seat } of good) applyTrigger(state, seat, 'onInitiative', log, { catalog, opponent: repEvil });

	const dealt = new Map<SeatColor, number>();
	const rolledSeats = new Set<SeatColor>();
	const corruptedSeats = new Set<SeatColor>();
	// Lock every combat value before the first strike (makes simultaneous combat
	// deterministic; Sentinel's discard bonus is already set at this point).
	const lockedRolls = new Map<SeatColor, number>();
	for (const { seat, player } of [...evil, ...good]) {
		lockedRolls.set(seat, rollAttack(state, player, catalog));
	}
	// Star Aligner: a side whose attack dice show an even sum counts its dice twice (not its flat bonuses).
	for (const [group, label] of [[evil, 'Evil'], [good, 'Good']] as const) {
		const players = group.map(({ player }) => player);
		if (!starAlignerDoubles(players)) continue;
		for (const { seat, player } of group) {
			const doubled = (lockedRolls.get(seat) ?? 0) + starAlignerDiceDamage(player);
			lockedRolls.set(seat, doubled);
			player.combatValueThisFight = doubled;
		}
		log.push(`Star Aligner: the attack dice of the ${label} side show ${attackDiceSum(players)} in all, an even number — the damage of its dice is doubled.`);
	}

	const rollSide = (group: EncounterCombatant[]): number => {
		let total = 0;
		for (const { seat, player } of group) {
			const r = lockedRolls.get(seat) ?? rollAttack(state, player, catalog);
			dealt.set(seat, r);
			rolledSeats.add(seat);
			total += r;
		}
		return total;
	};

	/** Apply one side's total damage to every defender; returns the largest Barrier loss. */
	const strike = (
		defenders: EncounterCombatant[],
		dmg: number,
		attackerRep: SeatColor | undefined,
		attackerInit: number,
		attackerLabel: string,
		defenderLabel: string,
		/** False when both sides attack at the same time: a corrupted player still deals its damage. */
		canStun = true
	): number => {
		log.push(`${attackerLabel} deals ${dmg} to each ${defenderLabel} player.`);
		let maxLost = 0;
		for (const { seat, player } of defenders) {
			const incoming = dmg;
			// opponentInitiative = the attacking SIDE's pooled total, so Bastion judges
			// against the whole side (not just the representative seat).
			const { corrupted, deflected, barrierLost } = takeDamage(
				player,
				incoming,
				{ state, seat, catalog, opponent: attackerRep, opponentInitiative: attackerInit },
				log,
				undefined
			);
			maxLost = Math.max(maxLost, barrierLost);
			if (corrupted) corruptedSeats.add(seat);
			// Deflected damage is dealt BACK to the attacking side's representative.
			// Applied without a trigger context so it cannot chain (a reflection is
			// never itself deflected — takeDamage only reports; callers reflect).
			if (deflected > 0 && attackerRep) {
				const attacker = state.players[attackerRep];
				if (attacker) {
					const bounce = takeDamage(attacker, deflected, undefined, log, catalog);
					if (bounce.corrupted) corruptedSeats.add(attackerRep);
					log.push(
						`${seat} deflects ${deflected} damage back at ${attackerRep}` +
							(bounce.corrupted ? ` — ${attackerRep} is corrupted!` : '.')
					);
				}
			}
			const attacksSimultaneously = !!player.stunImmune;
			if (!canStun) {
				if (corrupted) log.push(`${seat} is corrupted; its attack at the same time still lands.`);
			} else if ((corrupted || player.barrier === 0) && !attacksSimultaneously) {
				player.stunned = true;
				log.push(`${seat} is corrupted before attacking and does not attack.`);
			} else if (corrupted) {
				log.push(`${seat} is corrupted but still attacks at the same time.`);
			}
		}
		return maxLost;
	};

	// The same initiative (0 and 0 too): at the same time. No class breaks a tie (Paladin did until
	// 2026-11-28; it gives its owner another initiative die now).
	const tied = initE === initG;
	if (tied) {
		// Simultaneous: lock BOTH rolls (full rosters) before either hit lands.
		const dmgE = rollSide(evil);
		const dmgG = rollSide(good);
		log.push(`Both sides have ${initE} initiative — they attack at the same time.`);
		strike(good, dmgE, repEvil, initE, 'Evil', 'Good', false);
		strike(evil, dmgG, repGood, initG, 'Good', 'Evil', false);
	} else {
		const evilFaster = initE > initG;
		const first = evilFaster ? evil : good;
		const second = evilFaster ? good : evil;
		const firstRep = evilFaster ? repEvil : repGood;
		const secondRep = evilFaster ? repGood : repEvil;
		const firstInit = evilFaster ? initE : initG;
		const secondInit = evilFaster ? initG : initE;
		const firstLabel = evilFaster ? 'Evil' : 'Good';
		const secondLabel = evilFaster ? 'Good' : 'Evil';
		log.push(`${firstLabel} has more initiative (${firstInit} against ${secondInit}) and attacks first.`);
		strike(second, rollSide(first), firstRep, firstInit, firstLabel, secondLabel);
		// Only un-stunned members of the slower side strike back.
		const retaliators = second.filter(({ player }) => !player.stunned);
		if (retaliators.length > 0) {
			strike(first, rollSide(retaliators), secondRep, secondInit, secondLabel, firstLabel);
		} else {
			log.push(`Nobody on the ${secondLabel} side can attack.`);
		}
	}

	// Root Druid: each player who attacked dealt the damage of its own roll in this round.
	for (const { seat, player } of [...evil, ...good]) {
		if (rolledSeats.has(seat)) player.damageDealtThisRound = (player.damageDealtThisRound ?? 0) + (dealt.get(seat) ?? 0);
	}

	// Witch: give back the dice taken for this combat.
	for (const { player } of [...evil, ...good]) {
		for (const { fromSeat, die } of player.witchBorrowedDice ?? []) {
			const owner = state.players[fromSeat];
			const at = player.attackDice.findIndex((d) => d.instanceId === die.instanceId);
			if (at < 0 || !owner) continue;
			player.attackDice.splice(at, 1);
			owner.attackDice.push(die);
		}
		player.witchBorrowedDice = [];
	}
	// `onPlayerCorrupt` (no class uses it since 2026-12-05; Shadow Fighter did). One event for each player of
	// the other side who was corrupted in this combat, for every player who attacked.
	for (const [attackers, defenders] of [[evil, good], [good, evil]] as const) {
		const corruptedCount = defenders.filter((x) => corruptedSeats.has(x.seat)).length;
		for (const { seat } of attackers) {
			if (!rolledSeats.has(seat)) continue;
			for (let n = 0; n < corruptedCount; n++) applyTrigger(state, seat, 'onPlayerCorrupt', log, { catalog });
		}
	}

	for (const { seat } of evil)
		afterNavigationPowerCombat(
			state,
			seat,
			good.some((x) => corruptedSeats.has(x.seat)),
			true
		);
	for (const { seat } of good)
		afterNavigationPowerCombat(
			state,
			seat,
			evil.some((x) => corruptedSeats.has(x.seat)),
			true
		);
	const sideFor = (group: EncounterCombatant[], side: 'evil' | 'good'): CombatSide[] =>
		group.map(({ seat, player }) => ({
			seat,
			side,
			initiative: player.initiative ?? 0,
			...(player.initiativeRoll != null ? { initiativeRoll: player.initiativeRoll } : {}),
			...((player.initiativeRolls?.length ?? 0) > 1
				? { initiativeRolls: [...player.initiativeRolls!], initiativeDiceHit: diceHit.get(seat) ?? 0 }
				: {}),
			rolled: rolledSeats.has(seat),
			damageDealt: dealt.get(seat) ?? 0,
			stunned: !!player.stunned,
			corrupted: corruptedSeats.has(seat)
		}));

	return {
		id: nextId(state.rng, 'pvp'),
		kind: 'pvp',
		step: 'resolved',
		killed: false,
		sides: [...sideFor(evil, 'evil'), ...sideFor(good, 'good')],
		monster: null,
		log
	};
}

/** Damage still needed to defeat `monster`: its remaining Barrier (stored in `hp`). It persists
 *  between fights, so every hit any player lands brings the shared monster card closer to death. */
export function monsterBarrierLeft(monster: Pick<MonsterState, 'hp'>): number {
	return Math.max(0, monster.hp);
}

/** Older combat records identify a suppressed attack only by this line. */
export const LOG_CORRUPTED_BEFORE_ATTACK = 'You were corrupted before attacking, so you do not attack.';

/** The most initiative a monster can have: its one die gives 1 or 0 (rules.ts MONSTER_INITIATIVE_HITS; until
 *  2026-12-17 a monster always had 1: Michael, 2026-11-29, "monsters have 1 initiative"). */
export const MONSTER_INITIATIVE = 1;

/** Roll the monster's initiative die: 1 initiative on sides 1 to MONSTER_INITIATIVE_HITS, else 0. */
export function rollMonsterInitiative(state: PublicGameState, name: string, log: string[]): number {
	const roll = 1 + nextInt(state.rng, INITIATIVE_DIE_SIDES);
	const hit = roll <= MONSTER_INITIATIVE_HITS;
	log.push(
		`${name} rolls the monster initiative die: ${roll} (1 initiative on sides 1 to ${MONSTER_INITIATIVE_HITS} of ${INITIATIVE_DIE_SIDES}) — ${hit ? '1 initiative' : 'no initiative'}.`
	);
	return hit ? MONSTER_INITIATIVE : 0;
}

/**
 * Resolve one full monster fight for `seat`. The monster rolls its initiative die (1 or 0). The player rolls the
 * initiative dice and each die that hits is 1 initiative: with more than the monster the player
 * attacks first (a monster defeated by that attack does not attack), with the same the player
 * attacks at the same time, with less the monster attacks first. A player corrupted before
 * attacking cannot strike back unless they attack at the same time. The monster card in
 * the player's hand is PERSISTENT: damage lowers its Barrier and nothing resets between
 * combats, so the player can wear it down across fights and visits. On a kill
 * the player gains a reward pick and the card leaves the game at the round boundary.
 * Mutates state; returns a result for the UI.
 */
export function fightMonster(
	state: PublicGameState,
	seat: SeatColor,
	catalog?: PlayCatalog,
	handIndex = 0
): FightResult | null {
	const player = state.players[seat];
	const monster = player?.monsterHand?.[handIndex];
	if (!player || !monster) return null;
	// A Difficulty 3 card takes 2 less damage from a Corrupt player and 5 less from a Fallen player (rules.ts
	// difficulty3DamageReduction), at the status the player has at the start of the fight: a player whom this
	// fight corrupts keeps the reduction they started it with.
	const startStatus = Math.min(3, Math.max(0, player.statusLevel ?? 0));
	// Both are fixed at the start of the fight: whether everyone is Evil and
	// whether prior defeats of this difficulty limit the reward to a summon.
	const fight = monsterFightContext(state, seat);
	const enraged = difficulty2Enraged(monster, fight);
	const statusReduction = difficulty3DamageReduction(startStatus, monster, fight);
	const monsterHit = monsterDamageAgainst(monster, fight);

	const log: string[] = [];
	/** The player's attack on the card after the status reduction (never below 0), with a log line when it applies. */
	const reducedAttack = (damage: number): number => {
		if (statusReduction <= 0) return damage;
		const after = Math.max(0, damage - statusReduction);
		log.push(`${monster.name}: you are ${STATUS_LADDER[startStatus]} — you deal ${statusReduction} less damage to it (${damage} becomes ${after}).`);
		return after;
	};

	// 0. Fresh combat: clear any per-combat flags from a previous fight, then fire
	//    the `inCombat` trigger so this player's class effects (combatBonus,
	//    initiative, deflect, damageReduction, Paladin doubling, …) apply to
	//    THIS combat before any roll happens.
	resetCombatFlags(player);
	applyTrigger(state, seat, 'inCombat', log, { catalog });
	applyMysticInitiative(player, log, 'you');
	// Fire Fox awakens by entering a combat with another player at the location (a monster fight too).
	recordCombatAwakenProgress(state, seat);
	beforeNavigationPowerCombat(state, seat, false);
	let initiative: number;
	/** "Gain 1 initiative" from an ability: added to what the dice give (no class gives it against a monster now). */
	const moreInitiative = player.combatInitiativeBonus ?? 0;
	initiative = rollInitiativeDice(state, player, catalog, log, 'You roll') + moreInitiative;
	if (moreInitiative > 0) log.push(`You gain ${moreInitiative} initiative from an ability: ${initiative} in all.`);
	if (initiative === 0 && player.alwaysAttackFirst) {
		initiative = 1;
		log.push('You have 1 initiative through an ability.');
	}
	player.initiative = initiative;
	// The initiative is known: abilities that need it (Hero Ivern, Shadow Fighter) land before the roll.
	applyTrigger(state, seat, 'onInitiative', log, { catalog });
	// Lock the combat value before damage (rolled before the monster's die, so the attack dice of a
	// fight do not depend on it).
	const attackDice = player.attackDice.length;
	const attackRoll = rollAttack(state, player, catalog);
	const monsterInitiative = rollMonsterInitiative(state, monster.name, log);
	// Feral Beast: 3 more damage when the player and the monster have the same initiative (known only now).
	let rolledDamage = attackRoll + feralMonsterTieDamage(player, initiative, monsterInitiative, log);
	// Star Aligner: an even sum on the attack dice counts the dice twice (not the flat bonuses).
	if (starAlignerDoubles([player])) {
		const more = starAlignerDiceDamage(player);
		log.push(`Star Aligner: your attack dice show ${attackDiceSum([player])} in all, an even number — the damage of your dice is doubled (${rolledDamage} to ${rolledDamage + more}).`);
		rolledDamage += more;
		player.combatValueThisFight = rolledDamage;
	}
	/** At least as much initiative as the monster: the player's attack lands whatever the monster's hit does. */
	const hasInitiative = initiative >= monsterInitiative;
	/** More initiative than the monster: the player attacks before it. */
	const attacksFirst = initiative > monsterInitiative;
	// One line says the order, in the three words of the rules: first, at the same time, or after.
	log.push(
		attacksFirst
			? `You have more initiative than ${monster.name} (${initiative} against ${monsterInitiative}) — you attack first.`
			: hasInitiative
				? `You and ${monster.name} have the same initiative (${initiative} against ${monsterInitiative}) — you attack at the same time.`
				: `${monster.name} has more initiative (${monsterInitiative} against ${initiative}) — it attacks first.`
	);
	const hpBeforeStrike = monsterBarrierLeft(monster);
	let corrupted = false;
	let barrierLost = 0;
	let discarded = 0;
	let deflected = 0;
	/** The monster's attack. The take-damage context lets onTakeDamage class effects (Warden,
	 *  Shieldbearer, Cleric, Relic Sentinel) fire before the hit is applied. Elk Guardian halves the
	 *  hit when the player has at least 1 initiative (`player.initiative`, set above). */
	const monsterAttacks = (): void => {
		const hit = takeDamage(
			player,
			monsterHit,
			{ state, seat, catalog, opponentInitiative: monsterInitiative, vsMonster: true },
			log
		);
		({ corrupted, barrierLost, discarded, deflected } = hit);
		log.push(
			`${monster.name} attacks for ${monsterHit} (${barrierLost} barrier lost).`
		);
		if (deflected > 0) log.push(`Deflected ${deflected} damage back at ${monster.name}.`);
		if (corrupted) log.push(`You were corrupted — status is now ${player.statusToken}.`);
		if (discarded > 0) log.push(`Discarded ${discarded} spirit(s) to meet the new limit.`);
	};

	let playerDamage = 0;
	let attacked = attacksFirst;
	if (attacksFirst) {
		// 1. More initiative than the monster: the player's attack lands before the monster's. A
		//    monster that this attack defeats does not attack at all.
		log.push(`You attack first. You roll ${attackDice} attack dice for ${rolledDamage} damage.`);
		playerDamage = reducedAttack(rolledDamage);
		if (playerDamage >= hpBeforeStrike) log.push(`${monster.name} is defeated before it attacks.`);
		else monsterAttacks();
	} else {
		// 1. The monster attacks, first or at the same time.
		monsterAttacks();
		// 2. The player attacks the monster's CURRENT Barrier (it persists between combats). A player
		//    corrupted by a monster that attacked first cannot strike back; with the same initiative
		//    the attacks are at the same time, so even a corrupting hit still lands
		//    the player's damage (and can kill).
		attacked = !corrupted || hasInitiative;
		if (attacked) {
			log.push(
				corrupted
					? `You attack at the same time as the monster for ${rolledDamage} damage (despite corruption).`
					: `You roll ${attackDice} attack dice for ${rolledDamage} damage.`
			);
			playerDamage = reducedAttack(rolledDamage);
		} else {
			log.push(LOG_CORRUPTED_BEFORE_ATTACK);
		}
	}

	// 3. Resolve the outcome: damage removes the monster's Barrier, which never recovers. DEFLECTED
	//    damage from the monster's opening strike counts as damage
	//    dealt to it (it is passive reflection, so it lands even for a corrupted player who
	//    cannot strike back). The `onMonsterKill` trigger fires on EVERY combat resolution
	//    (carrying `killed`), so Battle Adept's no-kill branch runs; Fairy's rune is gated
	//    behind `killed`.
	// Root Druid: the damage of the player's attack in this round (not the deflected damage).
	player.damageDealtThisRound = (player.damageDealtThisRound ?? 0) + playerDamage;
	const incomingMonsterDamage = playerDamage + deflected;
	const barrierLostByMonster = Math.min(monsterBarrierLeft(monster), incomingMonsterDamage);
	monster.hp = Math.max(0, monster.hp - barrierLostByMonster);
	const endingHp = monster.hp;
	const killed = endingHp <= 0;
	if (barrierLostByMonster > 0 && !killed)
		log.push(`${monster.name} loses ${barrierLostByMonster} Barrier (${monster.hp}/${monster.maxHp} left).`);
	if (corrupted) {
		player.awakenProgress ??= {};
		player.awakenProgress[AWAKEN_PROGRESS_KEYS.cosmicGuardian] = true;
		if (!killed) player.awakenProgress[AWAKEN_PROGRESS_KEYS.hollowEyes] = true;
	}
	const vpGained = 0; // VP now comes from the reward selection, not a flat kill bonus.
	if (killed) {
		log.push(
			enraged
				? `${monster.name} defeated! You had already defeated ${enragedKills(monster, fight)} Difficulty ${monster.difficulty} monsters: it gives only an Arcane Abyss Summon.`
				: `${monster.name} defeated! Claim your rewards.`
		);
		// Count the kill once, after this fight's reward was determined. The
		// persistent monster is a separate pile, not a member of any deck.
		if (monster.difficulty && !monster.permanent) {
			const counter = `difficulty${monster.difficulty}Kills` as const;
			player[counter] = (player[counter] ?? 0) + 1;
		}
	}
	applyTrigger(state, seat, 'onMonsterKill', log, {
		catalog,
		combat: {
			dealt: playerDamage,
			overkill: Math.max(0, playerDamage + deflected - hpBeforeStrike),
			killed,
			monsterDifficulty: monster.difficulty,
			monsterPermanent: monster.permanent === true
		}
	});

	// A card with the ability (Difficulty 3) restores Barrier after a fight it survives
	// (never above its printed Barrier). Whatever the fight dealt beyond that stays on the card.
	if (!killed && (monster.restoreAfterCombat ?? 0) > 0 && monster.hp < monster.maxHp) {
		const restored = Math.min(monster.restoreAfterCombat!, monster.maxHp - monster.hp);
		monster.hp += restored;
		log.push(`${monster.name} restores ${restored} Barrier (${monster.hp}/${monster.maxHp}).`);
	}

	// Snapshot the card AS FOUGHT (the Barrier it is left with after this combat; 0 on a kill) for
	// the reward and the combat record. A surviving card keeps its damage in the player's hand.
	const fought: MonsterState = { ...monster, hp: monster.hp };
	// The ability of Difficulty 1 and 2 cards: defeated by a player who had already defeated 2 or more of that Difficulty,
	// the card gives only an Arcane Abyss Summon (no VP, no other reward).
	if (killed && enraged) fought.rewardTrack = [ABYSS_SUMMON_ICON];
	if (killed) {
		// A defeated card leaves the game at once.
		player.monsterHand = (player.monsterHand ?? []).filter((card) => card !== monster);
		log.push(`The ${monster.name} card leaves the game.`);
	}

	afterNavigationPowerCombat(state, seat, killed, false);
	return {
		playerDamage,
		attacked,
		monsterOutcome: {
			barrierBefore: hpBeforeStrike,
			barrierLost: barrierLostByMonster,
			attackDice,
			reduction: attacked ? rolledDamage - playerDamage : 0,
			statusBefore: STATUS_LADDER[startStatus],
			deflected
		},
		monsterDamage: monsterHit,
		barrierLost,
		corrupted,
		killed,
		vpGained,
		log,
		fought,
		initiative,
		monsterInitiative,
		attackedFirst: attacksFirst
	};
}

/**
 * VP an Evil attacker earns from an attack on players (Michael, 2026-11-28: "if a player enters a
 * pvp battle, they gain 2 VP, plus 2 VP per players corrupted"; 2 December 2026: 1 VP stolen per player corrupted
 * instead; 5 December 2026: "remove points stolen, just gain 1 more instead"; 20 December 2026: stolen again):
 * the VP for the attack itself (`pvpEngageFor`: 2 for a Corrupt attacker, 3 for a Fallen attacker, since
 * 23 December 2026), plus 1 VP stolen from each opposing player corrupted in it (the caller takes it from that
 * player). `statusLevel` is the attacker's status when the attack begins. Good players get nothing for an exchange.
 */
export function pvpVpForAttack(corruptedOpponents: number, statusLevel?: number): number {
	return pvpEngageFor(statusLevel) + PVP_VP_PER_CORRUPTED * Math.max(0, corruptedOpponents);
}

/** A Corrupt attacker's VP for the attack itself, whatever it does. */
export const PVP_VP_ENGAGE = 2;
/** A FALLEN attacker's VP for the attack itself (Michael, 23 December 2026, evening: "for fallen, the base vp
 *  gained for pvp is 3 and steal should be back to 1"). From the afternoon of that day until then a Fallen
 *  attacker got 2 for the attack and stole 2 from each player corrupted. */
export const PVP_VP_ENGAGE_FALLEN = 3;
/** The VP an attacker of status `statusLevel` (2 Corrupt, 3 Fallen) gets for the attack itself. The status is
 *  the attacker's status when the attack begins (an attacker corrupted in its own attack keeps the earlier one;
 *  a reading, not Michael's words). */
export function pvpEngageFor(statusLevel: number | undefined): number {
	return (statusLevel ?? 0) >= 3 ? PVP_VP_ENGAGE_FALLEN : PVP_VP_ENGAGE;
}
/** VP the Evil attacker STEALS from each player corrupted in the attack: the corrupted player loses it, the
 *  attacker gains it (Michael, 20 December 2026: "the point gained by corrupting the player should be stealing
 *  one from that player instead of gaining 1"; it was a plain gain from 5 to 20 December, stolen from 2 to
 *  5 December). The same for a Corrupt and a Fallen attacker ("steal should be back to 1", 23 December 2026).
 *  With several Evil attackers each one steals it; the loss is not stopped at 0 VP. */
export const PVP_VP_PER_CORRUPTED = 1;
/** The VP an Evil attacker steals from each player corrupted (1, at either status). */
export function pvpVpPerCorrupted(catalog?: unknown): number {
	return PVP_VP_PER_CORRUPTED;
}

/** Kills needed to defeat a monster — every rung of the ladder, including the final one —
 *  scaled by player count: 1 player → 1 life, 2-3 players → 2 lives, 4+ players → 3 lives.
 *  (Michael's rulings, 2026-07-07: the 2p bump keeps the monster pool rich enough that
 *  someone can reach 30 VP without PvP at every table size.) */
export function monsterLivesForPlayerCount(playerCount: number): number {
	if (playerCount >= 4) return 3;
	if (playerCount >= 2) return 2;
	return 1;
}

/**
 * Round-boundary upkeep for the monster cards (called from `enterCleanup`). Open reveals settle.
 * A card in a hand keeps its damage: its Barrier never recovers. Once every monster card is gone
 * — decks empty, no cards in any hand — the spirit world is saved and the game ends at this
 * cleanup with final scoring. Not with a permanent monster in the catalog: it is never gone.
 */
export function advanceMonsterIfDefeated(state: PublicGameState, catalog?: PlayCatalog): void {
	returnOpenMonsterReveals(state, catalog);
	if (!monsterDeckWasDealt(state)) return;
	// A permanent monster is never gone, so empty decks do not end the game.
	if (state.permanentMonster || (catalog?.monsters ?? []).some((m) => m.permanent)) return;
	const deckEmpty = (state.bags?.monsters?.contents?.length ?? 0) === 0;
	const handsEmpty = (state.activeSeats ?? []).every((seat) => {
		const p = state.players[seat];
		return !p?.monsterHand?.length && !p?.pendingMonsterDraw?.cards.length;
	});
	if (deckEmpty && handsEmpty) {
		state.spiritWorldSaved = true;
	}
}

/** A monster reveal still open when the Location phase ends (deadline / forced advance) keeps
 *  its first card for the player when their hand has room; a card that is not kept goes back on
 *  TOP of its deck (where it was drawn from), so no card ever leaks out of play. */
export function returnOpenMonsterReveals(state: PublicGameState, catalog?: PlayCatalog): void {
	for (const seat of state.activeSeats ?? []) {
		const player = state.players[seat];
		const cards = player?.pendingMonsterDraw?.cards ?? [];
		if (!player || cards.length === 0) continue;
		player.monsterHand ??= [];
		const keepFirst = player.monsterHand.length < MONSTER_HAND_LIMIT;
		if (keepFirst) player.monsterHand.push(cards[0]);
		for (const [index, card] of cards.entries()) {
			if (keepFirst && index === 0) continue;
			state.bags.monsters.contents.unshift({
				guid: `monster-card-${card.id}-${state.round}-${seat}-${index}`,
				id: card.id,
				name: card.name,
				barrier: card.maxHp,
				damage: card.damage,
				difficulty: card.difficulty
			});
		}
		state.bags.monsters.count = state.bags.monsters.contents.length;
		player.pendingMonsterDraw = null;
	}
}

/** True once a monster deck existed in this game (a bare unit-test state never had one). */
function monsterDeckWasDealt(state: PublicGameState): boolean {
	return state.monsterDecks?.some((deck) => deck.total > 0) ?? false;
}
