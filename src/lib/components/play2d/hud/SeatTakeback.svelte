<script lang="ts">
	/**
	 * Getting back into a running game (seatPresence.ts).
	 *
	 * Michael, 2026-11-29: "my friend got disconnected … he tried a new browser and he joined in
	 * as a spectator. make sure we can detect disconnections and join in as particular player
	 * again."
	 *
	 * Two readers:
	 *  - someone watching with no seat sees each player who is away and, once that player has
	 *    been away long enough, one button to take the seat back. If the request goes away
	 *    without the seat, a line says why (refused, nobody answered, or the player came back);
	 *  - a seated player sees a request for an away player's seat and allows or refuses it, and
	 *    for a player who has been away long enough, a button that copies the link that player
	 *    needs to get back in (a private room cannot be opened without it).
	 * One line each; nothing shows when nobody is away or asking. A watcher's lines sit on the
	 * bottom edge of the board. A seated player's sit on the top edge, because the bottom centre
	 * is where the pass button is. The link line also goes away by itself after a while; the
	 * same link stays in the board's menu ("Copy link to this game").
	 */
	import { untrack } from 'svelte';
	import type { SeatColor, SpectatorProjection } from '$lib/play/types';
	import { SEAT_REQUEST_TTL_MS, SEAT_TAKEBACK_AWAY_MS } from '$lib/play/seatPresence';

	interface Props {
		room: SpectatorProjection;
		mySeat: SeatColor | null;
		busy?: boolean;
		error?: string | null;
		/** Ask for the seat (the page first makes this browser a member of the room). */
		onAsk: (seat: SeatColor) => void;
		/** Allow or refuse the open request for the seat. */
		onAnswer: (seat: SeatColor, allow: boolean) => void;
		/** Copy the link that lets a dropped player back into this room; true when copied.
		 *  Absent where the room has no such link (a private room on a site without invitations). */
		onCopyLink?: (() => Promise<boolean>) | null;
	}
	let { room, mySeat, busy = false, error = null, onAsk, onAnswer, onCopyLink = null }: Props = $props();

	const nameOf = (seat: SeatColor) => room.seats[seat]?.displayName ?? seat;
	const awaySeats = $derived(
		room.status === 'active' ? room.activeSeats.filter((seat) => room.seats[seat]?.away) : []
	);
	const requests = $derived(
		(Object.entries(room.seatRequests ?? {}) as [SeatColor, { displayName: string; mine: boolean }][]).map(
			([seat, request]) => ({ seat, ...request })
		)
	);
	const myRequest = $derived(requests.find((request) => request.mine) ?? null);
	const toAnswer = $derived(mySeat ? requests.filter((request) => !request.mine && request.seat !== mySeat) : []);
	/** Human seats of a casual game: the ones a watcher could have dropped from. */
	const humanSeats = $derived(room.activeSeats.filter((seat) => !room.seats[seat]?.isBot));
	const watching = $derived(room.status === 'active' && !mySeat && room.mode !== 'ranked');

	function awayFor(seconds: number | undefined): string {
		const s = seconds ?? 0;
		return s >= 60 ? `${Math.floor(s / 60)} min` : `${s} s`;
	}
	const waitSeconds = (seconds: number | undefined) =>
		Math.max(1, Math.ceil(SEAT_TAKEBACK_AWAY_MS / 1000 - (seconds ?? 0)));

	// ── The asker: why a request ended without the seat ──────────────────────
	// The server only stops listing the request, so the reason is read from what is left: the
	// seat's player answering again, the request's age, or neither (a player refused).
	let asked: { seat: SeatColor; name: string; at: number } | null = null;
	let outcome = $state<string | null>(null);
	$effect(() => {
		const request = myRequest;
		const seated = !!mySeat;
		untrack(() => {
			if (request) {
				if (asked?.seat !== request.seat) asked = { seat: request.seat, name: nameOf(request.seat), at: Date.now() };
				outcome = null;
				return;
			}
			const was = asked;
			asked = null;
			if (!was || seated) return;
			if (!room.seats[was.seat]?.away) outcome = `${was.name} is back in the game, so the seat stays with them.`;
			else if (Date.now() - was.at >= SEAT_REQUEST_TTL_MS - 5_000)
				outcome = `Nobody answered your request for ${was.name}’s seat. You can ask again.`;
			else outcome = `Your request for ${was.name}’s seat was refused. You can ask again.`;
		});
	});

	// ── A seated player: the link for someone who dropped ────────────────────
	/** Other players away long enough that their seat can be asked for, with no request open. */
	const linkSeats = $derived(
		mySeat && onCopyLink && room.status === 'active' && room.mode !== 'ranked'
			? awaySeats.filter(
					(seat) => seat !== mySeat && room.seats[seat]?.canTakeBack && !requests.some((r) => r.seat === seat)
				)
			: []
	);
	let copiedFor = $state<SeatColor | null>(null);
	let copyFailed = $state(false);
	/** Lines the player put away; a seat comes back once its player has returned and left again. */
	let hidden = $state<SeatColor[]>([]);
	$effect(() => {
		const away = awaySeats;
		untrack(() => {
			if (hidden.some((seat) => !away.includes(seat))) hidden = hidden.filter((seat) => away.includes(seat));
		});
	});
	const shownLinkSeats = $derived(linkSeats.filter((seat) => !hidden.includes(seat)));
	/** How long the link line stays before it puts itself away. */
	const LINK_LINE_MS = 20_000;
	const linkTimers = new Map<SeatColor, ReturnType<typeof setTimeout>>();
	$effect(() => {
		const shown = shownLinkSeats;
		untrack(() => {
			for (const seat of shown) {
				if (linkTimers.has(seat)) continue;
				linkTimers.set(
					seat,
					setTimeout(() => {
						linkTimers.delete(seat);
						if (!hidden.includes(seat)) hidden = [...hidden, seat];
					}, LINK_LINE_MS)
				);
			}
		});
	});
	async function copyLink(seat: SeatColor) {
		copyFailed = false;
		const ok = (await onCopyLink?.()) ?? false;
		if (ok) {
			copiedFor = seat;
			setTimeout(() => {
				if (copiedFor === seat) copiedFor = null;
			}, 4000);
		} else copyFailed = true;
	}
</script>

{#if watching && (awaySeats.length > 0 || humanSeats.length > 0)}
	<aside class="takeback" data-testid="seat-takeback" aria-live="polite">
		{#if myRequest}
			<p class="line" data-testid="seat-takeback-waiting">
				You asked for {nameOf(myRequest.seat)}’s seat. A player in the game must allow it.
			</p>
		{:else if awaySeats.length === 0}
			<p class="line quiet" data-testid="seat-takeback-hint">
				You are watching. If you dropped out of this game, your seat can be taken back here once it shows as away (about {Math.round(SEAT_TAKEBACK_AWAY_MS / 1000)} seconds after the drop).
			</p>
		{:else}
			{#each awaySeats as seat (seat)}
				<p class="line" data-testid={`seat-takeback-${seat}`}>
					<span><strong>{nameOf(seat)}</strong> has been away {awayFor(room.seats[seat].awaySeconds)}.</span>
					{#if room.seats[seat].canTakeBack}
						<button type="button" class="game-btn amber" disabled={busy} data-testid={`seat-takeback-ask-${seat}`} onclick={() => onAsk(seat)}>
							Take back this seat
						</button>
					{:else}
						<span class="quiet">It can be taken back in {waitSeconds(room.seats[seat].awaySeconds)} s.</span>
					{/if}
				</p>
			{/each}
		{/if}
		{#if outcome}<p class="line" data-testid="seat-takeback-outcome">{outcome}</p>{/if}
		{#if error}<p class="line error" role="alert">{error}</p>{/if}
	</aside>
{:else if toAnswer.length > 0 || shownLinkSeats.length > 0}
	<aside class="takeback seated" data-testid="seat-takeback" aria-live="polite">
		{#each toAnswer as request (request.seat)}
			<p class="line" data-testid={`seat-request-${request.seat}`}>
				<span>
					<strong>{request.displayName}</strong> asks to take back {nameOf(request.seat)}’s seat (away {awayFor(room.seats[request.seat]?.awaySeconds)}).
				</span>
				<button type="button" class="game-btn amber" disabled={busy} data-testid={`seat-request-allow-${request.seat}`} onclick={() => onAnswer(request.seat, true)}>
					Allow
				</button>
				<button type="button" class="game-btn ghost" disabled={busy} data-testid={`seat-request-refuse-${request.seat}`} onclick={() => onAnswer(request.seat, false)}>
					Refuse
				</button>
			</p>
		{/each}
		{#each shownLinkSeats as seat (seat)}
			<p class="line" data-testid={`seat-link-${seat}`}>
				<span>
					<strong>{nameOf(seat)}</strong> has been away {awayFor(room.seats[seat].awaySeconds)}.
					{copiedFor === seat ? 'Link copied: send it to them.' : 'A link gets them back in.'}
				</span>
				<button type="button" class="game-btn ghost" data-testid={`seat-link-copy-${seat}`} onclick={() => copyLink(seat)}>
					{copiedFor === seat ? '✓ Copied' : 'Copy link'}
				</button>
				<button type="button" class="game-close" aria-label="Hide this line" data-testid={`seat-link-hide-${seat}`} onclick={() => (hidden = [...hidden, seat])}>
					×
				</button>
			</p>
		{/each}
		{#if copyFailed}<p class="line error" role="alert">The link could not be copied. Try again.</p>{/if}
		{#if error}<p class="line error" role="alert">{error}</p>{/if}
	</aside>
{/if}

<style>
	/* A line along the bottom edge of the board: clear of the stage title and of the stage. */
	.takeback {
		position: absolute;
		bottom: max(0.6rem, env(safe-area-inset-bottom));
		left: 50%;
		z-index: 36;
		transform: translateX(-50%);
		width: max-content;
		max-width: min(40rem, calc(100% - 2rem));
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		padding: 0.5rem 0.9rem;
		border-radius: 10px;
		background: rgb(8 5 16 / 0.86);
		box-shadow: inset 0 0 0 1px rgb(255 210 122 / 0.4);
		pointer-events: auto;
	}
	/* A seated player: the top edge, under the round bar (the pass button owns the bottom). */
	.takeback.seated {
		top: calc(env(safe-area-inset-top) + 4.6rem);
		bottom: auto;
	}
	.takeback.seated .line {
		flex-wrap: nowrap;
		text-align: left;
	}
	@media (max-height: 520px) {
		.takeback.seated {
			top: max(0.4rem, env(safe-area-inset-top));
		}
	}
	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: center;
		gap: 0.35rem 0.8rem;
		margin: 0;
		font-size: 0.9rem;
		line-height: 1.35;
		color: #ffe2a6;
		text-align: center;
	}
	.line strong {
		color: #fff;
		font-weight: 600;
	}
	.quiet {
		color: var(--color-fog, #9a93b0);
	}
	.error {
		color: var(--brand-coral, #ff8a70);
	}
	/* The buttons are the shared game buttons (controls.css); here they are only a little
	   narrower, to sit inside a line of text. */
	.line :global(.game-btn) {
		padding: 0 1rem;
	}
</style>
