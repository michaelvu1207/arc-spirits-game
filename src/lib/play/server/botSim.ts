/** Live room seat management. Only the worker can make opponents' decisions.
 * Membership, not a name or a client-supplied difficulty, determines authority. */
import { SEAT_COLORS, type SeatColor, type PublicGameState } from '../types';
import { LIVE_AI_LABEL, LIVE_AI_PROFILE } from '../bots/liveModel.mjs';
import { aiPlayersEnabled } from './aiPlayers';
import {
	getSessionIdByRoomCode,
	getSessionModeByRoomCode,
	joinRoom,
	loadBotMembers,
	loadRawRoomState,
	loadRoomView,
	runRoomCommand,
	type RoomView
} from './service';

function requireAI(): void {
	if (!aiPlayersEnabled()) throw new Error('Opus 5.6 players are temporarily unavailable.');
}

function botMemberIdAt(
	state: PublicGameState,
	seat: SeatColor,
	members?: Map<string, string | null>
): string | null {
	const id = state.seats[seat]?.memberId;
	return id && members?.has(id) ? id : null;
}

export interface FillBotsOptions {
	targetSeats?: number;
	shuffleGuardians?: boolean;
}

export const TARGET_SEAT_COUNT = 4;

function shuffled<T>(items: T[]): T[] {
	const next = [...items];
	for (let i = next.length - 1; i > 0; i -= 1) {
		const j = Math.floor(Math.random() * (i + 1));
		[next[i], next[j]] = [next[j], next[i]];
	}
	return next;
}

async function hostLobby(roomCode: string, hostMemberId: string) {
	requireAI();
	const view = await loadRoomView(roomCode, { trustedMemberId: hostMemberId });
	if (view.member.role !== 'host') throw new Error('Only the host can add AI players.');
	if ((await getSessionModeByRoomCode(roomCode)) === 'ranked') {
		throw new Error('Bots are not allowed in ranked games.');
	}
	if (view.projection.status !== 'lobby') throw new Error('AI players can only join the lobby.');
	return view.projection;
}

type Lobby = RoomView['projection'];

/** Both Solo and Custom Lobby go through this exact same admission path. Use
 * committed snapshots for each subsequent seat, never return another seat's view. */
async function seatOpus(roomCode: string, seat: SeatColor, guardians: string[]) {
	const { memberId } = await joinRoom(roomCode, LIVE_AI_LABEL, null, {
		isBot: true,
		botProfile: LIVE_AI_PROFILE,
		admission: 'internal'
	});
	const { projection } = await runRoomCommand({
		roomCode,
		trustedMemberId: memberId,
		expectedRevision: null,
		command: { type: 'claimSeat', seatColor: seat }
	});
	const taken = new Set(SEAT_COLORS.map((s) => projection.seats[s]?.selectedGuardian));
	const guardianName = guardians.find((g) => !taken.has(g));
	if (!guardianName) throw new Error('No free Guardian in this lobby.');
	return (
		await runRoomCommand({
			roomCode,
			trustedMemberId: memberId,
			expectedRevision: null,
			command: { type: 'selectGuardian', guardianName }
		})
	).projection;
}

export async function fillBotSeats(
	roomCode: string,
	hostMemberId: string,
	opts: FillBotsOptions
): Promise<void> {
	let state: Lobby = await hostLobby(roomCode, hostMemberId);
	const count = opts.targetSeats ?? TARGET_SEAT_COUNT;
	if (!Number.isSafeInteger(count)) throw new Error('Invalid lobby size.');
	const target = Math.max(1, Math.min(SEAT_COLORS.length, count));
	const guardians = opts.shuffleGuardians ? shuffled(state.guardianPool) : [...state.guardianPool];
	for (const seat of SEAT_COLORS) {
		if (SEAT_COLORS.filter((s) => state.seats[s]?.memberId != null).length >= target) break;
		if (state.seats[seat]?.memberId != null) continue;
		state = await seatOpus(roomCode, seat, guardians);
	}
}

export async function fillBots(
	roomCode: string,
	hostMemberId: string,
	opts: FillBotsOptions = {}
): Promise<RoomView> {
	await fillBotSeats(roomCode, hostMemberId, opts);
	return loadRoomView(roomCode, { trustedMemberId: hostMemberId });
}

export async function addBot(
	roomCode: string,
	hostMemberId: string,
	opts: { seat?: SeatColor; guardianName?: string } = {}
): Promise<RoomView> {
	const state = await hostLobby(roomCode, hostMemberId);
	const open = SEAT_COLORS.filter((s) => !state.seats[s]?.memberId);
	if (!open.length) throw new Error('Every seat is already filled.');
	const seat = opts.seat && open.includes(opts.seat) ? opts.seat : open[0];
	const guardians = [...state.guardianPool];
	if (opts.guardianName && guardians.includes(opts.guardianName))
		guardians.unshift(opts.guardianName);
	await seatOpus(roomCode, seat, guardians);
	return loadRoomView(roomCode, { trustedMemberId: hostMemberId });
}

/** Host-only: set the guardian for the bot seated at `seat`. */
export async function setBotGuardian(
	roomCode: string,
	hostMemberId: string,
	seat: SeatColor,
	guardianName: string
): Promise<RoomView> {
	requireAI();
	const hostView = await loadRoomView(roomCode, { trustedMemberId: hostMemberId });
	if (hostView.member.role !== 'host') throw new Error('Only the host can set a bot guardian.');

	const state = await loadRawRoomState(roomCode);
	if (state.status !== 'lobby') throw new Error('Guardians can only be set in the lobby.');
	const sessionId = await getSessionIdByRoomCode(roomCode);
	const botMembers = sessionId ? await loadBotMembers(sessionId) : undefined;
	const botMemberId = botMemberIdAt(state, seat, botMembers);
	if (!botMemberId) throw new Error('That seat is not a bot.');
	await runRoomCommand({
		roomCode,
		trustedMemberId: botMemberId,
		expectedRevision: null,
		command: { type: 'selectGuardian', guardianName }
	});
	return loadRoomView(roomCode, { trustedMemberId: hostMemberId });
}

/** Host-only: remove the bot seated at `seat` (frees the seat). */
export async function removeBot(
	roomCode: string,
	hostMemberId: string,
	seat: SeatColor
): Promise<RoomView> {
	const hostView = await loadRoomView(roomCode, { trustedMemberId: hostMemberId });
	if (hostView.member.role !== 'host') throw new Error('Only the host can remove bots.');

	const state = await loadRawRoomState(roomCode);
	if (state.status !== 'lobby') throw new Error('Bots can only be removed in the lobby.');
	const sessionId = await getSessionIdByRoomCode(roomCode);
	const botMembers = sessionId ? await loadBotMembers(sessionId) : undefined;
	const botMemberId = botMemberIdAt(state, seat, botMembers);
	if (!botMemberId) throw new Error('That seat is not a bot.');

	await runRoomCommand({
		roomCode,
		trustedMemberId: botMemberId,
		expectedRevision: null,
		command: { type: 'releaseSeat', seatColor: seat }
	});
	return loadRoomView(roomCode, { trustedMemberId: hostMemberId });
}

/** Stale pre-upgrade tabs may still ask for a tick. Keep authorization and
 * normal deadline handling, but never execute a policy or write a player move. */
export async function tickBots(roomCode: string, hostMemberId: string) {
	const view = await loadRoomView(roomCode, { trustedMemberId: hostMemberId });
	return { view, commandsIssued: 0, idle: true };
}
