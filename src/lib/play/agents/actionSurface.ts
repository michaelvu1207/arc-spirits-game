/**
 * The agent's legal action surface: every choice a human seat has at this moment.
 *
 * It REUSES the ML enumerator (`ml/actions.ts` `enumerateCandidates`) and the reducer as the
 * legality oracle (`canApply`, then a dry-run `applyGameCommand`), and adds the choices the
 * bots leave to autopilots or skip:
 *
 *   - Abyss monster cards: which deck to draw from and which revealed card to keep (the bots use
 *     `bots/monsterCardAutopilot.ts`);
 *   - decision cards in EVERY phase (Rider and Falconer cards appear in the Location phase; the
 *     ML surface only offers ordinary class cards in Awakening). Both surfaces share the dice
 *     picker and prioritize attack-dice replacement in every phase;
 *   - augment placement in every phase (the reducer allows it; the ML surface only offers it in
 *     Awakening);
 *   - every "or" option of a location row (the ML surface stops at 3) and only the variants that
 *     change the outcome (out-of-range `choices` silently mean option 0 in the reducer);
 *   - monster rewards as one claim per distinct rune choice (a kill grants every reward, so the
 *     ML `picks` subsets are all the same move);
 *   - Cursed Spirit "Corrupt" rune picks (the ML surface always takes the first rune).
 *
 * Nothing here changes rules: every command still goes through the reducer.
 */

import { augmentClassChoices } from '../augments';
import { actionIdForCommand } from '../bots/contract';
import { pendingDiceReplacement } from '../diceReplacement';
import { canApply } from '../legality';
import {
	buildLocationInteractions,
	isMonsterFightRow,
	originRuneOptions
} from '../locationInteractions';
import { decisionCommands, enumerateCandidates, monsterCardCommands, wildcardPayments } from '../ml/actions';
export { monsterFightCommands } from '../ml/actions';
import { buildMonsterRewards } from '../monsterRewards';
import { applyGameCommand } from '../runtime';
import { embersCard } from '../guardians';
import { botActorFor } from '../server/botPolicy';
import {
	MAX_SPIRITS,
	type GameCommand,
	type PlayCatalog,
	type PrivatePlayerState,
	type PublicGameState,
	type SeatColor
} from '../types';

/** Upper bound of offered actions for one decision (a dice picker can be large). */
export const MAX_OFFERED_ACTIONS = 96;
const MAX_CHOICE_VECTORS = 24;

/** Types the agent surface regenerates itself; the ML candidates of these types are dropped. */
const REGENERATED = new Set<GameCommand['type']>([
	'resolveLocationInteraction',
	'resolveMonsterReward',
	'resolveAwakenReward',
	'resolveDecision',
	'placeAugmentOnSpirit',
	'discardUnplacedAugments',
	'unlockNavigation'
]);

export interface SurfaceResult {
	commands: GameCommand[];
	/** True when the list was cut at {@link MAX_OFFERED_ACTIONS}. */
	truncated: boolean;
}

function product<T>(lists: T[][], limit: number): T[][] {
	let out: T[][] = [[]];
	for (const list of lists) {
		const next: T[][] = [];
		for (const prefix of out) {
			for (const item of list) {
				next.push([...prefix, item]);
				if (next.length >= limit) break;
			}
			if (next.length >= limit) break;
		}
		out = next;
	}
	return out;
}

/** Multisets of size `count` over `n` choices (non-decreasing index vectors). */
function multisets(n: number, count: number, limit = MAX_CHOICE_VECTORS): number[][] {
	const out: number[][] = [];
	const walk = (start: number, acc: number[]): void => {
		if (out.length >= limit) return;
		if (acc.length === count) {
			out.push([...acc]);
			return;
		}
		for (let i = start; i < n; i++) walk(i, [...acc, i]);
	};
	walk(0, []);
	return out;
}

// ── Location rows, monster cards and rewards ─────────────────────────────────

/** Every variant (or-choices × wildcard payments) of every row at the seat's location. */
export function locationRowCommands(
	state: PublicGameState,
	seat: SeatColor,
	catalog: PlayCatalog
): GameCommand[] {
	const me = state.players[seat];
	const dest = me?.navigationDestination;
	if (!me || !dest || state.phase !== 'location') return [];
	const rows = catalog.locations?.find((l) => l.name === dest)?.rewardRows;
	const out: GameCommand[] = [];
	for (const interaction of buildLocationInteractions(rows, dest)) {
		// The Monster Fight trade is a fight: see monsterFightCommands.
		if (isMonsterFightRow(interaction)) continue;
		const orGains = interaction.gains.filter((g) => g.type === 'chooseRune');
		const choiceVectors = product(
			orGains.map((g) => (g.type === 'chooseRune' ? g.options.map((_, i) => i) : [0])),
			MAX_CHOICE_VECTORS
		);
		const costVectors = wildcardPayments(interaction, me);
		for (const choices of choiceVectors) {
			for (const costChoices of costVectors) {
				out.push({
					type: 'resolveLocationInteraction',
					rowIndex: interaction.rowIndex,
					...(choices.length ? { choices } : {}),
					...(costChoices ? { costChoices } : {})
				});
			}
		}
	}
	return out;
}

function monsterRewardCommands(me: PrivatePlayerState): GameCommand[] {
	const pending = me.pendingReward;
	if (!pending) return [];
	const options = buildMonsterRewards(pending.rewardTrack);
	const picks = options.map((o) => o.index);
	const runeChoices = options
		.filter((o) => o.effect.type === 'chooseRune')
		.map((o) => (o.effect.type === 'chooseRune' ? o.effect.options.map((_, i) => i) : [0]));
	// A one-reward claim (the permanent monster): one command for each reward the player may take.
	const claims: GameCommand[] = pending.chooseOne
		? options.flatMap((o): GameCommand[] =>
				o.effect.type === 'chooseRune'
					? o.effect.options.map((_, i) => ({ type: 'resolveMonsterReward', picks: [o.index], choices: [i] }))
					: [{ type: 'resolveMonsterReward', picks: [o.index] }]
			)
		: product(runeChoices, MAX_CHOICE_VECTORS).map((choices) => ({
				type: 'resolveMonsterReward',
				picks,
				...(choices.length ? { choices } : {})
			}));
	return claims;
}

function awakenRewardCommands(me: PrivatePlayerState, state: PublicGameState): GameCommand[] {
	if (state.phase !== 'benefits' || !me.pendingAwakenReward) return [];
	const grants = me.pendingAwakenReward.grants ?? [];
	const amountOf = (kind: string) =>
		(grants.find((g) => g.kind === kind) as { amount: number } | undefined)?.amount;
	const tainted = amountOf('taintedChoice');
	const corrupt = amountOf('corruptChoice');
	const fallen = amountOf('fallenChoice');
	const range = (n: number | undefined) =>
		n === undefined ? [undefined] : Array.from({ length: n + 1 }, (_, i) => i);
	const runeCount = originRuneOptions().length;
	const splits: GameCommand[] = [];
	const variants: GameCommand[] = [];
	for (const taintedMaxBarrier of range(tainted)) {
		for (const corruptMaxBarrier of range(corrupt)) {
			for (const fallenMaxBarrier of range(fallen)) {
				const runes = corrupt === undefined ? 0 : corrupt - (corruptMaxBarrier ?? 0);
				const pickSets = runes > 0 ? multisets(runeCount, runes) : [[]];
				// Every split first (with the first rune pick), then the other rune picks, so a
				// cut list still has every Max-Barrier split.
				pickSets.forEach((corruptRunePicks, variant) => {
					(variant === 0 ? splits : variants).push({
						type: 'resolveAwakenReward',
						...(taintedMaxBarrier === undefined ? {} : { taintedMaxBarrier }),
						...(corruptMaxBarrier === undefined ? {} : { corruptMaxBarrier }),
						...(corruptRunePicks.length ? { corruptRunePicks } : {}),
						...(fallenMaxBarrier === undefined ? {} : { fallenMaxBarrier })
					});
				});
			}
		}
	}
	return [...splits, ...variants];
}

/**
 * Replace-on-summon: with every spirit slot full, each drawn spirit
 * can be summoned in place of each of the seat's spirits. Board spirits that are the same card in
 * the same state (face-down or awake, same augment) are one choice.
 */
function replaceSummonCommands(me: PrivatePlayerState): GameCommand[] {
	if (!me.pendingDraw || !me.handDraws?.length || me.spirits.length < MAX_SPIRITS) return [];
	const seen = new Set<string>();
	const slots: number[] = [];
	for (const spirit of [...me.spirits].sort((a, b) => a.slotIndex - b.slotIndex)) {
		const augments = (me.spiritAugmentAttachments ?? [])
			.filter((a) => a.spiritSlotIndex === spirit.slotIndex)
			.map((a) => a.className ?? '?')
			.sort()
			.join(',');
		const key = `${spirit.id}|${spirit.isFaceDown}|${augments}`;
		if (seen.has(key)) continue;
		seen.add(key);
		slots.push(spirit.slotIndex);
	}
	const out: GameCommand[] = [];
	for (const draw of me.handDraws) {
		if (!draw.id || draw.rewardId) continue;
		for (const replaceSlotIndex of slots)
			out.push({ type: 'spawnHandSpirit', guid: draw.guid, replaceSlotIndex });
	}
	return out;
}

// ── Decision cards and augments (every phase) ────────────────────────────────

function augmentCommands(me: PrivatePlayerState, catalog: PlayCatalog): GameCommand[] {
	const out: GameCommand[] = [];
	const augments = me.unplacedAugments ?? [];
	// Identical augments (same item and class) are the same choice: offer the first one only.
	const seenAugments = new Set<string>();
	augments.forEach((augment, augmentIndex) => {
		// runeId is an instance id for generic augments (only a staleness check on placement).
		const identity = `${augment.classId ?? ''}|${augment.name}|${augment.boundSlotIndex ?? ''}|${augment.hostClass ?? ''}`;
		if (seenAugments.has(identity)) return;
		seenAugments.add(identity);
		for (const spirit of me.spirits) {
			for (const className of augmentClassChoices(augment, catalog)) {
				out.push({
					type: 'placeAugmentOnSpirit',
					augmentIndex,
					augmentRuneId: augment.runeId,
					spiritSlotIndex: spirit.slotIndex,
					className
				});
			}
		}
	});
	if (augments.length > 0) out.push({ type: 'discardUnplacedAugments' });
	return out;
}

// ── Assembly ─────────────────────────────────────────────────────────────────

/** Candidate commands (not yet legality-filtered), in a fixed deterministic order. */
export function agentCandidates(
	state: PublicGameState,
	seat: SeatColor,
	catalog: PlayCatalog
): GameCommand[] {
	const me = state.players[seat];
	if (!me || state.status !== 'active') return [];
	const replacement = pendingDiceReplacement(me);
	if (replacement) return decisionCommands(me, replacement);
	const out: GameCommand[] = [];
	// Decision cards first: they are the "answer this card" prompts. Augment placements (which
	// can be many) come after the other actions.
	for (const decision of me.pendingDecisions ?? []) out.push(...decisionCommands(me, decision));
	// The ML enumerator includes paid Great Plains draws and fights, with the same
	// rune choices and remaining credit as the human player. Keep draws first.
	const ordinary: GameCommand[] = [];
	enumerateCandidates(state, seat, catalog, (cmd) => {
		if (REGENERATED.has(cmd.type)) return;
		if (cmd.type === 'drawMonsterCards' || cmd.type === 'keepMonsterCard') out.push(cmd);
		else ordinary.push(cmd);
	});
	if (state.phase === 'location') {
		// At the Abyss the ML driver uses an autopilot; Opus chooses its own deck and card.
		if (me.navigationDestination === 'Arcane Abyss') out.push(...monsterCardCommands(state, seat, catalog));
		out.push(...monsterRewardCommands(me));
		out.push(...locationRowCommands(state, seat, catalog));
	}
	out.push(...awakenRewardCommands(me, state), ...ordinary);
	out.push(...replaceSummonCommands(me));
	out.push(...augmentCommands(me, catalog));
	return out;
}

/** The legal, de-duplicated commands this seat may send now. */
export function agentLegalCommands(
	state: PublicGameState,
	seat: SeatColor,
	catalog: PlayCatalog
): SurfaceResult {
	const all = agentCandidates(state, seat, catalog);
	// The dice choice takes precedence without skipping Embers' reveal card. Once the
	// dice are settled, offer Embers before other actions (which would skip it).
	const me = state.players[seat];
	const embers = !pendingDiceReplacement(me) && embersCard(me);
	const candidates =
		embers && (state.phase === 'encounter' || state.phase === 'location')
			? all.filter((c) => c.type === 'resolveDecision' && c.decisionId === embers.id)
			: all;
	const actor = botActorFor(state, seat);
	const seen = new Set<string>();
	const legal: GameCommand[] = [];
	for (const cmd of candidates) {
		const key = actionIdForCommand(cmd);
		if (seen.has(key)) continue;
		seen.add(key);
		const verdict = canApply(state, actor, cmd, catalog);
		if (verdict === false) continue;
		if (verdict === undefined && !applyGameCommand(state, actor, cmd, catalog).ok) continue;
		legal.push(cmd);
	}
	if (legal.length <= MAX_OFFERED_ACTIONS)
		return { commands: legal, truncated: false };
	return { commands: fairCut(legal, MAX_OFFERED_ACTIONS), truncated: true };
}

/**
 * Cut a long list without losing a KIND of move: every yield is kept, then command types (each
 * decision-card option separately) take turns, in order of first appearance, until the limit.
 * The original order is kept.
 */
export function fairCut(commands: GameCommand[], limit: number): GameCommand[] {
	const keep = new Set<number>();
	commands.forEach((cmd, i) => {
		if (isYieldCommand(cmd)) keep.add(i);
	});
	const byType = new Map<string, number[]>();
	commands.forEach((cmd, i) => {
		if (keep.has(i)) return;
		// A large set of payment pairs must not crowd out a whole deck or the Lurker.
		const key = cmd.type === 'resolveDecision'
			? `${cmd.type}:${cmd.decisionId}:${cmd.optionId}`
			: cmd.type === 'drawMonsterCards'
				? `draw:${cmd.permanent ? 'permanent' : cmd.difficulty}`
				: cmd.type;
		const list = byType.get(key) ?? [];
		list.push(i);
		byType.set(key, list);
	});
	const queues = [...byType.values()];
	for (let round = 0; keep.size < limit && queues.some((q) => q.length > round); round++) {
		for (const queue of queues) {
			if (keep.size >= limit) break;
			if (round < queue.length) keep.add(queue[round]);
		}
	}
	return commands.filter((_, i) => keep.has(i));
}

export const YIELD_TYPES = new Set<GameCommand['type']>([
	'endLocationActions',
	'commitBenefits',
	'commitAwakening',
	'commitCleanup',
	'passEncounter'
]);

export function isYieldCommand(cmd: GameCommand): boolean {
	return YIELD_TYPES.has(cmd.type);
}
