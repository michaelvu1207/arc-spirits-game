<script lang="ts">
	/**
	 * The forced corruption discard, in the stage (W2c).
	 *
	 * The player marks spirits on their own hex board; nothing goes back to the bag until the
	 * commit bar confirms, and a marked hex can be tapped again to keep it. MainStage shows
	 * this in whatever phase the discard is owed (a fight can set it in location or encounter).
	 * Which spirits may be marked, and the sentence that says why, come from the engine.
	 */
	import type { PlayerProjection } from '$lib/play/types';
	import type { SeatAffordances } from '$lib/play/viewV2';
	import type { getAssetState } from '$lib/stores/assetStore.svelte';
	import { spiritBackImageUrl } from '../helpers';
	import StageHexBoard from './StageHexBoard.svelte';
	import CommitBar from './frame/CommitBar.svelte';
	import type { MeterSlot } from './frame/types';

	interface Props {
		myPlayer: PlayerProjection | null;
		assets: ReturnType<typeof getAssetState>;
		spiritImages: Map<string, string>;
		seatAffordances?: SeatAffordances | null;
		busy?: boolean;
		/** The whole staged batch is sent at once. */
		onDiscardSpirits: (slotIndexes: number[]) => void;
	}
	let {
		myPlayer,
		assets,
		spiritImages,
		seatAffordances = null,
		busy = false,
		onDiscardSpirits
	}: Props = $props();

	const count = $derived(myPlayer?.pendingCorruptionDiscard?.count ?? 0);
	const reason = $derived(myPlayer?.pendingCorruptionDiscard?.reason ?? null);
	/** §5.4 corruptionDiscard extension: engine-owned eligible slots + reason copy. */
	const work = $derived(
		seatAffordances?.pendingWork?.find((w) => w.kind === 'corruptionDiscard') ?? null
	);
	const eligibleSlots = $derived(work?.eligibleSpiritSlots);

	let staged = $state<number[]>([]);
	function toggle(slotIndex: number) {
		if (busy) return;
		if (staged.includes(slotIndex)) {
			staged = staged.filter((s) => s !== slotIndex);
		} else if (staged.length < count) {
			staged = [...staged, slotIndex];
		}
	}
	function meterIcon(slotIndex: number): string | null {
		const spirit = myPlayer?.spirits.find((s) => s.slotIndex === slotIndex);
		if (!spirit) return null;
		if (spirit.isFaceDown) return spiritBackImageUrl(spirit.id);
		return spiritImages.get(spirit.id) ?? spiritBackImageUrl(spirit.id);
	}
	const meter = $derived<MeterSlot[]>(
		Array.from({ length: count }, (_, i) => {
			const slot = staged[i];
			const spirit =
				slot !== undefined ? myPlayer?.spirits.find((s) => s.slotIndex === slot) : null;
			return {
				need: 'Spirit',
				needIcon: null,
				filled: spirit
					? { label: spirit.name, icon: slot !== undefined ? meterIcon(slot) : null }
					: null
			};
		})
	);
	function confirm() {
		if (busy || staged.length !== count) return;
		onDiscardSpirits([...staged]);
		staged = [];
	}
	// Drop a mark whose spirit is gone, and any marks over the number owed.
	$effect(() => {
		const owned = new Set((myPlayer?.spirits ?? []).map((s) => s.slotIndex));
		if (staged.some((s) => !owned.has(s))) staged = staged.filter((s) => owned.has(s));
		if (staged.length > count) staged = staged.slice(0, count);
	});
</script>

<div class="scene-flow board-decision corruption-decision" data-testid="corruption-discard">
	<p class="scene-prompt danger">
		{reason ?? work?.reason ?? 'You were corrupted'} — mark
		{count}
		spirit{count === 1 ? '' : 's'} to send back to the bag.
	</p>
	<StageHexBoard
		player={myPlayer}
		{assets}
		{spiritImages}
		testid="corruption-discard-hexes"
		discardMode={!busy}
		stagedSlots={staged}
		discardEligibleSlots={eligibleSlots}
		onDiscard={toggle}
	/>
	<CommitBar
		slots={meter}
		confirmLabel={`Discard ${staged.length}/${count} spirit${count === 1 ? '' : 's'}`}
		confirmDisabled={staged.length !== count}
		confirmTestid="corruption-confirm"
		onConfirm={confirm}
		{busy}
		accent="var(--color-blood, #e05858)"
	/>
</div>

<style>
	.danger {
		color: var(--brand-coral, #ff704d);
	}
	.corruption-decision :global(.commit-bar) {
		flex: none;
	}
</style>
