<script lang="ts">
	/**
	 * The player's own hex board, shown in the centre stage for a decision made on it: which
	 * spirits to send back to the bag (CorruptionDiscard), which spirit takes an augment
	 * (AugmentPlacement). It takes the room that is left between the prompt and the buttons.
	 *
	 * What every such board shows is worked out here once: the back side of a spirit that is
	 * still face down, and the augments already on each spirit. What the board is FOR (discard
	 * marks, drop targets) is passed straight through to HexGrid.
	 */
	import type { ComponentProps } from 'svelte';
	import HexGrid from '$lib/components/HexGrid.svelte';
	import type { PlayerProjection } from '$lib/play/types';
	import type { getAssetState } from '$lib/stores/assetStore.svelte';
	import { augmentIconForClass, spiritBackImageUrl } from '../helpers';

	type GridProps = ComponentProps<typeof HexGrid>;
	interface Props extends Pick<
		GridProps,
		| 'discardMode'
		| 'stagedSlots'
		| 'discardEligibleSlots'
		| 'onDiscard'
		| 'augmentDropMode'
		| 'augmentEligibleSlots'
		| 'slotReasons'
		| 'onDropAugment'
	> {
		player: PlayerProjection | null;
		assets: ReturnType<typeof getAssetState>;
		spiritImages: Map<string, string>;
		testid?: string;
	}
	let { player, assets, spiritImages, testid, ...grid }: Props = $props();

	const augmentsBySlot = $derived.by(() => {
		const map = new Map<number, { runeId: string; name: string; icon: string | null }[]>();
		for (const att of player?.spiritAugmentAttachments ?? []) {
			const className = typeof att.className === 'string' ? att.className : null;
			if (!className) continue;
			const arr = map.get(att.spiritSlotIndex) ?? [];
			arr.push({
				runeId: att.runeId,
				name: `${className} Augment`,
				icon: augmentIconForClass(assets, className)
			});
			map.set(att.spiritSlotIndex, arr);
		}
		return map;
	});
	const backImageBySlot = $derived.by(() => {
		const map = new Map<number, string>();
		for (const s of player?.spirits ?? []) {
			if (s.isFaceDown) map.set(s.slotIndex, spiritBackImageUrl(s.id));
		}
		return map;
	});
</script>

<div class="scene-hex-wrap" data-testid={testid}>
	<HexGrid
		spirits={player?.spirits ?? []}
		spiritAssets={spiritImages}
		{backImageBySlot}
		{augmentsBySlot}
		{...grid}
	/>
</div>

<style>
	.scene-hex-wrap {
		flex: 1 1 auto;
		min-height: 0;
		width: 100%;
		display: grid;
		place-items: center;
	}
	.scene-hex-wrap :global(.hex-grid) {
		width: 100%;
		height: 100%;
		max-height: 100%;
	}
	@media (orientation: landscape) and (max-height: 520px) and (pointer: coarse) {
		.scene-hex-wrap {
			min-height: 7.5rem;
		}
	}
</style>
