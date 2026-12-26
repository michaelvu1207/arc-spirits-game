<script lang="ts">
	import type { SeatColor, SpectatorProjection } from '$lib/play/types';
	import { pixiaNavigateCard, pixiaPartners } from '$lib/play/guardians';
	import type { getAssetState } from '$lib/stores/assetStore.svelte';
	import { encounterTargetCards } from './encounterSurface';

	interface Props {
		room: SpectatorProjection;
		seat: SeatColor;
		assets: ReturnType<typeof getAssetState>;
		partner: SeatColor | null;
		disabled: boolean;
		onChoose: (id: string, target: SeatColor) => void;
		onChange: () => void;
	}

	let { room, seat, assets, partner, disabled, onChoose, onChange }: Props = $props();
	const choice = $derived(pixiaNavigateCard(room.players[seat]));
	// A locked choice survives reconnection without the original decision card.
	// Never infer a destination from the partner's board or readiness.
	const portraits = $derived(
		encounterTargetCards(
			room,
			assets,
			partner ? [partner] : pixiaPartners(room, seat).filter((s) =>
				choice?.options.some((o) => o.id === `with:${s}`)
			)
		)
	);
</script>

{#snippet portrait(player: (typeof portraits)[number])}
	<span class="art" style:--seat={player.accent}>
		{#if player.art}
			<img src={player.art} alt="" />
		{:else}
			<span aria-hidden="true">{player.name.slice(0, 1)}</span>
		{/if}
	</span>
	<span class="name">{player.name}</span>
	<span class="guardian">{room.players[player.seat]?.selectedGuardian ?? player.seat}</span>
{/snippet}

<div class="scene-flow follow" data-scrolls data-testid="player-navigation">
	{#if partner && portraits[0]}
		<div class="portrait locked" data-testid="following-player" aria-live="polite">
			{@render portrait(portraits[0])}
		</div>
		<button type="button" class="game-btn ghost change" disabled={disabled} onclick={onChange}>
			Change player
		</button>
	{:else if choice}
		<p class="scene-prompt">You’ll go where they go. Your pick stays secret until the reveal.</p>
		<div class="players" role="group" aria-label="Choose a player to follow">
			{#each portraits as player (player.seat)}
				{@const id = choice.id}
				<button
					type="button"
					class="portrait"
					aria-label={`Follow ${player.name} · ${room.players[player.seat]?.selectedGuardian ?? player.seat} · ${player.seat}`}
					disabled={disabled}
					onclick={() => onChoose(id, player.seat)}
				>
					{@render portrait(player)}
				</button>
			{/each}
		</div>
	{:else}
		<p role="status">Waiting for player choices…</p>
	{/if}
</div>

<style>
	.follow {
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		touch-action: pan-y;
		justify-content: flex-start;
	}
	.follow > * { flex-shrink: 0; }
	.players {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		width: 100%;
		gap: clamp(0.5rem, 1.5vw, 1.4rem);
	}
	.portrait {
		display: grid;
		justify-items: center;
		align-content: start;
		width: clamp(6.6rem, 11vw, 10rem);
		min-width: 0;
		padding: 0.35rem;
		background: none;
		border: none;
		border-radius: 1rem;
		font: inherit;
		color: white;
	}
	button.portrait:enabled { cursor: pointer; }
	.portrait:focus-visible { outline: 3px solid white; outline-offset: 1px; }
	.art {
		display: grid;
		place-items: center;
		width: min(100%, 16vh);
		aspect-ratio: 1;
		border-radius: 50%;
		background: color-mix(in srgb, var(--seat) 20%, #120d22);
		box-shadow: 0 0 0 2px var(--seat), 0 6px 18px #09061795;
		overflow: hidden;
		font: 1.8rem var(--font-display);
	}
	.art img { width: 100%; height: 100%; object-fit: cover; }
	.name, .guardian {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.name { margin-top: 0.65rem; font-weight: 700; font-size: clamp(1rem, 1.45vw, 1.25rem); }
	.guardian { color: var(--color-parchment, #d8d2e8); font-size: 0.95rem; }
	.locked { width: min(20rem, 100%); }
	.locked .art { width: min(9rem, 19vh); }
	.change { min-height: 44px; }
	@media (prefers-reduced-motion: no-preference) {
		.art { transition: transform var(--m-quick) var(--ease-out); }
		button.portrait:is(:hover, :focus-visible):enabled .art { transform: translateY(-3px); }
		button.portrait:active:enabled .art { transform: scale(0.95); }
	}
	@media (max-height: 520px), (max-width: 780px) {
		.follow { gap: 0.5rem; padding: 0.3rem; }
		.scene-prompt { font-size: 0.875rem; }
		.players { gap: 0.4rem; }
		.portrait { width: clamp(4.75rem, 10vw, 6rem); padding: 0.25rem; }
		.name { margin-top: 0.38rem; font-size: 0.9rem; }
		.guardian { font-size: 0.8rem; }
		.locked { width: min(18rem, 100%); }
		.locked .art { width: min(4.5rem, 14vh); }
	}
</style>
