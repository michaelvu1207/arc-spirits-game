import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioMixer } from './audioMixer';

const defaults = { muted: false, master: 0.8, music: 0.5, sfx: 0.7 };
const flush = () => vi.advanceTimersByTimeAsync(0);
const frame = (count = 1) => vi.advanceTimersByTimeAsync(16 * count);
const touch = () => window.dispatchEvent(new Event('touchend'));
const down = () => window.dispatchEvent(new Event('pointerdown'));
const mockBuffer = (url: string, duration = url.startsWith('/music/') ? 72 : 0.4) => ({
	url,
	duration,
	numberOfChannels: 2,
	length: duration * 48000
});

class Param {
	value = 1;
	cancelScheduledValues = vi.fn();
	setValueAtTime = vi.fn();
	linearRampToValueAtTime = vi.fn();
}

class Node {
	connect<T>(destination: T) {
		return destination;
	}
	disconnect = vi.fn();
	gain = new Param();
}

class Source extends Node {
	loop = false;
	loopStart = 0;
	loopEnd = 0;
	playbackRate = new Param();
	buffer?: ReturnType<typeof mockBuffer>;
	start = vi.fn();
	stop = vi.fn();
	onended?: () => void;
}

class Context {
	state = 'running';
	onstatechange: (() => void) | null = null;
	currentTime = 0;
	sampleRate = 48000;
	destination = new Node();
	sources: Source[] = [];
	gains: Node[] = [];
	createGain() {
		const node = new Node();
		this.gains.push(node);
		return node;
	}
	createDynamicsCompressor() {
		return Object.assign(new Node(), {
			threshold: new Param(),
			ratio: new Param(),
			knee: new Param(),
			attack: new Param(),
			release: new Param()
		});
	}
	createBufferSource() {
		const source = new Source();
		this.sources.push(source);
		return source;
	}
	decodeAudioData = vi.fn(async (data: string) => mockBuffer(data));
	close = vi.fn(async () => {
		this.state = 'closed';
	});
	resume = vi.fn(async () => {
		this.state = 'running';
	});
	suspend = vi.fn(async () => {
		this.state = 'suspended';
	});
}

function setup() {
	const context = new Context();
	const create = vi.fn(function () {
		return context;
	});
	const fetch = vi.fn(async (url: string, _options: { signal: AbortSignal }) => ({
		ok: true,
		arrayBuffer: async () => url
	}));
	const doc = Object.assign(new EventTarget(), { hidden: false });
	const requestFrame = vi.fn((cb: FrameRequestCallback) =>
		setTimeout(() => cb(performance.now()), 16)
	);
	vi.stubGlobal(
		'window',
		Object.assign(new EventTarget(), {
			requestAnimationFrame: requestFrame,
			cancelAnimationFrame: clearTimeout
		})
	);
	vi.stubGlobal('document', doc);
	vi.stubGlobal('navigator', { userActivation: { hasBeenActive: false } });
	vi.stubGlobal('AudioContext', create);
	vi.stubGlobal('fetch', fetch);
	const entered = vi.fn();
	const player = new AudioMixer(defaults, entered);
	const visibility = (hidden: boolean) => {
		doc.hidden = hidden;
		doc.dispatchEvent(new Event('visibilitychange'));
	};
	return { player, create, context, fetch, entered, visibility, requestFrame };
}

function withSlowOutput() {
	const mixer = setup();
	let ready!: () => void;
	let fail!: () => void;
	const pending = new Promise<void>((resolve, reject) => {
		ready = resolve;
		fail = () => reject(new Error('device unavailable'));
	});
	const setSinkId = vi.fn((_id: string) => pending);
	Object.assign(mixer.create.prototype, { setSinkId });
	const context = Object.assign(mixer.context, {
		sinkId: { type: 'none' } as string | { type: 'none' },
		setSinkId
	});
	return { ...mixer, context, setSinkId, ready, fail };
}

describe('game mixer', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.clearAllTimers();
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('routes a cold device once without starting a silent score or replaying an old tap', async () => {
		const { player, create, context, fetch, ready, setSinkId, entered, requestFrame } =
			withSlowOutput();
		vi.stubGlobal('navigator', { userActivation: { hasBeenActive: true } });
		player.scene('menu', '/music/intro');
		player.prime(['ui-click']);
		player.play('ui-click', 1);
		expect(create).toHaveBeenCalledWith({
			sampleRate: 48000,
			latencyHint: 'interactive',
			sinkId: { type: 'none' }
		});
		expect(setSinkId).toHaveBeenCalledWith('');
		context.onstatechange?.();
		down();
		touch();
		window.dispatchEvent(new Event('online'));
		player.scene('board', '/music/forest');
		await vi.advanceTimersByTimeAsync(6000);
		expect(create).toHaveBeenCalledOnce();
		expect(setSinkId).toHaveBeenCalledOnce();
		expect(entered).not.toHaveBeenCalled();
		expect(requestFrame).not.toHaveBeenCalled();
		expect(fetch).not.toHaveBeenCalled();
		context.currentTime = 6;
		ready();
		await flush();
		expect(entered).toHaveBeenCalled();
		expect(context.sources.map((s) => s.buffer?.url)).toEqual(['/music/forest']);
		expect(context.sources[0].start).toHaveBeenCalledWith(6.015, 0);
	});

	it('resumes in the gesture, not in a later device callback, and preserves a fresh effect', async () => {
		const { player, context, ready, setSinkId } = withSlowOutput();
		context.state = 'suspended';
		player.scene('board', null);
		expect(setSinkId).not.toHaveBeenCalled();
		touch();
		expect(context.resume).toHaveBeenCalledOnce();
		expect(setSinkId).toHaveBeenCalledOnce();
		player.play('ui-hover', 0.2);
		player.play('game-start', 0.9);
		await frame();
		expect(context.sources).toHaveLength(0);
		ready();
		await flush();
		expect(context.sources.map((s) => s.buffer?.url)).toEqual(['/sfx/lantern/game-start.mp3']);
	});

	it.each(['hide', 'pagehide', 'mute', 'leave'])(
		'ignores a late device connection after %s',
		async (action) => {
			const { player, context, fetch, visibility, ready, entered } = withSlowOutput();
			player.scene('board', '/music/old');
			down();
			player.play('ui-click', 1);
			if (action === 'hide') visibility(true);
			if (action === 'pagehide') window.dispatchEvent(new Event('pagehide'));
			if (action === 'mute') player.configure({ ...defaults, muted: true });
			if (action === 'leave') player.leave('board');
			await vi.advanceTimersByTimeAsync(700);
			ready();
			await flush();
			expect(fetch).not.toHaveBeenCalled();
			expect(entered).not.toHaveBeenCalled();
			expect(context.state).toBe(action === 'leave' ? 'closed' : 'suspended');
			if (action === 'leave') return;
			player.scene('board', '/music/now');
			if (action === 'hide') visibility(false);
			if (action === 'pagehide') window.dispatchEvent(new Event('pageshow'));
			if (action === 'mute') player.configure(defaults, true);
			await flush();
			expect(context.sources.map((s) => s.buffer?.url)).toEqual(['/music/now']);
		}
	);

	it.each(['reject', 'throw', 'timeout'])(
		'recovers on fresh input, not every state update, after device %s',
		async (mode) => {
			const { player, context, create, fetch, ready, fail, setSinkId, visibility } =
				withSlowOutput();
			if (mode === 'throw')
				setSinkId.mockImplementationOnce(() => {
					throw new Error('routing unavailable');
				});
			player.scene('board', '/music/scene');
			down();
			if (mode === 'reject') fail();
			await vi.advanceTimersByTimeAsync(30001);
			expect(context.close).toHaveBeenCalledOnce();
			expect(fetch).not.toHaveBeenCalled();
			player.scene('board', '/music/next');
			visibility(true);
			visibility(false);
			expect(create).toHaveBeenCalledOnce();
			const replacement = new Context();
			create.mockImplementationOnce(function () {
				return replacement;
			});
			down();
			ready();
			await flush();
			expect(create).toHaveBeenLastCalledWith({ sampleRate: 48000, latencyHint: 'interactive' });
			expect(replacement.sources.map((s) => s.buffer?.url)).toEqual(['/music/next']);
			expect(context.sources).toHaveLength(0);
			expect(setSinkId).toHaveBeenCalledOnce();
		}
	);

	it('leaves a browser that ignored the sink option on its existing default output', async () => {
		const { player, context, setSinkId } = withSlowOutput();
		context.sinkId = '';
		player.scene('board', '/music/title');
		down();
		await flush();
		expect(setSinkId).not.toHaveBeenCalled();
		expect(context.sources).toHaveLength(1);
	});

	it('does not open or fetch before input; retries blocked mobile unlock on touchend', async () => {
		const { player, create, context, fetch, entered } = setup();
		context.state = 'suspended';
		context.resume.mockRejectedValueOnce(new Error('autoplay denied'));
		player.scene('menu', '/music/title');
		player.prime(['ui-click']);
		expect(create).not.toHaveBeenCalled();
		down();
		await flush();
		expect(fetch).not.toHaveBeenCalled();
		touch();
		await frame();
		expect(create).toHaveBeenCalledTimes(1);
		expect(create).toHaveBeenCalledWith(expect.objectContaining({ sampleRate: 48000 }));
		expect(entered).toHaveBeenCalled();
		expect(fetch.mock.calls.map(([url]) => url)).toEqual([
			'/music/title',
			'/sfx/lantern/ui-click.mp3'
		]);
		expect(context.sources).toHaveLength(1);
		player.play('ui-click', 1);
		expect(context.sources).toHaveLength(2);
	});

	it('plays only the latest first-tap effect when a mobile resume settles asynchronously', async () => {
		const { player, context } = setup();
		context.state = 'suspended';
		let resume!: () => void;
		context.resume.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					resume = () => {
						context.state = 'running';
						resolve();
					};
				})
		);
		player.scene('menu', '/music/title');
		touch();
		player.play('ui-hover', 0.4);
		player.play('game-start', 0.8);
		expect(context.sources).toHaveLength(0);
		resume();
		await flush();
		expect(context.sources.filter((s) => !s.loop).map((s) => s.buffer?.url)).toEqual([
			'/sfx/lantern/game-start.mp3'
		]);
	});

	it.each(['hide', 'remute'])(
		're-suspends a late resume after %s even without statechange',
		async (action) => {
			const { player, context, visibility, fetch } = setup();
			fetch.mockRejectedValue(new Error('navigation offline'));
			player.scene('board', '/music/navigation');
			down();
			await flush();
			player.configure({ ...defaults, muted: true });
			await flush();
			expect(context.state).toBe('suspended');
			let finish!: () => void;
			context.resume.mockImplementationOnce(
				() =>
					new Promise<void>((resolve) => {
						finish = () => {
							context.state = 'running';
							resolve();
						};
					})
			);
			player.configure(defaults, true);
			if (action === 'hide') visibility(true);
			else player.configure({ ...defaults, muted: true });
			finish();
			await vi.advanceTimersByTimeAsync(10_000);
			expect(context.state).toBe('suspended');
			expect(context.suspend).toHaveBeenCalledTimes(2);
			expect(context.resume).toHaveBeenCalledTimes(1);
			expect(fetch).toHaveBeenCalledTimes(1);
			expect(context.sources).toHaveLength(0);
		}
	);

	it('coalesces duplicate running notifications and waits out an in-flight suspension before restoring', async () => {
		const { player, context, visibility } = setup();
		player.scene('board', '/music/title');
		down();
		await flush();
		let finish!: () => void;
		context.suspend.mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					finish = () => {
						context.state = 'suspended';
						resolve();
					};
				})
		);
		visibility(true);
		context.onstatechange?.();
		context.onstatechange?.();
		visibility(false);
		expect(context.sources).toHaveLength(1);
		expect(context.suspend).toHaveBeenCalledOnce();
		finish();
		await vi.advanceTimersByTimeAsync(10_000);
		expect(context.state).toBe('running');
		expect(context.sources).toHaveLength(2);
		expect(context.resume).toHaveBeenCalledOnce();
		expect(context.suspend).toHaveBeenCalledOnce();
	});

	it('does not silently stream when muted; unmute and channel levels affect live nodes', async () => {
		const { player, create, context, fetch } = setup();
		player.configure({ ...defaults, muted: true });
		player.scene('board', '/music/forest');
		player.prime(['ui-click']);
		down();
		expect(create).not.toHaveBeenCalled();
		expect(fetch).not.toHaveBeenCalled();
		player.configure(defaults, true);
		await frame();
		player.play('ui-click', 1);
		expect(context.sources).toHaveLength(2);
		player.configure({ ...defaults, master: 0.25, music: 0.65, sfx: 0.43 });
		expect(context.gains.slice(0, 3).map((g) => g.gain.value)).toEqual([0.25, 0.65, 0.43]);
		player.configure({ ...defaults, muted: true });
		for (const voice of context.sources) {
			expect(voice.stop).toHaveBeenCalledWith();
			expect(voice.disconnect).toHaveBeenCalled();
		}
		await flush();
		expect(context.state).toBe('suspended');
		player.configure(defaults, true);
		await frame();
		expect(fetch).toHaveBeenCalledTimes(4);
		expect(context.sources.at(-1)?.buffer?.url).toBe('/music/forest');
	});

	it('uses one clock, equal power and at most two music buffers even during rapid swaps', async () => {
		const { player, context, fetch } = setup();
		player.scene('menu', '/music/title');
		touch();
		await flush();
		context.currentTime = 76.375;
		player.scene('board', '/music/plains');
		player.leave('menu');
		await flush();
		const [a, b] = context.sources;
		expect(b.start).toHaveBeenCalledWith(76.39, 4.375);
		expect(a.stop).toHaveBeenCalledWith(77.89);
		const [first, second] = context.gains.slice(3);
		for (let i = 0; i < 16; i++) {
			const out = first.gain.linearRampToValueAtTime.mock.calls[16 + i][0];
			const into = second.gain.linearRampToValueAtTime.mock.calls[i][0];
			expect(out * out + into * into).toBeCloseTo(1);
		}
		player.scene('board', '/music/abyss');
		player.scene('board', '/music/forest');
		await flush();
		expect(fetch).toHaveBeenCalledTimes(2);
		context.currentTime = 77.89;
		a.onended?.();
		await flush();
		expect(context.sources.map((s) => s.buffer?.url)).toEqual([
			'/music/title',
			'/music/plains',
			'/music/forest'
		]);
		expect(a.disconnect).toHaveBeenCalled();
		player.configure({ ...defaults, muted: true });
		expect(b.disconnect).toHaveBeenCalled();
		expect(context.sources[2].disconnect).toHaveBeenCalled();
	});

	it('ignores a stale decode and serializes the newest intent behind it', async () => {
		const { player, context, fetch } = setup();
		let finish!: (buffer: ReturnType<typeof mockBuffer>) => void;
		context.decodeAudioData.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finish = resolve;
				})
		);
		player.scene('menu', '/music/old');
		down();
		await flush();
		player.scene('board', '/music/unwanted');
		player.scene('board', '/music/wanted');
		await flush();
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
		finish(mockBuffer('/music/old'));
		await flush();
		expect(context.sources.map((n) => n.buffer?.url)).toEqual(['/music/wanted']);
	});

	it('releases on hide and pagehide, resumes the latest scene and removes listeners on final leave', async () => {
		const { player, context, fetch, visibility, create } = setup();
		player.scene('board', '/music/abyss');
		down();
		await flush();
		visibility(true);
		expect(context.sources[0].disconnect).toHaveBeenCalled();
		player.scene('board', '/music/forest');
		player.play('ui-click', 1);
		await flush();
		expect(fetch).toHaveBeenCalledTimes(1);
		visibility(false);
		await flush();
		expect(context.sources.at(-1)?.buffer?.url).toBe('/music/forest');
		window.dispatchEvent(new Event('pagehide'));
		down();
		await flush();
		expect(context.state).toBe('suspended');
		window.dispatchEvent(new Event('pageshow'));
		await flush();
		expect(context.sources).toHaveLength(3);
		player.leave('board');
		await vi.advanceTimersByTimeAsync(600);
		expect(context.close).toHaveBeenCalledOnce();
		down();
		expect(create).toHaveBeenCalledTimes(1);
	});

	it('keeps a hidden, muted or superseded sound from firing after its decode', async () => {
		const { player, context, visibility } = setup();
		player.scene('board', null);
		down();
		let finish!: (buffer: ReturnType<typeof mockBuffer>) => void;
		context.decodeAudioData.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finish = resolve;
				})
		);
		player.play('combat-strike', 1);
		await flush();
		visibility(true);
		visibility(false);
		finish(mockBuffer('combat-strike'));
		await flush();
		expect(context.sources).toHaveLength(0);
		context.decodeAudioData.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finish = resolve;
				})
		);
		player.play('ui-hover', 1);
		await vi.advanceTimersByTimeAsync(190);
		finish(mockBuffer('ui-hover'));
		await flush();
		expect(context.sources).toHaveLength(0);
	});

	it('coalesces hover storms and caps voices, then reuses the slot after onended', async () => {
		const { player, context, fetch } = setup();
		player.scene('board', null);
		down();
		for (let i = 0; i < 500; i++) player.play('ui-hover', 0.4);
		await flush();
		expect(context.sources).toHaveLength(1);
		for (let i = 0; i < 12; i++) {
			await vi.advanceTimersByTimeAsync(150);
			player.play('ui-hover', 0.4);
		}
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(context.sources).toHaveLength(8);
		context.sources[1].onended?.();
		await vi.advanceTimersByTimeAsync(150);
		player.play('ui-hover', 0.4);
		expect(context.sources).toHaveLength(9);
	});

	it('does not start queued effects when WebKit cancels fetches before pagehide', async () => {
		const { player, fetch, context } = setup();
		player.scene('menu', null);
		player.prime(['ui-hover', 'ui-click', 'ui-back', 'game-start']);
		// A navigating WebKit document is still visible when outstanding requests fail.
		fetch
			.mockRejectedValueOnce(new TypeError('Load failed'))
			.mockRejectedValueOnce(new TypeError('Load failed'));
		down();
		await frame();
		expect(document.hidden).toBe(false);
		expect(fetch).toHaveBeenCalledTimes(2);
		window.dispatchEvent(new Event('pagehide'));
		await frame();
		expect(fetch).toHaveBeenCalledTimes(2);
		window.dispatchEvent(new Event('pageshow'));
		await frame(2);
		expect(fetch).toHaveBeenCalledTimes(6);
		player.play('game-start', 1);
		expect(context.sources[0].buffer?.url).toBe('/sfx/lantern/game-start.mp3');
	});

	it('resumes speculative work on the next live frame after a transient failure', async () => {
		const { player, fetch } = setup();
		player.scene('menu', null);
		player.prime(['ui-hover', 'ui-click', 'ui-back']);
		fetch
			.mockRejectedValueOnce(new TypeError('Load failed'))
			.mockRejectedValueOnce(new TypeError('Load failed'));
		down();
		await frame();
		expect(fetch).toHaveBeenCalledTimes(2);
		await frame();
		expect(fetch).toHaveBeenCalledTimes(3);
		expect(fetch.mock.calls[2][0]).toBe('/sfx/lantern/ui-back.mp3');
	});

	it('coalesces successful decodes and cancels their refill at pagehide', async () => {
		const { player, fetch, requestFrame } = setup();
		player.scene('menu', null);
		player.prime(['ui-hover', 'ui-click', 'ui-back', 'game-start']);
		down();
		touch();
		expect(fetch).not.toHaveBeenCalled();
		expect(requestFrame).toHaveBeenCalledTimes(1);
		await frame();
		expect(document.hidden).toBe(false);
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(requestFrame).toHaveBeenCalledTimes(2);
		window.dispatchEvent(new Event('pagehide'));
		await frame(3);
		expect(fetch).toHaveBeenCalledTimes(2);
		window.dispatchEvent(new Event('pageshow'));
		await frame(2);
		expect(fetch).toHaveBeenCalledTimes(6);
	});

	it('never delays immediate plays or preloads the prior route after a handoff', async () => {
		const { player, fetch, context } = setup();
		player.scene('menu', null);
		player.prime(['ui-hover', 'ui-click', 'ui-back', 'game-start']);
		down();
		player.play('game-start', 1);
		expect(fetch).toHaveBeenCalledTimes(1);
		await flush();
		expect(context.sources[0].buffer?.url).toBe('/sfx/lantern/game-start.mp3');
		player.scene('board', null);
		player.prime(['dice-roll']);
		await frame(2);
		expect(fetch.mock.calls.map(([url]) => url)).toEqual([
			'/sfx/lantern/game-start.mp3',
			'/sfx/lantern/dice-roll.mp3'
		]);
		player.prime(['reward-pick']);
		player.leave('board');
		await frame();
		expect(fetch).toHaveBeenCalledTimes(2);
	});

	it('rechecks foreground and SFX preferences before draining the speculative queue', async () => {
		const { player, fetch, visibility } = setup();
		player.scene('menu', null);
		player.prime(['ui-hover', 'ui-click', 'ui-back', 'game-start']);
		down();
		visibility(true);
		await frame(2);
		expect(fetch).not.toHaveBeenCalled();
		visibility(false);
		await frame();
		expect(fetch).toHaveBeenCalledTimes(2);
		player.configure({ ...defaults, sfx: 0 });
		await frame(2);
		expect(fetch).toHaveBeenCalledTimes(2);
		player.configure(defaults);
		await frame(2);
		expect(fetch).toHaveBeenCalledTimes(6);
	});

	it('evicts old PCM rather than retaining the entire effect library', async () => {
		const { player, context, fetch } = setup();
		player.scene('board', null);
		context.decodeAudioData.mockImplementation(async (name) => mockBuffer(name, 4.67));
		player.prime(['victory', 'combat-start', 'awaken', 'reward-pick']);
		down();
		await frame();
		expect(fetch).toHaveBeenCalledTimes(2);
		await frame();
		expect(fetch).toHaveBeenCalledTimes(4);
		player.play('reward-pick', 1);
		expect(fetch).toHaveBeenCalledTimes(4);
		player.play('victory', 1);
		expect(fetch).toHaveBeenCalledTimes(5);
		await flush();
	});

	it('uses a capped decoder on high-rate outputs that reject the explicit rate', async () => {
		const { player, context, create } = setup();
		create.mockImplementationOnce(function () {
			throw new Error('rate unsupported');
		});
		context.sampleRate = 192000;
		const decoder = new Context();
		const offline = vi.fn(function () {
			return decoder;
		});
		vi.stubGlobal('OfflineAudioContext', offline);
		player.scene('board', '/music/forest');
		down();
		await flush();
		expect(offline).toHaveBeenCalledWith(2, 1, 48000);
		expect(context.decodeAudioData).not.toHaveBeenCalled();
		expect(decoder.decodeAudioData).toHaveBeenCalledOnce();
	});

	it('bounds network retries and lets the online event restore playback', async () => {
		const { player, context, fetch } = setup();
		fetch.mockRejectedValue(new Error('offline'));
		player.scene('menu', '/music/title');
		down();
		await vi.advanceTimersByTimeAsync(30000);
		expect(fetch).toHaveBeenCalledTimes(4);
		down();
		expect(fetch).toHaveBeenCalledTimes(4);
		fetch.mockResolvedValue({ ok: true, arrayBuffer: async () => '/music/title' });
		window.dispatchEvent(new Event('online'));
		await flush();
		expect(context.sources).toHaveLength(1);
	});

	it('fails soft if a browser has no usable AudioContext', () => {
		const { player, fetch } = setup();
		vi.stubGlobal('AudioContext', undefined);
		player.scene('menu', '/music/title');
		down();
		player.play('ui-click', 1);
		expect(fetch).not.toHaveBeenCalled();
	});
});
