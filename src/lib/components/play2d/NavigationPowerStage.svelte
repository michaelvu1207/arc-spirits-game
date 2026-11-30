<script lang="ts">
	/**
	 * Every Navigation Power choice, shown IN the centre stage like the other stage takeovers
	 * (monster rewards, the Encounter vote, payments): the draft, an offer to resolve, a trade
	 * offer, gaining a Power, composing a trade, and "play a Power with this destination?".
	 *
	 * Michael, 2026-11-29: this was a floating box over the whole screen, so it sat on top of
	 * the starting-spirits show. The board now decides when it owns the centre
	 * (stagePriority.ts `stageMoment`) and it is drawn there, nowhere else.
	 */
	import type {
		GameCommand,
		NavigationDestination,
		SeatColor,
		SpectatorProjection
	} from '$lib/play/types';
	import {
		navigationPowerById,
		isNavigationPowerRune,
		type NavigationPowerId
	} from '$lib/play/navigationPowers';
	import { isNavigationPowerRelevant } from '$lib/play/navigationPowerRelevance';
	import {
		navigationPowerAccess,
		type NavigationPowerChoice
	} from '$lib/play/navigationPowerView';
	import TakeoverStage from './takeover/TakeoverStage.svelte';
	import CommitBar from './takeover/CommitBar.svelte';

	interface Props {
		/** Which Power screen to show (navigationPowerChoice). */
		kind: NavigationPowerChoice;
		room: SpectatorProjection;
		mySeat: SeatColor | null;
		/** The destination being locked, for the "play a Power?" screen. */
		destination: NavigationDestination | null;
		busy: boolean;
		error?: string | null;
		onCommit: (powerId: NavigationPowerId | null) => void;
		/** Back out of a screen the player opened (a destination, a trade, gaining a Power). */
		onCancel: () => void;
		onCommand: (command: GameCommand) => void;
	}
	let {
		kind,
		room,
		mySeat,
		destination,
		busy,
		error = null,
		onCommit,
		onCancel,
		onCommand
	}: Props = $props();

	const ACCENT = 'var(--brand-cyan, #5cdfff)';
	const player = $derived(mySeat ? room.players[mySeat] : null);
	const access = $derived(navigationPowerAccess(room, mySeat));
	const draft = $derived(player?.pendingPowerDrafts?.[0] ?? []);
	const offer = $derived(
		player?.navigationPowerOffers?.find((entry) => entry.mandatory) ??
			player?.navigationPowerOffers?.[0] ??
			null
	);
	const inventory = $derived(player?.powerInventory ?? []);
	// Picking a Power for a destination: only the held Powers that can do something there.
	const usableInventory = $derived(
		destination ? inventory.filter((id) => isNavigationPowerRelevant(id, destination)) : inventory
	);
	const hiddenCount = $derived(inventory.length - usableInventory.length);
	// The Power committed with an earlier destination, if it does nothing at the new one.
	const hiddenCommitted = $derived(
		destination &&
			player?.pendingNavigationPower &&
			!isNavigationPowerRelevant(player.pendingNavigationPower, destination)
			? navigationPowerById(player.pendingNavigationPower)
			: null
	);
	const replacing = $derived(!!player?.pendingPowerReplacement);
	const trade = $derived(player?.pendingNavigationTrade ?? null);
	let replacementPower = $state<NavigationPowerId | ''>('');
	$effect(() => {
		if (replacementPower && !inventory.includes(replacementPower)) replacementPower = '';
	});

	// ── Composing a trade ──
	let partner = $state<SeatColor | ''>('');
	let giveSpirits = $state<number[]>([]);
	let receiveSpirits = $state<number[]>([]);
	let giveRunes = $state<number[]>([]);
	let receiveRunes = $state<number[]>([]);
	const partnerPlayer = $derived(partner ? room.players[partner] : null);
	$effect(() => {
		// Start with the first player here; drop a partner who has left the location.
		if (kind === 'trade' && (!partner || !access.tradePartners.includes(partner))) {
			choosePartner(access.tradePartners[0] ?? '');
		}
	});
	function choosePartner(value: string) {
		partner = value as SeatColor | '';
		receiveSpirits = [];
		receiveRunes = [];
	}
	function toggle(values: number[], slot: number, checked: boolean): number[] {
		return checked ? [...values, slot] : values.filter((value) => value !== slot);
	}
	const tradeItems = $derived(
		giveSpirits.length + receiveSpirits.length + giveRunes.length + receiveRunes.length
	);
	function proposeTrade() {
		if (!partner) return;
		onCommand({
			type: 'tradeNavigationPower',
			targetSeat: partner,
			giveSpiritSlots: giveSpirits,
			receiveSpiritSlots: receiveSpirits,
			giveRuneSlots: giveRunes,
			receiveRuneSlots: receiveRunes
		});
		giveSpirits = [];
		receiveSpirits = [];
		giveRunes = [];
		receiveRunes = [];
		onCancel();
	}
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
				: kind === 'draft'
					? 'Choose a Power'
					: kind === 'trade'
						? 'Trade at your location'
						: kind === 'acquire'
							? access.replacementTrade
								? 'Replace a Power'
								: 'Gain 1 random Power'
							: 'Play a Power?'
	);
	/** The game opened these: they must be answered, there is nothing to back out to. */
	const mustAnswer = $derived(kind === 'draft' || kind === 'offer' || kind === 'incomingTrade');
</script>

<TakeoverStage
	accent={ACCENT}
	testid="navigation-power-panel"
	label={`Navigation Power: ${title}`}
	onEscape={mustAnswer || busy ? null : onCancel}
>
	<header class="power-head">
		<span class="eyebrow">Navigation Power</span>
		<h2>{title}</h2>
	</header>
	{#if error}<p class="power-error" role="alert">{error}</p>{/if}

	{#if kind === 'incomingTrade' && trade}
		<p class="lead">{room.players[trade.fromSeat]?.displayName ?? trade.fromSeat} offers a trade.</p>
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
				>Replace<select data-testid="power-to-replace" bind:value={replacementPower} disabled={busy}>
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
	{:else if kind === 'acquire'}
		<p class="lead">
			{access.replacementTrade
				? 'Pay 1 Origin Rune to replace a held Power. Reveal 3 and choose 1.'
				: 'Pay 1 Origin Rune to gain 1 random Power.'}
		</p>
		<div class="cards compact">
			{#each access.availableRunes as rune, index (rune.slotIndex)}
				<button
					type="button"
					class="power-card"
					style="--i: {index}"
					disabled={busy}
					data-testid={`power-pay-rune-${rune.slotIndex}`}
					onclick={() => {
						onCommand({ type: 'acquireNavigationPower', runeSlot: rune.slotIndex });
						onCancel();
					}}><strong>Pay {rune.name ?? 'Rune'}</strong></button
				>
			{/each}
		</div>
	{:else if kind === 'trade'}
		<label class="partner"
			>Trade with<select
				value={partner}
				disabled={busy}
				onchange={(event) => choosePartner(event.currentTarget.value)}
				data-testid="navigation-trade-partner"
				>{#each access.tradePartners as seat (seat)}<option value={seat}
						>{room.players[seat]?.displayName ?? seat}</option
					>{/each}</select
			></label
		>
		<div class="trade-grid">
			<fieldset>
				<legend>You give</legend>
				{#each player?.spirits ?? [] as spirit (spirit.slotIndex)}<label
						><input
							type="checkbox"
							checked={giveSpirits.includes(spirit.slotIndex)}
							onchange={(event) =>
								(giveSpirits = toggle(giveSpirits, spirit.slotIndex, event.currentTarget.checked))}
						/>{spirit.name}</label
					>{/each}
				{#each (player?.mats ?? []).filter((rune) => isNavigationPowerRune(rune)) as rune (rune.slotIndex)}<label
						><input
							type="checkbox"
							checked={giveRunes.includes(rune.slotIndex)}
							onchange={(event) =>
								(giveRunes = toggle(giveRunes, rune.slotIndex, event.currentTarget.checked))}
						/>{rune.name ?? 'Rune'}</label
					>{/each}
			</fieldset>
			<fieldset>
				<legend>You receive</legend>
				{#each partnerPlayer?.spirits ?? [] as spirit (spirit.slotIndex)}<label
						><input
							type="checkbox"
							checked={receiveSpirits.includes(spirit.slotIndex)}
							onchange={(event) =>
								(receiveSpirits = toggle(
									receiveSpirits,
									spirit.slotIndex,
									event.currentTarget.checked
								))}
						/>{spirit.name}</label
					>{/each}
				{#each (partnerPlayer?.mats ?? []).filter((rune) => isNavigationPowerRune(rune)) as rune (rune.slotIndex)}<label
						><input
							type="checkbox"
							checked={receiveRunes.includes(rune.slotIndex)}
							onchange={(event) =>
								(receiveRunes = toggle(receiveRunes, rune.slotIndex, event.currentTarget.checked))}
						/>{rune.name ?? 'Rune'}</label
					>{/each}
			</fieldset>
		</div>
	{:else if kind === 'destination' && destination}
		<p class="lead">
			{destination} · {usableInventory.length
				? 'Select one held Power, or keep them for later.'
				: `None of your Powers can be used at the ${destination}. Lock the destination without one; they stay in your inventory.`}
		</p>
		{#if hiddenCount && usableInventory.length}<p
				class="muted"
				data-testid="navigation-power-hidden-count"
			>
				{hiddenCount} Power{hiddenCount === 1 ? '' : 's'}
				cannot be used at the {destination}.
			</p>{/if}
		{#if hiddenCommitted}<p class="muted" data-testid="navigation-power-hidden-committed">
				{hiddenCommitted.name}, committed with your earlier destination, does nothing at the {destination}.
				Choose again.
			</p>{/if}
		<div class="cards" data-testid="navigation-power-inventory">
			<button
				type="button"
				class="power-card"
				class:quiet={usableInventory.length > 0}
				style="--i: 0"
				disabled={busy}
				data-testid="navigation-no-power"
				aria-label="No Power — lock destination"
				onclick={() => onCommit(null)}
				><strong>No Power</strong><span>Lock the destination. Your Powers stay in your inventory.</span
				></button
			>
			{#each usableInventory as id, index (`${id}:${index}`)}
				{@const power = navigationPowerById(id)}
				<button
					type="button"
					class="power-card"
					style="--i: {index + 1}"
					disabled={busy}
					data-testid={`play-power-${id}`}
					onclick={() => onCommit(id)}
					><strong>{power?.name ?? id}</strong><span>{power?.text ?? ''}</span></button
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
		{:else if kind === 'trade'}
			<CommitBar
				summary="Nothing moves until the other player accepts."
				confirmLabel="Offer trade"
				confirmDisabled={!partner || !tradeItems}
				confirmTestid="navigation-trade-propose"
				onConfirm={proposeTrade}
				{onCancel}
				{busy}
				accent={ACCENT}
			/>
		{:else if !mustAnswer}
			<div class="pick-bar">
				<button
					type="button"
					class="back"
					disabled={busy}
					aria-label="Cancel power selection"
					data-testid="navigation-power-cancel"
					onclick={onCancel}>Cancel</button
				>
			</div>
		{/if}
	{/snippet}
</TakeoverStage>

<style>
	.power-head {
		display: grid;
		justify-items: center;
		gap: 0.2rem;
		text-align: center;
	}
	.eyebrow {
		font-family: var(--font-display);
		font-size: 0.72rem;
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: var(--brand-cyan, #5cdfff);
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
	.lead,
	.muted {
		margin: 0;
		max-width: 46rem;
		text-align: center;
		font-size: 0.92rem;
		line-height: 1.45;
		color: var(--color-parchment, #d8cfee);
	}
	.muted {
		font-size: 0.8rem;
		color: var(--color-fog, #9a8fb8);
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
		animation: card-in 240ms cubic-bezier(0.22, 1, 0.36, 1) calc(var(--i, 0) * 45ms) both;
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
	.pick-bar {
		display: flex;
		justify-content: center;
	}
	.back {
		min-height: 44px;
		padding: 0.5rem 1.4rem;
		border: 1px solid rgb(255 255 255 / 0.18);
		border-radius: 6px;
		background: rgb(12 7 24 / 0.78);
		color: var(--color-parchment, #d8cfee);
		font-family: var(--font-display);
		font-size: 0.95rem;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		cursor: pointer;
		pointer-events: auto;
	}
	.back:hover:not(:disabled),
	.back:focus-visible {
		border-color: var(--brand-cyan, #5cdfff);
		outline: none;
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
	.trade-grid,
	.trade-summary {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.75rem;
		width: min(40rem, 100%);
	}
	.trade-grid fieldset,
	.trade-summary > div {
		min-width: 0;
		margin: 0;
		padding: 0.6rem 0.8rem;
		border: 1px solid var(--color-mist, #2e1d52);
		border-radius: 8px;
		background: rgb(12 7 24 / 0.82);
		color: var(--color-bone, #f5f0ff);
	}
	.trade-grid legend,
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
	.trade-grid label {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
		font-size: 0.85rem;
		pointer-events: auto;
	}
	.trade-grid input {
		accent-color: var(--brand-cyan, #5cdfff);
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
		.trade-grid,
		.trade-summary {
			grid-template-columns: 1fr;
		}
	}
</style>
