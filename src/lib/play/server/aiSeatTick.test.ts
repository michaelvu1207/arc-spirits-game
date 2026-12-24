import { afterEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	loadRoomView: vi.fn().mockResolvedValue({ roomCode: 'ROOM01' }),
	runRoomCommand: vi.fn(),
	getNeuralPolicy: vi.fn(),
	getRemoteV2Fleet: vi.fn()
}));
vi.mock('./service', () => mocks);
vi.mock('../ml/neuralBot', () => ({ getNeuralPolicy: mocks.getNeuralPolicy }));
vi.mock('../ml/remoteV2', () => ({ getRemoteV2Fleet: mocks.getRemoteV2Fleet }));
import { tickBots } from './botSim';

afterEach(() => {
	vi.unstubAllEnvs();
	vi.clearAllMocks();
});
describe('old client tick after the Opus cutover', () => {
	test.each([undefined, 'test-worker'])(
		'never drives a seat even after timeout; worker configured: %s',
		async (key) => {
			vi.stubEnv('ARC_AI_WORKER_KEY', key);
			vi.stubEnv('ARC_AI_SEAT_TIMEOUT_MS', '1');
			vi.stubEnv('VITE_ARC_LOCAL_BOTS', '1');
			expect(await tickBots('ROOM01', 'host')).toEqual({
				view: { roomCode: 'ROOM01' },
				idle: true,
				commandsIssued: 0
			});
			expect(mocks.loadRoomView).toHaveBeenCalledWith('ROOM01', { trustedMemberId: 'host' });
			expect(mocks.runRoomCommand).not.toHaveBeenCalled();
			expect(mocks.getNeuralPolicy).not.toHaveBeenCalled();
			expect(mocks.getRemoteV2Fleet).not.toHaveBeenCalled();
		}
	);
});
