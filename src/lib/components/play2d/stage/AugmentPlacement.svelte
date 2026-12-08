<script lang="ts">
	/**
	 * Spirit Augment placement, in the stage: pick an augment (when there is more than one
	 * class to choose from), then tap the spirit on your board that takes it.
	 *
	 * Which spirits can hold the augment, which classes it may be, and why a spirit cannot take
	 * it all come from the engine (W2e, §5.4 augment extension); nothing is worked out again
	 * here. "Done" never destroys augments silently: the button says forfeit, and forfeiting
	 * while a spirit could still take one needs a second tap (F6).
	 */
	import type { PlayerProjection } from '$lib/play/types';
	import type { SeatAffordances } from '$lib/play/viewV2';
	import { SPIRIT_AUGMENT_CLASSES, isSpiritAugmentClass } from '$lib/play/augments';
	import type { getAssetState } from '$lib/stores/assetStore.svelte';
	import { augmentIconForClass } from '../helpers';
	import StageHexBoard from './StageHexBoard.svelte';

	interface Props {
		myPlayer: PlayerProjection | null;
		assets: ReturnType<typeof getAssetState>;
		spiritImages: Map<string, string>;
		seatAffordances?: SeatAffordances | null;
		busy?: boolean;
		onPlaceAugment: (
			augmentIndex: number,
			augmentRuneId: string,
			spiritSlotIndex: number,
			className: string
		) => void;
		/** Finish placing: any augment still unplaced is forfeited. */
		onDiscardAugments: () => void;
		/** Petra (guardian): the augments are her reserve. They are kept, not forfeited. */
		reserve?: boolean;
		/** Petra: put the screen away for this round and keep the reserve. */
		onKeepReserve?: () => void;
	}
	let {
		myPlayer,
		assets,
		spiritImages,
		seatAffordances = null,
		busy = false,
		onPlaceAugment,
		onDiscardAugments,
		reserve = false,
		onKeepReserve
	}: Props = $props();

	const pendingAugments = $derived(myPlayer?.unplacedAugments ?? []);
	const currentAugment = $derived(pendingAugments[0] ?? null);
	// One entry per unplaced augment, order-matched to `unplacedAugments` (runeId re-checked
	// defensively).
	const augmentWork = $derived(
		seatAffordances?.pendingWork?.find((w) => w.kind === 'augment') ?? null
	);
	const engineAugment = $derived.by(() => {
		const list = augmentWork?.augments;
		if (!list?.length || !currentAugment) return null;
		return list.find((a) => a.runeId === currentAugment.runeId) ?? list[0];
	});
	const designatedClass = $derived.by(() => {
		const id = currentAugment?.classId;
		if (!id) return null;
		const name = assets.classTraits.get(id)?.name;
		return name && isSpiritAugmentClass(name) ? name : null;
	});
	const classNames = $derived(
		engineAugment?.classChoices ??
			(designatedClass ? [designatedClass] : [...SPIRIT_AUGMENT_CLASSES])
	);
	const choices = $derived(
		classNames.map((className) => ({ className, icon: augmentIconForClass(assets, className) }))
	);
	let pickedClass = $state<string | null>(null);
	const armedClass = $derived(classNames.length === 1 ? classNames[0] : pickedClass);

	const eligibleSlots = $derived(engineAugment?.eligibleSpiritSlots ?? []);
	const slotReasons = $derived(engineAugment?.slotReasons ?? {});
	const noTarget = $derived(pendingAugments.length > 0 && eligibleSlots.length === 0);
	function dropOn(slotIndex: number) {
		if (busy || !currentAugment || !armedClass || !eligibleSlots.includes(slotIndex)) return;
		onPlaceAugment(0, currentAugment.runeId, slotIndex, armedClass);
		pickedClass = null;
	}
	// Button honesty (F6): forfeiting live augments takes a confirm beat; the
	// no-target state admits what it does in one step (there is nothing to place).
	let forfeitArmed = $state(false);
	$effect(() => {
		if (pendingAugments.length === 0) forfeitArmed = false;
	});
	function forfeit() {
		if (busy) return;
		if (!noTarget && !forfeitArmed) {
			forfeitArmed = true;
			return;
		}
		forfeitArmed = false;
		onDiscardAugments();
	}
</script>

<div class="scene-flow board-decision augment-decision" data-testid="augment-placement">
	<p class="scene-prompt">
		{#if reserve}
			{pendingAugments.length} augment{pendingAugments.length === 1 ? '' : 's'} in your reserve. Place one, or keep
			{pendingAugments.length === 1 ? 'it' : 'them'}: each is worth 1 VP at the end of the game.
		{:else}
			{pendingAugments.length} augment{pendingAugments.length === 1 ? '' : 's'} to place{currentAugment?.boundLabel
				? ` for ${currentAugment.boundLabel}`
				: ''}.
		{/if}
	</p>
	<div class="aug-list" data-testid="augment-icons">
		{#each choices as a (a.className)}
			<button
				type="button"
				class="aug-icon"
				class:armed={armedClass === a.className}
				disabled={busy || classNames.length === 1}
				title={a.className}
				aria-pressed={armedClass === a.className}
				data-testid={`augment-icon-${a.className}`}
				onclick={() => (pickedClass = pickedClass === a.className ? null : a.className)}
			>
				{#if a.icon}<img src={a.icon} alt={a.className} />{:else}<span class="aug-fb"
						>{a.className}</span
					>{/if}
			</button>
		{/each}
	</div>
	<p class="scene-hint">
		{#if armedClass}
			Click a spirit to place the <strong>{armedClass}</strong> augment{currentAugment?.boundLabel
				? ` on ${currentAugment.boundLabel}`
				: ''}.
		{:else}
			Click an augment, then a spirit on your board.
		{/if}
	</p>
	<StageHexBoard
		player={myPlayer}
		{assets}
		{spiritImages}
		augmentDropMode={!busy && armedClass !== null}
		augmentEligibleSlots={eligibleSlots}
		{slotReasons}
		onDropAugment={dropOn}
	/>
	<div class="scene-actions">
		{#if reserve}
			<button
				type="button"
				class="game-btn primary-btn"
				disabled={busy}
				data-testid="augment-keep-reserve"
				onclick={() => onKeepReserve?.()}>Keep in reserve</button
			>
		{:else}
		{#if noTarget}
			<span class="scene-note" data-testid="augment-no-target">
				No spirit can hold {pendingAugments.length === 1 ? 'this augment' : 'these augments'}.
			</span>
		{:else if forfeitArmed}
			<span class="scene-note" data-testid="augment-forfeit-warning">
				{pendingAugments.length === 1 ? 'This augment' : `These ${pendingAugments.length} augments`}
				will be destroyed, not saved.
			</span>
			<button
				type="button"
				class="game-btn ghost ghost-btn"
				disabled={busy}
				data-testid="augment-keep-placing"
				onclick={() => (forfeitArmed = false)}>Keep placing</button
			>
		{/if}
		<button
			type="button"
			class="game-btn primary-btn"
			class:amber={noTarget || forfeitArmed}
			disabled={busy}
			data-testid="augment-done"
			onclick={forfeit}
			>{noTarget
				? `Discard ${pendingAugments.length} & continue`
				: forfeitArmed
					? `Really forfeit ${pendingAugments.length}?`
					: `Forfeit ${pendingAugments.length} unplaced`}</button
		>
		{/if}
	</div>
</div>

<style>
	.primary-btn {
		align-self: center;
	}
	.scene-hint {
		margin: 0;
		font-size: clamp(0.78rem, 1.2vw, 0.9rem);
		text-align: center;
		color: var(--color-parchment, #d8cfee);
	}
	.scene-hint strong {
		color: var(--brand-amber-soft, #ffd56a);
	}
	.scene-note {
		font-size: clamp(0.74rem, 1vw, 0.86rem);
		color: var(--brand-amber-soft, #ffd56a);
		text-align: center;
	}
	.scene-actions {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.7rem;
		flex-wrap: wrap;
	}
	.aug-list {
		display: flex;
		justify-content: center;
		flex-wrap: wrap;
		gap: clamp(0.55rem, 1.5vw, 0.85rem);
	}
	.aug-icon {
		position: relative;
		width: clamp(3.8rem, 8vw, 5rem);
		height: clamp(3.8rem, 8vw, 5rem);
		display: grid;
		place-items: center;
		padding: 0;
		border: 0;
		background: none;
		cursor: pointer;
		opacity: 0.86;
		transition:
			transform 140ms ease,
			filter 140ms ease,
			opacity 140ms ease;
	}
	.aug-icon:not(:disabled):hover {
		transform: translateY(-2px) scale(1.05);
		opacity: 1;
	}
	.aug-icon.armed {
		opacity: 1;
		transform: translateY(-3px) scale(1.06);
		filter: drop-shadow(
			0 0 14px color-mix(in srgb, var(--brand-amber-soft, #ffd56a) 68%, transparent)
		);
	}
	.aug-list:has(.aug-icon.armed) .aug-icon:not(.armed) {
		opacity: 0.32;
	}
	.aug-icon.armed::after {
		content: '✓';
		position: absolute;
		top: -0.3rem;
		left: 50%;
		width: 1.25rem;
		height: 1.25rem;
		border-radius: 50%;
		display: grid;
		place-items: center;
		transform: translateX(-50%);
		background: var(--brand-amber-soft, #ffd56a);
		color: var(--color-void, #080510);
		font-family: var(--font-display);
		font-size: 0.82rem;
		box-shadow:
			0 0 0 2px rgba(8, 5, 16, 0.78),
			0 0 14px color-mix(in srgb, var(--brand-amber-soft, #ffd56a) 64%, transparent);
	}
	.aug-icon:disabled {
		cursor: not-allowed;
	}
	.aug-icon img {
		width: 100%;
		height: 100%;
		object-fit: contain;
		filter: drop-shadow(0 10px 18px rgba(0, 0, 0, 0.48));
	}
	.aug-fb {
		font-family: var(--font-display);
		font-size: 0.58rem;
		line-height: 1;
		text-align: center;
		color: var(--brand-amber-soft, #ffd56a);
	}
	/* A phone on its side: the icon row and the hint shrink so the hex board keeps the room. */
	@media (orientation: landscape) and (max-height: 520px) and (pointer: coarse) {
		.aug-list {
			gap: 0.35rem;
		}
		.aug-icon {
			width: 2.3rem;
			height: 2.3rem;
		}
		.scene-hint {
			font-size: 0.68rem;
		}
	}
</style>
