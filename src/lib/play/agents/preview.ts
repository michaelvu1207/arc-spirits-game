/**
 * Engine-computed facts for a seat's prompt (no advice, nothing hand-written about the rules):
 *
 *  - DESTINATION PREVIEW (navigation): for each destination, the seat is put there in a COPY of
 *    the state (Location phase, its own committed Power only) and every location action is
 *    tried through the real reducer. Legal → the action's effect on the seat's own Barrier,
 *    Max Barrier, VP, dice, items and Powers (from a dry run). Illegal → the reducer's own error
 *    message. At the Arcane Abyss: monster draw and the fight facts below.
 *  - MONSTER FACTS: each card in the seat's hand is fought in copies of the state with
 *    `fightMonster` (the engine's combat): does its hit corrupt the seat before it can strike,
 *    and how often does the seat kill it, with and without each held Power committed.
 *  - PACE: round, VP and the VP per round still needed.
 *
 * Hidden information: dry runs read only the seat's own state and public bag/deck sizes.
 * Random results are never taken from the real RNG: every dry run uses fixed trial seeds made
 * from public data (round, seat, trial number). Results that come from a bag, a deck or the
 * RNG are shown only as counts or as "random".
 */

import { DICE_REPLACEMENT_KIND, keepPendingDice } from '../diceReplacement';
import { applyTrigger } from '../effects/apply';
import { resolveNavigationPowerReveal } from '../navigationPowerEffects';
import { fightMonster } from '../combat';
import { canApply } from '../legality';
import {
	buildLocationInteractions,
	canAfford,
	eligibleCostSlots,
	isMonsterFightRow,
	monsterFightsLeft,
	monsterFightTradeAt,
	type LocationInteraction
} from '../locationInteractions';
import { navigationPowerById } from '../navigationPowers';
import { locationLabel } from '../locations';
import { hashString } from '../rng';
import { applyGameCommand, monsterCardFromCatalog, monsterDifficulty } from '../runtime';
import { botActorFor } from '../server/botPolicy';
import {
	ALL_DESTINATIONS,
	MAX_ROUNDS,
	type GameCommand,
	type MonsterState,
	type PlayCatalog,
	type PrivatePlayerState,
	type PublicGameState,
	type SeatColor
} from '../types';
import { locationRowCommands } from './actionSurface';
import type { DecisionKind } from './contract';
import { attackDiceLabel, interactionSummary, itemName } from './labels';
import { difficulty2Enraged, difficulty3DamageReduction, monsterFightContext, MONSTER_HAND_LIMIT, VP_TO_WIN } from '../rules';

const TRIALS = 12;

/** A fixed trial seed from public data only (never from the real RNG). */
function trialSeed(state: PublicGameState, seat: SeatColor, salt: string, trial: number): number {
	return hashString(`${state.round}:${seat}:${salt}:${trial}`);
}

/**
 * A copy of the state with `seat` at `destination` in the Location phase. Only this seat is
 * placed (no other seat's secret choice is used); `power` is its committed Navigation Power.
 */
export function hypotheticalAt(
	state: PublicGameState,
	seat: SeatColor,
	destination: string,
	catalog: PlayCatalog,
	power: string | null = null
): PublicGameState {
	const s = structuredClone(state);
	const p = s.players[seat]!;
	s.phase = 'location';
	s.revealedDestinations = true;
	s.locationOccupancy = { [destination]: [seat] } as PublicGameState['locationOccupancy'];
	p.navigationDestination = destination as PrivatePlayerState['navigationDestination'];
	p.pendingDestination = null;
	p.pendingNavigationPower = null;
	p.phaseReady = false;
	const held = p.powerInventory ?? [];
	p.navigationPower = null;
	p.navigationPowerCombatEnabled = false;
	if (power && held.includes(power as never)) {
		held.splice(held.indexOf(power as never), 1);
		p.navigationPower = power as PrivatePlayerState['navigationPower'];
		p.navigationPowerUsed = false;
		// The real reveal decides what the Power does when the seat is alone there (e.g. Guardian's
		// Accord needs company); a "combat" offer is accepted, other offers are dropped.
		resolveNavigationPowerReveal(s, catalog);
		// Reworked Powers switch their battle effect on at the reveal, without an offer.
		const switchedOn = (p as { navigationPowerCombatEnabled?: boolean }).navigationPowerCombatEnabled;
		p.navigationPowerCombatEnabled =
			switchedOn === true || (p.navigationPowerOffers ?? []).some((o) => o.kind === 'combat');
		p.navigationPowerOffers = [];
	}
	try {
		applyTrigger(s, seat, 'onNavigate', [], { catalog });
	} catch {
		// A navigation trigger that needs more context than a preview has: ignore it.
	}
	return s;
}

// ── Own-state snapshot and diff ─────────────────────────────────────────────

interface OwnSnapshot {
	barrier: number;
	maxBarrier: number;
	vp: number;
	status: number;
	dice: Record<string, number>;
	diceOffers: string[];
	items: string[];
	powers: number;
	powerChoices: number;
	draws: number;
	spirits: number;
	augments: string[];
}

function diceOffers(p: PrivatePlayerState): string[] {
	return (p.pendingDecisions ?? []).flatMap((d) =>
		d.kind === DICE_REPLACEMENT_KIND && d.incomingDice
			? [attackDiceLabel(d.incomingDice.count, d.incomingDice.tier)]
			: []
	);
}

function snapshot(p: PrivatePlayerState): OwnSnapshot {
	const dice: Record<string, number> = {};
	for (const d of p.attackDice ?? []) dice[d.tier] = (dice[d.tier] ?? 0) + 1;
	return {
		barrier: p.barrier,
		maxBarrier: p.maxBarrier,
		vp: p.victoryPoints,
		status: p.statusLevel,
		dice,
		diceOffers: diceOffers(p),
		items: (p.mats ?? [])
			.filter((m) => m.hasRune)
			.map((m) => itemName({ name: m.name ?? 'rune', type: m.type }))
			.sort(),
		powers: p.powerInventory?.length ?? 0,
		powerChoices: p.pendingPowerDrafts?.[0]?.length ?? 0,
		draws: (p.handDraws?.length ?? 0) + (p.pendingDraw ? 1 : 0),
		spirits: p.spirits?.length ?? 0,
		augments: (p.unplacedAugments ?? [])
			.map((a) => itemName({ name: a.name ?? 'Spirit', type: 'augment' }))
			.sort()
	};
}

function multisetDiff(before: string[], after: string[]): { plus: string[]; minus: string[] } {
	const left = [...before];
	const plus: string[] = [];
	for (const x of after) {
		const i = left.indexOf(x);
		if (i >= 0) left.splice(i, 1);
		else plus.push(x);
	}
	return { plus, minus: left };
}

function diceText(d: Record<string, number>): string {
	const parts = Object.entries(d)
		.filter(([, n]) => n > 0)
		.map(([tier, n]) => `${n} ${tier}`);
	return parts.join(' + ') || 'none';
}

/** Facts that changed between two snapshots (each a short phrase). */
function changes(a: OwnSnapshot, b: OwnSnapshot): string[] {
	const out: string[] = [];
	if (a.barrier !== b.barrier) out.push(`Barrier ${a.barrier}→${b.barrier}`);
	if (a.maxBarrier !== b.maxBarrier) out.push(`Max Barrier ${a.maxBarrier}→${b.maxBarrier}`);
	if (a.vp !== b.vp) out.push(`VP ${a.vp}→${b.vp}`);
	if (a.status !== b.status) out.push(`status step ${a.status}→${b.status}`);
	if (diceText(a.dice) !== diceText(b.dice))
		out.push(`dice ${diceText(a.dice)} → ${diceText(b.dice)}`);
	for (const offer of multisetDiff(a.diceOffers, b.diceOffers).plus)
		out.push(`then choose whether to replace current dice with ${offer}`);
	const items = multisetDiff(a.items, b.items);
	if (items.minus.length) out.push(`pay ${items.minus.join(', ')}`);
	if (items.plus.length) out.push(`gain ${items.plus.join(', ')}`);
	const aug = multisetDiff(a.augments, b.augments);
	if (aug.plus.length) out.push(`gain ${aug.plus.join(', ')} (unplaced augment)`);
	if (b.powers !== a.powers) out.push(`Powers held ${a.powers}→${b.powers}`);
	if (b.powerChoices > a.powerChoices) out.push(`then choose 1 of ${b.powerChoices} Power cards`);
	if (b.draws > a.draws) out.push('then a spirit draw (you choose what to summon)');
	if (b.spirits !== a.spirits) out.push(`spirits ${a.spirits}→${b.spirits}`);
	return out;
}

/**
 * The effect of one command for `seat`, from dry runs with two public trial seeds. A phrase that
 * differs between the runs depends on luck and is reported as "(random)".
 */
function effectOf(s: PublicGameState, seat: SeatColor, cmd: GameCommand, catalog: PlayCatalog) {
	const before = snapshot(s.players[seat]!);
	const runs = [0, 1].map((k) => {
		const copy = structuredClone(s);
		copy.rng = { seed: trialSeed(s, seat, 'effect', k), cursor: 0 };
		const res = applyGameCommand(copy, botActorFor(copy, seat), cmd, catalog);
		return res.ok ? changes(before, snapshot(res.state.players[seat]!)) : null;
	});
	if (!runs[0] || !runs[1]) return null;
	const same = runs[0].filter((c) => runs[1]!.includes(c));
	const random = runs[0].length !== same.length || runs[1].length !== same.length;
	const parts = random ? [...same, 'plus a random result'] : same;
	return parts.length
		? parts.join('; ')
		: 'no change to your Barrier, Max Barrier, VP, dice or items';
}

function failureOf(s: PublicGameState, seat: SeatColor, cmd: GameCommand, catalog: PlayCatalog) {
	const res = applyGameCommand(s, botActorFor(s, seat), cmd, catalog);
	return res.ok ? null : { code: res.error.code, message: res.error.message.replace(/\.$/, '') };
}

function errorOf(s: PublicGameState, seat: SeatColor, cmd: GameCommand, catalog: PlayCatalog) {
	return failureOf(s, seat, cmd, catalog)?.message ?? null;
}

function rowLine(
	s: PublicGameState,
	seat: SeatColor,
	row: LocationInteraction,
	n: number,
	catalog: PlayCatalog
): string {
	const me = s.players[seat]!;
	if (isMonsterFightRow(row)) return fightRowLine(s, seat, row, n, catalog);
	const variants = locationRowCommands(s, seat, catalog).filter(
		(c) => c.type === 'resolveLocationInteraction' && c.rowIndex === row.rowIndex
	);
	const legal = variants.filter((c) => errorOf(s, seat, c, catalog) === null);
	const head = `(${n}) ${interactionSummary(row)}`;
	const repeat = row.kind === 'trade' ? '; repeatable while you can pay' : '';
	if (legal.length === 0) {
		const failure = failureOf(
			s,
			seat,
			variants[0] ?? { type: 'resolveLocationInteraction', rowIndex: row.rowIndex },
			catalog
		);
		const why = failure?.message ?? 'not possible now';
		const payers =
			failure?.code === 'cannot_afford'
				? `; you hold ${
						[
							...new Set(
								row.cost.flatMap((req) =>
									eligibleCostSlots(req, me.mats).map((i) =>
										itemName({ name: me.mats[i].name ?? 'rune', type: me.mats[i].type })
									)
								)
							)
						].join(', ') || 'nothing'
					} that pays it`
				: '';
		return `${head}: NOT POSSIBLE now — ${why}${payers}`;
	}
	const effect = effectOf(s, seat, legal[0], catalog) ?? 'not possible now';
	const variantsNote = legal.length > 1 ? ` (${legal.length} ways to pay/choose; first shown)` : '';
	return `${head}: possible; effect now: ${effect}${variantsNote}${repeat}`;
}

/** The Monster Fight trade (Great Plains): which held cards it can fight now, or why not (the
 *  trial fights of each card follow under "monster fights here"). */
function fightRowLine(
	s: PublicGameState,
	seat: SeatColor,
	row: LocationInteraction,
	n: number,
	catalog: PlayCatalog
): string {
	const me = s.players[seat]!;
	const head = `(${n}) ${interactionSummary(row)}`;
	const hand = me.monsterHand ?? [];
	// A fight needs a held card and a battle action. A draw needs neither.
	// Check real commands so a lone Lurker still counts when every deck is empty.
	const actor = botActorFor(s, seat);
	const canDraw = (cmd: Extract<GameCommand, { type: 'drawMonsterCards' }>) =>
		canApply(s, actor, cmd, catalog) ?? errorOf(s, seat, cmd, catalog) === null;
	const decks = ([1, 2, 3] as const).filter((difficulty) => canDraw({ type: 'drawMonsterCards', difficulty }));
	const permanent = canDraw({ type: 'drawMonsterCards', difficulty: 1, permanent: true });
	const sources = [
		...(decks.length ? [`Difficulty ${decks.join('/')}`] : []),
		...(permanent ? [s.permanentMonster?.name ?? 'the permanent monster'] : [])
	].join(' or ');
	if (hand.length === 0) {
		if (!sources) return `${head}: NOT POSSIBLE now — you hold no monster card and ${canAfford(row, me.mats) ? 'no draw is available' : 'cannot pay for a draw here'}`;
		const fight = monsterFightsLeft(me, true, s.round) > 0
			? 'then you may fight a kept card with the same payment'
			: 'no battle action left to fight this round';
		return `${head}: possible; you hold no monster card, so draw one here first (${sources}); ${fight}`;
	}
	const tries = hand.map((card, handIndex) => ({ card, error: errorOf(s, seat, { type: 'startCombat', handIndex }, catalog) }));
	const open = tries.filter((t) => t.error === null);
	if (open.length === 0) {
		const reason = [...new Set(tries.map((t) => t.error))].join('; ');
		if (sources) return `${head}: possible to draw from ${sources}; cannot fight now — ${reason}`;
		const payers = [
			...new Set(
				row.cost.flatMap((req) =>
					eligibleCostSlots(req, me.mats).map((i) => itemName({ name: me.mats[i].name ?? 'rune', type: me.mats[i].type }))
				)
			)
		];
		return `${head}: NOT POSSIBLE now — ${reason}; you hold ${payers.join(', ') || 'no basic rune'} that pays it`;
	}
	const draw = sources ? `; you can also draw from ${sources} with the same payment` : '';
	return `${head}: possible; you may fight ${open.map((t) => t.card.name).join(' or ')} (trial fights below)${draw}`;
}

// ── Monster facts ───────────────────────────────────────────────────────────

/** A note on a Difficulty 3 card that takes less damage from the seat at its status (the trial fights already count it). */
function reductionNote(state: PublicGameState, seat: SeatColor, card: MonsterState): string {
	const fight = monsterFightContext(state, seat);
	const n = difficulty3DamageReduction(state.players[seat]?.statusLevel, card, fight);
	if (difficulty2Enraged(card, fight)) return ` (its ability is on against you: defeating it gives only an Arcane Abyss Summon, no VP)`;
	return n > 0 ? ` (at your status you deal ${n} less damage to it; counted in these fights)` : '';
}

/** Fight hand card `index` in `trials` copies of `s` (engine `fightMonster`, trial seeds). */
function fightStats(
	s: PublicGameState,
	seat: SeatColor,
	index: number,
	catalog: PlayCatalog,
	trials: number,
	seedOf: (trial: number) => number
): { text: string } | null {
	let corrupted = 0;
	let silenced = 0;
	let kills = 0;
	let lost = 0;
	let dealt = 0;
	for (let k = 0; k < trials; k++) {
		const copy = structuredClone(s);
		copy.rng = { seed: seedOf(k), cursor: 0 };
		const res = fightMonster(copy, seat, catalog, index);
		if (!res) return null;
		if (res.corrupted) corrupted += 1;
		if (!res.attacked) silenced += 1;
		if (res.killed) kills += 1;
		lost += res.barrierLost;
		dealt += res.playerDamage;
	}
	const barrier = s.players[seat]!.barrier;
	if (silenced === trials)
		return {
			text: `its hit vs your Barrier ${barrier}: you are corrupted before you attack (so you do not attack) in all ${trials} trials; you defeat it in ${kills}/${trials}`
		};
	const avg = (n: number) => (n / trials).toFixed(1);
	if (corrupted === 0)
		return {
			text: `its hit vs your Barrier ${barrier}: you survive (lose ${avg(lost)} Barrier on average) and attack; you defeat it in ${kills}/${trials} trials (average damage ${avg(dealt)})`
		};
	return {
		text: `its hit vs your Barrier ${barrier}: you are corrupted in ${corrupted}/${trials} trials (still attacking in ${corrupted - silenced} of them); you defeat it in ${kills}/${trials} trials (average damage ${avg(dealt)})`
	};
}

/** Short fact lines for each monster card in the seat's hand, in state `s`. */
export function monsterFactLines(
	s: PublicGameState,
	seat: SeatColor,
	catalog: PlayCatalog,
	opts: { destination?: string; heldPowers?: boolean } = {}
): string[] {
	const me = s.players[seat];
	const hand = me?.monsterHand ?? [];
	if (!me || hand.length === 0) return [];
	const destination = opts.destination ?? 'Arcane Abyss';
	const base =
		s.phase === 'location' && me.navigationDestination === destination
			? s
			: hypotheticalAt(s, seat, destination, catalog);
	const lines: string[] = [];
	hand.forEach((card, index) => {
		const without = fightStats(base, seat, index, catalog, TRIALS, (k) =>
			trialSeed(s, seat, `fight${index}`, k)
		);
		if (!without) return;
		lines.push(
			`${card.name} (Barrier ${card.hp}/${card.maxHp}, hit ${card.damage}): ${without.text}${reductionNote(base, seat, card)}`
		);
		if (opts.heldPowers) {
			for (const power of new Set(me.powerInventory ?? [])) {
				const committed = hypotheticalAt(s, seat, destination, catalog, power);
				const withPower = fightStats(committed, seat, index, catalog, TRIALS, (k) =>
					trialSeed(s, seat, `fight${index}`, k)
				);
				if (withPower && withPower.text !== without.text)
					lines.push(
						`  with your Power "${navigationPowerById(power)?.name ?? power}" committed: ${withPower.text}`
					);
			}
		}
	});
	return lines;
}

/** Trial fights per card type in the deck odds (kept small: it runs at every Navigation). */
const DECK_TRIALS = 4;

/**
 * Odds against a card drawn from each Abyss deck, with what the seat holds now: every catalog
 * card of that difficulty (public card list, not the hidden deck order) is fought
 * `DECK_TRIALS` times through the engine's `fightMonster` from state `s` (the seat placed at
 * the Abyss). Card types weigh equally.
 */
export function deckOddsLines(s: PublicGameState, seat: SeatColor, catalog: PlayCatalog): string[] {
	const me = s.players[seat];
	if (!me) return [];
	const lines: string[] = [];
	for (const difficulty of [1, 2, 3] as const) {
		const cards = (catalog.monsters ?? []).filter((m) => monsterDifficulty(m, catalog) === difficulty);
		if (!cards.length) continue;
		let fights = 0;
		let kills = 0;
		let corrupted = 0;
		let lost = 0;
		cards.forEach((monster, c) => {
			for (let k = 0; k < DECK_TRIALS; k++) {
				const copy = structuredClone(s);
				const p = copy.players[seat]!;
				p.monsterHand = [...(p.monsterHand ?? []), monsterCardFromCatalog(monster, catalog)];
				copy.rng = { seed: trialSeed(s, seat, `deck${difficulty}:${c}`, k), cursor: 0 };
				const res = fightMonster(copy, seat, catalog, p.monsterHand.length - 1);
				if (!res) continue;
				fights += 1;
				if (res.killed) kills += 1;
				if (res.corrupted) corrupted += 1;
				lost += res.barrierLost;
			}
		});
		if (!fights) continue;
		const pct = (n: number) => `${Math.round((100 * n) / fights)}%`;
		lines.push(
			`Difficulty ${difficulty} (${cards.length} cards): you defeat it in one fight ${pct(kills)}; its hit corrupts you ${pct(corrupted)}; average Barrier lost ${(lost / fights).toFixed(1)}`
		);
	}
	return lines;
}

// ── Destination preview and pace ───────────────────────────────────────────

/** One block of lines per destination (navigation decisions). */
export function destinationPreviewLines(
	state: PublicGameState,
	seat: SeatColor,
	catalog: PlayCatalog
): string[] {
	const me = state.players[seat];
	if (!me) return [];
	const out: string[] = [];
	for (const destination of ALL_DESTINATIONS) {
		const s = hypotheticalAt(state, seat, destination, catalog);
		const rows = buildLocationInteractions(
			catalog.locations?.find((l) => l.name === destination)?.rewardRows,
			destination
		);
		out.push(`  ${locationLabel(destination)}:`);
		// Ocean King can fill the pool at the reveal. On this copy only, preview the keep
		// branch so that a future choice doesn't make every location action look illegal.
		const offers = diceOffers(s.players[seat]!);
		if (offers.length) {
			out.push(`    At reveal you may replace dice with ${offers.join(' and ')}. Preview assumes you keep your current dice.`);
			keepPendingDice(s.players[seat]!);
		}
		rows.forEach((row, i) => out.push(`    ${rowLine(s, seat, row, i + 1, catalog)}`));
		if (destination === 'Arcane Abyss') {
			const draws = ([1, 2, 3] as const).map((difficulty) => ({
				difficulty,
				error: errorOf(s, seat, { type: 'drawMonsterCards', difficulty }, catalog)
			}));
			const open = draws.filter((d) => !d.error).map((d) => d.difficulty);
			out.push(
				open.length
					? `    monster draw: possible from Difficulty ${open.join('/')} (your hand ${me.monsterHand?.length ?? 0}/${MONSTER_HAND_LIMIT})`
					: `    monster draw: NOT POSSIBLE now — ${[...new Set(draws.map((d) => d.error))].join('; ')}`
			);
			const facts = monsterFactLines(state, seat, catalog, { destination, heldPowers: true });
			out.push(
				facts.length
					? `    monster fights (engine trial fights, ${TRIALS} rolls each):`
					: '    monster fights: no card in your hand'
			);
			for (const line of facts) out.push(`      ${line}`);
			const odds = deckOddsLines(s, seat, catalog);
			if (odds.length) {
				out.push(
					`    a NEW card from each deck (every card of that difficulty, ${DECK_TRIALS} trial fights each, with what you hold now):`
				);
				for (const line of odds) out.push(`      ${line}`);
			}
		} else if (rows.some(isMonsterFightRow) && (me.monsterHand?.length ?? 0) > 0) {
			// The Monster Fight trade: the same trial fights as at the Arcane Abyss, for the held cards.
			const facts = monsterFactLines(state, seat, catalog, { destination, heldPowers: true });
			if (facts.length) out.push(`    monster fights here (engine trial fights, ${TRIALS} rolls each; the runes are paid first):`);
			for (const line of facts) out.push(`      ${line}`);
		} else if (rows.length === 0) out.push('    no location actions');
	}
	return out;
}

export function paceLine(
	state: PublicGameState,
	seat: SeatColor,
	catalog?: unknown
): string {
	const target = VP_TO_WIN;
	const vp = state.players[seat]?.victoryPoints ?? 0;
	const roundsLeft = Math.max(1, MAX_ROUNDS - state.round + 1);
	const need = Math.max(0, target - vp);
	return `PACE: round ${state.round} of ${MAX_ROUNDS}; you have ${vp} VP; ${target} VP wins; ${need} VP to go in ${roundsLeft} round${roundsLeft === 1 ? '' : 's'} (this one included) = ${(need / roundsLeft).toFixed(1)} VP per round.`;
}

/** Fight facts for revealed monster cards (as if each were kept). */
function revealFactLines(state: PublicGameState, seat: SeatColor, catalog: PlayCatalog): string[] {
	const me = state.players[seat];
	const cards = me?.pendingMonsterDraw?.cards ?? [];
	return cards.flatMap((card, i) => {
		const s = structuredClone(state);
		const p = s.players[seat]!;
		p.pendingMonsterDraw = null as never;
		// A full hand must swap; don't simulate an illegal two-card hand.
		p.monsterHand = [...(p.monsterHand ?? []).slice(0, MONSTER_HAND_LIMIT - 1), structuredClone(card)];
		const stats = fightStats(s, seat, p.monsterHand.length - 1, catalog, TRIALS, (k) =>
			trialSeed(state, seat, `reveal${i}`, k)
		);
		return stats
			? [
					`  revealed card ${i + 1}: ${card.name} (Barrier ${card.hp}/${card.maxHp}, hit ${card.damage}): ${stats.text}${reductionNote(state, seat, card)}`
				]
			: [];
	});
}

/** The ENGINE FACTS block for one decision (empty when there is nothing to check). */
export function decisionFacts(
	state: PublicGameState,
	seat: SeatColor,
	catalog: PlayCatalog,
	kind: DecisionKind
): string[] {
	try {
		if (kind === 'navigation')
			return [
				`DESTINATION PREVIEW (you alone placed at each destination in a copy of the game, with what you hold now; ${TRIALS} trial fights use practice rolls, not the real ones):`,
				...destinationPreviewLines(state, seat, catalog)
			];
		const me = state.players[seat];
		if (state.phase !== 'location') return [];
		const destination = me?.navigationDestination;
		if (!me || !destination || (destination !== 'Arcane Abyss' && !monsterFightTradeAt(catalog.locations, destination))) return [];
		if (kind === 'monster-reveal') {
			const lines = revealFactLines(state, seat, catalog);
			// The card may replace a held one, so the held cards' fights are shown too.
			const held = me.pendingMonsterDraw?.maxCards === 1 && (me.monsterHand?.length ?? 0) > 0 ? monsterFactLines(state, seat, catalog, { destination }) : [];
			return lines.length
				? [
						`MONSTER CARDS REVEALED (${TRIALS} trial fights each, practice rolls):`,
						...lines,
						...(held.length ? [`MONSTER HAND, the cards you hold now (${TRIALS} trial fights each, practice rolls):`, ...held.map((l) => `  ${l}`)] : [])
					]
				: [];
		}
		const facts = monsterFactLines(state, seat, catalog, { destination });
		const where = destination === 'Arcane Abyss' ? '' : `, for the ${locationLabel(destination)} Monster Fight`;
		return facts.length
			? [
					`MONSTER HAND${where} (${TRIALS} trial fights each, practice rolls):`,
					...facts.map((l) => `  ${l}`)
				]
			: [];
	} catch (err) {
		// A preview must never stop a game: say it failed instead.
		return [`(engine facts unavailable: ${(err as Error).message.slice(0, 120)})`];
	}
}
