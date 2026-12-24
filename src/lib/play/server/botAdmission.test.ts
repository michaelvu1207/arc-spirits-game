import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { SEAT_COLORS, type PublicGameState, type SeatColor } from '../types';

const mocks = vi.hoisted(() => ({
	joinRoom: vi.fn(),
	loadRoomView: vi.fn(),
	loadRawRoomState: vi.fn(),
	runRoomCommand: vi.fn(),
	getSessionModeByRoomCode: vi.fn()
}));

afterEach(() => vi.unstubAllEnvs());
vi.mock('./service', () => ({
	enforceRoomDeadlines: vi.fn(),
	closeRoomIfNoHumanPlayers: vi.fn(async () => false),
	getSessionIdByRoomCode: vi.fn(),
	getSessionModeByRoomCode: mocks.getSessionModeByRoomCode,
	joinRoom: mocks.joinRoom,
	loadBotMembers: vi.fn(),
	loadRawRoomState: mocks.loadRawRoomState,
	loadRoomView: mocks.loadRoomView,
	runRoomCommand: mocks.runRoomCommand
}));

import { addBot, fillBots, fillBotSeats } from './botSim';

function lobbyState(): PublicGameState {
	const seats = Object.fromEntries(
		SEAT_COLORS.map((seat) => [
			seat,
			{
				memberId: seat === 'Red' ? 'human-host' : null,
				displayName: seat === 'Red' ? 'Host' : null,
				selectedGuardian: seat === 'Red' ? 'Myrtle' : null
			}
		])
	);
	return {
		status: 'lobby',
		guardianPool: ['Myrtle', 'Nyra', 'Orro'],
		seats
	} as unknown as PublicGameState;
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.stubEnv('ARC_AI_WORKER_KEY', 'worker-test');
	const state = lobbyState();
	mocks.getSessionModeByRoomCode.mockResolvedValue('casual');
	mocks.loadRoomView.mockImplementation(async () => ({
		member: { role: 'host' },
		projection: structuredClone(state)
	}));
	mocks.loadRawRoomState.mockImplementation(async () => state);
	let botNumber = 0;
	mocks.joinRoom.mockImplementation(async () => ({ memberId: 'server-bot-' + ++botNumber, created: true }));
	mocks.runRoomCommand.mockImplementation(async (op: {
		command: Record<string, unknown>;
		trustedMemberId: string;
	}) => {
		const { command, trustedMemberId } = op;
		if (command.type === 'claimSeat') {
			const seat = command.seatColor as SeatColor;
			state.seats[seat]!.memberId = trustedMemberId;
			state.seats[seat]!.displayName = 'Opus 5.6';
		}
		if (command.type === 'selectGuardian') {
			const seat = SEAT_COLORS.find((s) => state.seats[s].memberId === trustedMemberId)!;
			state.seats[seat].selectedGuardian = String(command.guardianName);
		}
		return { member: { role: 'player' }, projection: structuredClone(state) };
	});
});

describe('server-managed bot admission', () => {
	test('solo setup uses each committed lobby snapshot without re-reading full state', async () => {
		await fillBotSeats('ROOM01', 'human-host', { targetSeats: 3 });
		expect(mocks.loadRoomView).toHaveBeenCalledOnce();
		expect(mocks.loadRawRoomState).not.toHaveBeenCalled();
		expect(mocks.joinRoom).toHaveBeenCalledTimes(2);
		expect(mocks.runRoomCommand.mock.calls.map(([op]) => op.trustedMemberId)).toEqual([
			'server-bot-1', 'server-bot-1', 'server-bot-2', 'server-bot-2'
		]);
		expect(mocks.runRoomCommand.mock.calls.map(([op]) => op.command.guardianName).filter(Boolean))
			.toEqual(['Nyra', 'Orro']);
	});

	test('rejects non-hosts, ranked rooms and started games before seating bots', async () => {
		mocks.loadRoomView.mockResolvedValueOnce({ member: { role: 'player' } });
		await expect(fillBotSeats('ROOM01', 'other', {})).rejects.toThrow('host');
		mocks.getSessionModeByRoomCode.mockResolvedValueOnce('ranked');
		await expect(fillBotSeats('ROOM01', 'human-host', {})).rejects.toThrow('ranked');
		mocks.loadRoomView.mockResolvedValueOnce({ member: { role: 'host' }, projection: { status: 'active' } });
		await expect(fillBotSeats('ROOM01', 'human-host', {})).rejects.toThrow('lobby');
		expect(mocks.joinRoom).not.toHaveBeenCalled();
		expect(mocks.runRoomCommand).not.toHaveBeenCalled();
	});

	test('arbitrary legacy hints cannot change a worker seat into a neural one', async () => {
		const legacy = { difficulty:'neural', targetSeats:2 };
		await fillBotSeats('ROOM01', 'human-host', legacy);
		expect(mocks.joinRoom).toHaveBeenCalledWith('ROOM01','Opus 5.6',null,
			{isBot:true,botProfile:'ai:opus',admission:'internal'});
	});

	test('fillBots marks direct bot membership creation as internal', async () => {
		const view = await fillBots('ROOM01', 'human-host', { targetSeats: 2 });
		expect(view.member.role).toBe('host');
		expect(mocks.joinRoom).toHaveBeenCalledWith(
			'ROOM01',
			'Opus 5.6',
			null,
			expect.objectContaining({ isBot: true, admission: 'internal', botProfile:'ai:opus' })
		);
	});

	test('addBot marks the shared single-bot seating path as internal', async () => {
		await addBot('ROOM02', 'human-host');
		expect(mocks.joinRoom).toHaveBeenCalledWith(
			'ROOM02',
			'Opus 5.6',
			null,
			expect.objectContaining({ isBot: true, admission: 'internal', botProfile:'ai:opus' })
		);
	});
});
