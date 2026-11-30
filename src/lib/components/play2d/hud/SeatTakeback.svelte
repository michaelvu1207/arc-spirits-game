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
	 *    been away long enough, one button to take the seat back;
	 *  - a seated player sees a request for an away player's seat and allows or refuses it.
	 * One line each, at the top of the board; nothing shows when nobody is away or asking.
	 */
	import type { SeatColor, SpectatorProjection } from '$lib/play/types';
	import { SEAT_TAKEBACK_AWAY_MS } from '$lib/play/seatPresence';

	interface Props {
		room: SpectatorProjection;
		mySeat: SeatColor | null;
		busy?: boolean;
		error?: string | null;
		/** Ask for the seat (the page first makes this browser a member of the room). */
		onAsk: (seat: SeatColor) => void;
		/** Allow or refuse the open request for the seat. */
		onAnswer: (seat: SeatColor, allow: boolean) => void;
	}
	let { room, mySeat, busy = false, error = null, onAsk, onAnswer }: Props = $props();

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
						<button type="button" disabled={busy} data-testid={`seat-takeback-ask-${seat}`} onclick={() => onAsk(seat)}>
							Take back this seat
						</button>
					{:else}
						<span class="quiet">It can be taken back in {waitSeconds(room.seats[seat].awaySeconds)} s.</span>
					{/if}
				</p>
			{/each}
		{/if}
		{#if error}<p class="line error" role="alert">{error}</p>{/if}
	</aside>
{:else if toAnswer.length > 0}
	<aside class="takeback" data-testid="seat-takeback" aria-live="polite">
		{#each toAnswer as request (request.seat)}
			<p class="line" data-testid={`seat-request-${request.seat}`}>
				<span>
					<strong>{request.displayName}</strong> asks to take back {nameOf(request.seat)}’s seat (away {awayFor(room.seats[request.seat]?.awaySeconds)}).
				</span>
				<button type="button" disabled={busy} data-testid={`seat-request-allow-${request.seat}`} onclick={() => onAnswer(request.seat, true)}>
					Allow
				</button>
				<button type="button" class="quiet-btn" disabled={busy} data-testid={`seat-request-refuse-${request.seat}`} onclick={() => onAnswer(request.seat, false)}>
					Refuse
				</button>
			</p>
		{/each}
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
	button {
		min-height: 44px;
		padding: 0.35rem 1rem;
		border: 1px solid var(--brand-amber, #ffba3d);
		border-radius: 8px;
		background: rgb(255 186 61 / 0.16);
		color: #fff;
		font-family: var(--font-display);
		font-size: 0.82rem;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		cursor: pointer;
	}
	button.quiet-btn {
		border-color: rgb(255 255 255 / 0.28);
		background: transparent;
	}
	button:disabled {
		opacity: 0.5;
		cursor: wait;
	}
	button:focus-visible {
		outline: 2px solid #fff;
		outline-offset: 2px;
	}
</style>
