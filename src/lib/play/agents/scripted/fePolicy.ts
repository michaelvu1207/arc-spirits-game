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

import { awakenedClassCounts } from '../../effects/apply';
import { DICE_TIER_FACES } from '../../combat';
import { elementalistRestUpgrades } from '../../effects/classes/elementalist';
import { CLASS_EFFECTS, selectBreakpoint, type EffectTrigger } from '../../effects/registry';
import { ORIGIN_REWARDS, spiritsByOrigin } from '../../effects/originRewards';
import { meaningFor } from '../../locationInteractions';
import { locationLabel } from '../../locations';
import { buildMonsterRewards } from '../../monsterRewards';
import { difficulty3DamageReduction, MONSTER_HAND_LIMIT, restBarrier } from '../../rules';
import { monsterCardFromCatalog } from '../../runtime';
import type {
	AttackDie,
	DiceTier,
	GameCommand,
	MonsterState,
	PlayCatalog,
	PlayerProjection,
	PrivatePlayerState,
	SeatColor,
	SpectatorProjection
} from '../../types';
import { MAX_ATTACK_DICE } from '../../types';
import type { OfferedAction } from '../contract';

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
	/** Multiplier on the value of Cultivator traits (Max Barrier on Cultivate). */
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
/** The engine's Max Barrier cap (effects/actions.ts `gainMaxBarrier`). */
const MB_CAP = 10;
const MAX_SLOTS = 7;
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
		fighter: counts.Fighter ?? 0,
		elementalist: counts.Elementalist ?? 0,
		cultivator: counts.Cultivator ?? 0,
		tiers: (me.attackDice ?? []).map((d: AttackDie) => d.tier),
		runes: basicRuneCount(me),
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
export function cultivateMaxBarrier(
	cultivator: number,
	catalog?: unknown
): number {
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

/** Summed tier level of dice (Basic 0, Enchanted 1, Exalted 2). */
function upgradeLevel(tiers: DiceTier[]): number {
	return tiers.reduce((n, t) => n + (t === 'enchanted' ? 1 : t === 'exalted' ? 2 : 0), 0);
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
 * Value of one more Cultivator (+1) at this count: the Max Barrier its Cultivates add (the engine's
 * Cultivator ladder) while Max Barrier is below what the strongest monsters need. Worth nothing once
 * Max Barrier is there.
 */
function cultivatorStep(s: Situation, c: number): number {
	if (s.params.cultivator <= 0) return 0;
	const room = Math.max(0, mbTarget(s) - s.me.maxBarrier);
	if (room <= 0) return 0;
	// The Max Barrier of the next two Cultivates with one more trait, against without it (capped
	// at what is still needed); each Cultivate costs a round, so half value.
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

/** Value of adding these class traits (Fighter, Elementalist, Cultivator; others count nothing). */
function classGain(s: Situation, classes: Record<string, number> | undefined): number {
	let v = 0;
	for (const cls of BUILD_CLASSES) {
		const n = classes?.[cls] ?? 0;
		for (let i = 0; i < n; i++) v += stepOf(s, cls, countOf(s, cls) + i);
	}
	return v;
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

function basicRuneCount(me: Me): number {
	return (me.mats ?? []).filter(
		(m) =>
			m?.hasRune &&
			!m.special &&
			/rune/i.test(m.name ?? '') &&
			!/augment/i.test(m.name ?? '')
	).length;
}

function augmentedSlots(me: Me): Set<number> {
	return new Set((me.spiritAugmentAttachments ?? []).map((a) => a.spiritSlotIndex));
}

/** Face-up spirits that can still take an augment (one per spirit). */
function augmentHosts(me: Me): number {
	const used = augmentedSlots(me);
	return (me.spirits ?? []).filter((sp) => !sp.isFaceDown && !used.has(sp.slotIndex)).length;
}

/** Class points the build still needs. */
function classNeed(s: Situation): number {
	return Math.max(0, TARGET - s.fighter) + Math.max(0, TARGET - s.elementalist);
}

/** How much a spirit in play is worth keeping (low = first to replace or sacrifice). */
function keepValue(s: Situation, slot: number): number {
	const sp = s.me.spirits.find((x) => x.slotIndex === slot);
	if (!sp) return 0;
	const aug = (s.me.spiritAugmentAttachments ?? []).find((a) => a.spiritSlotIndex === slot);
	let v = 0;
	// What the build loses without it.
	for (const cls of BUILD_CLASSES) {
		const n = sp.isFaceDown ? 0 : (sp.classes?.[cls] ?? 0);
		for (let i = 0; i < n; i++)
			v += stepOf(s, cls, Math.max(0, Math.min(4, countOf(s, cls) - 1 - i)));
	}
	if (aug && BUILD_CLASSES.includes(aug.className as BuildClass))
		v += stepOf(
			s,
			aug.className!,
			Math.max(0, Math.min(4, countOf(s, aug.className as BuildClass) - 1))
		);
	else if (aug) v += 0.2;
	else if (!sp.isFaceDown && classNeed(s) > 0) v += s.params.host * 0.5; // a free host
	return v + 0.01 * sp.cost;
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

/** `pmf` of a damage total, each total `less` lower (never below 0). */
function lessDamage(pmf: number[], less: number): number[] {
	if (less <= 0) return pmf;
	const out = new Array<number>(Math.max(1, pmf.length - less)).fill(0);
	pmf.forEach((p, total) => (out[Math.max(0, total - less)] += p));
	return out;
}

export function fightOutcome(s: Situation, card: MonsterState, setup: FightSetup): FightOutcome {
	const tiers = setup.tiers;
	// A Difficulty 3 card takes less damage from a Corrupt or Fallen player: the damage it takes is the roll less that.
	const pmf = lessDamage(damagePmf(tiers, s.faces), difficulty3DamageReduction(s.me.statusLevel, card));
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
	return cardVp(card) + cardExtras(s, card);
}

/** Value of fighting `card` now with this setup (points-equivalents). */
export function fightValue(s: Situation, card: MonsterState, setup: FightSetup): number {
	const o = fightOutcome(s, card, setup);
	if (o.corrupted && !setup.strikeFirst) return -s.params.corruption;
	const kv = killValue(s, card);
	const chip =
		(1 - o.pKill) * (o.expectedDamage / Math.max(1, card.maxHp)) * cardVp(card) * s.params.chip;
	const corrupt = o.corrupted ? (1 - o.pKill) * s.params.corruption : 0;
	return o.pKill * kv + chip - o.hit * s.params.hitCost - corrupt;
}

/** Monster cards of a deck as the catalog prints them (the dealt pool is a random subset). */
function deckCards(s: Situation, difficulty: 1 | 2 | 3): MonsterState[] {
	return (s.catalog.monsters ?? [])
		.filter((m) => !m.permanent && m.stage === difficulty)
		.map((m) => ({
			id: m.id,
			name: m.name,
			hp: m.barrier,
			maxHp: m.barrier,
			difficulty,
			damage: m.damage,
			initiative: m.initiative,
			rewardTrack: m.rewardTrack,
			chooseAmount: m.chooseAmount,
			livesRemaining: 1,
			livesTotal: 1,
			ladderIndex: 0,
			ladderMax: 1,
			...(monsterCardFromCatalog(m, s.catalog).statusDamageReduction ? { statusDamageReduction: true as const } : {})
		}));
}

/** Expected value of the better of two cards drawn from a deck, fought with this setup. */
function drawFightValue(s: Situation, difficulty: 1 | 2 | 3, setup: FightSetup): number {
	const cards = deckCards(s, difficulty);
	if (cards.length < 2) return 0;
	const vals = cards.map((c) => fightValue(s, c, setup));
	let sum = 0;
	let n = 0;
	for (let i = 0; i < vals.length; i++)
		for (let j = i + 1; j < vals.length; j++) {
			sum += Math.max(vals[i], vals[j]);
			n++;
		}
	return sum / n;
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
	if (canDraw && (s.me.monsterHand?.length ?? 0) < MONSTER_HAND_LIMIT) {
		for (const d of [1, 2, 3] as const) {
			if (deckLeft(s, d) < 1) continue;
			const v = worth(drawFightValue(s, d, setup));
			if (v > best.value) best = { value: v, target: `new Difficulty ${d} card` };
		}
		if (s.view.permanentMonster && !s.view.permanentMonsterHeldBy) {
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
	const out: number[] = [];
	for (const d of [1, 2, 3] as const)
		if (deckLeft(s, d) > 0) for (const c of deckCards(s, d)) out.push(c.damage);
	for (const c of s.me.monsterHand ?? []) out.push(c.damage);
	if (!out.length)
		for (const d of [1, 2, 3] as const) for (const c of deckCards(s, d)) out.push(c.damage);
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
	return healValue(s, barrier, restHeal(s, barrier));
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
function augmentValue(s: Situation, n: number, only?: BuildClass[]): number {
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
		if (!best) break;
		v += bestV;
		at[best]++;
	}
	return v;
}

/** Chance that a Spirit World Summon (3 spirits) shows a Fighter or Elementalist spirit the build needs. */
function pBuildSpirit(s: Situation, spirits = 3): number {
	const bag = s.view.bagSpirits?.spiritWorld ?? [];
	let total = 0;
	let good = 0;
	for (const row of bag) {
		total += row.count;
		const sp = s.catalog.spirits.find((x) => x.id === row.id || x.name === row.name);
		if (sp && classGain(s, sp.classes) > 0) good += row.count;
	}
	if (total <= 0 || good <= 0) return 0;
	let pNone = 1;
	for (let i = 0; i < spirits && total - i > 0; i++)
		pNone *= Math.max(0, total - good - i) / (total - i);
	return 1 - pNone;
}

function summonValue(s: Situation, drawSize = 4): number {
	let v = 0;
	// A spirit of a class the build still gains from (Cultivator too, after Fighter and
	// Elementalist are done: Max Barrier).
	const step = Math.max(...BUILD_CLASSES.map((c) => stepOf(s, c, countOf(s, c))));
	if (classNeed(s) > 0 || s.params.summonCultivator) v += pBuildSpirit(s, drawSize - 1) * step;
	if (classNeed(s) > 0) {
		// A spare spirit as a host for the augments still needed.
		const free = MAX_SLOTS - (s.me.spirits?.length ?? 0);
		if (free > 0 && augmentHosts(s.me) < classNeed(s)) v += s.params.host;
	}
	v += s.params.rune * 0.8; // the reward hex
	const up = elementalistUpgrades(s.catalog, 'summon', s.elementalist);
	if (up > 0) v += diceValueDelta(s, s.tiers, diceAfter(s.tiers, 0, up));
	return v;
}

/** Spirits per origin (the engine's count: every spirit, awake or not). */
function originCounts(s: Situation): Record<string, number> {
	return spiritsByOrigin(s.me.spirits ?? []);
}

function cultivateValue(s: Situation): number {
	let v = 0;
	const up = elementalistUpgrades(s.catalog, 'cultivate', s.elementalist);
	if (up > 0) v += diceValueDelta(s, s.tiers, diceAfter(s.tiers, 0, up)) * s.params.upgradeScale;
	// Cultivator: Max Barrier (capped).
	const mb = Math.min(cultivateMaxBarrier(s.cultivator, s.catalog), MB_CAP - s.me.maxBarrier);
	if (mb > 0) v += maxBarrierValue(s, mb) + healValue(s, s.me.barrier, mb);
	// Origin rewards: 3+ spirits of an origin give its rune.
	for (const [origin, n] of Object.entries(originCounts(s))) {
		const reward = ORIGIN_REWARDS[origin];
		if (!reward || n < reward.runeAt) continue;
		v += s.params.rune;
	}
	return v;
}

const augmentRowCache = new WeakMap<PlayCatalog, Map<string, BuildClass[]>>();

/** The build classes whose Spirit Augment a location's trade rows sell (from the catalog). */
function augmentRow(s: Situation, dest: string): BuildClass[] {
	let byDest = augmentRowCache.get(s.catalog);
	if (!byDest) {
		byDest = new Map();
		for (const loc of s.catalog.locations ?? []) {
			const out = new Set<BuildClass>();
			for (const row of loc.rewardRows ?? []) {
				if (row.type !== 'trade') continue;
				const ids = (row.gain_icon_ids ?? []).flatMap((g: unknown) =>
					typeof g === 'string' ? [g] : ((g as { icon_ids?: string[] })?.icon_ids ?? [])
				);
				for (const id of ids) {
					const m = meaningFor(id);
					if (!m || !/augment/i.test(m.label)) continue;
					const name = 'runeName' in m ? m.runeName : '';
					if (BUILD_CLASSES.includes(name as BuildClass)) out.add(name as BuildClass);
				}
			}
			byDest.set(loc.name, [...out]);
		}
		augmentRowCache.set(s.catalog, byDest);
	}
	return byDest.get(dest) ?? [];
}

/** Value of spending runes at a location's trade row. */
function runeSpendValue(s: Situation, dest: string, runes = s.runes): number {
	if (runes <= 0) return 0;
	const row = augmentRow(s, dest);
	if (row.length) return Math.max(0, augmentValue(s, runes, row) - runes * s.params.rune);
	// Nothing in the Forest Region sells an augment: runes buy nothing there.
	return 0;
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
		v += at >= MB_CAP ? 1 : at < target ? s.params.maxBarrierLow : s.params.maxBarrierHigh;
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
			value += summonValue(s, 4);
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
			return scoreLocationRow(s, action.label);

		case 'drawMonsterCards': {
			if ((s.me.monsterHand?.length ?? 0) >= 3) return null;
			const setup = baseSetup(s);
			// The best fight with a card already in hand (the draw does not block it).
			const inHand = Math.max(
				0,
				...(s.me.monsterHand ?? []).map((card) => fightValue(s, card, setup))
			);
			const fightNow = (v: number) => (v >= p.minFight && v > inHand ? v - inHand : 0);
			let v: number;
			if (c.permanent) {
				const lurker = s.view.permanentMonster;
				const f = lurker ? fightNow(fightValue(s, { ...lurker, hp: lurker.maxHp }, setup)) : 0;
				// Only a fight makes the Lurker worth taking (it is the visit's draw).
				v = f > 0 ? f : -0.5;
			} else {
				// A card held for later is worth something even when it cannot be fought now.
				v = Math.max(
					fightNow(drawFightValue(s, c.difficulty, setup)),
					holdValueOfDeck(s, c.difficulty)
				);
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
			const worth = (m: MonsterState) => Math.max(fightValue(s, m, setup), holdValue(s, m));
			const v = worth(card);
			// The hand holds 1 card (rules.ts MONSTER_HAND_LIMIT): with a held card the drawn card
			// either takes its place (the held card and the damage on it are lost) or goes back.
			const held = s.me.monsterHand ?? [];
			if (c.returnToDeck) {
				const keepHand = Math.max(0, ...held.map(worth));
				return { score: 5 + keepHand + 0.001, why: `put ${card.name} back (${keepHand.toFixed(2)} in hand)` };
			}
			if (c.replaceHandIndex !== undefined) {
				const old = held[c.replaceHandIndex];
				const others = Math.max(0, ...held.filter((m) => m !== old).map(worth));
				const swapped = Math.max(v, others);
				return { score: 5 + swapped, why: `swap ${old?.name ?? 'a card'} for ${card.name} (${swapped.toFixed(2)})` };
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
			return { score: 0.05, why: 'summon none' };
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
			return scoreDecision(s, c, action.label);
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
			const v = keepValue(s, c.slotIndex);
			return { score: 10 - v, why: `sacrifice slot ${c.slotIndex}` };
		}
		case 'discardRune': {
			// Only down to the carry limit of 4: the least useful item.
			const held = (s.me.mats ?? []).filter((m) => m?.hasRune).length;
			if (held <= 4) return null;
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

function matKeepValue(
	m: { name?: string; special?: boolean } | undefined
): number {
	if (!m) return 0;
	if (m.special) return 0.2;
	return 0.7;
}

function scoreLocationRow(s: Situation, label: string): { score: number; why: string } | null {
	const p = s.params;
	if (/Rest\b/.test(label)) {
		const v = restValue(s) + trainValue(s);
		return { score: v + 0.05, why: `rest (${v.toFixed(2)})` };
	}
	if (/Spirit World Summon/.test(label)) return { score: 1, why: 'summon' };
	if (/Cultivate/.test(label)) return { score: 0.5 + cultivateValue(s), why: 'cultivate' };
	const aug = /gain (\w+) Spirit Augment/.exec(label)?.[1];
	if (aug) {
		if (!BUILD_CLASSES.includes(aug as BuildClass)) return null;
		const v = augmentValue(s, 1, [aug as BuildClass]);
		const cost = p.rune;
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
	if (!spirit || !isFeSpirit(spirit.classes)) {
		// Another class: only into a free slot, as a host for augments the build still needs.
		const free = MAX_SLOTS - (s.me.spirits?.length ?? 0);
		if (c.replaceSlotIndex === undefined && free > 0 && augmentHosts(s.me) < classNeed(s))
			return {
				score: s.params.host,
				why: `summon ${draw.name ?? 'a spirit'} as an augment host`
			};
		return { score: -0.2, why: 'not a build spirit' };
	}
	const gain = classGain(s, spirit.classes);
	let v = gain + 0.3;
	if (c.replaceSlotIndex !== undefined) v -= keepValue(s, c.replaceSlotIndex) + 0.1;
	if (gain <= 0) v = c.replaceSlotIndex !== undefined ? -1 : 0.1;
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
	c: Extract<GameCommand, { type: 'resolveDecision' }>,
	label: string
): { score: number; why: string } {
	const card = s.me.pendingDecisions?.find((d) => d.id === c.decisionId);
	const opt = card?.options.find((o) => o.id === c.optionId);
	const text = `${card?.prompt ?? ''} ${opt?.label ?? ''} ${label}`;
	const id = c.optionId;
	// Augment class choices (Fighter (5) "1 of any spirit augment" and similar).
	const want = nextAugmentClass(s);
	if (want && new RegExp(`\\b${want}\\b`, 'i').test(opt?.label ?? ''))
		return { score: 2, why: `choose ${want}` };
	if (DECLINE.test(id) || /^no\b/i.test(opt?.label ?? '')) return { score: 0.5, why: 'decline' };
	return { score: 0.4, why: 'default option' };
}
