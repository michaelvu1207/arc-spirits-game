import { afterAll, describe, expect, test, vi } from 'vitest';
vi.hoisted(() => {
	vi.stubEnv('VITE_ARC_LOCAL_BOTS', undefined);
	vi.stubEnv('ARC_AI_WORKER_KEY', undefined);
});
afterAll(() => {
	vi.unstubAllEnvs();
});
const { loadRoomView, loadPlayCatalog, getNeuralPolicy, getRemoteV2Fleet } = vi.hoisted(() => ({
	loadRoomView: vi.fn().mockResolvedValue({ roomCode: 'TEST' }),
	loadPlayCatalog: vi.fn(),
	getNeuralPolicy: vi.fn(),
	getRemoteV2Fleet: vi.fn()
}));
vi.mock('./service', () => ({ loadRoomView }));
vi.mock('./catalog', () => ({ loadPlayCatalog }));
vi.mock('../ml/neuralBot', () => ({ getNeuralPolicy }));
vi.mock('../ml/remoteV2', () => ({ getRemoteV2Fleet }));
import { BOTS_ENABLED } from '../botAvailability';
import { addBot, fillBots, fillBotSeats, seatBotPlayer, tickBots } from './botSim';

describe('bots are paused', () => {
	test('rejects every bot creation entry point before any room mutation', async () => {
		expect(BOTS_ENABLED).toBe(false);
		await expect(addBot('TEST', 'host')).rejects.toThrow('temporarily unavailable');
		await expect(fillBots('TEST', 'host')).rejects.toThrow('temporarily unavailable');
		await expect(fillBotSeats('TEST', 'host', {})).rejects.toThrow('temporarily unavailable');
		await expect(
			seatBotPlayer('TEST', 'Blue', { userId: 'bot', displayName: 'bot' })
		).rejects.toThrow('temporarily unavailable');
		expect(loadRoomView).not.toHaveBeenCalled();
	});
	test('ticks do not load the catalog or either inference policy', async () => {
		expect(await tickBots('TEST', 'host')).toEqual({
			view: { roomCode: 'TEST' },
			commandsIssued: 0
		});
		expect(loadPlayCatalog).not.toHaveBeenCalled();
		expect(getNeuralPolicy).not.toHaveBeenCalled();
		expect(getRemoteV2Fleet).not.toHaveBeenCalled();
	});
});
