import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { GameCommand, PublicGameState } from '../types';

const NOW = 1_800_000_000_000;
const AI_MEMBER = 'ai-member';
const COMMAND = { type: 'lockNavigation', destination: 'Somewhere' } as unknown as GameCommand;

// This suite covers production with built-in bots paused and the AI seat
// worker toggled independently. Keep the local dev switch out of it.
vi.mock('../botAvailability', () => ({ BOTS_ENABLED: false }));

const mocks = vi.hoisted(() => ({
	runRoomCommand: vi.fn(),
	lastCommitAt: vi.fn(),
	loadRawRoomState: vi.fn(),
	loadBotTickContext: vi.fn(),
	loadPlayCatalog: vi.fn(),
	loadRoomView: vi.fn(),
	planNeuralPhaseActions: vi.fn(),
	planUniformLegalPhaseActions: vi.fn(),
	getNeuralPolicy: vi.fn()
}));

vi.mock('./service', () => ({
	enforceRoomDeadlines: vi.fn(),
	closeRoomIfNoHumanPlayers: vi.fn(async () => false),
	getSessionIdByRoomCode: vi.fn().mockResolvedValue('session-1'),
	getSessionModeByRoomCode: vi.fn(),
	joinRoom: vi.fn(),
	lastCommitAt: mocks.lastCommitAt,
	loadBotMembers: vi.fn().mockResolvedValue(new Map([['ai-member', 'ai']])),
	loadBotTickContext: mocks.loadBotTickContext,
	loadRawRoomState: mocks.loadRawRoomState,
	loadRoomView: mocks.loadRoomView,
	runRoomCommand: mocks.runRoomCommand
}));
vi.mock('./catalog', () => ({ loadPlayCatalog: mocks.loadPlayCatalog }));
vi.mock('../ml/neuralBot', () => ({
	getNeuralPolicy: mocks.getNeuralPolicy,
	planNeuralPhaseActions: mocks.planNeuralPhaseActions,
	planUniformLegalPhaseActions: mocks.planUniformLegalPhaseActions
}));
vi.mock('../ml/remoteV2', () => ({
	getRemoteV2Fleet: vi.fn().mockResolvedValue([]),
	markSearchPlanningFailure: vi.fn(),
	planNeuralPhaseActionsV2: vi.fn(),
	resetRemoteV2Client: vi.fn(),
	searchPlanningEnabled: vi.fn().mockReturnValue(false)
}));

import { tickBots } from './botSim';

/** An active navigation round: Red is a human, Blue an AI seat that has not locked yet. */
function activeState(): PublicGameState {
	return {
		status: 'active',
		phase: 'navigation',
		activeSeats: ['Red', 'Blue'],
		seats: {
			Red: { memberId: 'human', displayName: 'Host', selectedGuardian: 'A' },
			Blue: { memberId: AI_MEMBER, displayName: 'Claude', selectedGuardian: 'B' }
		},
		players: { Red: {}, Blue: {} },
		navigation: { Red: { locked: true }, Blue: { locked: false } }
	} as unknown as PublicGameState;
}

let savedKey: string | undefined;
let savedTimeout: string | undefined;
beforeEach(() => {
	savedKey = process.env.ARC_AI_WORKER_KEY;
	savedTimeout = process.env.ARC_AI_SEAT_TIMEOUT_MS;
	process.env.ARC_AI_WORKER_KEY = 'worker-key';
	delete process.env.ARC_AI_SEAT_TIMEOUT_MS;
	vi.clearAllMocks();
	vi.spyOn(Date, 'now').mockReturnValue(NOW);
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	mocks.loadRawRoomState.mockImplementation(async () => activeState());
	mocks.loadPlayCatalog.mockResolvedValue({});
	mocks.loadRoomView.mockResolvedValue({ roomCode: 'ROOM01' });
	mocks.loadBotTickContext.mockImplementation(async () => ({
		sessionId: 'session-1',
		state: activeState(),
		botMembers: new Map([[AI_MEMBER, 'ai']]),
		closed: false,
		buildHostView: async () => ({ roomCode: 'ROOM01' })
	}));
	mocks.getNeuralPolicy.mockResolvedValue({ policy: 'bundled' });
	mocks.planNeuralPhaseActions.mockReturnValue([COMMAND]);
	mocks.runRoomCommand.mockResolvedValue({});
});
afterEach(() => {
	vi.restoreAllMocks();
	if (savedKey === undefined) delete process.env.ARC_AI_WORKER_KEY;
	else process.env.ARC_AI_WORKER_KEY = savedKey;
	if (savedTimeout === undefined) delete process.env.ARC_AI_SEAT_TIMEOUT_MS;
	else process.env.ARC_AI_SEAT_TIMEOUT_MS = savedTimeout;
});

describe('tickBots and AI seats', () => {
	test('a genuinely idle bot can sleep until the next revision', async () => {
		const state = activeState();
		state.navigation.Blue!.locked = true;
		mocks.loadBotTickContext.mockResolvedValueOnce({
			sessionId: 'session-1',
			state,
			botMembers: new Map([[AI_MEMBER, 'ai']]),
			closed: false,
			buildHostView: async () => ({ roomCode: 'ROOM01' })
		});
		expect(await tickBots('ROOM01', 'human')).toMatchObject({ idle: true, commandsIssued: 0 });
		expect(mocks.lastCommitAt).not.toHaveBeenCalled();
	});

	test('skips an AI seat the room has waited on for less than the timeout (no catalog, policy, or extra view loaded)', async () => {
		mocks.lastCommitAt.mockResolvedValue(NOW - 30_000);
		const result = await tickBots('ROOM01', 'human');
		expect(result.commandsIssued).toBe(0);
		expect(result.idle).toBe(false);
		expect(mocks.runRoomCommand).not.toHaveBeenCalled();
		expect(mocks.getNeuralPolicy).not.toHaveBeenCalled();
		expect(mocks.loadPlayCatalog).not.toHaveBeenCalled();
		expect(mocks.loadRoomView).not.toHaveBeenCalled();
	});

	test('plays it with the bundled policy, like a neural bot, after the timeout', async () => {
		mocks.lastCommitAt.mockResolvedValue(NOW - 90_001);
		const result = await tickBots('ROOM01', 'human');
		expect(mocks.planNeuralPhaseActions).toHaveBeenCalledWith(
			expect.anything(),
			'Blue',
			expect.anything(),
			{ policy: 'bundled' },
			expect.objectContaining({ search: false })
		);
		expect(mocks.runRoomCommand).toHaveBeenCalledWith(
			expect.objectContaining({ trustedMemberId: AI_MEMBER, command: COMMAND })
		);
		expect(result.commandsIssued).toBe(1);
		expect(result.idle).toBe(false);
		expect(mocks.loadRawRoomState).not.toHaveBeenCalled();
	});

	test('a rejected plan stops the stale batch, returns the latest host view and stays retryable', async () => {
		mocks.lastCommitAt.mockResolvedValue(NOW - 90_001);
		mocks.planNeuralPhaseActions.mockReturnValueOnce([COMMAND, COMMAND]);
		mocks.runRoomCommand.mockRejectedValueOnce(new Error('phase changed'));
		const fresh = { member: { id: 'human' }, projection: { revision: 15 } };
		mocks.loadRoomView.mockResolvedValueOnce(fresh);
		expect(await tickBots('ROOM01', 'human')).toEqual({ view: fresh, commandsIssued: 0, idle: false });
		expect(mocks.runRoomCommand).toHaveBeenCalledOnce();
		expect(mocks.loadRoomView).toHaveBeenCalledWith(
			'ROOM01', { trustedMemberId: 'human' }, { includeAffordances: true }
		);
		expect(mocks.loadRawRoomState).not.toHaveBeenCalled();
	});

	test('an empty plan is not evidence of idleness', async () => {
		mocks.lastCommitAt.mockResolvedValue(NOW - 90_001);
		mocks.planNeuralPhaseActions.mockReturnValueOnce([]);
		expect(await tickBots('ROOM01', 'human')).toMatchObject({ commandsIssued: 0, idle: false });
		expect(mocks.runRoomCommand).not.toHaveBeenCalled();
		expect(mocks.loadRawRoomState).not.toHaveBeenCalled();
		expect(mocks.loadRoomView).not.toHaveBeenCalled();
	});

	test('ARC_AI_SEAT_TIMEOUT_MS changes the wait', async () => {
		process.env.ARC_AI_SEAT_TIMEOUT_MS = '10000';
		mocks.lastCommitAt.mockResolvedValue(NOW - 12_000);
		expect((await tickBots('ROOM01', 'human')).commandsIssued).toBe(1);
	});

	test('without the worker key (and bots paused) the tick does nothing', async () => {
		delete process.env.ARC_AI_WORKER_KEY;
		mocks.lastCommitAt.mockResolvedValue(NOW - 999_999);
		expect((await tickBots('ROOM01', 'human')).commandsIssued).toBe(0);
		expect(mocks.loadBotTickContext).not.toHaveBeenCalled();
		expect(mocks.loadRawRoomState).not.toHaveBeenCalled();
	});
});
