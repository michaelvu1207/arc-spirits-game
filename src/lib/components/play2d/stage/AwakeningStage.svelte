<script lang="ts">
	/**
	 * The Awakening step, in the stage.
	 *
	 * Everything that could flip this round is shown at once: the spirits that can awaken now
	 * (lit, one tap), the ones still locked (dimmed, with what they need), above them any
	 * ability card to answer and under them any reminder to resolve by hand.
	 *
	 * A spirit whose cost leaves a choice opens the payment takeover (W1a): the stage becomes
	 * the picker, picks are staged into the cost meter, and nothing is spent until Confirm
	 * sends the exact items (the engine refuses any that do not pay the cost). What can pay is
	 * the engine's list (`offer.costSlots`); an "Any Rune" cost never shows relics, not even
	 * dimmed. Scripted handlers ship no costSlots; their `options` are precise.
	 */
	import { onDestroy } from 'svelte';
	import type { AwakenCostSlot, AwakenDiscardRef, PlayerProjection } from '$lib/play/types';
	import type { SeatAffordances } from '$lib/play/viewV2';
	import type { getAssetState } from '$lib/stores/assetStore.svelte';
	import {
		attackDieImageUrl,
		classIconByName,
		runeIconUrl,
		spiritBackImageUrl,
		storageUrl
	} from '../helpers';
	import StageFrame from './frame/StageFrame.svelte';
	import SourcePanel from './frame/SourcePanel.svelte';
	import CandidateRack from './frame/CandidateRack.svelte';
	import CommitBar from './frame/CommitBar.svelte';
	import type { MeterSlot, RackCandidate } from './frame/types';
	import DecisionCards from './DecisionCards.svelte';
	import ManualPromptCard from './ManualPromptCard.svelte';

	interface Props {
		myPlayer: PlayerProjection | null;
		assets: ReturnType<typeof getAssetState>;
		seatAffordances?: SeatAffordances | null;
		busy?: boolean;
		/** Awaken a face-down spirit; `discardRefs` names which items pay a discard cost when
		 *  the owner chose (omitted: the engine picks). */
		onAwaken: (slotIndex: number, discardRefs?: AwakenDiscardRef[]) => void;
		onResolveDecision: (
			decisionId: string,
			optionId: string,
			selectedInstanceIds?: string[]
		) => void;
		onDismissManual: (id: string) => void;
		onConfirmManualAwaken?: (slotIndex: number) => void;
		/** The payment picker opened or closed (the board parks the pass control meanwhile). */
		onPickingChange?: (open: boolean) => void;
	}
	let {
		myPlayer,
		assets,
		seatAffordances = null,
		busy = false,
		onAwaken,
		onResolveDecision,
		onDismissManual,
		onConfirmManualAwaken,
		onPickingChange
	}: Props = $props();

	const awakeningChoices = $derived(myPlayer?.pendingDecisions ?? []);
	const awakenOffers = $derived(myPlayer?.awakenOffers ?? []);
	const awakenLocked = $derived(myPlayer?.awakenLocked ?? []);
	const manualPrompts = $derived(myPlayer?.manualPrompts ?? []);

	/** The unawakened (face-down) back-side art for the spirit in this slot. */
	function spiritArt(slotIndex: number): string | null {
		const id = myPlayer?.spirits.find((s) => s.slotIndex === slotIndex)?.id;
		return id ? spiritBackImageUrl(id) : null;
	}

	// Summon-style card flourishes for awakenable spirits.
	function spins(slotIndex: number): boolean {
		return slotIndex % 3 === 0;
	}
	const isFinePointer =
		typeof window !== 'undefined' && window.matchMedia('(pointer: fine)').matches;
	function tilt(event: PointerEvent) {
		if (!isFinePointer) return;
		const card = event.currentTarget as HTMLElement;
		const inner = card.querySelector('.tiltable') as HTMLElement | null;
		if (!inner) return;
		const r = card.getBoundingClientRect();
		const px = (event.clientX - r.left) / r.width - 0.5;
		const py = (event.clientY - r.top) / r.height - 0.5;
		inner.style.transform = `rotateY(${px * 26}deg) rotateX(${-py * 26}deg) scale(1.06)`;
	}
	function untilt(event: PointerEvent) {
		if (!isFinePointer) return;
		const inner = (event.currentTarget as HTMLElement).querySelector(
			'.tiltable'
		) as HTMLElement | null;
		if (inner) inner.style.transform = '';
	}

	// ── W1a payment takeover (plans/ux-overhaul.md §4.2) ─────────────────────
	// Eligibility is engine-owned: `offer.costSlots` lists every held item that can
	// satisfy each required unit. The payment rack renders ONLY that union — an
	// "Any Rune" cost must not show relics, even as dimmed cards. Because costSlots
	// scan the full held-mat array, eligible overflow runes beyond carry capacity are
	// still selectable. Scripted handlers ship no costSlots; their `options` are precise.
	let pickingSlot = $state<number | null>(null);
	/** The staged discard per cost-meter slot; nothing mutates until Confirm. */
	let awakenFilled = $state<(AwakenDiscardRef | null)[]>([]);
	/** "X or Y" awaken costs (Keeper of the Twin Pyres): which way to pay the open offer. */
	let pickingWay = $state(0);
	const pickingRawOffer = $derived(
		pickingSlot === null ? null : (awakenOffers.find((o) => o.slotIndex === pickingSlot) ?? null)
	);
	const pickingOffer = $derived.by(() => {
		const offer = pickingRawOffer;
		const way = offer?.alternatives?.[pickingWay];
		return offer && way
			? { ...offer, discardCount: way.discardCount, options: way.options, costSlots: undefined }
			: offer;
	});
	function chooseWay(index: number) {
		pickingWay = index;
		awakenFilled = Array.from(
			{ length: pickingRawOffer?.alternatives?.[index]?.discardCount ?? 0 },
			() => null
		);
	}
	$effect(() => {
		if (pickingSlot !== null && !pickingOffer) {
			pickingSlot = null;
			awakenFilled = [];
		}
	});
	const awakenCostSlots = $derived<AwakenCostSlot[] | null>(
		pickingOffer?.costSlots?.length ? pickingOffer.costSlots : null
	);
	const awakenSlotCount = $derived(
		awakenCostSlots ? awakenCostSlots.length : (pickingOffer?.discardCount ?? 0)
	);
	// Keep the staged-slot array in lockstep with the open offer's cost shape.
	$effect(() => {
		if (pickingOffer && awakenFilled.length !== awakenSlotCount) {
			awakenFilled = Array.from({ length: awakenSlotCount }, () => null);
		}
	});

	function refKey(ref: AwakenDiscardRef): string {
		if (ref.kind === 'augment') return 'augment';
		if (ref.kind === 'attackDie') return `attackDie:${ref.instanceId}`;
		return `${ref.kind}:${ref.slotIndex}`;
	}
	function matIconById(runeId: string | undefined): string | null {
		return runeId ? storageUrl(assets.matAssets.get(runeId)?.icon_path ?? null) : null;
	}
	/** Resolve a discard ref to its display identity: prefer the offer's own option
	 *  entry (label + runeId), then the live mats / spirits snapshots. */
	function refDisplay(
		ref: AwakenDiscardRef,
		labelHint?: string
	): { label: string; image: string | null; group: string } {
		const opt = pickingOffer?.options.find((o) => refKey(o.ref) === refKey(ref));
		if (ref.kind === 'spirit') {
			const spirit = myPlayer?.spirits.find((s) => s.slotIndex === ref.slotIndex);
			const label = labelHint ?? opt?.label ?? spirit?.name ?? 'Spirit';
			return {
				label,
				image: spirit ? spiritBackImageUrl(spirit.id) : null,
				group: `spirit:${spirit?.id ?? ref.slotIndex}`
			};
		}
		if (ref.kind === 'rune') {
			const mat = myPlayer?.mats.find((m) => m.slotIndex === ref.slotIndex);
			const label = labelHint ?? opt?.label ?? mat?.name ?? 'Rune';
			const runeId = opt?.runeId ?? mat?.id;
			return {
				label,
				image: runeIconUrl(assets, {
					slotIndex: ref.slotIndex,
					hasRune: true,
					id: runeId,
					name: label,
					type: mat?.type ?? (/relic/i.test(label) ? 'relic' : 'rune')
				}),
				group: runeId ?? `rune-name:${label}`
			};
		}
		if (ref.kind === 'attackDie') {
			const die = myPlayer?.attackDice.find((candidate) => candidate.instanceId === ref.instanceId);
			const tier = die?.tier ?? 'basic';
			return {
				label: labelHint ?? opt?.label ?? `${tier[0].toUpperCase()}${tier.slice(1)} Attack die`,
				image: attackDieImageUrl(assets, tier),
				group: `attackDie:${ref.instanceId}`
			};
		}
		return { label: labelHint ?? 'Augment', image: null, group: 'augment' };
	}

	type AwakenGroup = {
		key: string;
		label: string;
		image: string | null;
		refs: AwakenDiscardRef[];
		eligible: boolean;
		reason?: string;
	};
	const awakenGroups = $derived.by<AwakenGroup[]>(() => {
		const offer = pickingOffer;
		if (!offer) return [];
		const groups = new Map<string, AwakenGroup>();
		const add = (ref: AwakenDiscardRef, eligible: boolean, labelHint?: string, reason?: string) => {
			const d = refDisplay(ref, labelHint);
			const existing = groups.get(d.group);
			if (existing) {
				if (!existing.refs.some((r) => refKey(r) === refKey(ref))) existing.refs.push(ref);
				return;
			}
			groups.set(d.group, {
				key: d.group,
				label: d.label,
				image: d.image,
				refs: [ref],
				eligible,
				reason
			});
		};
		if (awakenCostSlots) {
			for (const slot of awakenCostSlots) for (const ref of slot.eligibleRefs) add(ref, true);
		} else {
			for (const opt of offer.options) add(opt.ref, true, opt.label);
		}
		return [...groups.values()];
	});

	function awakenSlotAccepts(slotIndex: number, ref: AwakenDiscardRef): boolean {
		if (!awakenCostSlots) return true;
		const slot = awakenCostSlots[slotIndex];
		return !!slot && slot.eligibleRefs.some((r) => refKey(r) === refKey(ref));
	}
	function tapAwakenGroup(key: string) {
		const group = awakenGroups.find((g) => g.key === key);
		if (!group || !group.eligible) return;
		const usedKeys = new Set(awakenFilled.filter((r): r is AwakenDiscardRef => !!r).map(refKey));
		// Stage one more copy from this card into the first open slot that accepts it…
		for (const ref of group.refs) {
			if (usedKeys.has(refKey(ref))) continue;
			const si = awakenFilled.findIndex((f, i) => !f && awakenSlotAccepts(i, ref));
			if (si >= 0) {
				awakenFilled = awakenFilled.map((f, i) => (i === si ? ref : f));
				return;
			}
		}
		// …or, with nothing left to stage, tapping the card un-stages all its copies.
		const groupKeys = new Set(group.refs.map(refKey));
		awakenFilled = awakenFilled.map((f) => (f && groupKeys.has(refKey(f)) ? null : f));
	}
	const awakenCandidates = $derived<RackCandidate[]>(
		awakenGroups.map((g) => {
			const groupKeys = new Set(g.refs.map(refKey));
			const selected = awakenFilled.filter((f) => f && groupKeys.has(refKey(f))).length;
			return {
				key: g.key,
				label: g.label,
				image: g.image,
				count: g.refs.length,
				selected,
				eligible: g.eligible,
				reason: g.reason
			};
		})
	);
	const awakenMeter = $derived<MeterSlot[]>(
		Array.from({ length: awakenSlotCount }, (_, i) => {
			const cs = awakenCostSlots?.[i];
			const filled = awakenFilled[i];
			const d = filled ? refDisplay(filled) : null;
			return {
				need: cs?.need ?? 'Discard',
				needIcon: matIconById(cs?.needRuneId),
				filled: d ? { label: d.label, icon: d.image } : null
			};
		})
	);
	const awakenFilledCount = $derived(awakenFilled.filter(Boolean).length);
	const pickingArt = $derived(pickingSlot === null ? null : spiritArt(pickingSlot));

	function clickOffer(offer: PlayerProjection['awakenOffers'][number]) {
		if (offer.requiresSelection) {
			pickingSlot = offer.slotIndex;
			pickingWay = 0;
			awakenFilled = [];
			return;
		}
		onAwaken(offer.slotIndex);
	}
	function confirmAwakenPick() {
		const offer = pickingOffer;
		if (!offer) return;
		const refs = awakenFilled.filter((r): r is AwakenDiscardRef => !!r);
		if (refs.length !== awakenSlotCount) return;
		onAwaken(offer.slotIndex, refs);
		pickingSlot = null;
		awakenFilled = [];
	}
	function cancelPick() {
		pickingSlot = null;
		awakenFilled = [];
	}

	$effect(() => {
		onPickingChange?.(pickingSlot !== null);
	});
	// The step can end with the picker open (the round moved on): the board must not stay parked.
	onDestroy(() => onPickingChange?.(false));
</script>

{#if awakeningChoices.length > 0 || pickingOffer || awakenOffers.length > 0 || awakenLocked.length > 0 || manualPrompts.length > 0}
	<div class="scene-flow" class:takeover-host={!!pickingOffer} data-testid="awakening-actions">
		{#if pickingOffer}
			<!-- W1a payment takeover: the stage becomes the picker. Selections stage
			     into the cost meter; nothing is spent until Confirm sends the exact
			     refs (the engine rejects any that don't satisfy the cost). -->
			<StageFrame
				accent="var(--brand-magenta, #ff2bc7)"
				testid="awaken-discard-pick"
				onEscape={busy ? null : cancelPick}
			>
				{#snippet source()}
					<SourcePanel
						title={pickingOffer.spiritName}
						subtitle={pickingOffer.requirement}
						image={pickingArt}
						imageAlt={pickingOffer.spiritName}
						flip
					/>
				{/snippet}
				{#if (pickingRawOffer?.alternatives?.length ?? 0) > 1}
					<div class="pay-ways" role="group" aria-label="Choose how to pay">
						{#each pickingRawOffer?.alternatives ?? [] as way, w (way.label)}
							<button
								type="button"
								class="game-pill pay-way"
								class:on={w === pickingWay}
								data-testid={`awaken-way-${w}`}
								disabled={busy}
								onclick={() => chooseWay(w)}>{way.label}</button
							>
						{/each}
					</div>
				{/if}
				<p class="rack-hint">
					Tap {awakenSlotCount === 1 ? 'the item' : `${awakenSlotCount} items`} to pay with — locked cards
					can't pay this cost.
				</p>
				<CandidateRack
					candidates={awakenCandidates}
					onTap={tapAwakenGroup}
					disabled={busy}
					testidPrefix="discard-option"
					ariaLabel="Choose which items to discard"
				/>
				{#snippet bar()}
					<CommitBar
						slots={awakenMeter}
						confirmLabel={`Discard ${awakenFilledCount}/${awakenSlotCount} & Awaken`}
						confirmDisabled={awakenFilledCount !== awakenSlotCount}
						confirmTestid="awaken-discard-confirm"
						onConfirm={confirmAwakenPick}
						onCancel={cancelPick}
						{busy}
					/>
				{/snippet}
			</StageFrame>
		{:else}
			<DecisionCards
				{myPlayer}
				{assets}
				{seatAffordances}
				{busy}
				testidPrefix="ability-choice"
				onResolve={onResolveDecision}
			/>

			{#if awakenOffers.length > 0 || awakenLocked.length > 0}
				<!-- Everything that could ever flip is on stage: eligible offers lit,
				     locked spirits dimmed with the requirement they still need. -->
				<div class="offer-grid" data-testid="awaken-offers">
					{#each awakenOffers as offer, i (offer.slotIndex)}
						{@const art = spiritArt(offer.slotIndex)}
						<button
							type="button"
							class="offer"
							class:spin={spins(offer.slotIndex)}
							style="--i: {i}; --art: {art ? `url('${art}')` : 'none'};"
							data-testid={`awaken-${offer.slotIndex}`}
							disabled={busy}
							onclick={() => clickOffer(offer)}
							onpointermove={tilt}
							onpointerleave={untilt}
						>
							<span class="floater">
								<span class="tiltable">
									<span class="aura" aria-hidden="true"></span>
									{#if art}
										<img src={art} alt={offer.spiritName} loading="lazy" />
									{:else}
										<span class="offer-glyph" aria-hidden="true">✦</span>
									{/if}
									<span class="sheen" aria-hidden="true"></span>
								</span>
							</span>
							<span class="offer-name">{offer.spiritName}</span>
							<span class="offer-req">
								{offer.discardCount > 0 ? offer.requirement : 'Free — tap to awaken'}
							</span>
						</button>
					{/each}
					{#each awakenLocked as locked, i (locked.slotIndex)}
						{@const art = spiritArt(locked.slotIndex)}
						<div
							class="offer locked"
							style="--i: {awakenOffers.length + i}; --art: {art ? `url('${art}')` : 'none'};"
							data-testid={`awaken-locked-${locked.slotIndex}`}
						>
							<span class="floater still">
								<span class="tiltable">
									{#if art}
										<img src={art} alt={locked.spiritName} loading="lazy" />
									{:else}
										<span class="offer-glyph" aria-hidden="true">✦</span>
									{/if}
									<span class="offer-lock" aria-hidden="true">
										<svg viewBox="0 0 24 24" width="13" height="13">
											<path
												d="M7 10V7a5 5 0 0 1 10 0v3"
												fill="none"
												stroke="currentColor"
												stroke-width="2.4"
												stroke-linecap="round"
											/>
											<rect x="5" y="10" width="14" height="10" rx="2" fill="currentColor" />
										</svg>
									</span>
								</span>
							</span>
							<span class="offer-name">{locked.spiritName}</span>
							<span class="offer-req need">Needs: {locked.requirement}</span>
						</div>
					{/each}
				</div>
			{/if}

			{#each manualPrompts as prompt (prompt.id)}
				<ManualPromptCard
					{prompt}
					classIcon={classIconByName(assets, prompt.source)}
					{busy}
					onDismiss={onDismissManual}
					onConfirmAwaken={onConfirmManualAwaken}
				/>
			{/each}
		{/if}
	</div>
{/if}

<style>
	/* The picker fills the stage: no padding or gap of the column around it. */
	.takeover-host {
		height: 100%;
		padding: 0;
		gap: 0;
	}
	.offer-grid {
		display: flex;
		gap: 1.4rem;
		flex-wrap: nowrap;
		justify-content: center;
		align-items: center;
		width: 100%;
		min-height: clamp(8rem, 32vh, 15rem);
		margin: 0 auto;
		padding: 2.5rem 0;
		perspective: 1200px;
		perspective-origin: 50% 40%;
	}
	.offer {
		display: block;
		flex: 1 1 0;
		min-width: 0;
		max-width: 17rem;
		padding: 0;
		border: 0;
		background: none;
		cursor: pointer;
		color: inherit;
		font: inherit;
		transform-style: preserve-3d;
	}
	.offer:disabled {
		cursor: not-allowed;
	}
	.offer:disabled .floater {
		opacity: 0.5;
		animation-play-state: paused;
	}
	.floater {
		display: block;
		transform-style: preserve-3d;
		animation:
			summon-in var(--m-show) var(--ease-out) calc(var(--i) * 0.06s) both,
			float3d calc(5.5s + var(--i) * 0.5s) ease-in-out calc(var(--i) * 0.06s + 0.52s) infinite;
	}
	.offer.spin .floater {
		animation:
			summon-in-spin 0.62s var(--ease-out) calc(var(--i) * 0.06s) both,
			float3d calc(5.5s + var(--i) * 0.5s) ease-in-out calc(var(--i) * 0.06s + 0.62s) infinite;
	}
	.tiltable {
		position: relative;
		display: block;
		transform-style: preserve-3d;
		transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
	}
	.offer img {
		display: block;
		width: 100%;
		height: auto;
		object-fit: contain;
		border-radius: 10px;
		position: relative;
		z-index: 1;
		backface-visibility: hidden;
		filter: drop-shadow(0 14px 26px rgba(0, 0, 0, 0.55));
		transition: filter 200ms ease;
	}
	@media (hover: hover) and (pointer: fine) {
		.offer:hover img {
			filter: drop-shadow(0 18px 34px rgba(0, 0, 0, 0.6))
				drop-shadow(0 0 22px color-mix(in srgb, var(--brand-magenta, #ff2bc7) 60%, transparent));
		}
	}
	.offer-glyph {
		display: grid;
		place-items: center;
		aspect-ratio: 13 / 17;
		font-size: 2.2rem;
		color: var(--brand-violet-soft, #b9a7ff);
	}
	.aura {
		position: absolute;
		inset: -14%;
		z-index: 0;
		border-radius: 50%;
		background: radial-gradient(
			circle,
			color-mix(in srgb, var(--brand-violet, #5a2bff) 55%, transparent) 0%,
			color-mix(in srgb, var(--brand-magenta, #ff2bc7) 28%, transparent) 45%,
			transparent 70%
		);
		filter: blur(10px);
		opacity: 0.55;
		animation: aura-pulse 3.6s ease-in-out infinite;
		transform: translateZ(-40px);
	}
	@media (hover: hover) and (pointer: fine) {
		.offer:hover .aura {
			opacity: 0.9;
		}
	}
	.sheen {
		position: absolute;
		inset: 0;
		z-index: 2;
		background: linear-gradient(
			115deg,
			transparent 30%,
			rgba(255, 255, 255, 0.34) 47%,
			rgba(180, 230, 255, 0.2) 53%,
			transparent 70%
		);
		background-size: 280% 280%;
		mix-blend-mode: screen;
		opacity: 0;
		pointer-events: none;
		transition: opacity 200ms ease;
		-webkit-mask-image: var(--art, none);
		mask-image: var(--art, none);
		-webkit-mask-size: contain;
		mask-size: contain;
		-webkit-mask-repeat: no-repeat;
		mask-repeat: no-repeat;
		-webkit-mask-position: center;
		mask-position: center;
	}
	@media (hover: hover) and (pointer: fine) {
		.offer:hover .sheen {
			opacity: 1;
			animation: sheen-sweep 1.1s ease-in-out;
		}
	}
	.pay-ways {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
		justify-content: center;
	}
	.pay-way {
		--pill: var(--brand-magenta, #ff2bc7);
	}
	.rack-hint {
		margin: 0;
		font-size: clamp(0.78rem, 1.2vw, 0.92rem);
		color: var(--color-parchment, #d8cfee);
		text-align: center;
	}
	.offer-name {
		display: block;
		margin-top: 0.55rem;
		font-family: var(--font-display);
		font-size: clamp(0.66rem, 1.1vw, 0.8rem);
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: #fff;
		text-align: center;
		text-shadow: 0 2px 8px rgba(0, 0, 0, 0.65);
	}
	.offer-req {
		display: block;
		margin-top: 0.25rem;
		margin-inline: auto;
		width: fit-content;
		max-width: 100%;
		padding: 0.2rem 0.55rem;
		border-radius: 999px;
		font-size: clamp(0.62rem, 1vw, 0.72rem);
		line-height: 1.3;
		color: color-mix(in srgb, var(--brand-magenta, #ff2bc7) 45%, #fff 55%);
		background: color-mix(in srgb, var(--brand-magenta, #ff2bc7) 12%, transparent);
		border: 1px solid color-mix(in srgb, var(--brand-magenta, #ff2bc7) 35%, transparent);
		text-align: center;
	}
	.offer-req.need {
		color: var(--color-fog, #a49fc0);
		background: rgba(255, 255, 255, 0.05);
		border-color: rgba(255, 255, 255, 0.16);
	}
	/* A locked spirit is on stage but visibly not payable yet. */
	.offer.locked {
		cursor: default;
	}
	.offer.locked .tiltable {
		opacity: 0.42;
		filter: grayscale(0.8) saturate(0.5);
	}
	.offer.locked .offer-name {
		color: var(--color-fog, #a49fc0);
	}
	.floater.still {
		animation: summon-in var(--m-show) var(--ease-out) calc(var(--i) * 0.06s) both;
	}
	.offer-lock {
		position: absolute;
		right: 6%;
		bottom: 6%;
		z-index: 3;
		width: 1.5rem;
		height: 1.5rem;
		display: grid;
		place-items: center;
		border-radius: 50%;
		background: rgba(10, 6, 20, 0.92);
		color: var(--color-fog, #b9b4cc);
		box-shadow: 0 0 0 1.5px rgba(255, 255, 255, 0.22);
	}
	@keyframes summon-in {
		0% {
			opacity: 0;
			transform: translateY(190px) translateZ(-420px) rotateX(38deg) rotateZ(-10deg) scale(0.16);
		}
		45% {
			opacity: 1;
		}
		72% {
			transform: translateY(-10px) translateZ(0) rotateX(0) rotateZ(2deg) scale(1.09);
		}
		100% {
			opacity: 1;
			transform: translateY(0) translateZ(0) rotateX(0) rotateZ(0) scale(1);
		}
	}
	@keyframes summon-in-spin {
		0% {
			opacity: 0;
			transform: translateY(190px) translateZ(-420px) rotateY(-360deg) scale(0.16);
		}
		45% {
			opacity: 1;
		}
		72% {
			transform: translateY(-10px) translateZ(0) rotateY(0deg) scale(1.09);
		}
		100% {
			opacity: 1;
			transform: translateY(0) translateZ(0) rotateY(0deg) scale(1);
		}
	}
	@keyframes float3d {
		0% {
			transform: translate3d(0, 0, 0) rotateZ(0deg) rotateY(-7deg) rotateX(3deg);
		}
		25% {
			transform: translate3d(7px, -11px, 0) rotateZ(1.6deg) rotateY(6deg) rotateX(-2deg);
		}
		50% {
			transform: translate3d(0, -17px, 0) rotateZ(0deg) rotateY(9deg) rotateX(-3deg);
		}
		75% {
			transform: translate3d(-7px, -9px, 0) rotateZ(-1.6deg) rotateY(2deg) rotateX(2deg);
		}
		100% {
			transform: translate3d(0, 0, 0) rotateZ(0deg) rotateY(-7deg) rotateX(3deg);
		}
	}
	@keyframes aura-pulse {
		0%,
		100% {
			opacity: 0.45;
			transform: translateZ(-40px) scale(0.94);
		}
		50% {
			opacity: 0.75;
			transform: translateZ(-40px) scale(1.06);
		}
	}
	@keyframes sheen-sweep {
		0% {
			background-position: 150% 0;
		}
		100% {
			background-position: -150% 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.floater,
		.aura {
			animation: none;
		}
	}
	@media (max-width: 600px) {
		.offer-grid {
			flex-wrap: wrap;
			gap: 1rem;
			padding: 1.5rem 0.75rem;
		}
		.offer {
			flex: 0 1 calc(50% - 0.5rem);
			max-width: calc(50% - 0.5rem);
		}
	}
	@media (orientation: landscape) and (max-height: 520px) {
		.offer-grid {
			gap: 0.75rem;
			padding: 0.45rem 0.5rem;
		}
		.offer {
			max-width: 10.5rem;
		}
	}
</style>
