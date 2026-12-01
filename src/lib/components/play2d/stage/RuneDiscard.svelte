<script lang="ts">
	/**
	 * Cleanup: more runes are held than carry over, so some must go (W2c).
	 *
	 * The marks are staged: a crossed rune is only discarded when the commit bar confirms, and
	 * tapping it again keeps it. The grid scrolls; the commit bar stays pinned under it. Which
	 * held slots count comes from the engine when it says (§5.4 overflow extension).
	 */
	import type { PlayerProjection } from '$lib/play/types';
	import { RUNE_CARRY_LIMIT } from '$lib/play/types';
	import type { SeatAffordances } from '$lib/play/viewV2';
	import type { getAssetState } from '$lib/stores/assetStore.svelte';
	import { runeIconUrl } from '../helpers';
	import CommitBar from './frame/CommitBar.svelte';
	import type { MeterSlot } from './frame/types';

	interface Props {
		myPlayer: PlayerProjection | null;
		assets: ReturnType<typeof getAssetState>;
		seatAffordances?: SeatAffordances | null;
		busy?: boolean;
		/** The whole staged batch is sent at once. */
		onDiscardRunes: (slotIndexes: number[]) => void;
	}
	let { myPlayer, assets, seatAffordances = null, busy = false, onDiscardRunes }: Props = $props();

	const heldRunes = $derived((myPlayer?.mats ?? []).filter((r) => r.hasRune));
	const overflowCount = $derived(Math.max(0, heldRunes.length - RUNE_CARRY_LIMIT));
	const overflowWork = $derived(
		seatAffordances?.pendingWork?.find((w) => w.kind === 'overflow') ?? null
	);
	const overflowRunes = $derived.by(() => {
		const engineSlots = overflowWork?.heldRuneSlotIndexes;
		if (!engineSlots) return heldRunes;
		const bySlot = new Map(heldRunes.map((r) => [r.slotIndex, r]));
		return engineSlots
			.map((s) => bySlot.get(s))
			.filter((r): r is (typeof heldRunes)[number] => !!r);
	});

	let staged = $state<number[]>([]);
	function toggle(slotIndex: number) {
		if (busy) return;
		if (staged.includes(slotIndex)) {
			staged = staged.filter((s) => s !== slotIndex);
		} else if (staged.length < overflowCount) {
			staged = [...staged, slotIndex];
		}
	}
	const meter = $derived<MeterSlot[]>(
		Array.from({ length: overflowCount }, (_, i) => {
			const rune =
				staged[i] !== undefined ? heldRunes.find((r) => r.slotIndex === staged[i]) : null;
			return {
				need: 'Rune',
				needIcon: null,
				filled: rune ? { label: rune.name ?? 'Rune', icon: runeIconUrl(assets, rune) } : null
			};
		})
	);
	function confirm() {
		if (busy || staged.length !== overflowCount) return;
		onDiscardRunes([...staged]);
		staged = [];
	}
	// Drop stale stages if the rack changes out from under the selection.
	$effect(() => {
		const held = new Set(heldRunes.map((r) => r.slotIndex));
		if (staged.some((s) => !held.has(s))) staged = staged.filter((s) => held.has(s));
		if (staged.length > overflowCount) staged = staged.slice(0, overflowCount);
	});
</script>

<section class="scene-panel overflow" data-testid="rune-discard">
	<p class="scene-prompt overflow-note">
		Only {RUNE_CARRY_LIMIT} runes carry over — mark {overflowCount} to discard.
	</p>
	<!-- The grid scrolls; the commit bar stays pinned below it. -->
	<div class="rune-scroll">
		<div class="rune-grid">
			{#each overflowRunes as rune (rune.slotIndex)}
				{@const url = runeIconUrl(assets, rune)}
				{@const isStaged = staged.includes(rune.slotIndex)}
				<button
					type="button"
					class="rune-pick"
					class:staged={isStaged}
					disabled={busy}
					aria-pressed={isStaged}
					title={isStaged ? `Keep ${rune.name ?? 'rune'}` : `Discard ${rune.name ?? 'rune'}`}
					data-testid={`discard-rune-${rune.slotIndex}`}
					onclick={() => toggle(rune.slotIndex)}
				>
					{#if url}<img src={url} alt={rune.name ?? 'Rune'} />{/if}
					<span class="x" aria-hidden="true">✕</span>
				</button>
			{/each}
		</div>
	</div>
	<CommitBar
		slots={meter}
		confirmLabel={`Discard ${staged.length}/${overflowCount} rune${overflowCount === 1 ? '' : 's'}`}
		confirmDisabled={staged.length !== overflowCount}
		confirmTestid="rune-discard-confirm"
		onConfirm={confirm}
		{busy}
		accent="var(--brand-coral, #ff704d)"
	/>
</section>

<style>
	.scene-panel.overflow {
		width: min(860px, 100%);
		height: 100%;
		gap: clamp(0.65rem, 1.7vh, 1rem);
	}
	.overflow-note {
		color: var(--brand-coral, #ff704d);
	}
	.rune-grid {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: clamp(0.65rem, 2vw, 1rem);
	}
	.rune-pick {
		position: relative;
		display: grid;
		place-items: center;
		width: clamp(4rem, 11vw, 5.2rem);
		height: clamp(4rem, 11vw, 5.2rem);
		padding: 0.35rem;
		border: 0;
		background: transparent;
		cursor: pointer;
		transition:
			transform 140ms ease,
			filter 140ms ease,
			opacity 140ms ease;
	}
	.rune-pick:not(:disabled):hover {
		transform: translateY(-3px);
		filter: drop-shadow(0 0 14px color-mix(in srgb, var(--brand-coral, #ff704d) 58%, transparent));
	}
	.rune-pick:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.rune-pick img {
		width: 100%;
		height: 100%;
		object-fit: contain;
		filter: drop-shadow(0 10px 18px rgba(0, 0, 0, 0.5));
	}
	.rune-pick .x {
		position: absolute;
		top: -8px;
		right: -8px;
		width: 20px;
		height: 20px;
		border-radius: 50%;
		display: grid;
		place-items: center;
		font-size: 0.8rem;
		color: #fff;
		background: var(--brand-coral, #ff704d);
		opacity: 0;
		transition: opacity 140ms ease;
	}
	.rune-pick:not(:disabled):hover .x {
		opacity: 1;
	}
	/* Staged for discard: the cross holds without hover and the art recedes. This rune WILL be
	   lost when the commit bar confirms. Tap again to keep it. */
	.rune-pick.staged .x {
		opacity: 1;
		box-shadow: 0 0 0 2px rgba(8, 5, 16, 0.8);
	}
	.rune-pick.staged img {
		opacity: 0.45;
		filter: grayscale(0.6) drop-shadow(0 10px 18px rgba(0, 0, 0, 0.5));
	}
	.rune-pick.staged {
		filter: drop-shadow(0 0 12px color-mix(in srgb, var(--brand-coral, #ff704d) 45%, transparent));
	}
	.rune-scroll {
		flex: 1 1 auto;
		min-height: 0;
		width: 100%;
		display: flex;
		align-items: center;
		justify-content: center;
		overflow-y: auto;
		overscroll-behavior: contain;
		-webkit-overflow-scrolling: touch;
		touch-action: pan-y;
	}
	.rune-scroll .rune-grid {
		max-height: 100%;
		margin-block: auto;
	}
	.scene-panel.overflow :global(.commit-bar),
	.scene-panel.overflow .overflow-note {
		flex: none;
	}
	/* A phone on its side: smaller tokens and a tighter panel, so the grid AND the commit bar fit. */
	@media (orientation: landscape) and (max-height: 520px) and (pointer: coarse) {
		.scene-panel.overflow {
			gap: 0.4rem;
		}
		.rune-grid {
			gap: 0.4rem;
		}
		.rune-pick {
			width: 2.7rem;
			height: 2.7rem;
			padding: 0.2rem;
		}
		.overflow-note {
			font-size: 0.8rem;
		}
	}
</style>
