<script lang="ts">
	/**
	 * The History tab of a seat's board: what the seat did each round and what it gained or
	 * lost, in plain lines. A bot seat's lines also carry its reason.
	 *
	 * Michael, 2026-11-29: "rename this to a history tab where for the bots it happens to show
	 * reasoning but for other players it shows the actions and choices/benefits they got that
	 * they made each turn". Before, only bots had the tab ("Reasoning") and it listed the long
	 * option texts written for the AI.
	 *
	 * The log comes from its own route (never the room projection), fetched while the tab is
	 * open and again whenever the room revision changes. Reading a BOT's history is public: a
	 * seated reader is announced to the room (openReasoning / closeReasoning, no game effect);
	 * a player's history is read without a mark.
	 */
	import { onDestroy } from 'svelte';
	import { browser } from '$app/environment';
	import type { SeatColor, SeatHistoryEntry, SpectatorProjection } from '$lib/play/types';
	import type { SeatHistory } from '$lib/play/seatHistory';
	import { PHASE_LABELS } from '$lib/play/viewV2';
	import { fetchSeatHistory, sendPlayCommand, sendPlayCommandKeepalive } from '$lib/stores/playStore.svelte';

	interface Props {
		room: SpectatorProjection;
		mySeat: SeatColor | null;
		viewedSeat: SeatColor;
	}
	let { room, mySeat, viewedSeat }: Props = $props();

	const viewedIsBot = $derived(room.seats[viewedSeat]?.isBot === true);
	const viewedIsAi = $derived(room.seats[viewedSeat]?.isAi === true);
	const isMe = $derived(mySeat === viewedSeat);

	// ── The log ────────────────────────────────────────────────────────────────
	let history = $state<SeatHistory | null>(null);
	let loadError = $state<string | null>(null);
	let loadedKey = '';
	let inFlight = false;
	let again = false;
	async function load(roomCode: string, seat: SeatColor) {
		if (inFlight) {
			again = true;
			return;
		}
		inFlight = true;
		try {
			const next = await fetchSeatHistory(roomCode, seat);
			if (next.seat === viewedSeat) {
				history = next;
				loadError = null;
			}
		} catch (err) {
			loadError = err instanceof Error ? err.message : 'Could not load the history.';
		} finally {
			inFlight = false;
			if (again) {
				again = false;
				void load(room.roomCode, viewedSeat);
			}
		}
	}
	$effect(() => {
		if (!browser) return;
		const key = `${room.roomCode}:${viewedSeat}:${room.revision}`;
		if (key === loadedKey) return;
		if (history && history.seat !== viewedSeat) history = null;
		loadedKey = key;
		void load(room.roomCode, viewedSeat);
	});

	// Newest round first; inside a round the lines read in the order they happened, under the
	// step they happened in.
	interface PhaseGroup {
		phase: string;
		entries: SeatHistoryEntry[];
	}
	const rounds = $derived.by(() => {
		const out: { round: number; phases: PhaseGroup[] }[] = [];
		const entries = history?.seat === viewedSeat ? history.entries : [];
		for (const entry of entries) {
			let group = out.at(-1);
			if (!group || group.round !== entry.round) {
				group = { round: entry.round, phases: [] };
				out.push(group);
			}
			// `entries` is newest first: build each round back to front.
			const first = group.phases[0];
			if (first && first.phase === entry.phase) first.entries.unshift(entry);
			else group.phases.unshift({ phase: entry.phase, entries: [entry] });
		}
		return out;
	});
	const hiddenCount = $derived(history?.seat === viewedSeat ? history.hiddenCount : 0);
	const loaded = $derived(history?.seat === viewedSeat);
	const phaseName = (phase: string) => (PHASE_LABELS as Record<string, string>)[phase] ?? phase;

	// ── Who reads this bot's history now (public, from the room projection) ────────
	const readers = $derived(
		(Object.entries(room.reasoningReaders ?? {}) as [SeatColor, SeatColor][])
			.filter(([, target]) => target === viewedSeat)
			.map(([reader]) => reader)
	);
	const otherReaderNames = $derived(
		readers.filter((r) => r !== mySeat).map((r) => room.seats[r]?.displayName ?? r)
	);
	const iAmReading = $derived(!!mySeat && readers.includes(mySeat));
	function listNames(names: string[]): string {
		if (names.length <= 1) return names[0] ?? '';
		return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
	}
	const readersLine = $derived.by(() => {
		if (!viewedIsBot) return null;
		if (iAmReading && otherReaderNames.length > 0) {
			return `You and ${listNames(otherReaderNames)} are reading this; the other players can see that.`;
		}
		if (iAmReading) return 'You are reading this; the other players can see that.';
		if (otherReaderNames.length > 0) {
			return `${listNames(otherReaderNames)} ${otherReaderNames.length === 1 ? 'is' : 'are'} reading this.`;
		}
		return null;
	});

	// Announce / withdraw this seat's mark. The server drops marks at each new round and when
	// the game ends; while the tab stays open the mark is announced again (once per round).
	let pageVisible = $state(!browser || document.visibilityState !== 'hidden');
	let announcedKey = '';
	let markedRoom: string | null = null;
	const wantMark = $derived(
		viewedIsBot && pageVisible && !!mySeat && !isMe && room.status === 'active'
	);
	$effect(() => {
		if (!browser) return;
		if (wantMark) {
			if (room.reasoningReaders?.[mySeat!] === viewedSeat) {
				markedRoom = room.roomCode;
				return;
			}
			const key = `${room.roomCode}:${viewedSeat}:${room.round}`;
			if (key === announcedKey) return;
			announcedKey = key;
			markedRoom = room.roomCode;
			void sendPlayCommand({ type: 'openReasoning', seatColor: viewedSeat }).catch(() => {});
		} else {
			withdrawMark();
		}
	});
	function withdrawMark() {
		announcedKey = '';
		if (!markedRoom) return;
		const code = markedRoom;
		markedRoom = null;
		sendPlayCommandKeepalive(code, { type: 'closeReasoning' });
	}
	function onVisibility() {
		pageVisible = document.visibilityState !== 'hidden';
	}
	$effect(() => {
		if (!browser) return;
		document.addEventListener('visibilitychange', onVisibility);
		window.addEventListener('pagehide', withdrawMark);
		return () => {
			document.removeEventListener('visibilitychange', onVisibility);
			window.removeEventListener('pagehide', withdrawMark);
		};
	});
	onDestroy(() => {
		if (browser) withdrawMark();
	});
</script>

<section class="history" data-testid="history-panel" aria-label="History">
	{#if readersLine}
		<p class="readers" data-testid="history-readers" aria-live="polite">
			<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M12 5C6.5 5 2.7 9.2 1.5 12c1.2 2.8 5 7 10.5 7s9.3-4.2 10.5-7C21.3 9.2 17.5 5 12 5Zm0 11.5A4.5 4.5 0 1 1 12 7.5a4.5 4.5 0 0 1 0 9Zm0-2.3a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z"/></svg>
			{readersLine}
		</p>
	{/if}

	<div class="history-list" data-testid="history-list" data-scrolls>
		{#if !loaded}
			<p class="empty">{loadError ?? 'Loading…'}</p>
		{:else}
			{#if hiddenCount > 0}
				<p class="note" data-testid="history-hidden">
					This round’s Navigation choice{hiddenCount === 1 ? ' is' : 's are'} shown when the destinations are revealed.
				</p>
			{/if}
			{#if rounds.length === 0 && hiddenCount === 0}
				<p class="empty" data-testid="history-empty">Nothing yet.</p>
			{/if}
			{#each rounds as group (group.round)}
				<div class="round">
					<h4 class="round-title">Round {group.round}</h4>
					{#each group.phases as phase, p (p)}
						<div class="phase">
							<span class="phase-name">{phaseName(phase.phase)}</span>
							<ol class="lines">
								{#each phase.entries as entry, i (entry.revision + ':' + i)}
									<li class="line" data-testid="history-entry">
										<span class="what" class:muted={entry.redacted}>{entry.label}</span>
										{#if entry.gains?.length}
											<span class="gains">
												<!-- Two copies of the same spirit can give identical lines in one step. -->
												{#each entry.gains as gain}<span class="gain" class:loss={gain.startsWith('−') || gain.startsWith('Lost')}>{gain}</span>{/each}
											</span>
										{/if}
										{#if entry.reason}
											<p class="why">{entry.reason}</p>
										{:else if entry.auto && viewedIsAi}
											<p class="why muted">The AI did not answer in time; the built-in bot made this move.</p>
										{/if}
									</li>
								{/each}
							</ol>
						</div>
					{/each}
				</div>
			{/each}
		{/if}
	</div>
</section>

<style>
	/* Lines on the stage, divided by hairlines: no boxes (docs/play-stage-rules.md §5). */
	.history {
		flex: 1 1 auto;
		min-height: 0;
		width: min(720px, 100%);
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		pointer-events: auto;
	}
	.readers {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		gap: 0.45rem;
		margin: 0;
		font-size: 0.82rem;
		line-height: 1.3;
		color: #ffd27a;
	}
	.readers svg {
		flex: 0 0 auto;
	}
	.history-list {
		flex: 1 1 auto;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
		touch-action: pan-y;
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
		padding: 0 0.35rem 0.6rem 0;
	}
	.note,
	.empty {
		margin: 0;
		font-size: 0.85rem;
		line-height: 1.35;
		color: var(--color-fog, #9a93b0);
	}
	.note {
		font-style: italic;
	}
	.empty {
		padding: 1.5rem 0;
		text-align: center;
		font-family: var(--font-display);
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}
	.round-title {
		margin: 0 0 0.15rem;
		font-family: var(--font-display);
		font-size: 0.82rem;
		font-weight: 400;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: var(--accent);
	}
	/* One step of the round: its name on the left, once; its lines on the right. */
	.phase {
		display: grid;
		grid-template-columns: 6.2rem minmax(0, 1fr);
		column-gap: 0.75rem;
		padding: 0.4rem 0;
		border-top: 1px solid rgb(255 255 255 / 0.1);
	}
	.phase-name {
		padding-top: 0.12rem;
		font-size: 0.68rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--color-fog, #9a93b0);
	}
	.lines {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
	}
	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.1rem 0.7rem;
		min-width: 0;
	}
	.what {
		font-size: 0.92rem;
		line-height: 1.3;
		color: #fff;
		overflow-wrap: anywhere;
	}
	.what.muted {
		color: var(--color-fog, #9a93b0);
		font-style: italic;
	}
	.gains {
		display: inline-flex;
		flex-wrap: wrap;
		gap: 0.1rem 0.7rem;
	}
	.gain {
		font-size: 0.85rem;
		white-space: nowrap;
		color: var(--brand-amber, #ffba3d);
	}
	.gain.loss {
		color: var(--brand-coral, #ff8a70);
	}
	/* A bot's reason: its own words. Plain text only, line breaks kept, very long words cut. */
	.why {
		flex: 1 1 100%;
		margin: 0;
		padding-left: 0.6rem;
		border-left: 2px solid rgb(255 255 255 / 0.16);
		font-size: 0.82rem;
		line-height: 1.4;
		color: var(--color-parchment, #d8cfee);
		white-space: pre-line;
		overflow-wrap: anywhere;
		word-break: break-word;
	}
	.why.muted {
		color: var(--color-fog, #9a93b0);
		font-style: italic;
	}
	@media (orientation: landscape) and (max-height: 520px), (max-width: 520px) {
		.phase {
			grid-template-columns: 4.6rem minmax(0, 1fr);
			column-gap: 0.5rem;
			padding: 0.28rem 0;
		}
		.what {
			font-size: 0.82rem;
		}
		.gain,
		.why {
			font-size: 0.76rem;
		}
	}
</style>
