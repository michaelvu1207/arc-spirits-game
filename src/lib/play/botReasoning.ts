/**
 * The bot reasoning log and the public "who is reading it" marks.
 *
 * Every action a bot seat commits (an AI seat's answer with its reason, or a built-in bot's
 * command without one) is appended to `state.botReasoning[seat]` IN THE SAME COMMIT as the
 * action (service.ts runRoomCommand `reasoning`). The log is never part of the room
 * projection; the reasoning route serves one seat at a time through {@link visibleReasoning},
 * which holds back entries made during a secret Navigation choice until that round's reveal.
 *
 * Reading is public: `openReasoning` / `closeReasoning` set or clear the reader's mark in
 * `state.reasoningReaders`, and {@link activeReaders} (projected to every viewer) keeps only
 * marks of the current round of an active game whose reader still holds the seat, so a closed
 * browser leaves a stale mark at most until the next round starts.
 */
import {
	SEAT_COLORS,
	type BotReasoningEntry,
	type CommandResult,
	type GameActor,
	type GameCommand,
	type PublicGameState,
	type SeatColor
} from './types';

/** Entries kept per seat (oldest dropped first). */
export const BOT_REASONING_CAP = 40;
/** Longest stored reason, in characters. */
export const BOT_REASON_MAX = 400;
/** Longest stored label, in characters. */
export const BOT_LABEL_MAX = 200;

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

/** True while the Navigation choice of the current round is still secret. */
export function navigationIsSecret(state: Pick<PublicGameState, 'status' | 'phase' | 'revealedDestinations'>): boolean {
	return state.status === 'active' && state.phase === 'navigation' && !state.revealedDestinations;
}

/**
 * Append one entry for `seat` to `state` (mutates; call on the state about to be committed).
 * `before` is the state the action was decided on: its round, phase and revision are recorded.
 */
export function recordBotReasoning(
	state: PublicGameState,
	before: Pick<PublicGameState, 'round' | 'phase' | 'revision' | 'status' | 'revealedDestinations'>,
	seat: SeatColor,
	input: { label: string; reason?: unknown; auto?: boolean; commandType?: string }
): BotReasoningEntry {
	const entry: BotReasoningEntry = {
		round: before.round,
		phase: before.phase,
		label: cleanBotText(input.label, BOT_LABEL_MAX) ?? '(an action)',
		revision: before.revision
	};
	const reason = cleanBotText(input.reason, BOT_REASON_MAX);
	if (reason) entry.reason = reason;
	if (navigationIsSecret(before)) entry.secret = true;
	if (input.commandType && PRIVATE_COMMANDS.has(input.commandType)) entry.private = true;
	if (input.auto) entry.auto = true;
	const log = { ...(state.botReasoning ?? {}) };
	log[seat] = [...(log[seat] ?? []), entry].slice(-BOT_REASONING_CAP);
	state.botReasoning = log;
	return entry;
}

/** Whether `entry` must be withheld from every reader of `state` now. */
export function reasoningEntryHidden(entry: BotReasoningEntry, state: PublicGameState): boolean {
	return entry.secret === true && entry.round === state.round && navigationIsSecret(state);
}

export interface SeatReasoning {
	seat: SeatColor;
	revision: number;
	round: number;
	/** Readable entries, newest first. */
	entries: BotReasoningEntry[];
	/** Entries of this round's secret Navigation choice, shown after the reveal. */
	hiddenCount: number;
}

/** What anyone may read of `seat`'s log in `state` now (the server-side secrecy rule). */
export function visibleReasoning(state: PublicGameState, seat: SeatColor): SeatReasoning {
	const all = state.botReasoning?.[seat] ?? [];
	const entries: BotReasoningEntry[] = [];
	let hiddenCount = 0;
	const redact = state.status === 'active';
	for (const entry of all) {
		if (reasoningEntryHidden(entry, state)) hiddenCount += 1;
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
