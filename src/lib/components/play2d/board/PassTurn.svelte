<script lang="ts">
	/**
	 * The single "I'm done" control of a phase, in the footer under the stage.
	 *
	 * When passing is not allowed (the engine says so, or a decision is being staged in the
	 * centre) the button parks disabled WITH the reason, instead of inviting a refusal. Once
	 * the player has passed it reads "Ready". The board decides which of the three applies.
	 */
	interface Props {
		/** Passing is possible now. */
		canPass: boolean;
		/** Why it is parked (shown beside the disabled button); null when it is simply absent. */
		blockedReason?: string | null;
		/** The player has passed and waits for the others. */
		waiting?: boolean;
		label: string;
		busy?: boolean;
		onPass: () => void;
	}
	let {
		canPass,
		blockedReason = null,
		waiting = false,
		label,
		busy = false,
		onPass
	}: Props = $props();
</script>

{#if canPass}
	<button
		type="button"
		class="game-btn pass-btn"
		data-testid="pass-turn"
		disabled={busy}
		onclick={() => onPass()}
	>
		{label}
	</button>
{:else if blockedReason}
	<span class="pass-blocked" data-testid="pass-blocked">
		<button type="button" class="game-btn pass-btn" disabled title={blockedReason}>
			{label}
		</button>
		<span class="pass-blocked-reason">{blockedReason}</span>
	</span>
{:else if waiting}
	<span class="pass-waiting" data-testid="pass-waiting">Ready ✓</span>
{/if}

<style>
	/* Pass-turn — a pill in the stage footer (never stretches; bounded by .stage-foot). */
	.pass-btn {
		box-shadow: 0 12px 26px -8px rgba(255, 43, 199, 0.55);
		animation: pass-drop var(--m-move) var(--ease-pop) both;
	}

	@keyframes pass-drop {
		from {
			transform: translateY(8px);
			opacity: 0;
		}
		to {
			transform: translateY(0);
			opacity: 1;
		}
	}
	.pass-waiting {
		padding: 7px 22px 9px;
		font-family: var(--font-display);
		font-size: 0.8rem;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--brand-cyan, #5cdfff);
		background: linear-gradient(180deg, rgba(10, 7, 20, 0.6), rgba(8, 5, 16, 0.4));
		border: 1px solid rgba(255, 255, 255, 0.14);
		border-radius: 12px;
		backdrop-filter: blur(8px);
		-webkit-backdrop-filter: blur(8px);
	}
	.pass-blocked {
		display: inline-flex;
		align-items: center;
		gap: 0.6rem;
		min-width: 0;
	}
	/* The parked button must READ parked: kill the entry animation (its fill-mode
	   would pin opacity at 1 and beat the :disabled dim). */
	.pass-blocked .pass-btn {
		animation: none;
		box-shadow: none;
	}
	.pass-blocked-reason {
		font-size: 0.74rem;
		color: var(--brand-amber-soft, #ffd56a);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	@media (max-width: 600px) {
		.pass-btn {
			padding: 12px 14px;
			min-height: 44px;
		}
	}
	@media (orientation: landscape) and (max-height: 520px) and (pointer: coarse) {
		.pass-btn {
			animation: none;
		}
	}
</style>
