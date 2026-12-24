<script lang="ts">
	/** Resolve an unfinished choice in a pre-retirement save. There is no
	 * acquire, draft initiation, trade creation or Power play in the live UI. */
	import type { GameCommand, SeatColor, SpectatorProjection } from '$lib/play/types';
	import { navigationPowerById, type NavigationPowerId } from '$lib/play/navigationPowers';
	import type { NavigationPowerChoice } from '$lib/play/navigationPowerView';
	import StageFrame from './frame/StageFrame.svelte';
	import CommitBar from './frame/CommitBar.svelte';

	interface Props {
		/** Which Power screen to show (navigationPowerChoice). */
		kind: NavigationPowerChoice;
		room: SpectatorProjection;
		mySeat: SeatColor | null;
		busy: boolean;
		error?: string | null;
		onCommand: (command: GameCommand) => void;
	}
	let { kind, room, mySeat, busy, error = null, onCommand }: Props = $props();

	const ACCENT = 'var(--brand-cyan, #5cdfff)';
	const player = $derived(mySeat ? room.players[mySeat] : null);
	const draft = $derived(player?.pendingPowerDrafts?.[0] ?? []);
	const offer = $derived(
		player?.navigationPowerOffers?.find((entry) => entry.mandatory) ??
			player?.navigationPowerOffers?.[0] ??
			null
	);
	const inventory = $derived(player?.powerInventory ?? []);
	const replacing = $derived(!!player?.pendingPowerReplacement);
	const trade = $derived(player?.pendingNavigationTrade ?? null);
	let replacementPower = $state<NavigationPowerId | ''>('');
	$effect(() => {
		if (replacementPower && !inventory.includes(replacementPower)) replacementPower = '';
	});

	function tradeAssetNames(seat: SeatColor, spiritSlots: number[], runeSlots: number[]) {
		const owner = room.players[seat];
		return (
			[
				...spiritSlots.map(
					(slot) => owner?.spirits.find((spirit) => spirit.slotIndex === slot)?.name ?? 'Spirit'
				),
				...runeSlots.map(
					(slot) => owner?.mats.find((rune) => rune.slotIndex === slot)?.name ?? 'Rune'
				)
			].join(', ') || 'Nothing'
		);
	}

	const title = $derived(
		kind === 'offer'
			? (navigationPowerById(offer?.powerId)?.name ?? 'Resolve Power')
			: kind === 'incomingTrade'
				? 'Trade offer'
				: 'Choose a Power'
	);
</script>

<StageFrame accent={ACCENT} testid="navigation-power-panel" label={`Navigation Power: ${title}`}>
	<header class="power-head">
		<span class="game-eyebrow eyebrow">Navigation Power</span>
		<h2>{title}</h2>
	</header>
	{#if error}<p class="power-error" role="alert">{error}</p>{/if}

	{#if kind === 'incomingTrade' && trade}
		<p class="lead">
			{room.players[trade.fromSeat]?.displayName ?? trade.fromSeat} offers a trade.
		</p>
		<div class="trade-summary">
			<div>
				<strong>You receive</strong>
				<p>{tradeAssetNames(trade.fromSeat, trade.giveSpiritSlots, trade.giveRuneSlots)}</p>
			</div>
			<div>
				<strong>You give</strong>
				<p>{tradeAssetNames(trade.toSeat, trade.receiveSpiritSlots, trade.receiveRuneSlots)}</p>
			</div>
		</div>
	{:else if kind === 'draft'}
		<p class="lead">
			{replacing
				? 'Choose a held Power to replace, then choose its replacement.'
				: 'Choose one to keep. The other Powers return to the pool.'}
		</p>
		{#if replacing}
			<label class="partner"
				>Replace<select
					data-testid="power-to-replace"
					bind:value={replacementPower}
					disabled={busy}
				>
					<option value="">Choose a held Power</option>
					{#each [...new Set(inventory)] as held (held)}<option value={held}
							>{navigationPowerById(held)?.name}</option
						>{/each}
				</select></label
			>
		{/if}
		<div class="cards" data-testid="navigation-power-draft">
			{#each draft as id, index (`${id}:${index}`)}
				{@const power = navigationPowerById(id)}
				<button
					type="button"
					class="power-card"
					style="--i: {index}"
					disabled={busy || (replacing && (!replacementPower || replacementPower === id))}
					data-testid={`draft-power-${id}`}
					onclick={() =>
						onCommand({
							type: 'chooseNavigationPower',
							powerId: id,
							...(replacing && replacementPower ? { replacePowerId: replacementPower } : {})
						})}><strong>{power?.name ?? id}</strong><span>{power?.text ?? ''}</span></button
				>
			{/each}
		</div>
	{:else if kind === 'offer' && offer}
		<p class="lead">{offer.prompt ?? navigationPowerById(offer.powerId)?.text}</p>
		<div class="cards compact" data-testid="navigation-power-offer">
			{#each offer.options as option, index (option.id)}
				<button
					type="button"
					class="power-card"
					class:quiet={option.id === 'decline'}
					style="--i: {index}"
					disabled={busy}
					data-testid={`power-option-${option.id}`}
					onclick={() =>
						onCommand({ type: 'resolveNavigationPower', offerId: offer.id, optionId: option.id })}
					><strong>{option.label}</strong></button
				>
			{/each}
		</div>
	{/if}

	{#snippet bar()}
		{#if kind === 'incomingTrade' && trade}
			<CommitBar
				summary="Nothing moves unless you accept."
				confirmLabel="Accept trade"
				confirmTestid="navigation-trade-accept"
				onConfirm={() =>
					onCommand({ type: 'respondNavigationPowerTrade', tradeId: trade.id, accept: true })}
				onCancel={() =>
					onCommand({ type: 'respondNavigationPowerTrade', tradeId: trade.id, accept: false })}
				cancelLabel="Decline"
				cancelTestid="navigation-trade-decline"
				{busy}
				accent={ACCENT}
			/>
		{/if}
	{/snippet}
</StageFrame>

<style>
	.power-head {
		display: grid;
		justify-items: center;
		gap: 0.2rem;
		text-align: center;
	}
	h2 {
		margin: 0;
		font-family: var(--font-display);
		font-weight: normal;
		font-size: var(--stage-title-size, clamp(1.8rem, 3.2vw, 2.8rem));
		letter-spacing: 0.06em;
		line-height: 1.1;
		text-transform: uppercase;
		color: #fff;
	}
	.lead {
		margin: 0;
		max-width: 46rem;
		text-align: center;
		font-size: 0.92rem;
		line-height: 1.45;
		color: var(--color-parchment, #d8cfee);
	}
	.power-error {
		margin: 0;
		padding: 0.55rem 0.8rem;
		border-left: 3px solid var(--color-blood, #e05858);
		border-radius: 4px;
		background: rgb(110 18 35 / 0.45);
		color: #ffe8ed;
		font-size: 0.85rem;
	}
	/* The choices are lines on the stage — a name and what it does — divided by a hairline.
	   No boxes (docs/play-stage-rules.md §5). One tap takes one. */
	.cards {
		display: flex;
		flex-direction: column;
		width: min(46rem, 100%);
	}
	.cards.compact {
		width: min(30rem, 100%);
	}
	.power-card {
		display: grid;
		grid-template-columns: minmax(9rem, 14rem) minmax(0, 1fr);
		align-items: center;
		gap: 0.3rem 1.2rem;
		min-height: 44px;
		padding: 0.7rem 0.6rem;
		border: 0;
		border-bottom: 1px solid rgb(255 255 255 / 0.1);
		background: none;
		color: var(--color-bone, #f5f0ff);
		font: inherit;
		text-align: left;
		cursor: pointer;
		pointer-events: auto;
		transition: transform 140ms cubic-bezier(0.22, 1, 0.36, 1);
		animation: card-in var(--m-move) var(--ease-out) calc(var(--i, 0) * 40ms) both;
	}
	.power-card:last-child {
		border-bottom: 0;
	}
	.cards.compact .power-card {
		grid-template-columns: minmax(0, 1fr);
		text-align: center;
	}
	.power-card strong {
		font-family: var(--font-display);
		font-weight: normal;
		font-size: 1.2rem;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--brand-cyan, #5cdfff);
	}
	.power-card span {
		font-size: 0.9rem;
		line-height: 1.4;
		color: var(--color-parchment, #d8cfee);
	}
	.power-card.quiet strong {
		color: var(--color-fog, #9a8fb8);
	}
	.power-card:hover:not(:disabled),
	.power-card:focus-visible {
		transform: translateX(6px);
		outline: none;
	}
	.power-card:hover:not(:disabled) strong,
	.power-card:focus-visible strong {
		color: #fff;
	}
	.power-card:active:not(:disabled) {
		transform: scale(0.99);
	}
	.power-card:disabled {
		opacity: 0.45;
		cursor: default;
	}
	.partner {
		display: grid;
		gap: 0.4rem;
		font-size: 0.9rem;
		color: var(--color-parchment, #d8cfee);
	}
	select {
		min-height: 44px;
		padding: 0.5rem 0.6rem;
		border: 1px solid var(--color-aether, #3a2670);
		border-radius: 4px;
		background: var(--color-crypt, #1a0f2e);
		color: #fff;
		font: inherit;
		pointer-events: auto;
	}
	.trade-summary {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.75rem;
		width: min(40rem, 100%);
	}
	.trade-summary > div {
		min-width: 0;
		margin: 0;
		padding: 0.6rem 0.8rem;
		border: 1px solid var(--color-mist, #2e1d52);
		border-radius: 8px;
		background: rgb(12 7 24 / 0.82);
		color: var(--color-bone, #f5f0ff);
	}
	.trade-summary strong {
		font-family: var(--font-display);
		font-weight: normal;
		letter-spacing: 0.06em;
		text-transform: uppercase;
	}
	.trade-summary p {
		margin: 0.3rem 0 0;
		font-size: 0.88rem;
		color: var(--color-parchment, #d8cfee);
	}
	@keyframes card-in {
		from {
			opacity: 0;
			transform: translateY(14px);
		}
		to {
			opacity: 1;
			transform: translateY(0);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.power-card {
			animation: none;
			transition: none;
		}
	}
	@media (max-width: 600px) {
		.power-card {
			grid-template-columns: minmax(0, 1fr);
		}
		.trade-summary {
			grid-template-columns: 1fr;
		}
	}
</style>
