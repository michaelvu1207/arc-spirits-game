/**
 * Scripted Fighter + Elementalist player (no model). It plays one fixed build: Fighter to 5 for
 * attack dice on Rest (the Forest Region; a Rest also restores Barrier), Elementalist to 5 for dice
 * upgrades, and scores by killing monsters.
 *
 * It reads only the seat's own projection (`seatProjection`, the data the LLM seats get as text)
 * and the catalog, and answers with one of the offered actions. Every decision the engine can
 * ask is answered: the plan's decisions by the rules below, everything else by a safe default
 * (decline, keep, pass, yield).
 *
 * Every option gets a value in "points-equivalents" (1 = one Victory Point now) and the best
 * one is taken. The weights are rough; `FeParams` holds the tunable ones, which were tuned on
 * seeded games (scripts/agent-harness/scripted/run-fe.ts).
 */

import { awakenedClassCounts, cultivateRuneMultiplier } from '../../effects/apply';
import { attackAverage, DICE_TIER_FACES } from '../../combat';
import { elementalistRestUpgrades } from '../../effects/classes/elementalist';
import { CLASS_EFFECTS, selectBreakpoint, type EffectTrigger } from '../../effects/registry';
import { ORIGIN_REWARDS, RUNE_ONLY_ORIGINS, spiritsByOrigin } from '../../effects/originRewards';
import { buildLocationInteractions, isBasicRune } from '../../locationInteractions';
import { ownerAugmentCapacity } from '../../augments';
import { locationLabel } from '../../locations';
import { buildMonsterRewards } from '../../monsterRewards';
import {
	difficulty2Enraged,
	difficulty3DamageReduction,
	monsterFightContext,
	MONSTER_HAND_LIMIT,
	restBarrier
} from '../../rules';
import { MAX_BARRIER as MB_CAP } from '../../effects/actions';
import { ILLUMINA, ILLUMINA_SUN_RUNES } from '../../guardians';
import { monsterCardFromCatalog, summonDrawSizes } from '../../runtime';
import { SPIRIT_WORLD_BAG } from '../../bags';
import { CULTIVATOR_RUNE_COUNT } from '../../effects/classes/cultivator';
import type {
	AttackDie,
	DiceTier,
	GameCommand,
	MonsterState,
	PlayCatalog,
	PlayCatalogSpirit,
	PlayerProjection,
	PrivatePlayerState,
	SeatColor,
	SpectatorProjection
} from '../../types';
import { MAX_ATTACK_DICE, MAX_SPIRITS, RUNE_CARRY_LIMIT } from '../../types';
import type { OfferedAction } from '../contract';
import { deferPaidDraw, locationChoice, bonusChoice } from './scriptedChoices';

export interface FeParams {
	/** Points per +1 expected damage of one roll (dice gained or upgraded). */
	attack: number;
	/** Extra weight on attack while it is low (the first dice make the first kills possible):
	 *  attack counts (1 + attackLow) times at 0 expected damage, falling to 1 times at 4. */
	attackLow: number;
	/** The same, when weighing Arcane Blood upgrades against a kill's points. */
	bloodAttack: number;
	/** Difficulty 1 and 2 cards left per player at which Arcane Blood counts half (more easy cards
	 *  left: points now are worth more than upgrades; fewer: upgrades for Difficulty 3 are). */
	bloodEasy: number;
	/** Take Arcane Blood only while the seat has at most this many points. */
	bloodMaxVp: number;
	/** Value of one Max Barrier below / above what the hardest monster hit still to come needs. */
	maxBarrierLow: number;
	maxBarrierHigh: number;
	/** Value of being able to take a monster's hit (Barrier readiness, 0..1). */
	ready: number;
	/** Value of one held basic rune. */
	rune: number;
	/** Multiplier on the value of Fighter / Elementalist class steps. */
	classScale: number;
	/** Value of a spare spirit that can host an augment the build still needs. */
	host: number;
	/** Value of a corruption (spirits lost, a lost strike). */
	corruption: number;
	/** Chip damage on a card kept in hand counts this share of the card's points per Barrier. */
	chip: number;
	/** A card drawn for a later visit counts this share of its fight value at full Barrier
	 *  (0: a small fixed value by its points). */
	hold: number;
	/** Fight only when the fight is worth at least this. */
	minFight: number;
	/** Value per point of Barrier lost in a fight (the Rest it costs later). */
	hitCost: number;
	/** Multiplier on the value of Cultivator traits (Max Barrier on Rest). */
	cultivator: number;
	/** Multiplier on the dice value of a Train while Fighter is below 5 (a Train pays more once the
	 *  build is done; below 1 builds first). The name is kept from when the dice came on Rest. */
	restBuilding: number;
	/** 1: a class step is worth the best average of the steps up to a later breakpoint; 0: its own. */
	lookahead: number;
	/** 1: a Spirit World Summon also counts the chance of a Cultivator spirit once Fighter and
	 *  Elementalist are complete; 0: only while they are not. */
	summonCultivator: number;
	/** Multiplier on the value of the Elementalist upgrades a Cultivate gives (the Rest / Cultivate
	 *  split when the ladder is on Cultivate). */
	upgradeScale: number;
}

export const DEFAULT_FE_PARAMS: FeParams = {
	attack: 1.2,
	attackLow: 0,
	bloodAttack: 2,
	bloodEasy: 3,
	bloodMaxVp: 14,
	maxBarrierLow: 1.5,
	maxBarrierHigh: 0.4,
	ready: 1.5,
	rune: 0.6,
	classScale: 1,
	host: 0.5,
	corruption: 5,
	chip: 1.2,
	minFight: 1.3,
	hold: 1,
	hitCost: 0.1,
	cultivator: 1,
	restBuilding: 1,
	lookahead: 1,
	summonCultivator: 1,
	upgradeScale: 1
};

export interface FeChoice {
	id: string;
	reason: string;
}

const TARGET = 5;
const MAX_DICE = MAX_ATTACK_DICE;
const RUNE_ORIGINS = { ...ORIGIN_REWARDS, ...RUNE_ONLY_ORIGINS };
const DECLINE_SUMMON = 0.05;
const ABYSS = 'Arcane Abyss';
const DECLINE = /^(no|decline|skip|pass|keep|none|cancel)/i;

type Me = PlayerProjection & PrivatePlayerState;

/** Facts about the seat that every rule reads. */
export interface Situation {
	view: SpectatorProjection;
	seat: SeatColor;
	me: Me;
	catalog: PlayCatalog;
	params: FeParams;
	fighter: number;
	elementalist: number;
	cultivator: number;
	tiers: DiceTier[];
	runes: number;
	faces: Record<DiceTier, number[]>;
	mean: Record<DiceTier, number>;
	/** Fixed combat damage, excluding conditional bonuses and rerolls. */
	flat: number;
	/** Reused across candidate spirit swaps in this decision only. */
	hits?: number[];
}

export function situationOf(
	view: SpectatorProjection,
	seat: SeatColor,
	catalog: PlayCatalog,
	params: FeParams = DEFAULT_FE_PARAMS
): Situation {
	const me = view.players[seat] as Me;
	const counts = awakenedClassCounts(me as PrivatePlayerState);
	const faces = DICE_TIER_FACES;
	const mean = Object.fromEntries(
		(Object.keys(faces) as DiceTier[]).map((t) => [
			t,
			faces[t].reduce((a, b) => a + b, 0) / faces[t].length
		])
	) as Record<DiceTier, number>;
	return {
		view,
		seat,
		me,
		catalog,
		params,
		flat: attackAverage(me).parts.reduce(
			(n, part) => (part.source === 'Fire Salamander' ? n : n + part.amount),
			0
		),
		fighter: counts.Fighter ?? 0,
		elementalist: counts.Elementalist ?? 0,
		cultivator: counts.Cultivator ?? 0,
		tiers: (me.attackDice ?? []).map((d: AttackDie) => d.tier),
		runes: (me.mats ?? []).filter(isBasicRune).length,
		faces,
		mean
	};
}

// ───────────────────────────── rules, read from the engine ─────────────────────────────
//
// Every number the build depends on comes from the engine: the class breakpoints, the
// Elementalist helpers, the Rest heal and the dice faces.

/** Sum of the `kind` amounts a class gives on `trigger` at `count` traits (the engine's
 *  declarative breakpoints). */
export function classAmount(
	catalog: unknown,
	className: string,
	trigger: EffectTrigger,
	count: number,
	kind: string
): number {
	if (count <= 0) return 0;
	let n = 0;
	for (const effect of CLASS_EFFECTS[className] ?? []) {
		if (effect.trigger !== trigger) continue;
		const sel = selectBreakpoint(effect.breakpoints, count);
		if (!sel) continue;
		for (const a of sel.bp.actions) {
			if (a.kind !== kind) continue;
			const amount = (a as { amount?: number }).amount;
			n += (typeof amount === 'number' ? amount : 1) * sel.multiplier;
		}
	}
	return n;
}

/** Basic Attack dice a Rest gives at this Fighter count (as the engine computes them). The "train"
 *  names are kept from the Train action (2026-12-01 to 2026-12-05), now part of Rest. */
export function trainDice(fighter: number, catalog?: unknown): number {
	return classAmount(catalog, 'Fighter', 'onRest', fighter, 'gainAttackDice');
}

/** Spirit Augments a Rest gives at this Fighter count. */
function trainAugments(s: Situation, fighter = s.fighter): number {
	return classAmount(s.catalog, 'Fighter', 'onRest', fighter, 'gainAugment');
}

/** Max Barrier a Rest gives at this Cultivator count (on Cultivate until 2026-12-17). */
export function cultivateMaxBarrier(cultivator: number, catalog?: unknown): number {
	return classAmount(catalog, 'Cultivator', 'onRest', cultivator, 'gainMaxBarrier');
}

export type UpgradeAction = 'rest' | 'cultivate' | 'summon' | 'kill';

/**
 * Dice upgrades Elementalist gives for one action at `count` Elementalists, as the engine gives
 * them: on Cultivate only (1 / 2 / 3 / 5 at 2 / 3 / 4 / 5).
 */
export function elementalistUpgrades(
	catalog: PlayCatalog,
	action: UpgradeAction,
	count: number,
	kill?: { difficulty?: number; permanent?: boolean }
): number {
	if (action !== 'cultivate') return 0;
	return elementalistRestUpgrades(catalog, count);
}

// ───────────────────────────── build model ─────────────────────────────

const FIGHTER_STEPS = [0.4, 3, 2, 1.6, 2.4];
const ELEMENTALIST_STEPS = [0.4, 2, 2.4, 1.2, 0.9];

/** Value of one more trait at count `c` on a ladder of step values. With `lookahead`, a step that
 *  opens a later breakpoint is worth the best average of the steps up to it (so a first Fighter,
 *  which does little by itself, is worth its share of the second). */
function ladderStep(s: Situation, steps: number[], c: number): number {
	const own = steps[c] ?? 0;
	if (!s.params.lookahead || own <= 0) return own * s.params.classScale;
	let best = own;
	let sum = 0;
	for (let k = c; k < steps.length; k++) {
		sum += steps[k];
		best = Math.max(best, sum / (k - c + 1));
	}
	return best * s.params.classScale;
}

/** Value of one more Fighter (+1) at this count. */
function fighterStep(s: Situation, f: number): number {
	return ladderStep(s, FIGHTER_STEPS, f);
}
/** Value of one more Elementalist (+1) at this count. */
function elementalistStep(s: Situation, e: number): number {
	return ladderStep(s, ELEMENTALIST_STEPS, e);
}

/**
 * Value of one more Cultivator (+1) at this count: the Max Barrier its Rests add (the engine's
 * Cultivator ladder) while Max Barrier is below what the strongest monsters need. Worth nothing once
 * Max Barrier is there.
 */
function cultivatorStep(s: Situation, c: number): number {
	if (s.params.cultivator <= 0) return 0;
	const room = Math.max(0, mbTarget(s) - s.me.maxBarrier);
	if (room <= 0) return 0;
	// The Max Barrier of the next two Rests with one more trait, against without it (capped
	// at what is still needed); each Rest costs a round, so half value.
	const k = 2;
	const gain =
		Math.min(room, k * cultivateMaxBarrier(c + 1, s.catalog)) -
		Math.min(room, k * cultivateMaxBarrier(c, s.catalog));
	if (gain <= 0) {
		// The first trait opens the second one's breakpoint.
		const next = Math.min(room, k * cultivateMaxBarrier(c + 2, s.catalog));
		return next > 0 && cultivateMaxBarrier(c + 1, s.catalog) === 0
			? 0.25 * s.params.cultivator * next * s.params.maxBarrierLow
			: 0;
	}
	return s.params.cultivator * 0.5 * gain * s.params.maxBarrierLow;
}

export type BuildClass = 'Fighter' | 'Elementalist' | 'Cultivator';
const BUILD_CLASSES: BuildClass[] = ['Fighter', 'Elementalist', 'Cultivator'];

function countOf(s: Situation, cls: BuildClass): number {
	return cls === 'Fighter' ? s.fighter : cls === 'Elementalist' ? s.elementalist : s.cultivator;
}

function stepOf(s: Situation, cls: string, at: number): number {
	if (cls === 'Fighter') return fighterStep(s, at);
	if (cls === 'Elementalist') return elementalistStep(s, at);
	if (cls === 'Cultivator') return cultivatorStep(s, at);
	return 0;
}

/** The best class for the next augment (null when none adds anything). */
export function nextAugmentClass(s: Situation): BuildClass | null {
	let best: BuildClass | null = null;
	let bestV = 0;
	for (const cls of BUILD_CLASSES) {
		const v = stepOf(s, cls, countOf(s, cls));
		if (v > bestV) {
			best = cls;
			bestV = v;
		}
	}
	return best;
}

function isFeSpirit(classes: Record<string, number> | undefined): boolean {
	return !!classes && BUILD_CLASSES.some((c) => (classes[c] ?? 0) > 0);
}

function augmentHosts(me: Me): number {
	let room = 0;
	for (const sp of me.spirits) {
		if (sp.isFaceDown) continue;
		const used = (me.spiritAugmentAttachments ?? []).filter(
			(a) => a.spiritSlotIndex === sp.slotIndex
		);
		room += Math.max(0, ownerAugmentCapacity(me, sp) - used.length);
	}
	return room;
}

/** Class points the build still needs. */
function classNeed(s: Situation): number {
	return Math.max(0, TARGET - s.fighter) + Math.max(0, TARGET - s.elementalist);
}

/** A trio pays a rune on every Cultivate. Value partial sets while the build still needs
 *  augments, even if there are no more Fighters or Elementalists in the bag. */
function originValue(s: Situation, counts: Record<string, number>): number {
	let value = 0;
	for (const [origin, { runeAt }] of Object.entries(RUNE_ORIGINS)) {
		const n = counts[origin] ?? 0;
		if (n >= runeAt) value += 3;
		else if (n === runeAt - 1) value += 1;
	}
	return value * s.params.rune;
}

/** Price the *net* change. A replaced spirit takes its augments with it; surplus
 *  traits above the last breakpoint are free to replace. */
function spiritDelta(s: Situation, add?: PlayCatalogSpirit, replace?: number): number {
	const old =
		replace === undefined ? undefined : s.me.spirits.find((sp) => sp.slotIndex === replace);
	const attached = old
		? (s.me.spiritAugmentAttachments ?? []).filter((a) => a.spiritSlotIndex === replace)
		: [];
	let value = 0;
	for (const cls of BUILD_CLASSES) {
		const before = countOf(s, cls);
		const lost =
			!old || old.isFaceDown
				? 0
				: (old.classes?.[cls] ?? 0) + attached.filter((a) => a.className === cls).length;
		const after = before - lost + (add?.classes?.[cls] ?? 0);
		for (let i = before; i < after; i++) value += stepOf(s, cls, i);
		for (let i = after; i < before; i++) value -= stepOf(s, cls, i);
	}
	if (classNeed(s)) {
		const others = old ? s.me.spirits.filter((sp) => sp !== old) : s.me.spirits;
		const next = spiritsByOrigin(add ? [...others, add] : others);
		value += originValue(s, next) - originValue(s, spiritsByOrigin(s.me.spirits));
		if (add && (!old || old.isFaceDown || attached.length) && augmentHosts(s.me) < classNeed(s))
			value += s.params.host;
	}
	return value;
}

// ───────────────────────────── dice and fights ─────────────────────────────

/** Tiers after gaining `add` Basic dice (cap 10) and `upgrades` upgrades (lowest first). */
export function diceAfter(tiers: DiceTier[], add: number, upgrades: number): DiceTier[] {
	const out = [...tiers];
	for (let i = 0; i < add && out.length < MAX_DICE; i++) out.push('basic');
	for (let u = 0; u < upgrades; u++) {
		const b = out.indexOf('basic');
		if (b >= 0) {
			out[b] = 'enchanted';
			continue;
		}
		const e = out.indexOf('enchanted');
		if (e >= 0) {
			out[e] = 'exalted';
			continue;
		}
		break;
	}
	return out;
}

/** Upgrades still possible (steps to make every die Exalted). */
export function upgradeRoom(tiers: DiceTier[]): number {
	return tiers.reduce((n, t) => n + (t === 'basic' ? 2 : t === 'enchanted' ? 1 : 0), 0);
}

function expectedAttack(s: Situation, tiers: DiceTier[]): number {
	return tiers.reduce((n, t) => n + (s.mean[t] ?? 0), 0);
}

const pmfCache = new Map<string, number[]>();

/** Probability of each damage total for these dice. */
export function damagePmf(tiers: DiceTier[], faces: Record<DiceTier, number[]>): number[] {
	const key = [...tiers].sort().join(',') + '|' + JSON.stringify(faces);
	const hit = pmfCache.get(key);
	if (hit) return hit;
	let pmf = [1];
	for (const t of tiers) {
		const f = faces[t] ?? [0];
		const next = new Array(pmf.length + Math.max(...f)).fill(0);
		for (let s = 0; s < pmf.length; s++) {
			if (!pmf[s]) continue;
			for (const x of f) next[s + x] += pmf[s] / f.length;
		}
		pmf = next;
	}
	if (pmfCache.size > 5000) pmfCache.clear();
	pmfCache.set(key, pmf);
	return pmf;
}

function pAtLeast(pmf: number[], n: number): number {
	let p = 0;
	for (let s = Math.max(0, n); s < pmf.length; s++) p += pmf[s];
	return Math.min(1, p);
}

function expectedCapped(pmf: number[], cap: number): number {
	let e = 0;
	for (let s = 0; s < pmf.length; s++) e += pmf[s] * Math.min(s, cap);
	return e;
}

/** Points on a card's reward track (the Abyss Lurker: its one point). */
export function cardVp(card: Pick<MonsterState, 'rewardTrack' | 'permanent'>): number {
	const rewards = buildMonsterRewards(card.rewardTrack);
	const vp = rewards.reduce((n, r) => n + (r.effect.type === 'vp' ? r.effect.amount : 0), 0);
	return card.permanent ? Math.min(vp, 1) || 1 : vp;
}

/** Extra value of a card's non-point rewards to this build (runes; summons are worth nothing). */
function cardExtras(s: Situation, card: Pick<MonsterState, 'rewardTrack' | 'permanent'>): number {
	if (card.permanent) return 0;
	return buildMonsterRewards(card.rewardTrack).reduce((n, r) => {
		if (r.effect.type === 'chooseRune' || r.effect.type === 'rune') return n + s.params.rune * 0.6;
		return n;
	}, 0);
}

export interface FightSetup {
	tiers: DiceTier[];
	barrier: number;
	reduction: number;
	strikeFirst: boolean;
}

export interface FightOutcome {
	pKill: number;
	corrupted: boolean;
	/** Barrier lost to the monster's hit (when not corrupted). */
	hit: number;
	expectedDamage: number;
}

/** Apply guaranteed combat bonuses and the boss reduction before flooring at zero. */
function shiftDamage(pmf: number[], delta: number): number[] {
	if (delta === 0) return pmf;
	const out = new Array<number>(Math.max(1, pmf.length + delta)).fill(0);
	pmf.forEach((p, total) => (out[Math.max(0, total + delta)] += p));
	return out;
}

export function fightOutcome(s: Situation, card: MonsterState, setup: FightSetup): FightOutcome {
	const tiers = setup.tiers;
	// A Difficulty 3 card takes less damage from a Corrupt or Fallen player: the damage it takes is the roll less that.
	const reduction = difficulty3DamageReduction(
		s.me.statusLevel,
		card,
		monsterFightContext(s.view, s.seat)
	);
	const pmf = shiftDamage(damagePmf(tiers, s.faces), s.flat - reduction);
	const left = Math.max(0, card.hp);
	const hit = Math.max(0, card.damage - setup.reduction);
	const lethal = hit > 0 && hit >= setup.barrier;
	if (setup.strikeFirst) {
		const pKill = pAtLeast(pmf, left);
		return {
			pKill,
			corrupted: lethal && pKill < 1,
			hit: lethal ? 0 : hit * (1 - pKill),
			expectedDamage: expectedCapped(pmf, left)
		};
	}
	if (lethal) return { pKill: 0, corrupted: true, hit: 0, expectedDamage: 0 };
	return {
		pKill: pAtLeast(pmf, left),
		corrupted: false,
		hit,
		expectedDamage: expectedCapped(pmf, left)
	};
}

/** Points value of a kill of this card for this seat: its points and the value of its other
 *  rewards (a kill upgrades no dice). */
export function killValue(s: Situation, card: MonsterState): number {
	// This build does not value summons. After two kills there is no VP or rune.
	if (difficulty2Enraged(card, monsterFightContext(s.view, s.seat))) return 0;
	return cardVp(card) + cardExtras(s, card);
}

/** Value of fighting `card` now with this setup (points-equivalents). */
export function fightValue(s: Situation, card: MonsterState, setup: FightSetup): number {
	const o = fightOutcome(s, card, setup);
	if (o.corrupted && !setup.strikeFirst) return -s.params.corruption;
	const kv = killValue(s, card);
	const chip = (1 - o.pKill) * (o.expectedDamage / Math.max(1, card.maxHp)) * kv * s.params.chip;
	const corrupt = o.corrupted ? (1 - o.pKill) * s.params.corruption : 0;
	return o.pKill * kv + chip - o.hit * s.params.hitCost - corrupt;
}

/** Monster cards of a deck as the catalog prints them (the dealt pool is a random subset). */
function deckCards(s: Situation, difficulty: 1 | 2 | 3): MonsterState[] {
	return (s.catalog.monsters ?? [])
		.filter((m) => !m.permanent && m.stage === difficulty)
		.map((m) => monsterCardFromCatalog(m, s.catalog));
}

/** A draw shows exactly one card. A bad reveal may go back on top. */
function drawFightValue(s: Situation, difficulty: 1 | 2 | 3, setup: FightSetup): number {
	const cards = deckCards(s, difficulty);
	if (!cards.length) return 0;
	return (
		cards.reduce((total, card) => total + Math.max(0, fightValue(s, card, setup)), 0) / cards.length
	);
}

function deckLeft(s: Situation, difficulty: 1 | 2 | 3): number {
	return s.view.monsterDecks?.find((d) => d.difficulty === difficulty)?.count ?? 0;
}

function baseSetup(s: Situation): FightSetup {
	return {
		tiers: s.tiers,
		barrier: s.me.barrier,
		// `me.damageReduction` and `me.alwaysAttackFirst` are per-combat flags that stay set after a
		// fight until the next one starts (combat.ts, `resetCombatFlags`): they say nothing about
		// the next fight, so they are not read here.
		reduction: 0,
		strikeFirst: false
	};
}

/** Best fight available at the Abyss with this setup: a card in hand, or the best new draw. */
export function bestAbyssFight(
	s: Situation,
	setup: FightSetup,
	canDraw: boolean
): { value: number; target: string } {
	// A fight below the threshold is not fought (worth nothing).
	const worth = (v: number) => (v >= s.params.minFight ? v : 0);
	let best = { value: 0, target: 'none' };
	for (const card of s.me.monsterHand ?? []) {
		const v = worth(fightValue(s, card, setup));
		if (v > best.value) best = { value: v, target: card.name };
	}
	if (canDraw) {
		for (const d of [1, 2, 3] as const) {
			if (deckLeft(s, d) < 1) continue;
			const v = worth(drawFightValue(s, d, setup));
			if (v > best.value) best = { value: v, target: `new Difficulty ${d} card` };
		}
		if (
			(s.me.monsterHand?.length ?? 0) < MONSTER_HAND_LIMIT &&
			s.view.permanentMonster &&
			!s.view.permanentMonsterHeldBy
		) {
			const v = worth(
				fightValue(s, { ...s.view.permanentMonster, hp: s.view.permanentMonster.maxHp }, setup)
			);
			if (v > best.value) best = { value: v, target: 'Abyss Lurker' };
		}
	}
	return best;
}

// ───────────────────────────── locations ─────────────────────────────

function restHeal(s: Situation, barrier = s.me.barrier): number {
	const heal = restBarrier(s.me.statusLevel ?? 0);
	return Math.max(0, Math.min(s.me.maxBarrier, barrier + heal) - barrier);
}

/** Dice after a Rest: the Fighter dice, then the Elementalist upgrades of a Rest (none in the
 *  current rules: Elementalist upgrades on Cultivate). */
function tiersAfterTrain(s: Situation, tiers = s.tiers): DiceTier[] {
	return diceAfter(
		tiers,
		trainDice(s.fighter, s.catalog),
		elementalistUpgrades(s.catalog, 'rest', s.elementalist)
	);
}

function diceValueDelta(s: Situation, before: DiceTier[], after: DiceTier[]): number {
	const low = 1 + s.params.attackLow * Math.max(0, 1 - expectedAttack(s, before) / 4);
	return (expectedAttack(s, after) - expectedAttack(s, before)) * s.params.attack * low;
}

/** Monster hits still to come: the damage of every card in the decks that are not empty and in hand. */
function hitsAhead(s: Situation): number[] {
	if (s.hits) return s.hits;
	const out: number[] = [];
	for (const d of [1, 2, 3] as const)
		if (deckLeft(s, d) > 0) for (const c of deckCards(s, d)) out.push(c.damage);
	for (const c of s.me.monsterHand ?? []) out.push(c.damage);
	if (!out.length)
		for (const d of [1, 2, 3] as const) for (const c of deckCards(s, d)) out.push(c.damage);
	s.hits = out;
	return out;
}

/** The Max Barrier that takes the hardest hit still to come and strikes back (the hit must be lower
 *  than the Barrier), from the catalog's monster cards. */
function mbTarget(s: Situation): number {
	const hits = hitsAhead(s);
	return Math.min(MB_CAP, (hits.length ? Math.max(...hits) : 0) + 1);
}

/** How ready a Barrier is to take a monster's hit: the share of the monster cards still to come
 *  whose hit is lower than it. */
function readiness(s: Situation, barrier: number): number {
	const hits = hitsAhead(s);
	if (!hits.length) return 1;
	return hits.filter((h) => h < barrier).length / hits.length;
}

function healValue(s: Situation, from: number, heal: number): number {
	if (heal <= 0) return 0;
	return (readiness(s, from + heal) - readiness(s, from)) * s.params.ready;
}

/** Value of the Barrier a Rest restores. */
function restValue(s: Situation, barrier = s.me.barrier): number {
	const tokens = cultivateMaxBarrier(s.cultivator, s.catalog);
	const growth = Math.min(tokens, Math.max(0, MB_CAP - s.me.maxBarrier));
	const restored = Math.min(s.me.maxBarrier - barrier, restHeal(s, barrier) + tokens - growth);
	const rune =
		s.cultivator >= CULTIVATOR_RUNE_COUNT && s.runes < RUNE_CARRY_LIMIT ? s.params.rune : 0;
	// Price a fight that this Rest unlocks. Otherwise a blocked card
	// can keep beating a safe replacement on its future value alone.
	const now = baseSetup(s);
	const later = { ...now, barrier: barrier + growth + restored };
	const unlocked = Math.max(
		0,
		...(s.me.monsterHand ?? []).map((card) => {
			const after = fightValue(s, card, later);
			return after >= s.params.minFight && fightValue(s, card, now) < s.params.minFight ? after : 0;
		})
	);
	return (
		maxBarrierValue(s, growth) + healValue(s, barrier, restored + growth) + rune + unlocked / 2
	);
}

/** Value of the class side of a Rest: the Fighter dice (and the augment at 5). */
function trainValue(s: Situation, tiers = s.tiers): number {
	const after = tiersAfterTrain(s, tiers);
	const building = s.fighter < TARGET ? s.params.restBuilding : 1;
	let v = diceValueDelta(s, tiers, after) * building;
	const augs = trainAugments(s);
	if (augs > 0) v += augmentValue(s, augs);
	return v;
}

/** Value of `n` augments of the class the build needs most (each needs a free host); `only`
 *  limits the classes to choose from. */
function augmentValue(s: Situation, n: number, only?: BuildClass[], cost = 0): number {
	const hosts = augmentHosts(s.me);
	const at: Record<BuildClass, number> = {
		Fighter: s.fighter,
		Elementalist: s.elementalist,
		Cultivator: s.cultivator
	};
	let v = 0;
	for (let i = 0; i < Math.min(n, hosts); i++) {
		let best: BuildClass | null = null;
		let bestV = 0;
		for (const cls of only ?? BUILD_CLASSES) {
			const x = stepOf(s, cls, at[cls]);
			if (x > bestV) {
				best = cls;
				bestV = x;
			}
		}
		if (!best || bestV <= cost) break;
		v += bestV - cost;
		at[best]++;
	}
	return v;
}

/** Expected best improvement in a draw without replacement, using only public
 *  bag counts. A bad draw may be declined; no reward hex occupies a draw slot. */
function summonValue(s: Situation): number {
	const bag = s.view.bagSpirits?.spiritWorld ?? [];
	const draws = summonDrawSizes(SPIRIT_WORLD_BAG, s.catalog).draw;
	const slots =
		s.me.spirits.length < MAX_SPIRITS ? [undefined] : s.me.spirits.map((sp) => sp.slotIndex);
	let total = 0;
	const offers: { value: number; count: number }[] = [];
	if (classNeed(s) || s.params.summonCultivator) {
		for (const row of bag) {
			total += row.count;
			const sp = s.catalog.spirits.find((x) => x.id === row.id || x.name === row.name);
			if (!sp) continue;
			const value = Math.max(0, ...slots.map((slot) => spiritDelta(s, sp, slot)));
			if (value > DECLINE_SUMMON) offers.push({ value, count: row.count });
		}
	}
	let v = 0;
	let unseen = total;
	let miss = 1;
	for (const offer of offers.sort((a, b) => b.value - a.value)) {
		unseen -= offer.count;
		let missNext = 1;
		for (let i = 0; i < Math.min(draws, total); i++)
			missNext *= Math.max(0, unseen - i) / (total - i);
		v += (miss - missNext) * offer.value;
		miss = missNext;
	}
	if (s.me.selectedGuardian === ILLUMINA && s.runes < RUNE_CARRY_LIMIT)
		v += s.params.rune * ILLUMINA_SUN_RUNES;
	return v;
}

function cultivateValue(s: Situation): number {
	let v = 0;
	const up = elementalistUpgrades(s.catalog, 'cultivate', s.elementalist);
	if (up > 0) v += diceValueDelta(s, s.tiers, diceAfter(s.tiers, 0, up)) * s.params.upgradeScale;
	// Do not value a fifth rune that must be discarded at cleanup.
	let room = RUNE_CARRY_LIMIT - s.runes;
	const mult = cultivateRuneMultiplier(s.me, s.catalog);
	for (const [origin, n] of Object.entries(spiritsByOrigin(s.me.spirits))) {
		if (room <= 0) break;
		const reward = RUNE_ORIGINS[origin];
		if (!reward || n < reward.runeAt) continue;
		v += Math.min(room, mult) * s.params.rune;
		room -= mult;
	}
	return v;
}

/** Trades repeat while we can pay. Charge only for augments that improve the
 *  board and have a host, not for every rune in the pouch. */
function runeSpendValue(s: Situation, dest: string): number {
	if (!s.runes) return 0;
	const rows = s.catalog.locations?.find((l) => l.name === dest)?.rewardRows;
	let best = 0;
	for (const row of buildLocationInteractions(rows, dest)) {
		if (!row.cost.length || row.cost.some((c) => c.match !== 'anyBasic')) continue;
		for (const gain of row.gains) {
			const options =
				gain.type === 'chooseRune' ? gain.options : gain.type === 'rune' ? [gain.rune] : [];
			const classes = BUILD_CLASSES.filter((cls) =>
				options.some((rune) => rune.type === 'augment' && rune.name === cls)
			);
			const count = Math.floor(s.runes / row.cost.length);
			best = Math.max(best, augmentValue(s, count, classes, row.cost.length * s.params.rune));
		}
	}
	return best;
}

interface Plan {
	value: number;
	why: string;
}

function maxBarrierValue(s: Situation, gain: number): number {
	let v = 0;
	const target = mbTarget(s);
	for (let i = 0; i < gain; i++) {
		const at = s.me.maxBarrier + i;
		v += at < target ? s.params.maxBarrierLow : s.params.maxBarrierHigh;
	}
	return v;
}

/** Value of going to `dest`. */
export function destinationValue(s: Situation, dest: string): Plan {
	let value = 0;
	const why: string[] = [];
	switch (dest) {
		case ABYSS: {
			const best = bestAbyssFight(s, baseSetup(s), true);
			const fight = Math.max(0, best.value);
			value += fight;
			why.push(`fight ${best.target} (${best.value.toFixed(2)})`);
			break;
		}
		case 'Forest Region': {
			// Rest: the Barrier it restores, then the Fighter dice (Train and Rest merged 2026-12-05).
			value += restValue(s) + trainValue(s);
			value += runeSpendValue(s, dest);
			why.push('rest');
			break;
		}
		case 'Water Region': {
			value += summonValue(s);
			value += runeSpendValue(s, dest);
			why.push('summon');
			break;
		}
		case 'Fire Region': {
			value += cultivateValue(s);
			value += runeSpendValue(s, dest);
			why.push('cultivate');
			break;
		}
	}
	return { value, why: why.join(', ') };
}

// ───────────────────────────── the chooser ─────────────────────────────

interface Scored {
	action: OfferedAction;
	score: number;
	why: string;
}

/** Choose one of the offered actions. */
export function chooseFeAction(
	view: SpectatorProjection,
	seat: SeatColor,
	actions: OfferedAction[],
	catalog: PlayCatalog,
	params: FeParams = DEFAULT_FE_PARAMS
): FeChoice {
	if (actions.length === 1) return { id: actions[0].id, reason: 'only legal action' };
	const s = situationOf(view, seat, catalog, params);
	const scored: Scored[] = [];
	for (const action of actions) {
		const r = scoreAction(s, action, actions);
		if (r) scored.push({ action, score: r.score, why: r.why });
	}
	if (!scored.length) {
		const fallback =
			actions.find((a) => a.group === 'yield') ??
			actions.find((a) => {
				const c = a.command;
				return c.type === 'resolveDecision' && DECLINE.test(c.optionId);
			}) ??
			actions[0];
		return { id: fallback.id, reason: 'default: nothing in the plan applies' };
	}
	// Highest score; ties keep the engine's order.
	let best = scored[0];
	for (const x of scored) if (x.score > best.score) best = x;
	return { id: best.action.id, reason: best.why };
}

function scoreAction(
	s: Situation,
	action: OfferedAction,
	all: OfferedAction[]
): { score: number; why: string } | null {
	const c = action.command;
	const p = s.params;
	switch (c.type) {
		// Yields: the baseline every other action must beat.
		case 'endLocationActions':
		case 'commitBenefits':
		case 'commitAwakening':
		case 'commitCleanup':
			return { score: 0, why: 'done' };
		case 'passEncounter':
			return { score: 1, why: 'no player attacks in this plan' };
		case 'initiatePvp':
			return { score: -100, why: 'no player attacks' };

		case 'lockNavigation': {
			const plan = destinationValue(s, c.destination);
			return {
				score: plan.value,
				why: `go to ${locationLabel(c.destination)}: ${plan.why} (${plan.value.toFixed(2)})`
			};
		}
		case 'unlockNavigation':
			return null;

		case 'resolveLocationInteraction':
			return scoreLocationRow(s, c);

		case 'drawMonsterCards': {
			if (deferPaidDraw(s, all)) return null;
			if (c.permanent && (s.me.monsterHand?.length ?? 0) >= MONSTER_HAND_LIMIT) return null;
			const setup = baseSetup(s);
			// The best fight with a card already in hand (the draw does not block it).
			const inHand = Math.max(
				0,
				...(s.me.monsterHand ?? []).map((card) => fightValue(s, card, setup))
			);
			// Do not spend runes or throw back a card repeatedly when the
			// monster in hand can already be fought for points.
			if (inHand >= p.minFight) return null;
			const fightNow = (v: number) => (v >= p.minFight ? v : 0);
			let v: number;
			if (c.permanent) {
				const lurker = s.view.permanentMonster;
				const f = lurker ? fightNow(fightValue(s, { ...lurker, hp: lurker.maxHp }, setup)) : 0;
				// Only a fight makes the Lurker worth taking (it is the visit's draw).
				if (f <= 0) return null;
				v = f;
			} else {
				// A card held for later is worth something even when it cannot be fought now.
				const now = fightNow(drawFightValue(s, c.difficulty, setup));
				v = now > 0 ? now : Math.min(p.minFight / 2, holdValueOfDeck(s, c.difficulty) / 2);
				if (v <= 0) return null;
			}
			return {
				score: 5 + v,
				why: `draw ${c.permanent ? 'the Abyss Lurker' : `Difficulty ${c.difficulty}`} (${v.toFixed(2)})`
			};
		}
		case 'keepMonsterCard': {
			const card = s.me.pendingMonsterDraw?.cards?.[c.index];
			if (!card) return { score: 1, why: 'keep' };
			const setup = baseSetup(s);
			const worth = (m: MonsterState) => {
				const now = fightValue(s, m, setup);
				return now >= p.minFight ? now : Math.min(p.minFight / 2, holdValue(s, m) / 2);
			};
			const v = worth(card);
			// The hand holds 1 card (rules.ts MONSTER_HAND_LIMIT): with a held card the drawn card
			// either takes its place (the held card and the damage on it are lost) or goes back.
			const held = s.me.monsterHand ?? [];
			if (c.returnToDeck) {
				const keepHand = Math.max(0, ...held.map(worth));
				return {
					score: 5 + keepHand + 0.001,
					why: `put ${card.name} back (${keepHand.toFixed(2)} in hand)`
				};
			}
			if (c.replaceHandIndex !== undefined) {
				const old = held[c.replaceHandIndex];
				const others = Math.max(0, ...held.filter((m) => m !== old).map(worth));
				const swapped = Math.max(v, others);
				return {
					score: 5 + swapped,
					why: `swap ${old?.name ?? 'a card'} for ${card.name} (${swapped.toFixed(2)})`
				};
			}
			return { score: 5 + v + 0.002, why: `keep ${card.name} (${v.toFixed(2)})` };
		}
		case 'startCombat': {
			const card = s.me.monsterHand?.[c.handIndex];
			if (!card) return null;
			const setup = baseSetup(s);
			const v = fightValue(s, card, setup);
			if (v < p.minFight) return { score: -1, why: `do not fight ${card.name} (${v.toFixed(2)})` };
			return { score: 3 + v, why: `fight ${card.name} (${v.toFixed(2)})` };
		}
		case 'resolveMonsterReward':
			return scoreMonsterReward(s, c, all);

		case 'spawnHandSpirit':
			return scoreSummon(s, c);
		case 'discardHandDraws':
			return { score: DECLINE_SUMMON, why: 'summon none' };
		case 'redrawHandDraws':
			return { score: -1, why: 'keep the draw' };

		case 'placeAugmentOnSpirit':
			return scoreAugmentPlacement(s, c);
		case 'discardUnplacedAugments':
			return { score: -0.5, why: 'discard unplaced augments' };

		case 'awakenSpirit':
		case 'manualAwaken': {
			const slot = c.slotIndex;
			const sp = s.me.spirits.find((x) => x.slotIndex === slot);
			if (!sp || !isFeSpirit(sp.classes)) return { score: -0.5, why: 'not a build spirit' };
			return { score: 2, why: `awaken ${sp.name}` };
		}

		case 'resolveDecision':
			return scoreDecision(s, c);
		case 'resolveAwakenReward': {
			// Cursed Spirit grants: Max Barrier while it is low, else dice.
			const mb =
				(c.taintedMaxBarrier ?? 0) + (c.corruptMaxBarrier ?? 0) + (c.fallenMaxBarrier ?? 0);
			const pref = s.me.maxBarrier < MB_CAP ? mb : -mb;
			return { score: 2 + 0.01 * pref, why: 'claim the Awakening-phase grant' };
		}

		case 'discardSpirit': {
			// Only to pay a corruption: the spirit the build needs least.
			if (!((s.me.pendingCorruptionDiscard?.count ?? 0) > 0)) return null;
			const v = -spiritDelta(s, undefined, c.slotIndex);
			return { score: 10 - v, why: `sacrifice slot ${c.slotIndex}` };
		}
		case 'discardRune': {
			// Only down to the carry limit of 4: the least useful item.
			const held = (s.me.mats ?? []).filter((m) => m?.hasRune).length;
			if (held <= RUNE_CARRY_LIMIT) return null;
			const m = s.me.mats?.find((x) => x.slotIndex === c.slotIndex);
			const keep = matKeepValue(m);
			return { score: 10 - keep, why: `discard ${m?.name ?? 'item'}` };
		}
		default:
			return null;
	}
}

/** A fight at full Barrier with today's dice: what a card held for a later visit is worth. */
function laterSetup(s: Situation): FightSetup {
	return { ...baseSetup(s), barrier: s.me.maxBarrier };
}

function holdValueOfDeck(s: Situation, d: 1 | 2 | 3): number {
	if (deckLeft(s, d) < 1) return -1;
	if (s.params.hold <= 0) {
		const mean =
			deckCards(s, d).reduce((n, c) => n + cardVp(c), 0) / Math.max(1, deckCards(s, d).length);
		return 0.05 * mean;
	}
	return s.params.hold * Math.max(0, drawFightValue(s, d, laterSetup(s)));
}

function holdValue(s: Situation, card: MonsterState): number {
	if (s.params.hold <= 0) return 0.05 * cardVp(card) - 0.02 * card.hp;
	return s.params.hold * Math.max(0, fightValue(s, card, laterSetup(s)));
}

function matKeepValue(m: { name?: string; special?: boolean } | undefined): number {
	if (!m) return 0;
	if (m.special) return 0.2;
	return 0.7;
}

function scoreLocationRow(
	s: Situation,
	c: Extract<GameCommand, { type: 'resolveLocationInteraction' }>
): { score: number; why: string } | null {
	const row = locationChoice(s, c);
	if (!row) return null;
	if (row.action === 'rest') {
		const v = restValue(s) + trainValue(s);
		return { score: v + 0.05, why: `rest (${v.toFixed(2)})` };
	}
	if (row.action === 'spiritWorldSummon') return { score: 1, why: 'summon' };
	if (row.action === 'cultivate') return { score: 0.5 + cultivateValue(s), why: 'cultivate' };
	const aug = row.augment;
	if (aug) {
		if (!BUILD_CLASSES.includes(aug as BuildClass)) return null;
		const v = augmentValue(s, 1, [aug as BuildClass]);
		const cost = row.cost * s.params.rune;
		return v > cost ? { score: v - cost + 0.1, why: `buy a ${aug} augment` } : null;
	}
	return null;
}

function scoreMonsterReward(
	s: Situation,
	c: Extract<GameCommand, { type: 'resolveMonsterReward' }>,
	all: OfferedAction[]
): { score: number; why: string } {
	const reward = s.me.pendingReward;
	if (!reward) return { score: 1, why: 'claim' };
	const vp = buildMonsterRewards(reward.rewardTrack).reduce(
		(n, r) => n + (r.effect.type === 'vp' ? r.effect.amount : 0),
		0
	);
	// The Lurker (one reward): the point, not the summon.
	if (reward.chooseOne) {
		const pick = c.picks?.[0] ?? 0;
		const r = buildMonsterRewards(reward.rewardTrack).find((x) => x.index === pick);
		return { score: r?.effect.type === 'vp' ? 1.2 : 0.8, why: 'claim the point' };
	}
	void all;
	return { score: 1, why: `claim ${vp} points and the card's rewards` };
}

function scoreSummon(
	s: Situation,
	c: Extract<GameCommand, { type: 'spawnHandSpirit' }>
): { score: number; why: string } | null {
	const draw = s.me.handDraws?.find((h) => h.guid === c.guid);
	if (!draw) return null;
	if (draw.rewardId || draw.rewardLabel) {
		const l = draw.rewardLabel ?? '';
		let v = 0.3;
		if (/rune/i.test(l)) v = s.params.rune;
		else if (/barrier/i.test(l))
			v = healValue(s, s.me.barrier, Math.min(2, s.me.maxBarrier - s.me.barrier)) + 0.05;
		return { score: v, why: `take ${l || 'the reward'}` };
	}
	const spirit = s.catalog.spirits.find((x) => x.id === draw.id || x.name === draw.name);
	if (s.me.pendingDraw?.sourceBag === 'Arcane Abyss Bag')
		return { score: -0.2, why: 'arcane spirit' };
	if (!spirit) return null;
	const v = spiritDelta(s, spirit, c.replaceSlotIndex);
	return { score: v, why: `summon ${spirit.name}` };
}

function scoreAugmentPlacement(
	s: Situation,
	c: Extract<GameCommand, { type: 'placeAugmentOnSpirit' }>
): { score: number; why: string } {
	const cls = c.className ?? '';
	const sp = s.me.spirits.find((x) => x.slotIndex === c.spiritSlotIndex);
	const build = BUILD_CLASSES.includes(cls as BuildClass);
	let v = build ? stepOf(s, cls, countOf(s, cls as BuildClass)) : -0.2;
	if (v <= 0) v = build ? 0.01 : -0.2;
	// Prefer hosts that stay: build spirits, then the more valuable others; never face-down ones.
	if (sp?.isFaceDown) v -= 1;
	else if (sp && isFeSpirit(sp.classes)) v += 0.3;
	else if (sp) v += 0.05 * sp.cost;
	return { score: 1 + v, why: `place a ${cls} augment on ${sp?.name ?? 'a spirit'}` };
}

function scoreDecision(
	s: Situation,
	c: Extract<GameCommand, { type: 'resolveDecision' }>
): { score: number; why: string } {
	const card = s.me.pendingDecisions?.find((d) => d.id === c.decisionId);
	const opt = card?.options.find((o) => o.id === c.optionId);
	const id = c.optionId;
	const bonus = bonusChoice(
		s,
		c,
		() => augmentHosts(s.me) > (s.me.unplacedAugments?.length ?? 0) && nextAugmentClass(s) !== null,
		(partner) => situationOf(s.view, partner, s.catalog, s.params),
		(board, dest) => destinationValue(board, dest).value
	);
	if (bonus) return bonus;
	// Augment class choices (Fighter (5) "1 of any spirit augment" and similar).
	const want = nextAugmentClass(s);
	if (want && new RegExp(`\\b${want}\\b`, 'i').test(opt?.label ?? ''))
		return { score: 2, why: `choose ${want}` };
	if (DECLINE.test(id) || /^no\b/i.test(opt?.label ?? '')) return { score: 0.5, why: 'decline' };
	return { score: 0.4, why: 'default option' };
}
