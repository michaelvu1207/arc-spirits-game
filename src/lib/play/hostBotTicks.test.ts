import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { isBotSeat, startHostBotTicks, type BotTickReply, type BotTickState } from './hostBotTicks';

const BEAT = 1_500;
const ROOM = 'ROOM01';
const HOST = 'host-1';
const advance = (ms = BEAT) => vi.advanceTimersByTimeAsync(ms);

function reply(revision = 5, commandsIssued = 0, idle = true): BotTickReply {
	return {
		projection: { roomCode: ROOM, revision } as BotTickReply['projection'],
		member: { id: HOST, role: 'host', seatColor: null, displayName: 'Host' },
		commandsIssued,
		idle
	};
}

function harness(overrides: Partial<BotTickState> = {}, roomCode = ROOM, hostId = HOST) {
	const state: BotTickState = {
		revision: 5,
		builtIn: true,
		ai: false,
		deadline: null,
		...overrides
	};
	const read = vi.fn<() => BotTickState | null>(() => state);
	const post = vi.fn(async (_signal: AbortSignal) => {
		const result = reply(state.revision);
		result.projection.roomCode = roomCode;
		result.member.id = hostId;
		return result;
	});
	const apply = vi.fn();
	const stop = startHostBotTicks(roomCode, hostId, read, post, apply);
	return { state, read, post, apply, stop };
}

beforeEach(() => {
	vi.useFakeTimers({ now: 1_800_000_000_000 });
});

afterEach(() => {
	vi.clearAllTimers();
	vi.useRealTimers();
});

describe('built-in bots', () => {
	test('only a missing isBot flag falls back to the legacy name prefix', () => {
		expect(isBotSeat({ displayName: '🤖 Alice', isBot: false })).toBe(false);
		expect(isBotSeat({ displayName: 'Alice', isBot: true })).toBe(true);
		expect(isBotSeat({ displayName: '🤖 Legacy' })).toBe(true);
		expect(isBotSeat({ displayName: null })).toBe(false);
		expect(isBotSeat(undefined)).toBe(false);
	});

	test('12 idle safety checks instead of 120 POSTs in three minutes, but a revision wakes on the next beat', async () => {
		const { post, state, apply } = harness();
		await advance(BEAT - 1);
		expect(post).not.toHaveBeenCalled();
		await advance(180_000 - BEAT + 1);
		expect(post).toHaveBeenCalledTimes(12);
		expect(apply).not.toHaveBeenCalled();
		state.revision++;
		await advance();
		expect(post).toHaveBeenCalledTimes(13);
	});

	test('no idle inference from a rejected plan, legacy reply, non-boolean idle flag or different revision', async () => {
		const { post, apply } = harness();
		const move = reply(6, 1, false);
		post
			.mockResolvedValueOnce(reply(5, 0, false))
			.mockResolvedValueOnce({ ...reply(), idle: undefined })
			.mockResolvedValueOnce({ ...reply(), idle: 'false' as unknown as boolean })
			.mockResolvedValueOnce(reply(6))
			.mockResolvedValueOnce(move);
		await advance(6 * BEAT);
		expect(post).toHaveBeenCalledTimes(6);
		expect(apply).toHaveBeenCalledExactlyOnceWith(move);
	});

	test('a rejected plan can still advance a deadline: apply only its newer complete host view and keep ticking', async () => {
		const { post, apply } = harness();
		const recovered = { ...reply(6, 0, false), affordances: {} };
		post
			.mockResolvedValueOnce(reply(6, 0, false))
			.mockResolvedValueOnce({ ...reply(5, 0, false), affordances: {} })
			.mockResolvedValueOnce(recovered);
		await advance(4 * BEAT);
		expect(post).toHaveBeenCalledTimes(4);
		expect(apply).toHaveBeenCalledExactlyOnceWith(recovered);
	});

	test('wakes for five-second navigation grace, not every beat after a stale deadline', async () => {
		const { post } = harness({ deadline: Date.now() + 5_000 });
		await advance(5_999);
		expect(post).toHaveBeenCalledTimes(1);
		await advance(1);
		expect(post).toHaveBeenCalledTimes(2);
		await advance(14_999);
		expect(post).toHaveBeenCalledTimes(2);
		await advance(1);
		expect(post).toHaveBeenCalledTimes(3);
	});

	test('observes deadlines added, extended, cancelled or shortened during the same idle revision', async () => {
		const { post, state } = harness();
		await advance();
		state.deadline = Date.now() + 2_000;
		await advance();
		state.deadline += 5_000;
		await advance(3_000);
		expect(post).toHaveBeenCalledTimes(1);
		state.deadline = null;
		await advance(3_000);
		expect(post).toHaveBeenCalledTimes(1);
		state.deadline = Date.now() + 1_000;
		await advance();
		expect(post).toHaveBeenCalledTimes(2);
		state.deadline += BEAT;
		await advance();
		expect(post).toHaveBeenCalledTimes(3);
	});

	test('a deadline passed while a slow tick was pending is handled immediately after it settles', async () => {
		const { post, state } = harness();
		const held = Promise.withResolvers<BotTickReply>();
		post.mockReturnValueOnce(held.promise);
		await advance();
		state.deadline = Date.now() + 2_000;
		await advance(6_000);
		expect(post).toHaveBeenCalledTimes(1);
		held.resolve(reply());
		await advance();
		expect(post).toHaveBeenCalledTimes(2);
	});

	test('a PC clock correction cannot suspend polling or turn a past deadline into a fast loop', async () => {
		const { post } = harness({ deadline: Date.now() - 1 });
		await advance();
		vi.setSystemTime(Date.now() - 3_600_000);
		await advance(15_000);
		expect(post).toHaveBeenCalledTimes(2);
	});
});

describe('AI worker fallback', () => {
	test('no work before 85s, then 15s between attempts even on a network failure or an overdue phase', async () => {
		const { post } = harness({ builtIn: false, ai: true, deadline: Date.now() + 3_000 });
		post.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(reply(5, 0, false));
		await advance(85_499);
		expect(post).not.toHaveBeenCalled();
		await advance(1);
		expect(post).toHaveBeenCalledTimes(1);
		await advance(14_999);
		expect(post).toHaveBeenCalledTimes(1);
		await advance(1);
		expect(post).toHaveBeenCalledTimes(2);
		await advance(15_000);
		expect(post).toHaveBeenCalledTimes(3);
	});

	test('worker progress before the first beat still starts a fresh grace period', async () => {
		const { post, state } = harness({ builtIn: false, ai: true });
		await advance(BEAT - 1);
		state.revision++;
		await advance(84_001);
		expect(post).not.toHaveBeenCalled();
		await advance();
		expect(post).toHaveBeenCalledTimes(1);
	});

	test('the grace restarts on a new revision even during a held fallback request', async () => {
		const { post, state } = harness({ builtIn: false, ai: true });
		const held = Promise.withResolvers<BotTickReply>();
		post.mockReturnValueOnce(held.promise);
		await advance(85_500);
		state.revision++;
		await advance();
		await advance(45_000);
		held.reject(new Error('stale'));
		await advance(40_499);
		expect(post).toHaveBeenCalledTimes(1);
		await advance(1);
		expect(post).toHaveBeenCalledTimes(2);
	});

	test('mixed seats keep the fast cadence while the AI owes a move, and sleep only on explicit idle', async () => {
		const { post, state } = harness({ ai: true });
		post.mockResolvedValue(reply(5, 0, false));
		await advance(90_000);
		expect(post).toHaveBeenCalledTimes(60);
		post.mockResolvedValue(reply());
		await advance(15_000);
		expect(post).toHaveBeenCalledTimes(61);
		state.builtIn = false;
		await advance(85_500);
		expect(post).toHaveBeenCalledTimes(61);
		state.builtIn = true;
		await advance();
		expect(post).toHaveBeenCalledTimes(62);
	});

	test('clock jumps cannot make an AI-only fallback fire early, and a human-only room never posts', async () => {
		const ai = harness({ builtIn: false, ai: true });
		const humans = harness({ builtIn: false });
		await advance();
		vi.setSystemTime(Date.now() + 3_600_000);
		await advance(80_000);
		expect(ai.post).not.toHaveBeenCalled();
		await advance(10_000);
		expect(ai.post).toHaveBeenCalledTimes(1);
		expect(humans.post).not.toHaveBeenCalled();
	});
});

describe('single-flight and recovery', () => {
	test.each(['idle', 'failure', 'stale move', 'timeout'])(
		'a revision arriving during a held POST does not overlap or inherit the old %s',
		async (outcome) => {
			const { post, state, apply } = harness();
			const held = Promise.withResolvers<BotTickReply>();
			post.mockReturnValueOnce(held.promise);
			await advance();
			state.revision = 7;
			await advance(60_000);
			expect(post).toHaveBeenCalledTimes(1);
			const [signal] = post.mock.calls[0];
			expect(signal.aborted).toBe(false);
			if (outcome === 'timeout') {
				await advance(5_000);
				expect(signal.aborted).toBe(true);
			} else if (outcome === 'failure') held.reject(new Error('stale'));
			else held.resolve(outcome === 'idle' ? reply() : reply(6, 1, false));
			await advance();
			expect(post).toHaveBeenCalledTimes(2);
			expect(apply).not.toHaveBeenCalled();
		}
	);

	test('still applies a fresh result if the search itself advanced several revisions', async () => {
		const { post, state, apply } = harness();
		const held = Promise.withResolvers<BotTickReply>();
		const fresh = reply(9, 4, false);
		post.mockReturnValueOnce(held.promise);
		await advance();
		state.revision = 7;
		await advance();
		held.resolve(fresh);
		await advance(0);
		expect(apply).toHaveBeenCalledExactlyOnceWith(fresh);
	});

	test('aborts a hung POST at 65s; a late response cannot apply or clear the replacement lock or timeout', async () => {
		const { post, apply } = harness();
		const old = Promise.withResolvers<BotTickReply>();
		const next = Promise.withResolvers<BotTickReply>();
		post.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
		await advance(BEAT + 64_999);
		const [signal] = post.mock.calls[0];
		expect(signal.aborted).toBe(false);
		await advance(1);
		expect(signal.aborted).toBe(true);
		await advance(3_999);
		expect(post).toHaveBeenCalledTimes(1);
		await advance(1);
		const [replacement] = post.mock.calls[1];
		old.resolve(reply(11, 1, false));
		await advance(64_999);
		expect(post).toHaveBeenCalledTimes(2);
		expect(replacement.aborted).toBe(false);
		expect(apply).not.toHaveBeenCalled();
		await advance(1);
		expect(replacement.aborted).toBe(true);
	});

	test('backs off transport failures to 3, 6, 12, 15s and resets on a successful non-idle reply', async () => {
		const { post, state } = harness();
		post
			.mockImplementationOnce(() => {
				throw new Error('synchronous failure');
			})
			.mockRejectedValue(new Error('offline'));
		await advance();
		for (const delay of [3_000, 6_000, 12_000, 15_000]) {
			const count = post.mock.calls.length;
			state.deadline = Date.now() + 1;
			await advance(delay - 1);
			expect(post).toHaveBeenCalledTimes(count);
			await advance(1);
			expect(post).toHaveBeenCalledTimes(count + 1);
		}
		post.mockResolvedValueOnce(reply(5, 0, false));
		await advance(15_000);
		await advance();
		expect(post).toHaveBeenCalledTimes(7);
		await advance(3_000);
		expect(post).toHaveBeenCalledTimes(8);
	});
});

describe('room and host fencing', () => {
	test.each(['room', 'member', 'role', 'revision', 'command count', 'body'])(
		'rejects a wrong %s, then retries',
		async (field) => {
			const { post, apply } = harness();
			const wrong = reply(6, 1, false);
			if (field === 'room') wrong.projection.roomCode = 'OTHER';
			if (field === 'member') wrong.member.id = 'other-host';
			if (field === 'role') wrong.member.role = 'player';
			if (field === 'revision') wrong.projection.revision = NaN;
			if (field === 'command count') wrong.commandsIssued = 0.5;
			const good = reply(7, 1, false);
			post
				.mockResolvedValueOnce(field === 'body' ? (null as unknown as BotTickReply) : wrong)
				.mockResolvedValueOnce(good);
			await advance(3 * BEAT);
			expect(apply).toHaveBeenCalledExactlyOnceWith(good);
		}
	);

	test('unmount cancels all timers and fences an abort-ignoring transport', async () => {
		const { post, stop, apply } = harness();
		const held = Promise.withResolvers<BotTickReply>();
		post.mockReturnValueOnce(held.promise);
		await advance();
		stop();
		stop();
		expect(post.mock.calls[0][0].aborted).toBe(true);
		expect(vi.getTimerCount()).toBe(0);
		held.resolve(reply(6, 1, false));
		await advance(100_000);
		expect(post).toHaveBeenCalledTimes(1);
		expect(apply).not.toHaveBeenCalled();
	});

	test.each(['room retarget', 'host switch'])(
		'a %s before effect cleanup retires the old tick without delaying the new one',
		async (change) => {
			const old = harness();
			const held = Promise.withResolvers<BotTickReply>();
			old.post.mockReturnValueOnce(held.promise);
			await advance();
			old.read.mockReturnValue(null);
			const next = change === 'room retarget' ? harness({}, 'ROOM02') : harness({}, ROOM, 'host-2');
			held.resolve(reply(6, 1, false));
			await advance();
			expect(old.post.mock.calls[0][0].aborted).toBe(true);
			expect(old.apply).not.toHaveBeenCalled();
			expect(next.post).toHaveBeenCalledTimes(1);
			await advance(15_000);
			expect(old.post).toHaveBeenCalledTimes(1);
			expect(next.post).toHaveBeenCalledTimes(2);
			next.stop();
			expect(vi.getTimerCount()).toBe(0);
		}
	);

	test('retarget also aborts a completely stalled old request on the next beat', async () => {
		const { post, read } = harness();
		post.mockReturnValueOnce(new Promise(() => {}));
		await advance();
		read.mockReturnValue(null);
		await advance();
		expect(post.mock.calls[0][0].aborted).toBe(true);
		expect(vi.getTimerCount()).toBe(0);
	});
});
