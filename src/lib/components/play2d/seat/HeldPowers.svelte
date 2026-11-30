<script lang="ts">
	/**
	 * The held Navigation Powers, in the left column: what is held, what is committed, and
	 * the buttons that start a trade or gain a Power. The choices themselves are shown in the
	 * centre stage (NavigationPowerStage), never as a box over the screen.
	 */
	import type { SeatColor, SpectatorProjection } from '$lib/play/types';
	import { navigationPowerById } from '$lib/play/navigationPowers';
	import { navigationPowerAccess, type NavigationPowerFlow } from '$lib/play/navigationPowerView';

	interface Props {
		room: SpectatorProjection;
		mySeat: SeatColor | null;
		busy: boolean;
		/** Open a Power screen in the centre stage. */
		onOpen: (flow: NavigationPowerFlow) => void;
	}
	let { room, mySeat, busy, onOpen }: Props = $props();
	const player = $derived(mySeat ? room.players[mySeat] : null);
	const access = $derived(navigationPowerAccess(room, mySeat));
	const inventory = $derived(player?.powerInventory ?? []);
	// Held Powers as rows, one per Power with a count. A Power committed with a destination
	// stays in the inventory until the reveal: that copy shows in the committed row instead.
	const heldRows = $derived.by(() => {
		const counts = new Map<string, number>();
		for (const id of inventory) counts.set(id, (counts.get(id) ?? 0) + 1);
		const pending = player?.pendingNavigationPower;
		if (pending && counts.has(pending)) counts.set(pending, counts.get(pending)! - 1);
		return [...counts].flatMap(([id, count]) => {
			const power = navigationPowerById(id);
			return count > 0 ? [{ id, count, name: power?.name ?? id, text: power?.text ?? '' }] : [];
		});
	});
	const committed = $derived(
		navigationPowerById(player?.navigationPower ?? player?.pendingNavigationPower)
	);
	const trade = $derived(player?.pendingNavigationTrade ?? null);
	const incomingTrade = $derived(!!trade && trade.toSeat === mySeat);
	// The held-Power rows show the name only; a click opens the full text (Michael, 2026-11-28:
	// "Only show the title first, and unless the user clicks on it, it will expand to show the
	// full description").
	let openPowers = $state<string[]>([]);
	function togglePower(id: string) {
		openPowers = openPowers.includes(id) ? openPowers.filter((x) => x !== id) : [...openPowers, id];
	}
</script>

{#if room.status === 'active' && player && (committed || inventory.length || access.tradeEnabled || trade || access.canAcquire)}
	<aside class="power-status" data-testid="navigation-power-status" aria-label="Navigation Powers">
		{#if committed || heldRows.length}
			<ul class="power-rows" data-testid="held-navigation-powers" data-scrolls>
				{#if committed}{@const open = openPowers.includes('committed')}<li
						class="power-row committed"
						class:open
						data-testid="committed-navigation-power"
					>
						<button
							type="button"
							class="power-row-head"
							aria-expanded={open}
							onclick={() => togglePower('committed')}
							><strong>{committed.name}</strong><small
								>{player.pendingNavigationPower ? 'Committed' : 'Played this round'}</small
							><span class="power-row-chev" aria-hidden="true">›</span></button
						>
						{#if open}<span class="power-row-text">{committed.text}</span>{/if}
					</li>{/if}
				{#each heldRows as row (row.id)}
					{@const open = openPowers.includes(row.id)}
					<li class="power-row" class:open data-testid={`held-navigation-power-${row.id}`}>
						<button
							type="button"
							class="power-row-head"
							aria-expanded={open}
							onclick={() => togglePower(row.id)}
							><strong>{row.name}</strong>{#if row.count > 1}<small class="power-row-count"
									>×{row.count}</small
								>{/if}<span class="power-row-chev" aria-hidden="true">›</span></button
						>
						{#if open}<span class="power-row-text">{row.text}</span>{/if}
					</li>
				{/each}
			</ul>
		{/if}
		{#if access.canAcquire}<button
				type="button"
				disabled={busy}
				data-testid="gain-navigation-power"
				onclick={() => onOpen('acquire')}
				>{access.replacementTrade ? 'Replace a Power' : 'Gain 1 random Power'}</button
			>{/if}
		{#if access.tradeEnabled && !trade}
			<button
				type="button"
				disabled={busy || access.tradePartners.length === 0}
				data-testid="navigation-power-trade"
				onclick={() => onOpen('trade')}>Trade</button
			>
		{/if}
		{#if trade && !incomingTrade}<span data-testid="navigation-power-trade-waiting"
				>Trade offered to {room.players[trade.toSeat]?.displayName ?? trade.toSeat}</span
			>{/if}
	</aside>
{/if}

<style>
	button {
		font: inherit;
		color: inherit;
		cursor: pointer;
		border: 1px solid rgb(92 223 255 / 0.4);
		border-radius: 10px;
		background: rgb(92 223 255 / 0.12);
		padding: 11px 14px;
		text-align: left;
		min-height: 44px;
	}
	button:disabled {
		opacity: 0.45;
		cursor: wait;
	}
	button:hover:not(:disabled),
	button:focus-visible {
		outline: 2px solid #5cdfff;
		outline-offset: 2px;
	}
	/* Held Powers: quiet rows in the left column, as wide as the trait list and rune row
	   under them (inline-size containment: the rows never widen the column, they take
	   its width; the min-width keeps them readable before any trait shows). */
	.power-status {
		position: static;
		display: flex;
		flex: 0 0 auto;
		flex-wrap: wrap;
		align-items: center;
		align-self: stretch;
		gap: 6px;
		contain: inline-size;
		min-width: 15rem;
		max-width: 100%;
		box-sizing: border-box;
		padding: 0 0.75rem;
		color: #ece9fa;
		font-size: 0.76rem;
		pointer-events: auto;
	}
	.power-status small {
		font-size: 0.68rem;
		color: #a9a4bd;
	}
	.power-status button {
		padding: 5px 12px;
		min-height: 44px;
	}
	.power-status > span {
		display: grid;
		gap: 3px;
	}
	.power-rows {
		list-style: none;
		margin: 0;
		padding: 0;
		flex: 1 1 100%;
		display: flex;
		flex-direction: column;
		gap: 6px;
		/* Many Powers scroll here, so the trait list below keeps its room. */
		max-height: min(34dvh, 18rem);
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
	}
	.power-row {
		display: grid;
		gap: 2px;
		padding: 2px 9px;
		border-radius: 6px;
		border-left: 4px solid rgb(92 223 255 / 0.55);
		background: rgb(92 223 255 / 0.08);
	}
	.power-row.committed {
		border-left-color: #f5c96a;
		background: rgb(245 201 106 / 0.12);
	}
	/* A plain row that is a button: none of the panel's button chrome. The row keeps a 32px
	   target; the whole row is the click area. */
	.power-status .power-row-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		width: 100%;
		min-height: 32px;
		margin: 0;
		padding: 0;
		border: 0;
		border-radius: 3px;
		background: none;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.power-status .power-row-head:hover:not(:disabled) {
		outline: none;
	}
	.power-status .power-row-head:focus-visible {
		outline: 2px solid rgb(92 223 255 / 0.8);
		outline-offset: 3px;
	}
	.power-row-head strong {
		flex: 1 1 auto;
		min-width: 0;
	}
	.power-row-chev {
		flex: none;
		color: #a9a4bd;
		transition: transform 0.15s ease;
	}
	.power-row.open .power-row-chev {
		transform: rotate(90deg);
	}
	.power-row-head strong {
		font-family: var(--font-display);
		font-size: 0.86rem;
		font-weight: normal;
		letter-spacing: 0.03em;
		text-transform: uppercase;
		color: #fff;
	}
	.power-row.committed small {
		color: #f5c96a;
		text-transform: uppercase;
		letter-spacing: 0.08em;
	}
	.power-row-count {
		font-variant-numeric: tabular-nums;
	}
	.power-row-text {
		padding-bottom: 6px;
		font-size: 0.74rem;
		line-height: 1.35;
		color: #d2cede;
	}
	/* Under a finger the row is a full-size target. */
	@media (pointer: coarse) {
		.power-status .power-row-head {
			min-height: 44px;
		}
	}
	@media (max-width: 480px) {
		.power-status {
			font-size: 0.7rem;
			gap: 8px;
		}
	}
</style>
