/**
 * Writing the seat history: one call for every step that is saved.
 *
 * {@link recordStepHistory} compares the state before and after a step and appends, for each
 * seat the step touched, one history entry:
 *  - the seat that acted gets its action in a few plain words ({@link historyLabel}) and what
 *    it gained or lost (ending a step is not listed, unless an AI seat says why it stopped);
 *  - every other seat that gained or lost something gets a line that says when ("Start of
 *    Benefits", "After Ana's action") and what.
 *
 * Everything written here is already public on the board: {@link publicChanges} reads only
 * fields every viewer has (Victory Points, Barrier, status, spirits, runes, attack dice, the
 * held monster card). Secret and private entries are flagged by seatHistory.ts and held back
 * by `visibleHistory`. The HTTP room service and the WebSocket room host both call this, so
 * the two never record differently.
 */
import { buildLocationInteractions } from './locationInteractions';
import { locationLabel } from './locations';
import { navigationPowerById } from './navigationPowers';
import { recordSeatHistory, seatLog } from './seatHistory';
import { pendingDiceReplacement } from './diceReplacement';
import {
	STATUS_LADDER,
	type GameCommand,
	type GamePhase,
	type PlayCatalog,
	type PrivatePlayerState,
	type PublicGameState,
	type SeatColor
} from './types';

const PHASE_NAMES: Record<GamePhase, string> = {
	navigation: 'Navigation',
	encounter: 'Encounter',
	location: 'Location',
	benefits: 'Benefits',
	awakening: 'Awakening',
	cleanup: 'Cleanup'
};

/** Commands that are not a move in the game: they never make an entry of their own. */
const NOT_A_MOVE: ReadonlySet<GameCommand['type']> = new Set([
	'claimSeat',
	'releaseSeat',
	'selectGuardian',
	'setNavigationTimer',
	'startGame',
	'selectNavigationDestination',
	'unlockNavigation',
	'forceAdvancePhase',
	'openReasoning',
	'closeReasoning',
	'dismissManualPrompt',
	'refillMarket',
	'debugGrant'
]);
/** "I am done with this step": listed only when an AI seat gives its reason for stopping. */
const DONE_WITH_STEP: ReadonlySet<GameCommand['type']> = new Set([
	'endLocationActions',
	'commitBenefits',
	'commitAwakening',
	'commitCleanup',
	'commitRound',
	'passEncounter'
]);

type Player = PrivatePlayerState;

/** What one seat publicly gained or lost between two states. */
export interface PublicChanges {
	victoryPoints: number;
	barrier: number;
	maxBarrier: number;
	/** The new status name when it changed. */
	status: string | null;
	spiritsGained: string[];
	spiritsLost: string[];
	awakened: string[];
	/** Rune name → how many more (or fewer) are held. */
	runes: Record<string, number>;
	/** Attack die tier → how many more (or fewer) are held. */
	dice: Record<string, number>;
	monsterCardsKept: string[];
}

function countBy(names: string[]): Map<string, number> {
	const out = new Map<string, number>();
	for (const name of names) out.set(name, (out.get(name) ?? 0) + 1);
	return out;
}
function countDelta(before: string[], after: string[]): Record<string, number> {
	const was = countBy(before);
	const now = countBy(after);
	const out: Record<string, number> = {};
	for (const name of new Set([...was.keys(), ...now.keys()])) {
		const delta = (now.get(name) ?? 0) - (was.get(name) ?? 0);
		if (delta !== 0) out[name] = delta;
	}
	return out;
}
const runeNames = (player: Player) =>
	(player.mats ?? []).filter((mat) => mat.hasRune).map((mat) => mat.name ?? 'Rune');
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function publicChanges(before: Player | undefined, after: Player | undefined): PublicChanges {
	const changes: PublicChanges = {
		victoryPoints: 0,
		barrier: 0,
		maxBarrier: 0,
		status: null,
		spiritsGained: [],
		spiritsLost: [],
		awakened: [],
		runes: {},
		dice: {},
		monsterCardsKept: []
	};
	if (!before || !after) return changes;
	changes.victoryPoints = (after.victoryPoints ?? 0) - (before.victoryPoints ?? 0);
	changes.barrier = (after.barrier ?? 0) - (before.barrier ?? 0);
	changes.maxBarrier = (after.maxBarrier ?? 0) - (before.maxBarrier ?? 0);
	if ((after.statusLevel ?? 0) !== (before.statusLevel ?? 0)) {
		changes.status = STATUS_LADDER[after.statusLevel] ?? null;
	}
	const spirits = countDelta(
		(before.spirits ?? []).map((s) => s.name),
		(after.spirits ?? []).map((s) => s.name)
	);
	for (const [name, delta] of Object.entries(spirits)) {
		const list = delta > 0 ? changes.spiritsGained : changes.spiritsLost;
		for (let n = 0; n < Math.abs(delta); n++) list.push(name);
	}
	// Awakened: the same spirit in the same slot, face-down before and face-up now.
	for (const spirit of after.spirits ?? []) {
		const was = (before.spirits ?? []).find((s) => s.slotIndex === spirit.slotIndex && s.id === spirit.id);
		if (was?.isFaceDown && !spirit.isFaceDown) changes.awakened.push(spirit.name);
	}
	changes.runes = countDelta(runeNames(before), runeNames(after));
	changes.dice = countDelta(
		(before.attackDice ?? []).map((die) => die.tier),
		(after.attackDice ?? []).map((die) => die.tier)
	);
	const cards = countDelta(
		(before.monsterHand ?? []).map((card) => card.name),
		(after.monsterHand ?? []).map((card) => card.name)
	);
	changes.monsterCardsKept = Object.entries(cards)
		.filter(([, delta]) => delta > 0)
		.map(([name]) => name);
	return changes;
}

const signed = (amount: number) => (amount > 0 ? `+${amount}` : `−${Math.abs(amount)}`);
const plural = (amount: number, one: string, many: string) => (Math.abs(amount) === 1 ? one : many);

/** The changes as short lines, most important first. `told` names what the label already says. */
export function gainLines(
	changes: PublicChanges,
	told: { spirits?: boolean; awakened?: boolean; monsterCard?: boolean } = {}
): string[] {
	const lines: string[] = [];
	if (changes.victoryPoints) {
		lines.push(`${signed(changes.victoryPoints)} ${plural(changes.victoryPoints, 'Victory Point', 'Victory Points')}`);
	}
	if (changes.status) lines.push(`Became ${changes.status}`);
	if (changes.maxBarrier) lines.push(`${signed(changes.maxBarrier)} Max Barrier`);
	if (changes.barrier) lines.push(`${signed(changes.barrier)} Barrier`);
	for (const [tier, delta] of Object.entries(changes.dice)) {
		lines.push(`${signed(delta)} ${capital(tier)} Attack ${plural(delta, 'die', 'dice')}`);
	}
	for (const [name, delta] of Object.entries(changes.runes)) lines.push(`${signed(delta)} ${name}`);
	if (!told.spirits) {
		for (const name of changes.spiritsGained) lines.push(`Gained ${name}`);
		for (const name of changes.spiritsLost) lines.push(`Lost ${name}`);
	}
	if (!told.awakened) for (const name of changes.awakened) lines.push(`Awakened ${name}`);
	if (!told.monsterCard) for (const name of changes.monsterCardsKept) lines.push(`Holds ${name}`);
	return lines;
}

function anyChange(changes: PublicChanges): boolean {
	return gainLines(changes).length > 0;
}

const seatName = (state: PublicGameState, seat: SeatColor) =>
	state.seats?.[seat]?.displayName || capital(seat);
const list = (names: string[]) =>
	names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/** What `told` already covers, by command: the label names it, so the gains do not repeat it. */
function toldBy(command: GameCommand): { spirits?: boolean; awakened?: boolean; monsterCard?: boolean } {
	switch (command.type) {
		case 'spawnHandSpirit':
		case 'discardSpirit':
			return { spirits: true };
		case 'awakenSpirit':
		case 'manualAwaken':
			return { awakened: true };
		case 'keepMonsterCard':
			return { monsterCard: true };
		default:
			return {};
	}
}

/**
 * What `seat` did, in a few plain words, past tense. `before` is the state the command was
 * sent on, `after` the state it produced.
 */
export function historyLabel(
	command: GameCommand,
	before: PublicGameState,
	after: PublicGameState,
	seat: SeatColor,
	catalog?: PlayCatalog | null
): string {
	const was = before.players[seat];
	const changes = publicChanges(was, after.players[seat]);
	switch (command.type) {
		case 'lockNavigation': {
			const power = command.navigationPowerId ? navigationPowerById(command.navigationPowerId) : null;
			return `Went to ${locationLabel(command.destination)}${power ? `, playing the Power “${power.name}”` : ''}`;
		}
		case 'chooseNavigationPower': {
			const power = navigationPowerById(command.powerId);
			return `Kept the Power “${power?.name ?? command.powerId}”`;
		}
		case 'acquireNavigationPower':
			return 'Gained a random Navigation Power';
		case 'resolveNavigationPower': {
			const offer = was?.navigationPowerOffers?.find((o) => o.id === command.offerId);
			const option = offer?.options.find((o) => o.id === command.optionId);
			const power = offer ? navigationPowerById(offer.powerId)?.name : null;
			return `${power ? `Power “${power}”` : 'A Power'}: ${option?.label ?? 'chose an option'}`;
		}
		case 'tradeNavigationPower':
			return `Offered a trade to ${seatName(before, command.targetSeat)}`;
		case 'respondNavigationPowerTrade':
			return `${command.accept ? 'Accepted' : 'Declined'} a trade`;
		case 'initiatePvp':
			return 'Attacked the players at this location';
		case 'passEncounter':
			return 'Did not attack';
		case 'resolveLocationInteraction': {
			const destination = was?.navigationDestination ?? '';
			const rows = catalog?.locations?.find((l) => l.name === destination)?.rewardRows;
			const interaction = buildLocationInteractions(rows, destination).find(
				(i) => i.rowIndex === command.rowIndex
			);
			const action = interaction?.gains.find((gain) => gain.type === 'action');
			if (action?.type === 'action') {
				if (action.action === 'rest') return 'Rested';
				if (action.action === 'cultivate') return 'Cultivated';
				if (action.action === 'spiritWorldSummon') return 'Began a Spirit World Summon';
				if (action.action === 'abyssSummon') return 'Began an Arcane Abyss Summon';
			}
			return destination ? `Took a ${locationLabel(destination)} action` : 'Took a location action';
		}
		case 'spawnHandSpirit': {
			const summoned = list(changes.spiritsGained) || 'a spirit';
			return changes.spiritsLost.length
				? `Summoned ${summoned}, replacing ${list(changes.spiritsLost)}`
				: `Summoned ${summoned}`;
		}
		case 'discardHandDraws':
			return 'Summoned none of the drawn spirits';
		case 'redrawHandDraws':
			return 'Put the drawn spirits back and drew again';
		case 'drawMonsterCards':
			return command.permanent ? 'Took the permanent monster' : `Drew a Difficulty ${command.difficulty} monster card`;
		case 'keepMonsterCard':
			if (command.returnToDeck) return 'Put the monster card back';
			return `Kept ${list(changes.monsterCardsKept) || 'the monster card'}`;
		case 'startCombat': {
			const card = was?.monsterHand?.[command.handIndex];
			const name = card?.name ?? 'a monster';
			const stillHeld = (after.players[seat]?.monsterHand ?? []).some((c) => c.id === card?.id);
			return stillHeld ? `Fought ${name}` : `Defeated ${name}`;
		}
		case 'resolveMonsterReward':
			return 'Took the monster’s rewards';
		case 'resolveAwakenReward':
			return 'Took the Benefits rewards';
		case 'awakenSpirit':
		case 'manualAwaken': {
			const spirit = was?.spirits.find((s) => s.slotIndex === command.slotIndex);
			return `Awakened ${spirit?.name ?? 'a spirit'}`;
		}
		case 'discardSpirit': {
			const spirit = was?.spirits.find((s) => s.slotIndex === command.slotIndex);
			return `Discarded ${spirit?.name ?? 'a spirit'}`;
		}
		case 'discardRune':
			return 'Discarded a rune';
		case 'discardAttackDie':
			return 'Threw away an attack die';
		case 'placeAugmentOnSpirit': {
			const spirit = was?.spirits.find((s) => s.slotIndex === command.spiritSlotIndex);
			return `Placed a ${command.className ? `${command.className} ` : ''}Spirit Augment on ${spirit?.name ?? 'a spirit'}`;
		}
		case 'discardUnplacedAugments':
			return 'Discarded Spirit Augments';
		case 'infiltratorSwap':
			return 'Swapped attack dice (Infiltrator)';
		case 'resolveDecision': {
			const offer = pendingDiceReplacement(was);
			if (offer?.incomingDice && offer.id === command.decisionId) {
				if (command.optionId === 'keep') return 'Kept current attack dice';
				const count = command.selectedInstanceIds?.length ?? 0;
				return `Swapped in ${count} ${offer.incomingDice.tier} attack ${count === 1 ? 'die' : 'dice'}`;
			}
			return 'Used a class effect';
		}
		case 'endLocationActions':
			return 'Ended the Location step';
		case 'commitBenefits':
			return 'Ended the Benefits step';
		case 'commitAwakening':
			return 'Ended the Awakening step';
		case 'commitCleanup':
		case 'commitRound':
			return 'Ended the round';
		default:
			return 'Changed the board';
	}
}

/** When a seat gained or lost something without acting: what the line is called. */
function passiveLabel(before: PublicGameState, after: PublicGameState, actor: SeatColor | null): string {
	if (after.round !== before.round) return `End of round ${before.round}`;
	if (after.phase !== before.phase) return `Start of ${PHASE_NAMES[after.phase]}`;
	if (actor) return `After ${seatName(before, actor)}’s action`;
	return 'Game event';
}

export interface HistoryStep {
	/** The seat that sent the command, when a seat did (absent: a timer advanced the game). */
	seat?: SeatColor | null;
	command?: GameCommand | null;
	/** Set for a bot seat: every command it commits is listed, with an AI seat's reason. */
	bot?: { reason?: unknown; auto?: boolean } | null;
	catalog?: PlayCatalog | null;
}

/**
 * Record what one saved step did, for every seat. Mutates `after` (the state about to be
 * committed); `before` is the state the step began on. Never throws: a history line is not
 * worth failing a move for.
 */
export function recordStepHistory(after: PublicGameState, before: PublicGameState, step: HistoryStep = {}): void {
	try {
		if (before.status !== 'active' && after.status !== 'active') return;
		const command = step.command ?? null;
		const actor = step.seat && command && !NOT_A_MOVE.has(command.type) ? step.seat : null;
		const listed = new Set<SeatColor>();

		if (actor && command) {
			const bot = step.bot ?? null;
			const hasReason = typeof bot?.reason === 'string' && bot.reason.trim().length > 0;
			// "I am done" says nothing by itself: it is listed only with an AI seat's reason.
			// A player's destination is listed at the reveal (they may lock and unlock many times);
			// a bot's is listed now, held back until the reveal, so its reason goes with it.
			const skip =
				(DONE_WITH_STEP.has(command.type) && !hasReason) ||
				(command.type === 'lockNavigation' && !bot);
			if (!skip) {
				const changes = publicChanges(before.players[actor], after.players[actor]);
				recordSeatHistory(after, before, actor, {
					label: historyLabel(command, before, after, actor, step.catalog),
					gains: gainLines(changes, toldBy(command)),
					reason: bot?.reason,
					auto: bot?.auto,
					commandType: command.type
				});
				listed.add(actor);
			}
		}

		// The destinations were just revealed: every seat that has no destination line yet
		// (a player, or a seat the timer locked) gets one.
		if (!before.revealedDestinations && after.revealedDestinations) {
			for (const seat of after.activeSeats) {
				if (listed.has(seat)) continue;
				const player = after.players[seat];
				if (!player?.navigationDestination) continue;
				const has = seatLog(after, seat).some(
					(entry) => entry.round === before.round && entry.kind === 'lockNavigation'
				);
				if (has) continue;
				const power = player.navigationPower ? navigationPowerById(player.navigationPower) : null;
				recordSeatHistory(after, before, seat, {
					label: `Went to ${locationLabel(player.navigationDestination)}${power ? `, playing the Power “${power.name}”` : ''}`,
					gains: gainLines(publicChanges(before.players[seat], player)),
					commandType: 'lockNavigation',
					phase: 'navigation'
				});
				listed.add(seat);
			}
		}

		// Everyone else the step changed (and the acting seat, when its command made no line).
		const samePhase = after.round === before.round && after.phase === before.phase;
		for (const seat of after.activeSeats) {
			if (listed.has(seat)) continue;
			const changes = publicChanges(before.players[seat], after.players[seat]);
			if (!anyChange(changes)) continue;
			recordSeatHistory(after, before, seat, {
				label: passiveLabel(before, after, samePhase && actor !== seat ? actor : null),
				gains: gainLines(changes),
				phase: after.round === before.round ? after.phase : before.phase
			});
		}
	} catch {
		/* the move still commits */
	}
}
