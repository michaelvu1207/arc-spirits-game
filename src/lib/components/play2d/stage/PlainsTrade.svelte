<script lang="ts">
	import type { PlayerProjection, SpectatorProjection } from '$lib/play/types';
	import type { SeatAffordances } from '$lib/play/viewV2';
	import { ACTION_ART } from '$lib/play/regionRules';
	import { MONSTER_HAND_LIMIT } from '$lib/play/rules';
	import {
		canAfford,
		monsterFightsLeft,
		plainsFightCredit,
		type LocationInteraction
	} from '$lib/play/locationInteractions';
	import { iconPoolUrl, RESOURCE_ICON_IDS } from '../helpers';
	import type { getAssetState } from '$lib/stores/assetStore.svelte';

	interface Props {
		room: SpectatorProjection;
		player: PlayerProjection;
		assets: ReturnType<typeof getAssetState>;
		trade: LocationInteraction;
		seatAffordances: SeatAffordances | null;
		busy: boolean;
		onDraw: () => void;
		onFight: (index: number) => void;
	}

	let { room, player, assets, trade, seatAffordances, busy, onDraw, onFight }: Props = $props();
	const credit = $derived(plainsFightCredit(player, room.round));
	const legal = $derived(
		seatAffordances?.locationInteractions?.find((row) => row.rowIndex === trade.rowIndex)?.plains
	);
	const rune = $derived(iconPoolUrl(assets.iconPool, RESOURCE_ICON_IDS.rune));
	const canPay = $derived(canAfford(trade, player.mats));
	const hand = $derived(player.monsterHand ?? []);
	const index = $derived(hand.findIndex((card) => card.hp > 0));
	const canDraw = $derived(
		(room.monsterDecks ?? []).some((deck) => (deck.count ?? deck.total) > 0) ||
			(!!room.permanentMonster && !room.permanentMonsterHeldBy && hand.length < MONSTER_HAND_LIMIT)
	);
	const actions = $derived([
		{
			id: 'draw',
			name: 'Draw Monster',
			art: ACTION_ART.draw,
			paid: credit.draws,
			run: onDraw,
			blocked: !canDraw
				? 'No cards available'
				: !credit.draws && !canPay
					? 'Need 2 runes'
					: legal?.draw === false
						? 'Unavailable'
						: null,
			hint: 'Choose a deck'
		},
		{
			id: 'fight',
			name: 'Fight Monster',
			art: ACTION_ART.fight,
			paid: credit.fights,
			run: () => onFight(index),
			blocked:
				monsterFightsLeft(player, true, room.round) <= 0
					? 'No battle action'
					: index < 0
						? 'Draw a monster first'
						: !credit.fights && !canPay
							? 'Need 2 runes'
							: legal?.fight === false
								? 'Unavailable'
								: null,
			hint: hand[index]?.name
		}
	]);
</script>

<div
	class="trade"
	role="group"
	aria-label="Great Plains monster actions"
	data-testid="plains-trade"
>
	<div class="price">
		{#if rune}
			<span aria-hidden="true"><img src={rune} alt="" /><img src={rune} alt="" /></span>
		{/if}
		2 runes for both
	</div>
	<div class="actions">
		{#each actions as action (action.id)}
			<button
				type="button"
				data-testid="plains-{action.id}"
				disabled={busy || !!action.blocked}
				onclick={action.run}
			>
				<img src={action.art} alt="" />
				<strong>{action.name}</strong>
				<span class:paid={action.paid > 0}>
					{#if action.paid > 0}
						{action.paid > 1 ? `${action.paid} paid` : 'Paid'}{action.blocked ? ' · ' : ''}
					{/if}
					{action.blocked ?? (action.paid ? '' : action.hint)}
				</span>
			</button>
		{/each}
	</div>
</div>

<style>
	.trade {
		flex: 2 1 0;
		min-width: 0;
		max-width: 30rem;
		border: 1px solid #fff3;
		border-radius: var(--int-card-radius, 18px);
		overflow: hidden;
		background: linear-gradient(140deg, #0d1d27db, #0c0b20cf);
		box-shadow:
			0 10px 30px #0005,
			inset 0 1px #fff1;
		display: grid;
		grid-template-rows: auto 1fr;
		container-type: inline-size;
	}
	.price,
	.price span,
	button {
		display: flex;
		align-items: center;
		justify-content: center;
	}
	.price {
		padding: clamp(4px, 1.5vh, 14px) 0;
		gap: 0.6em;
		border-bottom: 1px solid #ffffff21;
		font: 600 clamp(12px, 4cqw, 16px)/1.2 var(--font-body);
		color: #ffe5a8;
	}
	.price img {
		width: 1.55em;
	}
	.actions {
		display: grid;
		grid-template-columns: 1fr 1fr;
	}
	button {
		min-width: 0;
		gap: clamp(4px, 1.3vh, 14px);
		flex-direction: column;
		background: transparent;
		color: #fff;
		border: none;
		padding: clamp(5px, 1.5vh, 14px) 3px;
		cursor: pointer;
	}
	button + button {
		border-left: 1px solid #ffffff21;
	}
	button:enabled:hover,
	button:focus-visible {
		background: #81ffdc18;
	}
	button:focus-visible {
		outline: 2px solid #7fffee;
		outline-offset: -3px;
	}
	button:disabled {
		cursor: not-allowed;
	}
	button:disabled img,
	button:disabled strong {
		opacity: 0.52;
	}
	button img {
		width: min(27cqw, 13vh, 6.5rem);
		aspect-ratio: 1;
		object-fit: contain;
	}
	button strong {
		font: 400 clamp(13px, 5cqw, 23px)/1.05 var(--font-display);
		letter-spacing: 0.035em;
	}
	button span {
		color: #d8d3e5;
		font: 500 clamp(11px, 3.7cqw, 15px)/1.15 var(--font-body);
		text-wrap: balance;
	}
	button span.paid {
		color: #7af1cb;
		font-weight: 700;
	}
</style>
