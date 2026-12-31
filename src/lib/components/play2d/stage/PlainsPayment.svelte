<script lang="ts" module>
	export type PlainsTarget =
		| { kind: 'draw'; difficulty: 1 | 2 | 3; permanent: boolean }
		| { kind: 'fight'; index: number; cardId: string };
</script>

<script lang="ts">
	import {
		eligibleCostSlots,
		locationCostRequiresSelection,
		type LocationInteraction
	} from '$lib/play/locationInteractions';
	import type { MonsterState, PlayerProjection } from '$lib/play/types';
	import type { getAssetState } from '$lib/stores/assetStore.svelte';
	import { MONSTER_NUMERAL, runeIconUrl } from '../helpers';
	import InitiativeBolt from '../pieces/InitiativeBolt.svelte';
	import { statusBolt } from '$lib/play/initiativeDieFace';
	import MonsterCard from '../pieces/MonsterCard.svelte';
	import StageFrame from './frame/StageFrame.svelte';

	interface Props {
		target: PlainsTarget;
		trade: LocationInteraction;
		player: PlayerProjection;
		assets: ReturnType<typeof getAssetState>;
		permanent: MonsterState | null;
		debuff?: string | null;
		paid: boolean;
		available: boolean;
		busy: boolean;
		onPay: (indexes: number[]) => void;
		onBack: () => void;
	}
	let {
		target,
		trade,
		player,
		assets,
		permanent,
		debuff,
		paid,
		available,
		busy,
		onPay,
		onBack
	}: Props = $props();
	const card = $derived(
		target.kind === 'fight'
			? player.monsterHand?.[target.index]
			: target.permanent
				? permanent
				: null
	);
	const action = $derived(target.kind === 'fight' ? 'fight' : 'draw');
	const name = $derived(
		card?.name ??
			(target.kind === 'draw' ? 'Deck ' + MONSTER_NUMERAL[target.difficulty] : 'Monster')
	);
	const price = $derived(paid ? 0 : trade.cost.length);
	// Both costs are any-basic. Keep each copy individually selectable, including
	// duplicate runes, and bind the pick to its identity *and* original mat index.
	const runes = $derived(
		eligibleCostSlots(trade.cost[0], player.mats).map((index) => {
			const slot = player.mats[index];
			return {
				index,
				key: index + ':' + (slot.id ?? slot.originId ?? slot.name),
				name: slot.name ?? 'Rune',
				image: runeIconUrl(assets, slot)
			};
		})
	);
	let chosen = $state<string[] | null>(null);
	const picks = $derived(
		chosen === null
			? locationCostRequiresSelection(trade.cost, player.mats)
				? []
				: runes.slice(0, price)
			: runes.filter((rune) => chosen?.includes(rune.key)).slice(0, price)
	);
	const ready = $derived(available && picks.length === price && !busy);
	function toggle(key: string) {
		const current = picks.map((rune) => rune.key);
		if (current.includes(key)) chosen = current.filter((id) => id !== key);
		else if (current.length < price) chosen = [...current, key];
	}
</script>

<StageFrame testid="plains-payment" label={name} onEscape={busy ? null : onBack}>
	<div class="payment" class:paid>
		<div class="target">
			<div class="preview">
				{#if card}
					<MonsterCard {card} />
				{:else if target.kind === 'draw'}
					<MonsterCard difficulty={target.difficulty} faceUp={false} />
				{/if}
			</div>
			{#if debuff}<span class="debuff"><InitiativeBolt kind={statusBolt(debuff.split(':')[0])} /> {debuff}</span>{/if}
		</div>
		<div class="cost">
			<h3>{name}</h3>
			{#if !available}
				<p role="status">No longer available</p>
			{:else if paid}
				<p class="paid-note">Already paid</p>
			{:else}
				<p>2 runes cover one draw and one fight.</p>
				<div class="runes" role="group" aria-label="Select two basic runes">
					{#each runes as rune (rune.key)}
						{@const selected = picks.includes(rune)}
						<button
							type="button"
							class="rune"
							data-testid="plains-rune-{rune.index}"
							aria-pressed={selected}
							aria-label={rune.name + ', slot ' + (rune.index + 1)}
							disabled={busy || (!selected && picks.length >= price)}
							onclick={() => toggle(rune.key)}
						>
							{#if rune.image}<img src={rune.image} alt="" />{/if}
							<span>{rune.name.replace(/ Rune$/, '')}</span>
							{#if selected}<b aria-hidden="true">✓</b>{/if}
						</button>
					{/each}
				</div>
				<span class="count" aria-live="polite">{picks.length} / {price} selected</span>
			{/if}
			{#if target.kind === 'fight' && card && card.damage >= player.barrier}
				<span class="debuff">A hit could corrupt you.</span>
			{/if}
		</div>
	</div>
	{#snippet bar()}
		<div class="buttons">
			<button
				type="button"
				class="game-btn ghost"
				data-testid="plains-back"
				disabled={busy}
				onclick={onBack}>Back</button
			>
			<button
				type="button"
				class="game-btn"
				data-testid="plains-confirm"
				disabled={!ready}
				onclick={() => ready && onPay(picks.map((rune) => rune.index))}
				>{paid ? (action === 'fight' ? 'Fight' : 'Draw') : `Pay ${price} & ${action}`}</button
			>
		</div>
	{/snippet}
</StageFrame>

<style>
	.payment {
		width: 100%;
		flex: 1;
		min-height: 0;
		display: flex;
		justify-content: center;
		align-items: center;
		container-type: size;
		gap: clamp(12px, 3vw, 42px);
		text-align: center;
	}
	.target,
	.cost {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: clamp(4px, 2cqh, 14px);
		max-height: 100%;
	}
	.target {
		width: clamp(78px, 26cqw, 14rem);
	}
	.preview {
		width: min(100%, 46cqh);
	}
	.target:has(.debuff) .preview {
		width: min(100%, max(36px, 50cqh - 28px));
	}
	.cost {
		max-width: min(62cqw, 26rem);
		overflow-y: auto;
		scrollbar-width: thin;
		padding-inline: 5px;
	}
	h3,
	p {
		margin: 0;
	}
	h3 {
		font: 400 clamp(15px, 9cqh, 28px)/1.1 var(--font-display);
		letter-spacing: 0.05em;
	}
	p,
	.count,
	.debuff {
		font-size: clamp(12px, 5.5cqh, 16px);
		line-height: 1.2;
		text-wrap: balance;
	}
	.count {
		color: #e3deec;
	}
	.paid-note {
		color: #7af1cb;
	}
	.debuff {
		color: #ffbc91;
	}
	.runes,
	.buttons {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: center;
		gap: clamp(4px, 1vw, 12px);
	}
	.runes {
		padding: 4px;
	}
	.rune {
		position: relative;
		display: grid;
		justify-items: center;
		min-width: 44px;
		min-height: 44px;
		color: inherit;
		font: 500 clamp(10px, 4cqh, 14px)/1.15 var(--font-body);
		padding: clamp(4px, 1.5cqh, 9px);
		border-radius: 10px;
		border: 1px solid #ffffff40;
		background: #100d20ab;
		cursor: pointer;
	}
	.rune img {
		width: clamp(27px, min(11cqw, 24cqh), 64px);
		aspect-ratio: 1;
		object-fit: contain;
	}
	.rune[aria-pressed='true'] {
		border-color: #78f5cc;
		background: #143733de;
	}
	.rune b {
		position: absolute;
		top: -4px;
		right: -4px;
		display: grid;
		place-items: center;
		width: 1.3em;
		height: 1.3em;
		border-radius: 50%;
		color: #071e1b;
		background: #7ffdda;
	}
	.rune:disabled {
		opacity: 0.5;
		cursor: default;
	}
	.rune:focus-visible,
	.rune:enabled:hover {
		outline: 2px solid white;
		outline-offset: 1px;
	}
	.buttons button {
		min-height: 44px;
	}
</style>
