<script lang="ts">
	/**
	 * The rewards of a defeated monster, shown INLINE on the fight screen: a row of the
	 * reward icons, nothing else.
	 *
	 * Michael, 2026-11-29: "killing a monster should simply give you the rewards, not have you
	 * pick them unless it's like the Abyss Lurker and even then it should be a much simpler
	 * ux." A kill gives every reward on the card (owner rule, 2026-11-03), so with nothing to
	 * choose the board claims them at once and this row only shows what was gained. Two cases
	 * ask the player something, and both are one tap here:
	 *  - the permanent monster gives ONE reward of its card: tap the one you want;
	 *  - an "any rune" reward: tap the rune.
	 * There is no claim page, no confirm button and no result page.
	 */
	import type { PendingRewardState } from '$lib/play/types';
	import type { ResolvedPendingReward } from '$lib/play/viewV2';
	import type { getAssetState } from '$lib/stores/assetStore.svelte';
	import { rewardTokenIconUrl, storageUrl } from '../helpers';

	interface RewardItem {
		index: number;
		label: string;
		icon: string | null;
		/** The runes an "any rune" reward lets the player choose from (empty: no choice). */
		runes: { runeId: string; name: string; icon: string | null }[];
	}

	interface Props {
		/** The reward waiting to be claimed; null once it is claimed. */
		reward: PendingRewardState | null;
		/** The engine-resolved rewards of that claim (affordances §5.3). */
		resolved: ResolvedPendingReward | null;
		assets: ReturnType<typeof getAssetState>;
		busy?: boolean;
		/** The automatic claim did not go through: offer one button to take them by hand. */
		claimFailed?: boolean;
		onClaim: (picks: number[], choices: number[]) => void;
	}

	let { reward, resolved, assets, busy = false, claimFailed = false, onClaim }: Props = $props();

	const live = $derived.by<{ items: RewardItem[]; chooseOne: boolean } | null>(() => {
		if (!reward || !resolved) return null;
		const items = resolved.options.map((option) => ({
			index: option.index,
			label: option.label,
			icon: rewardTokenIconUrl(assets, option.iconToken),
			runes:
				option.effect === 'chooseRune'
					? (option.chooseOptions ?? []).map((rune) => ({
							...rune,
							icon: storageUrl(assets.matAssets.get(rune.runeId)?.icon_path ?? null)
						}))
					: []
		}));
		return { items, chooseOne: !!(resolved.chooseOne ?? reward.chooseOne) && items.length > 1 };
	});

	// The claim clears the reward from the room, but the row stays to show what was gained.
	let shown = $state<{ items: RewardItem[]; chooseOne: boolean } | null>(null);
	/** What the claim took: the reward indexes, and the rune named for each rune reward. */
	let taken = $state<{ picks: number[]; runes: Record<number, number> } | null>(null);
	let hadReward = false;
	$effect(() => {
		// A new reward starts clean: nothing of the last claim carries over.
		if (reward && !hadReward) {
			taken = null;
			runeChoice = {};
			opened = null;
		}
		hadReward = !!reward;
		if (live) shown = live;
	});
	const gained = $derived(!reward && !!shown);
	const items = $derived(
		gained && taken ? (shown?.items ?? []).filter((item) => taken?.picks.includes(item.index)) : (shown?.items ?? [])
	);
	const chooseOne = $derived(!gained && !!shown?.chooseOne);

	/** Under "choose one": the rune reward the player tapped, waiting for its rune. */
	let opened = $state<number | null>(null);
	/** Rune picked for each rune reward (every reward is earned: all must be named). */
	let runeChoice = $state<Record<number, number>>({});
	const runeItems = $derived(items.filter((item) => item.runes.length > 0));
	const needsChoice = $derived(!gained && (chooseOne || runeItems.length > 0));

	function claim(picks: number[], runes: Record<number, number>) {
		taken = { picks, runes };
		const order = (shown?.items ?? []).filter((item) => picks.includes(item.index) && item.runes.length > 0);
		onClaim(
			picks,
			order.map((item) => runes[item.index] ?? 0)
		);
	}
	function tapReward(item: RewardItem) {
		if (busy || gained || !chooseOne) return;
		if (item.runes.length > 0) opened = item.index;
		else claim([item.index], {});
	}
	function tapRune(item: RewardItem, runeIndex: number) {
		if (busy || gained) return;
		if (chooseOne) return claim([item.index], { [item.index]: runeIndex });
		runeChoice = { ...runeChoice, [item.index]: runeIndex };
		// Every reward is earned: the claim goes as soon as each rune reward has its rune.
		if (runeItems.every((entry) => runeChoice[entry.index] !== undefined)) {
			claim(
				items.map((entry) => entry.index),
				runeChoice
			);
		}
	}
	function labelOf(item: RewardItem): string {
		const picked = gained ? taken?.runes[item.index] : runeChoice[item.index];
		return picked === undefined ? item.label : (item.runes[picked]?.name ?? item.label);
	}
	const heading = $derived(
		gained
			? 'You gained'
			: chooseOne
				? 'Choose one reward'
				: runeItems.length > 0
					? `Choose your rune${runeItems.length === 1 ? '' : 's'}`
					: 'You gain'
	);
</script>

{#if shown && items.length > 0}
	<div class="rewards" class:gained data-testid="monster-reward-menu">
		<span class="heading" data-testid="reward-pick-count">{heading}</span>
		<div class="row" data-testid="reward-grid">
			{#each items as item, i (item.index)}
				{#if chooseOne && i > 0}<span class="or" aria-hidden="true">or</span>{/if}
				<div class="reward" style="--i: {i}">
					<button
						type="button"
						class="token"
						class:pickable={chooseOne}
						class:open={opened === item.index}
						disabled={!chooseOne || busy}
						data-testid={`reward-${item.index}`}
						onclick={() => tapReward(item)}
					>
						{#if item.icon}
							<img src={item.icon} alt="" />
						{:else}
							<span class="fallback" aria-hidden="true">✦</span>
						{/if}
						<span class="label">{labelOf(item)}</span>
					</button>
					{#if !gained && item.runes.length > 0 && (!chooseOne || opened === item.index)}
						<div class="runes" role="group" aria-label="Choose a rune">
							{#each item.runes as rune, runeIndex (rune.runeId + runeIndex)}
								<button
									type="button"
									class="rune"
									class:active={runeChoice[item.index] === runeIndex}
									aria-pressed={runeChoice[item.index] === runeIndex}
									aria-label={rune.name}
									title={rune.name}
									disabled={busy}
									data-testid={`reward-${item.index}-rune-${runeIndex}`}
									onclick={() => tapRune(item, runeIndex)}
								>
									{#if rune.icon}<img src={rune.icon} alt="" />{:else}{rune.name}{/if}
								</button>
							{/each}
						</div>
					{/if}
				</div>
			{/each}
		</div>
		{#if claimFailed && !needsChoice && !gained}
			<button
				type="button"
				class="take"
				disabled={busy}
				data-testid="reward-take"
				onclick={() => claim(items.map((item) => item.index), {})}>Take rewards</button
			>
		{/if}
	</div>
{/if}

<style>
	/* Inline on the stage: icons and words, no panel around them. */
	.rewards {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: center;
		gap: 0.3rem 1rem;
		pointer-events: auto;
	}
	.heading {
		font-family: var(--font-display);
		font-size: 0.95rem;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: var(--brand-amber, #ffba3d);
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: center;
		gap: 0.4rem 1.1rem;
	}
	.or {
		align-self: center;
		font-family: var(--font-display);
		font-size: 0.9rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--color-fog, #9a8fb8);
	}
	.reward {
		display: grid;
		justify-items: center;
		gap: 0.35rem;
		animation: reward-in 260ms cubic-bezier(0.22, 1, 0.36, 1) calc(var(--i, 0) * 60ms) both;
	}
	.token {
		display: flex;
		align-items: center;
		gap: 0.45rem;
		min-width: 44px;
		min-height: 44px;
		padding: 0.2rem 0.4rem;
		border: 0;
		border-radius: 8px;
		background: none;
		color: var(--color-bone, #f5f0ff);
		font: inherit;
		cursor: default;
		transition: transform 140ms cubic-bezier(0.22, 1, 0.36, 1);
	}
	.token:disabled {
		opacity: 1;
	}
	.token img,
	.fallback {
		flex: none;
		width: clamp(2rem, 5vh, 2.6rem);
		height: clamp(2rem, 5vh, 2.6rem);
		object-fit: contain;
	}
	.fallback {
		display: grid;
		place-items: center;
		font-size: 1.6rem;
		color: var(--brand-amber, #ffba3d);
	}
	.label {
		font-family: var(--font-display);
		font-size: 1rem;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		white-space: nowrap;
	}
	.token.pickable {
		cursor: pointer;
		outline: 1px solid rgb(255 186 61 / 0.45);
		outline-offset: 2px;
	}
	.token.pickable:hover:not(:disabled),
	.token.pickable:focus-visible,
	.token.open {
		transform: translateY(-3px);
		outline-color: var(--brand-amber, #ffba3d);
	}
	.token.pickable:active:not(:disabled) {
		transform: scale(0.96);
	}
	.runes {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0.3rem;
		max-width: 16rem;
	}
	.rune {
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		padding: 4px;
		border: 1px solid rgb(255 255 255 / 0.18);
		border-radius: 9999px;
		background: rgb(12 7 24 / 0.7);
		color: var(--color-bone, #f5f0ff);
		font-size: 0.7rem;
		cursor: pointer;
		transition: transform 140ms cubic-bezier(0.22, 1, 0.36, 1);
	}
	.rune img {
		width: 100%;
		height: 100%;
		object-fit: contain;
	}
	.rune:hover:not(:disabled),
	.rune:focus-visible,
	.rune.active {
		transform: scale(1.1);
		border-color: var(--brand-amber, #ffba3d);
		outline: none;
	}
	.take {
		min-height: 44px;
		padding: 0.4rem 1.2rem;
		border: 1px solid var(--brand-amber, #ffba3d);
		border-radius: 6px;
		background: rgb(12 7 24 / 0.78);
		color: var(--color-bone, #f5f0ff);
		font-family: var(--font-display);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		cursor: pointer;
	}
	@keyframes reward-in {
		from {
			opacity: 0;
			transform: translateY(10px) scale(0.9);
		}
		to {
			opacity: 1;
			transform: translateY(0) scale(1);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.reward {
			animation: none;
		}
		.token,
		.rune {
			transition: none;
		}
	}
</style>
