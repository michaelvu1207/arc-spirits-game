/**
 * Each seat's history, and the public "who is reading a bot's reasons" marks.
 *
 * Michael, 2026-11-29: "rename this to a history tab where for the bots it happens to show
 * reasoning but for other players it shows the actions and choices/benefits they got".
 * Every step that is saved appends, for each seat it touched, one entry to
 * `state.seatHistory[seat]` IN THE SAME COMMIT (seatHistoryRecord.ts recordStepHistory): what
 * the seat did in a few words, what it publicly gained or lost, and for an AI seat its reason.
 * The log is never part of the room projection; the history route serves one seat at a time
 * through {@link visibleHistory}, which holds back entries made during a secret Navigation
 * choice until that round's reveal. A seat reads its own history whole; everyone else reads
 * the same public version of it.
 *
 * Reading is public: `openReasoning` / `closeReasoning` set or clear the reader's mark in
 * `state.reasoningReaders`, and {@link activeReaders} (projected to every viewer) keeps only
 * marks of the current round of an active game whose reader still holds the seat, so a closed
 * browser leaves a stale mark at most until the next round starts.
 */
import {
	SEAT_COLORS,
	type SeatHistoryEntry,
	type CommandResult,
	type GamePhase,
	type GameActor,
	type GameCommand,
	type PublicGameState,
	type SeatColor
} from './types';

/** Entries kept per seat (oldest dropped first). */
export const SEAT_HISTORY_CAP = 80;
/** Longest stored gain line, in characters, and the most lines one entry keeps. */
export const HISTORY_GAIN_MAX = 60;
export const HISTORY_GAINS_PER_ENTRY = 8;
/** Longest stored reason, in characters. */
export const BOT_REASON_MAX = 400;
/** Longest stored label, in characters. */
export const HISTORY_LABEL_MAX = 200;

/** Commands about a seat's private Navigation Powers (the cards, offers and trade proposals are
 *  private in the projection; publicLabelFor tells nothing of them either). */
const PRIVATE_COMMANDS: ReadonlySet<string> = new Set([
	'chooseNavigationPower',
	'resolveNavigationPower',
	'tradeNavigationPower',
	'respondNavigationPowerTrade'
]);
/** What a redacted private entry says while the game runs. */
export const PRIVATE_ENTRY_LABEL = 'A private Navigation Power choice (shown when the game ends)';

/** Plain text, at most `max` characters: control characters removed (line breaks kept, at most
 *  one blank line in a row), spaces collapsed, trimmed. Empty → undefined. */
export function cleanBotText(value: unknown, max: number): string | undefined {
	if (typeof value !== 'string') return undefined;
	let text = value
		.replace(/\r\n?/g, '\n')
		// eslint-disable-next-line no-control-regex
		.replace(/[\u0000-\u0009\u000b-\u001f\u007f​-‏‪-‮⁦-⁩]/g, ' ')
		.replace(/[ \t]+/g, ' ')
		.replace(/ *\n */g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
	if (!text) return undefined;
	if (text.length > max) text = `${text.slice(0, max - 1).trimEnd()}…`;
	return text;
}

/** `seat`'s stored entries, oldest first (a game begun before the rename keeps its log). */
export function seatLog(state: PublicGameState, seat: SeatColor): SeatHistoryEntry[] {
	return state.seatHistory?.[seat] ?? state.botReasoning?.[seat] ?? [];
}

/** True while the Navigation choice of the current round is still secret. */
export function navigationIsSecret(state: Pick<PublicGameState, 'status' | 'phase' | 'revealedDestinations'>): boolean {
	return state.status === 'active' && state.phase === 'navigation' && !state.revealedDestinations;
}

/**
 * Append one entry for `seat` to `state` (mutates; call on the state about to be committed).
 * `before` is the state the action was decided on: its round, phase and revision are recorded.
 */
export function recordSeatHistory(
	state: PublicGameState,
	before: Pick<PublicGameState, 'round' | 'phase' | 'revision' | 'status' | 'revealedDestinations'>,
	seat: SeatColor,
	input: {
		label: string;
		reason?: unknown;
		auto?: boolean;
		commandType?: string;
		gains?: string[];
		/** The phase the entry belongs to, when it is not the one the step began in. */
		phase?: GamePhase;
	}
): SeatHistoryEntry {
	const entry: SeatHistoryEntry = {
		round: before.round,
		phase: input.phase ?? before.phase,
		label: cleanBotText(input.label, HISTORY_LABEL_MAX) ?? '(an action)',
		revision: before.revision
	};
	const gains = (input.gains ?? [])
		.map((gain) => cleanBotText(gain, HISTORY_GAIN_MAX))
		.filter((gain): gain is string => !!gain)
		.slice(0, HISTORY_GAINS_PER_ENTRY);
	if (gains.length) entry.gains = gains;
	if (input.commandType) entry.kind = input.commandType;
	const reason = cleanBotText(input.reason, BOT_REASON_MAX);
	if (reason) entry.reason = reason;
	if (navigationIsSecret(before)) entry.secret = true;
	if (input.commandType && PRIVATE_COMMANDS.has(input.commandType)) entry.private = true;
	if (input.auto) entry.auto = true;
	const log = { ...(state.seatHistory ?? state.botReasoning ?? {}) };
	log[seat] = [...(log[seat] ?? []), entry].slice(-SEAT_HISTORY_CAP);
	state.seatHistory = log;
	delete state.botReasoning;
	return entry;
}

/** Whether `entry` must be withheld from every reader of `state` now. */
export function historyEntryHidden(entry: SeatHistoryEntry, state: PublicGameState): boolean {
	return entry.secret === true && entry.round === state.round && navigationIsSecret(state);
}

export interface SeatHistory {
	seat: SeatColor;
	revision: number;
	round: number;
	/** Readable entries, newest first. */
	entries: SeatHistoryEntry[];
	/** Entries of this round's secret Navigation choice, shown after the reveal. */
	hiddenCount: number;
}

/**
 * What `viewerSeat` may read of `seat`'s log in `state` now (the server-side secrecy rule).
 * The seat itself reads everything it did; anyone else (another seat, a spectator) does not
 * see a secret Navigation choice before the reveal, nor a private Power choice before the end.
 */
export function visibleHistory(
	state: PublicGameState,
	seat: SeatColor,
	viewerSeat: SeatColor | null = null
): SeatHistory {
	const all = seatLog(state, seat);
	const entries: SeatHistoryEntry[] = [];
	let hiddenCount = 0;
	const own = viewerSeat === seat;
	const redact = state.status === 'active' && !own;
	for (const entry of all) {
		if (!own && historyEntryHidden(entry, state)) hiddenCount += 1;
		else if (entry.private && redact) {
			const { reason: _reason, ...rest } = entry;
			entries.push({ ...rest, label: PRIVATE_ENTRY_LABEL, redacted: true });
		} else entries.push(entry);
	}
	entries.reverse();
	return { seat, revision: state.revision, round: state.round, entries, hiddenCount };
}

/** The reading marks that count now: reader seat → bot seat. */
export function activeReaders(state: PublicGameState): Partial<Record<SeatColor, SeatColor>> {
	const out: Partial<Record<SeatColor, SeatColor>> = {};
	const marks = state.reasoningReaders;
	if (!marks || state.status !== 'active') return out;
	for (const reader of SEAT_COLORS) {
		const mark = marks[reader];
		if (!mark || mark.round !== state.round) continue;
		if (!state.seats?.[reader]?.memberId) continue;
		if (!state.activeSeats.includes(mark.target) || mark.target === reader) continue;
		out[reader] = mark.target;
	}
	return out;
}

export function isReasoningPresenceCommand(
	command: Pick<GameCommand, 'type'>
): command is Extract<GameCommand, { type: 'openReasoning' | 'closeReasoning' }> {
	return command.type === 'openReasoning' || command.type === 'closeReasoning';
}

/**
 * The two presence commands. Legal for a seated player in every phase of an active game; they
 * touch nothing but `reasoningReaders` (and drop marks that no longer count), so no seat becomes
 * ready, no deadline moves and no seat is asked anything different. Mutates `state`.
 */
export function applyReasoningPresence(
	state: PublicGameState,
	actor: GameActor,
	command: Extract<GameCommand, { type: 'openReasoning' | 'closeReasoning' }>
): CommandResult {
	const reader = actor.seatColor;
	if (!reader) {
		return {
			ok: false,
			error: { code: 'seat_required', message: 'Only seated players are shown as readers.' }
		};
	}
	if (state.status !== 'active') {
		return { ok: false, error: { code: 'inactive', message: 'The game is not running.' } };
	}
	const live = activeReaders(state);
	const marks: NonNullable<PublicGameState['reasoningReaders']> = {};
	for (const [seat, target] of Object.entries(live) as [SeatColor, SeatColor][]) {
		marks[seat] = { target, round: state.round };
	}
	if (command.type === 'openReasoning') {
		const target = command.seatColor;
		if (!SEAT_COLORS.includes(target) || !state.activeSeats.includes(target) || target === reader) {
			return {
				ok: false,
				error: { code: 'seat_invalid', message: 'That seat has no reasoning to read.' }
			};
		}
		marks[reader] = { target, round: state.round };
	} else {
		delete marks[reader];
	}
	if (Object.keys(marks).length) state.reasoningReaders = marks;
	else delete state.reasoningReaders;
	state.revision += 1;
	return { ok: true, state };
}
