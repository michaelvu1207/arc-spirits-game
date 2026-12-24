/** One player for the entire /play surface. The audio clock, not JS timers, drives the score. */

type Surface = 'menu' | 'board';
export type Levels = { master: number; music: number; sfx: number; muted: boolean };
type Voice = { source: AudioBufferSourceNode; gain: GainNode };
type Track = Voice & { url: string; ending: boolean };
type Shot = { at: number; volume: number };
type LoadingEffect = { controller: AbortController; shot?: Shot };

const LOOP = 72; // 48 bars, 6/8 at dotted quarter = 80
const RATE = 48_000;
const EFFECT_BYTES = 5 * 1024 * 1024;
const MAX_VOICES = 8;
const TIMED_OUT = Symbol('timed out');
const bytes = (b: AudioBuffer) => b.length * b.numberOfChannels * 4;
const ignore = () => {}; // Optional audio must never block a game action.

// AudioContext output routing is not present in all engines (or in our lib.dom).
// This is the browser's default speaker, never a requested device ID.
type RoutableContext = AudioContext & {
	readonly sinkId?: string | { type: 'none' };
	setSinkId?(id: string): Promise<void>;
};

function openGraph(direct: boolean) {
	// Explicit rate: a 192 kHz Windows output device would otherwise quadruple PCM use.
	// Some Chromium builds synchronously wait several seconds for a cold audio
	// device in the constructor. Start without a device and attach it asynchronously
	// instead. Moving the normal constructor into a timer would still freeze play.
	const deferred =
		!direct && typeof (AudioContext.prototype as RoutableContext)?.setSinkId === 'function';
	let context: RoutableContext;
	try {
		context = new AudioContext({
			sampleRate: RATE,
			latencyHint: 'interactive',
			...(deferred ? { sinkId: { type: 'none' } } : {})
		});
	} catch {
		context = new AudioContext();
	}
	try {
		const decoder = context.sampleRate > RATE ? new OfflineAudioContext(2, 1, RATE) : context;
		const master = context.createGain();
		const music = context.createGain();
		const sfx = context.createGain();
		const limiter = context.createDynamicsCompressor();
		limiter.threshold.value = -4;
		limiter.knee.value = 4;
		limiter.ratio.value = 12;
		limiter.attack.value = 0.003;
		limiter.release.value = 0.12;
		music.connect(master);
		sfx.connect(master);
		master.connect(limiter).connect(context.destination);
		// A browser that ignores the new dictionary field already has an output.
		const outputReady =
			!deferred || typeof context.sinkId !== 'object' || context.sinkId?.type !== 'none';
		return { context, decoder, master, music, sfx, outputReady };
	} catch (error) {
		void context.close().catch(ignore);
		throw error;
	}
}

type Graph = ReturnType<typeof openGraph>;

async function load(decoder: BaseAudioContext, url: string, controller: AbortController) {
	const timeout = setTimeout(() => controller.abort(TIMED_OUT), 15_000);
	try {
		const response = await fetch(url, { signal: controller.signal });
		if (!response.ok) throw new Error('Audio unavailable');
		const file = await response.arrayBuffer();
		if (controller.signal.aborted || file.byteLength > 1_500_000) throw new Error('Invalid cue');
		return decoder.decodeAudioData(file);
	} finally {
		clearTimeout(timeout);
	}
}

function release(voice: Voice) {
	voice.source.onended = null;
	voice.source.stop();
	voice.source.disconnect();
	voice.gain.disconnect();
}

/** Piecewise equal power. Unlike setValueCurveAtTime, ramps can be interrupted mid-fade. */
function fade(gain: AudioParam, when: number, seconds: number, up: boolean) {
	const from = up ? 0 : gain.value;
	gain.cancelScheduledValues(when);
	gain.setValueAtTime(from, when);
	for (let i = 1; i <= 16; i++) {
		const x = i / 16;
		const value = up ? Math.sin((x * Math.PI) / 2) : from * Math.cos((x * Math.PI) / 2);
		gain.linearRampToValueAtTime(value, when + seconds * x);
	}
}

export class AudioMixer {
	private owner: Surface | null = null;
	private graph?: Graph;
	private outputMode: 'auto' | 'retry-on-input' | 'direct' = 'auto';
	private outputTimer?: ReturnType<typeof setTimeout>;
	private suspending?: AudioContext;
	private activated = false;
	private away = false;
	private intent: string | null = null;
	private fadeSeconds = 1.5;
	private clockStart?: number;
	private tracks = new Set<Track>();
	private loading?: AbortController;
	private retry?: ReturnType<typeof setTimeout>;
	private failures = 0;
	private closeTimer?: ReturnType<typeof setTimeout>;
	private effects = new Map<string, AudioBuffer>();
	private loadingEffects = new Map<string, LoadingEffect>();
	private warm = new Set<string>();
	private warmFrame?: number;
	private hot: string[] = [];
	private firstInput?: Shot & { name: string };
	private recent = new Map<string, number>();
	private voices = new Set<Voice>();

	constructor(
		private levels: Levels,
		private readonly entered: () => void
	) {}

	private get enabled() {
		return (
			!!this.owner &&
			!this.away &&
			!document.hidden &&
			!this.levels.muted &&
			this.levels.master > 0 &&
			(this.levels.music > 0 || this.levels.sfx > 0)
		);
	}

	private events(bind: boolean) {
		const method = bind ? 'addEventListener' : 'removeEventListener';
		for (const event of ['pointerdown', 'touchend', 'keydown', 'click']) {
			window[method](event, this.gesture, true);
		}
		window[method]('online', this.online);
		window[method]('pagehide', this.hide);
		window[method]('pageshow', this.show);
		document[method]('visibilitychange', this.sync);
	}

	private gesture = () => {
		this.activated = true;
		if (this.outputMode === 'retry-on-input') this.outputMode = 'direct';
		this.sync();
	};

	private hide = () => {
		this.away = true;
		this.sync();
	};

	private show = () => {
		this.away = false;
		this.sync();
	};

	private online = () => {
		this.resetRetry();
		this.pump();
	};

	// A user can remute or hide the tab *after* resume() starts. The promise and
	// statechange may arrive in either order; neither may revive a retired graph.
	private running(context: AudioContext) {
		if (context !== this.graph?.context || context.state !== 'running') return;
		if (this.enabled) this.pump();
		else this.silence();
	}

	private connectOutput(graph: Graph) {
		const failed = () => {
			if (graph !== this.graph || graph.outputReady) return;
			// Do not leave a silent graph running, retry on every scene change,
			// or construct a second device synchronously in this callback.
			this.outputMode = 'retry-on-input';
			this.closeGraph();
		};
		this.outputTimer = setTimeout(failed, 30_000);
		try {
			const pending = graph.context.setSinkId?.('');
			if (!pending) return failed();
			void pending.then(() => {
				if (graph !== this.graph) return;
				clearTimeout(this.outputTimer);
				graph.outputReady = true;
				this.running(graph.context);
			}, failed);
		} catch {
			failed();
		}
	}

	private sync = () => {
		if (!this.enabled) {
			this.silence();
			return;
		}
		if (!this.activated && !navigator.userActivation?.hasBeenActive) return;
		let opening = false;
		if (!this.graph) {
			if (this.outputMode === 'retry-on-input') return;
			try {
				this.graph = openGraph(this.outputMode === 'direct');
			} catch {
				return; // Unsupported, or creation still blocked. Retry on the next gesture.
			}
			this.applyLevels();
			const { context } = this.graph;
			context.onstatechange = () => this.running(context);
			opening = !this.graph.outputReady;
		}
		const { context } = this.graph;
		if (this.suspending === context) return; // Its completion rechecks current intent.
		if (context.state !== 'running') {
			// Call resume synchronously inside the gesture, including iOS touchend.
			void context.resume().then(() => this.running(context), ignore);
		} else this.pump();
		// The gesture may be needed for resume(). Never wait for the output first.
		if (opening) this.connectOutput(this.graph);
	};

	private pump = () => {
		const graph = this.graph;
		if (
			!graph?.outputReady ||
			!this.enabled ||
			this.suspending === graph.context ||
			graph.context.state !== 'running'
		)
			return;
		this.entered();
		// Touchend and click can occur in the same task, before resume() resolves.
		if (this.firstInput) {
			const { name, volume, at } = this.firstInput;
			this.firstInput = undefined;
			if (performance.now() - at < 170) this.play(name, volume, at);
		}
		const url = this.intent;
		if (
			url &&
			this.levels.music &&
			!this.loading &&
			!this.retry &&
			this.failures <= 3 &&
			this.tracks.size < 2 &&
			![...this.tracks].some((t) => !t.ending && t.url === url)
		) {
			void this.startMusic(graph, url);
		}
		this.scheduleWarmup();
	};

	// WebKit can settle fetches *and successful decodes* during navigation before
	// pagehide, while the old document still reports visible. Never start another
	// speculative request in that microtask. Only a live frame can drain this queue.
	private scheduleWarmup() {
		if (
			this.warmFrame !== undefined ||
			!this.warm.size ||
			this.loadingEffects.size >= 2 ||
			!this.enabled ||
			!this.levels.sfx
		)
			return;
		const owner = this.owner;
		this.warmFrame = window.requestAnimationFrame(() => {
			this.warmFrame = undefined;
			const graph = this.graph;
			if (
				!graph?.outputReady ||
				this.owner !== owner ||
				!this.enabled ||
				!this.levels.sfx ||
				this.suspending === graph.context ||
				graph.context.state !== 'running'
			)
				return;
			// Reserve the other two slots for immediate plays, which never wait on a frame.
			for (const name of this.warm) {
				if (this.loadingEffects.size >= 2) break;
				if (this.loadingEffects.has(name)) continue;
				this.warm.delete(name);
				if (!this.effects.has(name)) this.requestEffect(graph, name);
			}
		});
	}

	private cancelWarmup() {
		if (this.warmFrame !== undefined) window.cancelAnimationFrame(this.warmFrame);
		this.warmFrame = undefined;
	}

	scene(owner: Surface, url: string | null, fadeMs = 1500) {
		if (this.owner === owner && this.intent === url) return;
		clearTimeout(this.closeTimer);
		if (this.owner && this.owner !== owner) {
			this.cancelWarmup();
			this.hot = [];
			this.warm.clear();
		}
		if (!this.owner) {
			this.away = false;
			this.events(true);
		}
		this.owner = owner;
		this.intent = url;
		this.fadeSeconds = Math.max(0.015, fadeMs / 1000);
		this.resetRetry();
		this.loading?.abort();
		if (!url) this.fadeOut();
		this.sync();
	}

	leave(owner: Surface, fadeMs = 500) {
		// A stale route teardown must not stop the next route's soundtrack.
		if (this.owner !== owner) return;
		this.owner = null;
		this.cancelWarmup();
		this.intent = null;
		this.loading?.abort();
		this.resetRetry();
		this.hot = [];
		this.firstInput = undefined;
		this.warm.clear();
		for (const [name, request] of this.loadingEffects) {
			if (name !== 'game-start') request.shot = undefined;
		}
		this.fadeSeconds = Math.max(0.015, fadeMs / 1000);
		this.fadeOut();
		// Keep the graph through a short menu/board handoff, not on the main site.
		this.closeTimer = setTimeout(() => {
			this.events(false);
			this.closeGraph();
		}, fadeMs + 50);
	}

	private closeGraph() {
		clearTimeout(this.outputTimer);
		this.silence();
		const graph = this.graph;
		this.graph = undefined;
		this.suspending = undefined;
		this.clockStart = undefined;
		if (graph) {
			graph.context.onstatechange = null;
			void graph.context.close().catch(ignore);
		}
	}

	private resetRetry() {
		clearTimeout(this.retry);
		this.retry = undefined;
		this.failures = 0;
	}

	private fadeOut(when = this.graph?.context.currentTime ?? 0) {
		for (const t of this.tracks) {
			if (t.ending) continue;
			t.ending = true;
			fade(t.gain.gain, when, this.fadeSeconds, false);
			t.source.stop(when + this.fadeSeconds);
		}
	}

	private async startMusic(graph: Graph, url: string) {
		const controller = new AbortController();
		this.loading = controller;
		const { context, decoder, music } = graph;
		try {
			const buffer = await load(decoder, url, controller);
			if (
				controller.signal.aborted ||
				graph !== this.graph ||
				!this.enabled ||
				!this.levels.music ||
				context.state !== 'running'
			)
				return;
			const source = context.createBufferSource();
			const gain = context.createGain();
			source.buffer = buffer;
			source.loop = true;
			// Gapless MP3 decoders trim Xing padding. Some leave the encoder delay.
			const padding = Math.min(1105 / RATE, Math.max(0, buffer.duration - LOOP));
			source.loopStart = padding;
			source.loopEnd = Math.min(buffer.duration, padding + LOOP);
			const when = context.currentTime + 0.015;
			this.clockStart ??= when;
			const phase = (when - this.clockStart) % (source.loopEnd - padding);
			const track: Track = { url, source, gain, ending: false };
			source.connect(gain).connect(music);
			source.onended = () => {
				this.tracks.delete(track);
				source.disconnect();
				gain.disconnect();
				this.pump();
			};
			fade(gain.gain, when, this.tracks.size ? this.fadeSeconds : 0.16, true);
			source.start(when, phase + padding);
			// Leave the old scene audible until the new one has actually started.
			this.fadeOut(when);
			this.tracks.add(track);
			this.resetRetry();
		} catch {
			if (controller.signal.aborted && controller.signal.reason !== TIMED_OUT) return;
			if (++this.failures <= 3) {
				this.retry = setTimeout(
					() => {
						this.retry = undefined;
						this.pump();
					},
					1500 * 2 ** (this.failures - 1)
				);
			}
		} finally {
			this.loading = undefined;
			// Only one music decode in flight, even when a fetch was aborted mid-decode.
			if (controller.signal.aborted && controller.signal.reason !== TIMED_OUT) this.pump();
		}
	}

	prime(names: string[]) {
		this.hot = names;
		this.warm = new Set(names.filter((name) => !this.effects.has(name)));
		this.pump();
	}

	play(name: string, volume: number, at = performance.now()) {
		const graph = this.graph;
		if (
			!graph ||
			!this.enabled ||
			!this.levels.sfx ||
			!(volume > 0) ||
			!/^[a-z-]{1,40}$/.test(name)
		)
			return;
		if (!graph.outputReady || graph.context.state !== 'running') {
			this.firstInput = { name, volume, at };
			return;
		}
		const now = performance.now();
		const hover = name.endsWith('-hover');
		if (now - (this.recent.get(name) ?? -Infinity) < (hover ? 120 : 55)) return;
		this.recent.set(name, now);
		const shot = { at, volume: Math.min(volume, 1) };
		const buffer = this.effects.get(name);
		if (buffer) {
			this.effects.delete(name);
			this.effects.set(name, buffer);
			this.fire(graph, buffer, shot, name);
		} else {
			const pending = this.loadingEffects.get(name);
			if (pending) pending.shot = shot;
			else if (this.loadingEffects.size < 4) this.requestEffect(graph, name, shot);
		}
	}

	private requestEffect(graph: Graph, name: string, shot?: Shot) {
		const request: LoadingEffect = { controller: new AbortController(), shot };
		this.loadingEffects.set(name, request);
		this.warm.delete(name);
		void load(graph.decoder, `/sfx/lantern/${name}.mp3`, request.controller)
			.then((buffer) => {
				if (
					request.controller.signal.aborted ||
					!this.enabled ||
					graph !== this.graph ||
					!this.levels.sfx ||
					bytes(buffer) > EFFECT_BYTES
				)
					return;
				this.effects.set(name, buffer);
				let total = [...this.effects.values()].reduce((sum, b) => sum + bytes(b), 0);
				for (const [key, b] of this.effects) {
					if (total <= EFFECT_BYTES) break;
					total -= bytes(b);
					this.effects.delete(key);
				}
				if (request.shot) this.fire(graph, buffer, request.shot, name);
			})
			.catch(ignore)
			.finally(() => {
				this.loadingEffects.delete(name);
				this.scheduleWarmup();
			});
	}

	private fire(graph: Graph, buffer: AudioBuffer, shot: Shot, name: string) {
		const { context, sfx } = graph;
		const subtle = name.startsWith('ui-') || name.endsWith('-hover');
		if (
			graph !== this.graph ||
			!graph.outputReady ||
			this.voices.size >= MAX_VOICES ||
			context.state !== 'running' ||
			performance.now() - shot.at > (subtle ? 170 : 520)
		)
			return;
		const source = context.createBufferSource();
		const gain = context.createGain();
		const voice = { source, gain };
		source.buffer = buffer;
		// Micro-variation on repeated tactile sounds only; do not detune musical signals.
		if (subtle || name.startsWith('dice-')) source.playbackRate.value = 0.98 + Math.random() * 0.04;
		gain.gain.value = shot.volume;
		source.connect(gain).connect(sfx);
		source.onended = () => {
			this.voices.delete(voice);
			source.disconnect();
			gain.disconnect();
		};
		source.start();
		this.voices.add(voice);
	}

	private clearEffects() {
		this.cancelWarmup();
		this.firstInput = undefined;
		for (const { controller } of this.loadingEffects.values()) controller.abort();
		for (const voice of this.voices) release(voice);
		this.voices.clear();
		this.effects.clear();
		this.warm = new Set(this.hot);
		this.recent.clear();
	}

	private clearMusic() {
		this.resetRetry();
		this.loading?.abort();
		for (const t of this.tracks) release(t);
		this.tracks.clear();
	}

	private silence() {
		this.clearEffects();
		this.clearMusic();
		const ctx = this.graph?.context;
		if (ctx?.state !== 'running' || this.suspending === ctx) return;
		this.suspending = ctx;
		void ctx.suspend().then(
			() => {
				if (this.suspending !== ctx) return;
				this.suspending = undefined;
				// A fast hide/show can race the suspension. Resume only on a new
				// foreground intent, never in response to a suspended event alone.
				if (this.graph?.context === ctx && this.enabled) this.sync();
			},
			() => {
				if (this.suspending === ctx) this.suspending = undefined;
			}
		);
	}

	private applyLevels() {
		if (!this.graph) return;
		const { master, music, sfx } = this.levels;
		this.graph.master.gain.value = master;
		this.graph.music.gain.value = music;
		this.graph.sfx.gain.value = sfx;
	}

	configure(levels: Levels, gesture = false) {
		this.levels = levels;
		this.applyLevels();
		if (!levels.music) this.clearMusic();
		if (!levels.sfx) this.clearEffects();
		if (gesture) this.gesture();
		else this.sync();
	}
}
