<script lang="ts">
	import { onMount } from 'svelte';
	import { decisionPickerSpec, diceReplacementError } from '$lib/play/decisionPicker';
	import type { AttackDie, PendingDecision, PlayerProjection } from '$lib/play/types';
	import type { getAssetState } from '$lib/stores/assetStore.svelte';
	import { attackDieImageUrl } from '../helpers';
	import DieGem, { TIER_COLOR, TIER_LABEL } from '../pieces/DieGem.svelte';

	interface Props {
		decision: PendingDecision;
		player: PlayerProjection;
		assets: ReturnType<typeof getAssetState>;
		busy: boolean;
		testidPrefix: string;
		onResolve: (decisionId: string, optionId: string, selectedInstanceIds?: string[]) => void;
	}
	let { decision, player, assets, busy, testidPrefix, onResolve }: Props = $props();

	const testid = $derived(`${testidPrefix}-${decision.id}`);
	const promptId = $props.id();
	let root: HTMLElement;
	onMount(() => {
		// The action that opened the choice (or the previous offer) has left the stage.
		if (document.activeElement === document.body && !root.closest('[inert]')) {
			root.focus({ preventScroll: true });
		}
	});

	const incoming = $derived(decision.incomingDice);
	// Use the reducer's picker against the current pool, including outside Awakening.
	const spec = $derived(decisionPickerSpec(decision, player));
	const eligible = $derived(new Set(spec?.eligibleInstanceIds));
	const limit = $derived(spec?.count ?? 0);
	// Temporary combat bonuses aren't one of the ten slots being offered.
	const pool = $derived(
		player.attackDice.filter((d) => !player.navigationPowerTemporaryDice?.includes(d.instanceId))
	);
	let picks = $state<AttackDie[]>([]);

	// An upgrade can change the value of a die without changing its id. Never commit
	// a different die, or silently submit part of a selection after a room refresh.
	function current(die: AttackDie) {
		return (
			eligible.has(die.instanceId) &&
			pool.some((d) => d.instanceId === die.instanceId && d.tier === die.tier)
		);
	}
	$effect(() => {
		if (picks.length && (limit <= 1 || picks.length > limit || !picks.every(current))) picks = [];
	});

	function replace(dice: AttackDie[]) {
		if (busy || !dice.every(current)) return;
		const ids = dice.map((d) => d.instanceId);
		if (diceReplacementError(decision, player, 'replace', ids)) return;
		onResolve(decision.id, 'replace', ids);
		picks = [];
	}
	function choose(die: AttackDie) {
		if (busy || !current(die)) return;
		if (limit === 1) return replace([die]);
		if (picks.some((d) => d.instanceId === die.instanceId)) {
			picks = picks.filter((d) => d.instanceId !== die.instanceId);
		} else if (picks.length < limit) {
			picks = [...picks, { ...die }];
		}
	}
</script>

<section
	bind:this={root}
	class="scene-panel replacement"
	tabindex="-1"
	aria-label="Replace attack dice"
	aria-describedby={promptId}
	data-testid={testid}
	data-scrolls
>
	{#if incoming && limit > 0}
		{@const tier = TIER_LABEL[incoming.tier]}
		{@const image = attackDieImageUrl(assets, incoming.tier)}
		<div id={promptId} class="offer" style:--tier={TIER_COLOR[incoming.tier]}>
			{#if image}<img src={image} alt="" />{/if}
			<div>
				<p class="scene-prompt">
					{incoming.count} new {tier}
					{incoming.count === 1 ? 'die' : 'dice'}
				</p>
				<p class="hint">
					{limit === 1 ? 'Tap a die to replace it.' : `Choose up to ${limit} dice to replace.`}
				</p>
			</div>
		</div>
		<div class="pool" role="group" aria-label="Your attack dice">
			{#each pool as die, i (die.instanceId)}
				{@const selected = picks.some((d) => d.instanceId === die.instanceId)}
				{@const locked = !eligible.has(die.instanceId)}
				{@const name = `${TIER_LABEL[die.tier]} die ${i + 1}`}
				<DieGem
					tier={die.tier}
					image={attackDieImageUrl(assets, die.tier)}
					ariaLabel={locked ? `${name}, already ${tier}` : `Replace ${name} with ${tier}`}
					toggle={limit > 1}
					{selected}
					{locked}
					reason={`Already ${tier}`}
					disabled={busy || (!selected && picks.length >= limit)}
					testid={`replace-die-${die.instanceId}`}
					onClick={() => choose(die)}
				/>
			{/each}
		</div>
	{:else}
		<p id={promptId} class="scene-prompt">No dice to replace.</p>
	{/if}
	<div class="actions">
		<button
			type="button"
			class="game-btn ghost"
			disabled={busy}
			data-testid={`${testid}-keep`}
			onclick={() => onResolve(decision.id, 'keep')}>Keep my dice</button
		>
		{#if limit > 1}
			<button
				type="button"
				class="game-btn amber"
				disabled={busy || !picks.length}
				data-testid={`${testid}-replace`}
				onclick={() => replace(picks)}
			>
				<span aria-live="polite">Replace {picks.length || ''}</span>
			</button>
		{/if}
	</div>
</section>

<style>
	.replacement {
		width: min(100%, 32rem);
		container-type: inline-size;
		justify-content: safe center;
		gap: clamp(0.65rem, 3vh, 1.6rem);
		padding: 0.25rem;
		overflow-y: auto;
		touch-action: pan-y;
		outline: none;
		color: var(--color-bone, #efeaf7);
		text-shadow:
			0 1px 3px #090514,
			0 1px 8px #090514;
	}
	.replacement > * {
		flex: none;
	}
	.actions {
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: 1fr;
		gap: 0.8rem;
	}
	.offer {
		display: flex;
		align-items: center;
		gap: 0.8rem;
		text-align: left;
	}
	.offer img {
		width: clamp(2.5rem, 8vh, 4rem);
		aspect-ratio: 1;
		object-fit: contain;
		filter: drop-shadow(0 0 12px color-mix(in srgb, var(--tier) 55%, transparent));
	}
	.hint {
		margin: 0.15rem 0 0;
		font-size: clamp(0.85rem, 1.25vw, 1rem);
		line-height: 1.25;
	}
	.pool {
		display: grid;
		grid-template-columns: repeat(5, minmax(44px, 1fr));
		width: 100%;
		row-gap: clamp(0.25rem, 1.6vh, 1rem);
		--gem: clamp(2.25rem, 6.5vh, 3.25rem);
	}
	.pool :global(.die) {
		min-height: 44px;
		padding-inline: 0;
	}
	.pool :global(.tier-label) {
		/* Even two adjoining “Enchanted” labels must fit with large text on. */
		font-size: min(3.7cqw, clamp(0.65rem, 1.5vh, 0.8rem));
		line-height: 1.15;
		letter-spacing: 0.04em;
		color: #fff;
		text-shadow:
			0 1px 3px #090514,
			0 1px 8px #090514;
	}
	.pool :global(.reason-chip) {
		box-sizing: border-box;
		max-width: 100%;
		padding-inline: 0.15rem;
		font-size: min(3.2cqw, 0.64rem);
	}
	.pool :global(.die.locked),
	.pool :global(.die:disabled:not(.locked)) {
		opacity: 0.65;
	}
	@media (max-height: 520px) {
		.replacement {
			width: min(100%, 26rem);
			gap: min(1.8vh, 0.45rem);
			padding-block: 0.1rem;
		}
		.offer img {
			width: min(12vh, 2.5rem);
		}
		.offer p {
			line-height: 1.15;
		}
		.pool :global(.gem) {
			--gem: clamp(24px, 8vh, 2.2rem);
		}
		.pool :global(.die) {
			padding-block: 0;
			gap: 2px;
		}
	}
</style>
