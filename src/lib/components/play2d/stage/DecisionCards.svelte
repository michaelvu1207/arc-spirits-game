<script lang="ts">
	/**
	 * The player's pending decisions. A full dice pool gets an inline choice of its own.
	 *
	 * Two places show them: the location and encounter steps (MainStage, as a column of their
	 * own) and the Awakening step (AwakeningStage, above the awaken offers). The parent gives
	 * the column; this gives the cards, so both places work out a card's picker and its class
	 * header the same way.
	 */
	import type { PendingDecision, PlayerProjection } from '$lib/play/types';
	import type { SeatAffordances } from '$lib/play/viewV2';
	import { decisionPickerSpec } from '$lib/play/decisionPicker';
	import { pendingDiceReplacement } from '$lib/play/diceReplacement';
	import type { getAssetState } from '$lib/stores/assetStore.svelte';
	import { attackDieImageUrl, classIconByName, iconPoolUrl, RESOURCE_ICON_IDS, storageUrl } from '../helpers';
	import DecisionCard from './DecisionCard.svelte';
	import DiceReplacement from './DiceReplacement.svelte';

	interface Props {
		myPlayer: PlayerProjection | null;
		assets: ReturnType<typeof getAssetState>;
		seatAffordances?: SeatAffordances | null;
		busy?: boolean;
		/** Prefix of the cards' test ids ("decision", or "ability-choice" in Awakening). */
		testidPrefix: string;
		onResolve: (decisionId: string, optionId: string, selectedInstanceIds?: string[]) => void;
	}
	let {
		myPlayer,
		assets,
		seatAffordances = null,
		busy = false,
		testidPrefix,
		onResolve
	}: Props = $props();

	const decisions = $derived(myPlayer?.pendingDecisions ?? []);
	// One offer at a time: replacing a die can change the next offer's eligible pool.
	const replacement = $derived(pendingDiceReplacement(myPlayer));
	// Engine picker requirements (§5.4), keyed by decisionId, ship on the 'decision' pendingWork
	// descriptor. That descriptor exists only in Awakening (pendingWork mirrors
	// seatHasResolutionWork), but decisions also fire in the Location phase (Arcane Alchemist's
	// onCultivate): there the engine's OWN decisionPickerSpec helper is called directly, the
	// same single source the reducer validates against, so eligibility cannot drift.
	const pickerSpecs = $derived(
		seatAffordances?.pendingWork?.find((w) => w.kind === 'decision')?.pickerSpecs ?? []
	);
	function pickerSpecFor(decision: PendingDecision) {
		const wired = pickerSpecs.find((s) => s.decisionId === decision.id);
		if (wired) return wired;
		return myPlayer ? decisionPickerSpec(decision, myPlayer) : null;
	}
	// A decision's class (for the card's art header) is recovered from its `kind`
	// ("arcMageTrade" → "Hero Nyra") by prefix-matching the class-trait catalog. Purely
	// cosmetic, never a rules derivation.
	function decisionClassName(kind: string): string | null {
		const norm = kind.toLowerCase();
		let best: string | null = null;
		for (const cls of assets.classTraits.values()) {
			const name = cls.name;
			if (!name) continue;
			const flat = name.toLowerCase().replace(/[^a-z]/g, '');
			if (flat && norm.startsWith(flat) && (!best || name.length > best.length)) best = name;
		}
		return best;
	}
</script>

{#if replacement && myPlayer}
	{#key replacement.id}
		<DiceReplacement
			decision={replacement}
			player={myPlayer}
			{assets}
			{busy}
			{testidPrefix}
			{onResolve}
		/>
	{/key}
{:else}
	{#each decisions as choice (choice.id)}
		{@const cls = decisionClassName(choice.kind)}
		<DecisionCard
			decision={choice}
			pickerSpec={pickerSpecFor(choice)}
			attackDice={myPlayer?.attackDice ?? []}
			dieImage={(tier) => attackDieImageUrl(assets, tier)}
			classIcon={cls ? classIconByName(assets, cls) : choice.kind === 'runeOfChoice' ? iconPoolUrl(assets.iconPool, RESOURCE_ICON_IDS.rune) : null}
			optionIcon={(optionId) => (choice.kind === 'runeOfChoice' ? storageUrl(assets.matAssets.get(optionId)?.icon_path ?? null) : null)}
			sourceLabel={choice.sourceLabel ?? cls}
			{busy}
			{testidPrefix}
			{onResolve}
		/>
	{/each}
{/if}
