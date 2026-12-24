import { describe, expect, test, vi } from 'vitest';
import { beginSeatIntent } from './seatIntent';

function scenario(userId: string | null = 'player') {
	const viewer = { roomCode: 'ROOM', userId, anonymous: false, pending: false };
	const intent = beginSeatIntent(() => viewer);
	const resolve = vi.fn(async () => 'Player');
	const join = vi.fn(async (_name: string, _signal: AbortSignal) => {});
	const apply = vi.fn(async (_signal: AbortSignal) => {});
	return { viewer, intent, entry: { resolve, join }, apply };
}

describe('invite and seat takeback intent', () => {
	test('the first verified guest can join after sign-in reload, then claim once', async () => {
		const { viewer, intent, entry, apply } = scenario(null);
		const auth = Promise.withResolvers<string>();
		entry.resolve.mockReturnValue(auth.promise);
		const result = intent.run(apply, entry);
		viewer.pending = true;
		expect(intent.current()).toBe(true); // auth event precedes room re-entry
		Object.assign(viewer, { pending: false, userId: 'guest', anonymous: true });
		expect(intent.current()).toBe(true);
		auth.resolve('Guest');
		expect(await result).toBe(true);
		expect(await intent.run(apply, entry)).toBe(false);
		expect(entry.join).toHaveBeenCalledExactlyOnceWith('Guest', apply.mock.calls[0][0]);
		expect(apply).toHaveBeenCalledTimes(1);
	});

	test.each(['retarget', 'cancel', 'sign-out', 'switch', 'unrelated sign-in'])(
		'%s while identity resolves cannot start a room request',
		async (event) => {
			const { viewer, intent, entry, apply } = scenario(
				event === 'unrelated sign-in' ? null : 'player'
			);
			const auth = Promise.withResolvers<string>();
			entry.resolve.mockReturnValue(auth.promise);
			const result = intent.run(apply, entry);
			if (event === 'cancel') intent.cancel();
			else if (event === 'retarget') viewer.roomCode = 'OTHER';
			else viewer.userId = event === 'sign-out' ? null : 'other';
			auth.resolve('Player');
			expect(await result).toBe(false);
			expect(entry.join).not.toHaveBeenCalled();
			expect(apply).not.toHaveBeenCalled();
		}
	);

	test('a new account during a join cannot inherit a pending takeback', async () => {
		const { viewer, intent, entry, apply } = scenario(null);
		entry.resolve.mockImplementation(async () => {
			Object.assign(viewer, { userId: 'guest', anonymous: true });
			return 'Guest';
		});
		entry.join.mockImplementation(async () => {
			viewer.userId = 'other-guest';
		});
		expect(await intent.run(apply, entry)).toBe(false);
		expect(apply).not.toHaveBeenCalled();
	});

	test('leaving and returning to the same URL cannot revive an old join', async () => {
		const { viewer, intent, entry, apply } = scenario();
		entry.join.mockImplementation(async (_name, signal) => {
			viewer.roomCode = 'OTHER';
			intent.cancel();
			expect(signal.aborted).toBe(true);
			viewer.roomCode = 'ROOM';
		});
		expect(await intent.run(apply, entry)).toBe(false);
		expect(apply).not.toHaveBeenCalled();
	});

	test('an uncertain identity never issues a direct seat approval', async () => {
		const { viewer, intent, apply } = scenario();
		viewer.pending = true;
		await expect(intent.run(apply)).rejects.toThrow('confirm your account');
		expect(apply).not.toHaveBeenCalled();
	});

	test('a failed identity check cannot adopt a guest who arrives later', async () => {
		const { viewer, intent, entry, apply } = scenario(null);
		entry.resolve.mockRejectedValue(new Error('Offline'));
		await expect(intent.run(apply, entry)).rejects.toThrow('Offline');
		Object.assign(viewer, { userId: 'later', anonymous: true });
		expect(intent.current()).toBe(false);
		expect(entry.join).not.toHaveBeenCalled();
	});

	test('a disposed intent never reads state from its old page', async () => {
		const { viewer, entry, apply } = scenario();
		const read = vi.fn(() => viewer);
		const intent = beginSeatIntent(read);
		const auth = Promise.withResolvers<string>();
		entry.resolve.mockReturnValue(auth.promise);
		const result = intent.run(apply, entry);
		intent.cancel();
		read.mockClear();
		auth.resolve('Player');
		expect(await result).toBe(false);
		expect(intent.current()).toBe(false);
		expect(read).not.toHaveBeenCalled();
	});

	test.each(['join', 'claim', 'takeback'])(
		'never replays a dropped %s just because the message says nothing was applied',
		async (op) => {
			const { intent, entry, apply } = scenario();
			const rejected = new Error('Your account changed — nothing was applied.');
			if (op === 'join') entry.join.mockRejectedValue(rejected);
			else apply.mockRejectedValue(rejected);
			await expect(intent.run(apply, op === 'takeback' ? undefined : entry)).rejects.toBe(rejected);
			expect(entry.join).toHaveBeenCalledTimes(op === 'takeback' ? 0 : 1);
			expect(apply).toHaveBeenCalledTimes(op === 'join' ? 0 : 1);
		}
	);

	test('an abandoned takeback cannot commit late UI or clear a replacement request', async () => {
		const { viewer, intent, apply } = scenario();
		const delayed = Promise.withResolvers<void>();
		apply.mockReturnValueOnce(delayed.promise);
		const old = intent.run(apply);
		intent.cancel();
		const current = beginSeatIntent(() => viewer);
		expect(await current.run(apply)).toBe(true);
		delayed.resolve();
		expect(await old).toBe(false);
		expect(apply.mock.calls[0][0].aborted).toBe(true);
		expect(apply.mock.calls[1][0].aborted).toBe(false);
	});
});
