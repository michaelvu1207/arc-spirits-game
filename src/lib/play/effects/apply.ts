/**
 * Applies class-effect triggers to game state (pure; mutates the passed state).
 *
 * Reads trait counts from the acting player's awakened spirits, builds a typed
 * {@link EffectContext}, and runs the encoded {@link EffectAction}s from the
 * registry through {@link runAction}. The context is the single object every
 * handler reads/writes, so later phases widen capability by populating more
 * context fields rather than re-threading function arguments.
 */

import { applyGuardianCombat, heldRuneCount, illuminaSunRunes } from '../guardians';
import type { PlayCatalog, PrivatePlayerState, PublicGameState, SeatColor } from '../types';
import { CLASS_ABILITIES } from './abilities';
import { CLASS_EFFECTS, selectBreakpoint, type EffectTrigger } from './registry';
import { buildEffectContext, type EffectCombatInfo, type TradePayload } from './context';
import { colocatedPlayers } from './colocated';
import { runAction } from './actions';
import { runClassHandler } from './handlers';
import { recordCultivateAwakenProgress } from './awakenHandlers';
import { augmentContributions } from '../augments';
import { ORIGIN_REWARDS, RUNE_ONLY_ORIGINS, spiritsByOrigin } from './originRewards';
import { restBarrier } from '../rules';
import { gainOriginRunes } from './originCultivate';
import { HERO_CLASS_FALLBACK } from './heroes';
import { isEvilAlignment } from '../types';

/** Class trait counts from AWAKENED spirits only (unawakened classes are inactive).
 *  Placed spirit augments also contribute their class — but only while their host
 *  spirit is awakened (they follow the spirit); see {@link augmentContributions}. */
export function awakenedClassCounts(player: PrivatePlayerState): Record<string, number> {
	const counts: Record<string, number> = {};
	// Every Hero ability starts with "If you are Good" (Michael, 15 December 2026): while the player is
	// Evil (Corrupt or Fallen) an awake Hero gives no class count, so none of its abilities work. The
	// Hero is still an awake Hero spirit.
	const heroesOff = isEvilAlignment(player.statusLevel ?? 0);
	for (const spirit of player.spirits) {
		if (spirit.isFaceDown) continue;
		for (const [cls, n] of Object.entries(spirit.classes ?? {})) {
			if (heroesOff && HERO_CLASS_FALLBACK.has(cls)) continue;
			counts[cls] = (counts[cls] ?? 0) + (typeof n === 'number' ? n : 1);
		}
	}
	for (const { className, awake } of augmentContributions(player)) {
		if (awake) counts[className] = (counts[className] ?? 0) + 1;
	}
	return counts;
}

/** Unique spirit names per origin (awakened or not — origin is always active). */
export function uniqueSpiritsByOrigin(player: PrivatePlayerState): Record<string, Set<string>> {
	const byOrigin: Record<string, Set<string>> = {};
	for (const spirit of player.spirits) {
		for (const origin of Object.keys(spirit.origins ?? {})) {
			(byOrigin[origin] ??= new Set()).add(spirit.name);
		}
	}
	return byOrigin;
}

/** Optional trigger context — catalog/combat/interaction info threaded by callers. */
export interface TriggerOptions {
	catalog?: PlayCatalog;
	command?: unknown;
	opponent?: SeatColor;
	oldStatus?: number;
	newStatus?: number;
	combat?: EffectCombatInfo;
	trade?: TradePayload;
	/**
	 * Override the class counts the trigger fires against. Default is the player's whole
	 * awakened tableau. `onSpiritSummon` passes the JUST-SUMMONED spirit's own classes so
	 * its grant (Sharpshooter +Enchanted, Healer restore) fires once for THAT spirit —
	 * not on every summon while the class is merely in play.
	 */
	counts?: Record<string, number>;
}

/**
 * Fire a trigger for a seat, applying every matching class effect through a
 * fully-built {@link EffectContext}. Optional `opts` thread catalog/combat/
 * interaction info for the handlers that need them; absent fields default to
 * undefined / an empty catalog, so existing call sites stay behavior-identical.
 */
export function applyTrigger(
	state: PublicGameState,
	seat: SeatColor,
	trigger: EffectTrigger,
	log: string[],
	opts: TriggerOptions = {}
): void {
	const player = state.players[seat];
	if (!player) return;
	// Default: fire against the player's whole awakened tableau. A caller may scope the
	// trigger to a specific class-count set (e.g. onSpiritSummon → the summoned spirit's
	// own classes) so the effect resolves once for that spirit, not the whole board.
	const counts = opts.counts ?? awakenedClassCounts(player);
	const colocated = colocatedPlayers(state, seat);

	// Every awakened class with at least one ability — declarative or bespoke — for
	// this trigger. The canonical source is CLASS_ABILITIES; CLASS_EFFECTS is also
	// unioned in so the test harnesses' synthetic `CLASS_EFFECTS[name] = …`
	// injections (declarative-only classes not in CLASS_ABILITIES) still fire.
	// Iterating a stable, deduped key set keeps order deterministic.
	const candidateClasses = new Set<string>([
		...Object.keys(CLASS_ABILITIES),
		...Object.keys(CLASS_EFFECTS)
	]);

	const makeCtx = (count: number) =>
		buildEffectContext({
			state,
			seat,
			player,
			trigger,
			log,
			traitCount: count,
			colocated,
			catalog: opts.catalog,
			command: opts.command,
			opponent: opts.opponent,
			oldStatus: opts.oldStatus,
			newStatus: opts.newStatus,
			combat: opts.combat,
			trade: opts.trade
		});

	for (const cls of candidateClasses) {
		const count = counts[cls] ?? 0;
		if (count <= 0) continue;

		// Attribute every log line a class produces to its source trait, so the combat /
		// reward / awakening log says WHAT granted each effect (e.g. "Beast:
		// Gained +1 combat damage."). Lines a handler already self-attributes (they start
		// with the class name) are left untouched to avoid a doubled prefix.
		const attributeFrom = (start: number) => {
			for (let i = start; i < log.length; i += 1) {
				if (!log[i].startsWith(cls)) log[i] = `${cls}: ${log[i]}`;
			}
		};

		// 1. Declarative breakpoints first. Read from the live CLASS_EFFECTS view (the
		// derived projection of CLASS_ABILITIES' `breakpoints` entries) so synthetic
		// test injections are honored.
		for (const effect of CLASS_EFFECTS[cls] ?? []) {
			if (effect.trigger !== trigger) continue;
			const selected = selectBreakpoint(effect.breakpoints, count);
			if (!selected) continue;
			const ctx = makeCtx(count);
			const before = log.length;
			for (const action of selected.bp.actions) runAction(ctx, action, selected.multiplier);
			attributeFrom(before);
		}

		// 2. Bespoke `run` abilities (if any) for this class + trigger.
		for (const ability of CLASS_ABILITIES[cls] ?? []) {
			if (ability.on !== trigger || !ability.run) continue;
			const before = log.length;
			runClassHandler(makeCtx(count), cls, trigger);
			attributeFrom(before);
		}
	}
	// The guardian's own damage (Petra; Embers' discarded runes), after the class effects.
	if (trigger === 'inCombat' && !opts.counts) applyGuardianCombat(player, log);
}

/**
 * Rest (Forest Region) restores Barrier by status (4 / 4 / 3 / 2 at Pure / Tainted / Corrupt /
 * Fallen, see `restBarrier`), never above Max Barrier, then fires `onRest` ("When you Rest":
 * Fighter's Basic Attack Dice, Hero Mintyheart's restore at 10 Max Barrier, Wolf Rider's card), in
 * the class registry's order. Train (2026-12-01 to 2026-12-05) merged back into Rest; the order
 * (Barrier first, then the class benefits) is the one Rest had before the split.
 */
export function applyRest(
	state: PublicGameState,
	seat: SeatColor,
	log: string[],
	opts: TriggerOptions = {}
): void {
	const player = state.players[seat];
	if (!player) return;

	const before = player.barrier;
	player.barrier = Math.min(player.maxBarrier, player.barrier + restBarrier(player.statusLevel ?? 0));
	player.brokenBarrier = Math.max(0, player.maxBarrier - player.barrier);
	const restored = player.barrier - before;
	if (restored > 0) log.push(`Restored ${restored} barrier.`);
	applyTrigger(state, seat, 'onRest', log, opts);
	log.push('Rested.');
}

/**
 * Runes per origin reward of one Cultivate: 2 with the turn's `doubleRunes`, or with 3+ awakened
 * Mystic (Mystic (3): "When you Cultivate, you may gain twice as many runes"; the second rune is
 * always taken). Otherwise 1.
 */
export function cultivateRuneMultiplier(
	player: PrivatePlayerState,
	catalog: unknown
): number {
	if (player.doubleRunes) return 2;
	if ((awakenedClassCounts(player)['Mystic'] ?? 0) >= 3) return 2;
	return 1;
}

/**
 * Cultivate grants the origin rewards (3+ spirits of an origin → 1 rune of that origin). Its
 * class payoff remains separate: the Cultivator trigger grants max
 * barrier on the 2/3/4/5 → +1/+2/+3/+5 ladder, while Elementalist, Master and other classes hook
 * into the same `onCultivate` event.
 *
 * Repeated Cultivate tokens collapse to a SINGLE call (like Rest fires `onRest`
 * once), so there is no per-token multiplier. We still record the cultivate moment
 * for the text-awaken spirits that gate on it, then dispatch the class trigger.
 */
export function applyCultivate(
	state: PublicGameState,
	seat: SeatColor,
	log: string[],
	opts: TriggerOptions = {}
): void {
	const player = state.players[seat];
	if (!player) return;

	// Record cultivate-time progress for Contessa, Arcane Huntress and the three
	// unique-origin Fairies before resolving the intrinsic yield.
	const allPlayers = (state.activeSeats ?? [])
		.map((s) => state.players[s])
		.filter((p): p is NonNullable<typeof p> => !!p);
	recordCultivateAwakenProgress(player, allPlayers);

	// Intrinsic Cultivate yield — the origin rewards of origins.json `calling_card`
	// (November 2026): for each land origin, 3+ spirits of that origin → 1 rune of the
	// origin (5+ spirits give the same; the relic of 5+ was removed with all relics on
	// 2026-12-14). Spirits count once each, awakened or face-down (origin is always
	// active). Rune Traveler's per-turn `doubleRunes` doubles the rune; so does Mystic (3) (the
	// two do not stack).
	const bySpirit = spiritsByOrigin(player.spirits);
	const runeMult = cultivateRuneMultiplier(player, opts.catalog);
	const runesBefore = heldRuneCount(player);
	for (const [origin, reward] of Object.entries(ORIGIN_REWARDS)) {
		const spirits = bySpirit[origin] ?? 0;
		if (spirits < reward.runeAt) continue;
		gainOriginRunes(player, origin, runeMult, log);
	}
	// Sun and Moon: 3+ spirits → 1 rune of the origin (doubled like the others).
	for (const [origin, reward] of Object.entries(RUNE_ONLY_ORIGINS)) {
		if ((bySpirit[origin] ?? 0) >= reward.runeAt) gainOriginRunes(player, origin, runeMult, log);
	}
	// Class-hook dispatch: fire onCultivate class effects for the acting seat.
	applyTrigger(state, seat, 'onCultivate', log, opts);
	// Illumina (guardian): 1 Sun Rune at a Cultivate that gave a rune (variation B: with 4 spirits of one element).
	// Never doubled.
	// Elements only (the four regions, Sun, Moon): a Hero or a spirit without an element counts for nothing here.
	const most = Math.max(0, ...[...Object.keys(ORIGIN_REWARDS), ...Object.keys(RUNE_ONLY_ORIGINS)].map((origin) => bySpirit[origin] ?? 0));
	const sun = illuminaSunRunes(player, heldRuneCount(player) - runesBefore, most);
	if (sun > 0) {
		gainOriginRunes(player, 'Sun', sun, log);
		log.push(`Illumina: gained ${sun} Sun Rune for this Cultivate.`);
	}
}
