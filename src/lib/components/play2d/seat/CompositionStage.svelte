<script lang="ts">
	import { onDestroy } from 'svelte';
	import { beginDiscardHold } from '$lib/components/discardHold';
	import type { getAssetState } from '$lib/stores/assetStore.svelte';
	import type {
		DiceTier,
		PlayerProjection,
		PrivatePlayerState,
		SeatColor,
		SpectatorProjection
	} from '$lib/play/types';
	import { DICE_TIER_ORDER, STATUS_LADDER } from '$lib/play/types';
	import { guardianAbilityText } from '$lib/play/guardians';
	import { GUARDIAN_IDENTITY } from '$lib/play/guardianArt';
	import { statusAccent, storageUrl, spiritBackImageUrl, augmentIconForClass, iconPoolUrl } from '../helpers';
	import { REWARD_ICON_SEMANTICS } from '$lib/play/locationInteractions';
	import { restPreview } from '$lib/play/restPreview';
	import { DICE_TIER_FACES, attackAverage, attackAverageTitle } from '$lib/play/combat';
	import { INITIATIVE_DIE_SIDES, MONSTER_HAND_LIMIT, initiativeHits } from '$lib/play/rules';
	import { TIER_COLOR } from '../pieces/DieGem.svelte';
	import HexGrid from '$lib/components/HexGrid.svelte';
	import InitiativeBolt from '../pieces/InitiativeBolt.svelte';
	import { statusBolt } from '$lib/play/initiativeDieFace';
	import MonsterCard from '../pieces/MonsterCard.svelte';
	import SeatHistoryPanel from './SeatHistoryPanel.svelte';

	interface Props {
		room: SpectatorProjection;
		viewedSeat: SeatColor;
		mySeat: SeatColor | null;
		assets: ReturnType<typeof getAssetState>;
		spiritImages?: Map<string, string>;
		/** Discard one of YOUR spirits back to its bag (own seat only). */
		onDiscardSpirit?: (slotIndex: number) => void;
		/** Throw away one of YOUR attack dice (own seat only): press and hold the die. */
		onDiscardDie?: (instanceId: string) => void;
		/** Permanently attach one of YOUR unplaced augments onto a spirit (own seat only). */
		onPlaceAugment?: (augmentIndex: number, augmentRuneId: string, spiritSlotIndex: number) => void;
		busy?: boolean;
	}

	let {
		room,
		viewedSeat,
		mySeat,
		assets,
		spiritImages = new Map(),
		onDiscardSpirit,
		onDiscardDie,
		onPlaceAugment,
		busy = false
	}: Props = $props();

	const player = $derived<PlayerProjection | null>(room.players[viewedSeat] ?? null);
	const isMe = $derived(viewedSeat === mySeat);

	// Player-level readouts surfaced in the profile header: corruption status (token name,
	// falling back to the ladder label) and the initiative die at this status.
	const statusLabel = $derived(player?.statusToken ?? STATUS_LADDER[player?.statusLevel ?? 0] ?? 'Pure');
	const statusColor = $derived(statusAccent(statusLabel));
	const guardian = $derived(player?.selectedGuardian || room.seats[viewedSeat]?.selectedGuardian);
	const ability = $derived(guardianAbilityText(guardian));
	// The board's accent is the player's status colour; players have no colour of their own.
	const accent = $derived(statusColor);
	// A player has no initiative number: the readout is the chance of the one 12-sided die at
	// this status ("6 / 12").
	// A Paladin's owner has more dice: "2 × 6 / 12".
	const initiativeDice = $derived(1 + Math.max(0, player?.extraInitiativeDice ?? 0));
	const initiative = $derived(
		`${initiativeDice > 1 ? `${initiativeDice} × ` : ''}${initiativeHits(player?.statusLevel ?? 0)} / ${INITIATIVE_DIE_SIDES}`
	);

	// ── Combat readout ──────────────────────────────────────────────────────────
	// The scouted player's attack-dice pool and the average damage of one attack: the dice plus
	// what the player's classes add in every combat (Titan, Beast, Ram, …; see attackAverage).
	// Damage that needs a condition (Hunter against a monster, …) is listed under the number.
	// Shared with the leaderboard so the two readouts always show the same number.
	const attackDice = $derived(player?.attackDice ?? []);
	const attackAvg = $derived(player ? attackAverage(player as unknown as PrivatePlayerState) : null);
	const avgAttack = $derived(attackAvg?.total ?? 0);
	const avgAttackTitle = $derived(attackAvg ? attackAverageTitle(attackAvg) : '');

	// The four attack tiers map 1:1 to the "… Attack" custom dice, so we borrow each
	// die's rendered art for the pool row. Matched by name — the engine's dice are
	// tiers, not custom_dice ids, so there's no foreign key to follow.
	const TIER_DIE_NAME: Record<DiceTier, string> = {
		basic: 'Basic Attack',
		enchanted: 'Enchanted Attack',
		exalted: 'Exalted Attack',
		arcane: 'Arcane Attack'
	};
	const TIER_LABEL: Record<DiceTier, string> = {
		basic: 'Basic',
		enchanted: 'Enchanted',
		exalted: 'Exalted',
		arcane: 'Arcane'
	};
	function tierDieImage(tier: DiceTier): string | null {
		const want = TIER_DIE_NAME[tier].toLowerCase();
		for (const die of assets.customDiceAssets.values()) {
			if (die.name.toLowerCase() !== want) continue;
			const firstFace = die.sides
				?.slice()
				.sort((a, b) => a.side_number - b.side_number)[0];
			return storageUrl(
				firstFace?.image_path ?? die.background_image_path ?? die.exported_template_path
			);
		}
		return null;
	}
	// Every attack die as its OWN icon (no ×N grouping), sorted weakest → strongest.
	// The pool is engine-capped at 10. Drives the compact dice grid in the bottom bar.
	const diceList = $derived.by(() => {
		const rank = (t: DiceTier) => DICE_TIER_ORDER.indexOf(t);
		return attackDice
			.map((die) => ({
				instanceId: die.instanceId,
				tier: die.tier,
				label: TIER_LABEL[die.tier],
				imageUrl: tierDieImage(die.tier)
			}))
			.sort((a, b) => rank(a.tier) - rank(b.tier));
	});
	const columns = $derived(Math.min(5, Math.max(1, diceList.length)));

	// Die-face popover: hovering (or focusing, or tapping) a die shows the faces its tier
	// can roll. Faces come from DICE_TIER_FACES, the table the engine rolls from.
	let compositionEl = $state<HTMLDivElement | null>(null);
	let faceTip = $state<{ key: string; tier: DiceTier; left: number; bottom: number } | null>(null);
	const tipFaces = $derived(faceTip ? DICE_TIER_FACES[faceTip.tier] : []);
	const tipAvg = $derived(
		tipFaces.length ? (tipFaces.reduce((a, b) => a + b, 0) / tipFaces.length).toFixed(2).replace(/\.?0+$/, '') : '0'
	);
	const TIP_W = 200;
	function showFaces(event: Event, key: string, tier: DiceTier) {
		const el = event.currentTarget as HTMLElement;
		if (!compositionEl) return;
		const box = compositionEl.getBoundingClientRect();
		const die = el.getBoundingClientRect();
		// Centre over the die, kept inside the profile box and the window.
		const centre = die.left + die.width / 2;
		const minX = Math.max(box.left, 0) + 4;
		const maxX = Math.min(box.right, window.innerWidth) - TIP_W - 4;
		const x = Math.min(Math.max(centre - TIP_W / 2, minX), Math.max(minX, maxX));
		faceTip = { key, tier, left: x - box.left, bottom: box.bottom - die.top + 6 };
	}
	function hideFaces(key: string) {
		if (faceTip?.key === key) faceTip = null;
	}
	function toggleFaces(event: PointerEvent, key: string, tier: DiceTier) {
		// Touch has no hover: a tap toggles the faces.
		if (event.pointerType === 'mouse') return;
		if (faceTip?.key === key) faceTip = null;
		else showFaces(event, key, tier);
	}

	// ── Press and hold a die to discard it (own board only) ─────────────────────
	// The same 650 ms hold as a spirit on the hex board. A short press still shows the faces.
	const profileKey = $derived(`${room.roomCode}:${room.gameId}:${viewedSeat}`);
	const canDiscard = $derived(isMe && !!player && room.status === 'active' && !busy);
	const canDiscardDice = $derived(canDiscard && !!onDiscardDie);
	let dieHold = $state<{ key: string; progress: number } | null>(null);
	let stopDieHold: (() => void) | null = null;
	let dieHoldFired = false;
	function cancelDieHold() {
		stopDieHold?.();
	}
	onDestroy(cancelDieHold);
	function startDieHold(event: PointerEvent, key: string) {
		if (!canDiscardDice || event.button !== 0) return;
		cancelDieHold();
		dieHoldFired = false;
		const owner = profileKey;
		stopDieHold = beginDiscardHold(
			event.currentTarget as Element,
			() =>
				canDiscardDice && !historyOpen && profileKey === owner &&
				attackDice.some((die) => die.instanceId === key),
			(progress) => {
				dieHold = progress === null ? null : { key, progress };
				if (progress === null) stopDieHold = null;
			},
			() => {
				dieHoldFired = true;
				faceTip = null;
				onDiscardDie?.(key);
			}
		);
	}
	/** Pointer released: a completed hold discarded the die; a short press shows the faces. */
	function endDiePress(event: PointerEvent, key: string, tier: DiceTier) {
		const fired = dieHoldFired;
		dieHoldFired = false;
		cancelDieHold();
		if (!fired) toggleFaces(event, key, tier);
	}

	// ── Augments ──────────────────────────────────────────────────────────────
	// Placed Spirit Augment badges (the class-linked augment token icon), keyed by the
	// host spirit slot. Only class-linked attachments are Spirit Augments.
	const augmentsBySlot = $derived.by(() => {
		const map = new Map<number, { runeId: string; name: string; icon: string | null }[]>();
		for (const att of player?.spiritAugmentAttachments ?? []) {
			const className = typeof att.className === 'string' ? att.className : null;
			if (!className) continue; // not a Spirit Augment
			const entry = {
				runeId: att.runeId,
				name: `${className} Augment`,
				icon: augmentIconForClass(assets, className)
			};
			const arr = map.get(att.spiritSlotIndex) ?? [];
			arr.push(entry);
			map.set(att.spiritSlotIndex, arr);
		}
		return map;
	});
	// Unawakened (face-down) spirits show their back face on the hex board, keyed by slot.
	const backImageBySlot = $derived.by(() => {
		const map = new Map<number, string>();
		for (const s of player?.spirits ?? []) {
			if (s.isFaceDown) map.set(s.slotIndex, spiritBackImageUrl(s.id));
		}
		return map;
	});
	// My unplaced augments — the draggable "to place" pouch (own seat only).
	const myAugments = $derived(isMe ? (player?.unplacedAugments ?? []) : []);
	// Augment placement is handled in the main scene; this scout view only shows
	// placed-augment badges.

	// ── Monster hand ────────────────────────────────────────────────────────────
	// The monster card a player holds is public (Michael, 2026-11-28: "other players, monster
	// cards should be visible"): every profile shows it face up with the Barrier left.
	const monsterHand = $derived(player?.monsterHand ?? []);

	// ── Rest readout ────────────────────────────────────────────────────────────
	// The Barrier a Rest would restore now (status amount, capped at Max Barrier; see
	// restPreview). Barrier, Max Barrier, status and spirits are public, so this shows on
	// every player's board.
	const REST_ICON_ID = Object.entries(REWARD_ICON_SEMANTICS).find(
		([, m]) => m.kind === 'action' && 'action' in m && m.action === 'rest'
	)?.[0];
	const restIcon = $derived(REST_ICON_ID ? iconPoolUrl(assets.iconPool, REST_ICON_ID) : null);
	const rest = $derived(player ? restPreview(player) : null);
	const restTitle = $derived.by(() => {
		if (!rest) return '';
		let text = `Rest restores ${rest.restored} Barrier`;
		if (rest.capped) {
			text += rest.restored === 0
				? ` (Barrier is full; Rest restores ${rest.base} at this status)`
				: ` (capped at Max Barrier; ${rest.base} at this status)`;
		}
		return text;
	});

	// ── Board · History tabs ───────────────────────────────────────────────────
	// Every seat has a second tab: what it did each round and what it gained (SeatHistoryPanel;
	// a bot's lines carry its reasons). A newly viewed seat opens on its board.
	let tab = $state<'board' | 'history'>('board');
	let tabSeat = $state<SeatColor | null>(null);
	$effect(() => {
		if (tabSeat !== viewedSeat) {
			tabSeat = viewedSeat;
			tab = 'board';
		}
	});
	const historyOpen = $derived(tab === 'history');
	$effect(() => {
		if (!canDiscardDice || historyOpen) cancelDieHold();
	});
	// Who reads this bot's history now (public, from the room projection): the eye on the tab.
	const readerNames = $derived(
		(Object.entries(room.reasoningReaders ?? {}) as [SeatColor, SeatColor][])
			.filter(([, target]) => target === viewedSeat)
			.map(([reader]) => (reader === mySeat ? 'you' : (room.seats[reader]?.displayName ?? reader)))
	);
</script>

<div class="composition" style="--accent: {accent}" data-testid="composition-stage" data-seat={viewedSeat} bind:this={compositionEl}>
	<div class="stage-tabs" role="tablist" aria-label="Player view">
		<button
			type="button"
			class="stage-tab"
			class:active={tab === 'board'}
			role="tab"
			aria-selected={tab === 'board'}
			data-testid="board-tab"
			onclick={() => (tab = 'board')}
		>Board</button>
		<button
			type="button"
			class="stage-tab"
			class:active={tab === 'history'}
			role="tab"
			aria-selected={tab === 'history'}
			data-testid="history-tab"
			onclick={() => (tab = 'history')}
		>
			History
			{#if readerNames.length > 0}
				<span class="tab-eye" title={`Being read by ${readerNames.join(', ')}`} aria-label="Someone is reading this">
					<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M12 5C6.5 5 2.7 9.2 1.5 12c1.2 2.8 5 7 10.5 7s9.3-4.2 10.5-7C21.3 9.2 17.5 5 12 5Zm0 11.5A4.5 4.5 0 1 1 12 7.5a4.5 4.5 0 0 1 0 9Zm0-2.3a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z"/></svg>
				</span>
			{/if}
		</button>
	</div>

	{#if historyOpen}
		<SeatHistoryPanel {room} {mySeat} {viewedSeat} />
	{:else}
	<div class="board-area">
		{#if isMe && myAugments.length > 0}
			<div class="augment-tray" data-testid="augment-tray">
				<span class="aug-tray-label">
					{myAugments.length} Spirit Augment{myAugments.length === 1 ? '' : 's'} to place — use the main scene.
				</span>
			</div>
		{/if}

		<div
			class="board-row"
			class:with-hand={monsterHand.length > 0}
			class:single-card={monsterHand.length === 1}
			style="--n: {Math.max(1, monsterHand.length)}; --rows: {Math.min(2, Math.max(1, monsterHand.length))}; --cols: {Math.max(1, Math.ceil(monsterHand.length / 2))}"
		>
			<div class="hex-wrap" data-testid="scout-hexes">
				{#key profileKey}
					<HexGrid
						spirits={player?.spirits ?? []}
						spiritAssets={spiritImages}
						{backImageBySlot}
						{augmentsBySlot}
						discardMode={canDiscard && !!onDiscardSpirit}
						holdToDiscard={canDiscard && !!onDiscardSpirit}
						onDiscard={onDiscardSpirit}
					/>
				{/key}
			</div>

			{#if monsterHand.length > 0}
				<!-- Your monster cards in hand (private: only on your own profile). -->
				<aside class="monster-hand" data-testid="profile-monster-hand" aria-label="Monster cards in hand">
					<span class="mh-title">{MONSTER_HAND_LIMIT === 1 && monsterHand.length === 1 ? 'Monster card' : `Monster hand ${monsterHand.length} / ${MONSTER_HAND_LIMIT}`}</span>
					<div class="mh-cards">
						{#each monsterHand as card, i (card.id + ':' + i)}
							{@const pct = card.maxHp > 0 ? Math.max(0, Math.min(1, card.hp / card.maxHp)) : 0}
							{@const hurt = card.hp < card.maxHp}
							<div class="mh-card" class:hurt data-testid="profile-monster-card">
								<div class="mh-card-art"><MonsterCard {card} faceUp /></div>
								<div
									class="mh-barrier"
									data-testid="profile-monster-barrier"
									title={`Barrier left: ${card.hp} of ${card.maxHp}`}
								>
									<span class="mh-barrier-text">
										<span class="mh-barrier-k">Barrier</span>
										<b>{card.hp}</b><span class="mh-barrier-max">&nbsp;/ {card.maxHp}</span>
									</span>
									<span
										class="mh-bar"
										role="meter"
										aria-label="Barrier left"
										aria-valuemin={0}
										aria-valuemax={card.maxHp}
										aria-valuenow={card.hp}
									><span class="mh-bar-fill" style="width: {pct * 100}%"></span></span>
								</div>
							</div>
						{/each}
					</div>
				</aside>
			{/if}
		</div>
	</div>

	<!-- The profile does not open spirit detail panels. On your own profile, a deliberate
	     press-and-hold on a spirit sends it back to the bag. -->
	<div class="info-slot">
		<section
			class="dice-pool"
			data-testid="scout-dice-pool"
			aria-label="Combat stats and Guardian ability"
		>
			<div class="dp-row" data-testid="scout-combat-stats">
				<div class="dp-combat">
					<div class="dp-dice-grid" style:--dice-cols={columns} aria-label="Attack dice">
						{#each diceList as d (d.instanceId)}
							<button
								type="button"
								class="dp-die"
								class:tip-open={faceTip?.key === d.instanceId}
								class:can-discard={canDiscardDice}
								class:holding={dieHold?.key === d.instanceId}
								style={dieHold?.key === d.instanceId ? `--hold: ${dieHold.progress}` : undefined}
								data-testid={`scout-die-${d.tier}`}
								aria-label={`${d.label} Attack die: faces ${DICE_TIER_FACES[d.tier].join(', ')}${canDiscardDice ? '. Press and hold to discard it' : ''}`}
								onpointerenter={(e) => e.pointerType === 'mouse' && showFaces(e, d.instanceId, d.tier)}
								onpointerleave={(e) => {
									cancelDieHold();
									if (e.pointerType === 'mouse') hideFaces(d.instanceId);
								}}
								onpointerdown={(e) => startDieHold(e, d.instanceId)}
								onpointerup={(e) => endDiePress(e, d.instanceId, d.tier)}
								onpointercancel={cancelDieHold}
								oncontextmenu={canDiscardDice ? (e) => e.preventDefault() : undefined}
								onfocus={(e) => showFaces(e, d.instanceId, d.tier)}
								onblur={() => hideFaces(d.instanceId)}
							>
								{#if d.imageUrl}
									<img src={d.imageUrl} alt={`${d.label} die`} loading="lazy" decoding="async" />
								{:else}
									<span class="dp-die-fb">{d.label.slice(0, 1)}</span>
								{/if}
							</button>
						{:else}
							<span class="dp-stat-label">No dice</span>
						{/each}
					</div>
					<span class="dp-avg" title={avgAttackTitle} aria-label={avgAttackTitle}>
						<span class="dp-avg-val" data-testid="scout-avg-attack">{avgAttack.toFixed(1)}</span>
						<span class="dp-avg-label">avg attack</span>
						{#each attackAvg?.situational ?? [] as extra (extra.source)}
							<span class="dp-avg-extra" data-testid="scout-attack-extra-{extra.source}">+{extra.amount} {extra.short ?? extra.when}</span>
						{/each}
					</span>
					<span class="dp-stat">
						<span class="dp-stat-val" data-testid="profile-initiative">{initiative} <InitiativeBolt kind={statusBolt(statusLabel)} /></span>
						<span class="dp-stat-label">{initiativeDice > 1 ? 'initiative dice' : 'initiative die'}</span>
					</span>
					{#if rest}
						<span class="dp-stat rest" class:capped={rest.capped} data-testid="profile-rest" title={restTitle} aria-label={restTitle}>
							<span class="dp-stat-val">
								{#if restIcon}<img class="dp-rest-icon" src={restIcon} alt="" />{/if}+{rest.restored}
							</span>
							<span class="dp-stat-label">{rest.capped ? (rest.restored === 0 ? 'rest (full)' : 'rest (capped)') : 'rest'}</span>
						</span>
					{/if}
				</div>
				<div class="dp-character">
					<span class="dp-stat status" style="--s: {statusColor}">
						<span class="dp-stat-val" data-testid="profile-status">{statusLabel} <InitiativeBolt kind={statusBolt(statusLabel)} /></span>
						<span class="dp-stat-label">status</span>
					</span>
					{#if guardian}
						<div
							class="dp-ability"
							data-testid="profile-ability"
							style:--guardian={GUARDIAN_IDENTITY[guardian]?.color ?? '#ffcf78'}
						>
							<strong>{guardian}</strong>
							<span>{ability ?? 'No special ability.'}</span>
						</div>
					{/if}
				</div>
			</div>
		</section>
	</div>
	{/if}
	{#if faceTip && !historyOpen}
		<div
			class="face-tip"
			role="tooltip"
			data-testid="die-face-tip"
			style="--tier: {TIER_COLOR[faceTip.tier]}; left: {faceTip.left}px; bottom: {faceTip.bottom}px; width: {TIP_W}px"
		>
			<span class="ft-head">
				<span class="ft-name">{TIER_LABEL[faceTip.tier]} Attack</span>
				<span class="ft-avg">avg {tipAvg}</span>
			</span>
			<span class="ft-faces">
				{#each tipFaces as value, i (i)}
					<span class="ft-face" class:zero={value === 0} data-testid="die-face">{value}</span>
				{/each}
			</span>
			{#if canDiscardDice}
				<span class="ft-hold" data-testid="die-hold-hint">
					{dieHold?.key === faceTip.key ? 'Keep holding…' : 'Press and hold the die to discard it'}
				</span>
			{/if}
		</div>
	{/if}
	</div>

<style>
	/* Fills the map-layer slot and keeps the profile board compact. */
	.composition {
		position: relative;
		width: 100%;
		height: 100%;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: flex-start;
		gap: 0.6rem;
		min-height: 0;
		padding: 0.5rem;
		animation: fade var(--m-quick) var(--ease-out) both;
	}

	/* ── View tabs (Board · History) ─────────────────────────────────── */
	.stage-tabs {
		flex: 0 0 auto;
		display: inline-flex;
		gap: 0.25rem;
		padding: 0.2rem;
		border-radius: 999px;
		background: rgba(8, 5, 16, 0.62);
		box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.14);
		pointer-events: auto;
	}
	.stage-tab {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.3rem 0.95rem;
		border: 0;
		border-radius: 999px;
		background: transparent;
		color: var(--color-fog, #9a93b0);
		font-family: var(--font-display);
		font-size: 0.78rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		cursor: pointer;
		transition: background 140ms ease, color 140ms ease;
	}
	.stage-tab.active {
		background: color-mix(in srgb, var(--accent) 34%, rgba(8, 5, 16, 0.6));
		color: #fff;
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 70%, transparent);
	}
	@media (hover: hover) and (pointer: fine) {
		.stage-tab:not(.active):hover {
			color: #fff;
		}
	}
	.stage-tab:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.tab-eye {
		display: inline-flex;
		color: #ffd27a;
	}

	@media (orientation: landscape) and (max-height: 520px) {
		.composition {
			gap: 0.35rem;
			padding: 0.3rem;
		}
		.stage-tab {
			padding: 0.2rem 0.7rem;
			font-size: 0.7rem;
		}
	}

	/* Initiative + Status sit in the dice-pool readout row, sharing the same value-over-label
	   shape (and the row's thin white dividers) as the average-attack cell beside them. */
	.dp-stat {
		display: inline-flex;
		flex-direction: column;
		align-items: center;
		gap: 0.12rem;
		padding: 0.1rem 0.62rem;
	}
	.dp-stat-val {
		font-family: var(--font-display);
		font-size: clamp(1.1rem, 3.6vh, 1.5rem);
		font-weight: 700;
		line-height: 1;
		white-space: nowrap;
		color: #fff;
		text-transform: uppercase;
	}
	.dp-stat-label {
		white-space: nowrap;
		font-size: clamp(0.58rem, 1.9vh, 0.8rem);
		letter-spacing: 0.09em;
		text-transform: uppercase;
		color: var(--color-fog, #9a93b0);
	}
	/* Rest: the game's Rest icon + the Barrier a Rest would restore now. */
	.dp-stat.rest .dp-stat-val {
		display: inline-flex;
		align-items: center;
		gap: 0.2rem;
		color: #9fd8ff;
	}
	.dp-stat.rest.capped .dp-stat-val {
		color: rgba(244, 241, 255, 0.6);
	}
	.dp-rest-icon {
		width: 1.25em;
		height: 1.25em;
		object-fit: contain;
	}
	/* Status reads in its alignment colour (green Pure → red Fallen). */
	.dp-stat.status .dp-stat-val {
		color: var(--s);
		text-shadow: 0 0 10px color-mix(in srgb, var(--s) 50%, transparent);
	}

	/* ── Dice Pool: flat in-line strip — attack-dice icons + the pool's average ──
	   rolled damage. No card chrome; thin white dividers separate each component. */
	.dice-pool {
		flex: 0 0 auto;
		max-width: 100%;
		display: flex;
		flex-direction: row;
		align-items: center;
		justify-content: center;
		font-variant-numeric: tabular-nums;
	}
	.dp-row {
		display: grid;
		grid-template-columns: max-content minmax(0, 31rem);
		justify-content: center;
		align-items: center;
		width: 100%;
	}
	.dp-combat,
	.dp-character {
		display: flex;
		align-items: center;
		justify-content: center;
		min-width: 0;
	}
	.dp-combat > * + *,
	.dp-character .status,
	.dp-ability {
		border-left: 1px solid rgba(255, 255, 255, 0.28);
	}
	.dp-ability {
		flex: 1;
		padding-left: clamp(0.45rem, 1.6cqw, 1rem);
		color: var(--color-bone, #f5f0ff);
		font-size: clamp(0.8rem, 1.55vh, 0.95rem);
		line-height: 1.35;
		text-align: left;
		text-wrap: pretty;
	}
	.dp-ability strong {
		display: block;
		margin-bottom: 0.15em;
		font: 600 0.94em/1.15 var(--font-display);
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: color-mix(in srgb, var(--guardian) 65%, white);
	}
	.dp-dice-grid {
		--dp-die-size: clamp(1.35rem, 5.4vh, 2rem);
		display: grid;
		grid-auto-rows: var(--dp-die-size);
		grid-template-columns: repeat(var(--dice-cols), var(--dp-die-size));
		gap: 0.08rem 0.16rem;
		align-items: center;
		justify-content: center;
		padding: 0.08rem 0.5rem 0.08rem 0;
		min-width: min-content;
	}
	.dp-die {
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		width: 100%;
		height: 100%;
		display: flex;
		align-items: center;
		justify-content: center;
		min-width: 0;
		min-height: 0;
		/* The stage cell turns pointer events off for all but controls; dice take hover. */
		pointer-events: auto;
		cursor: help;
		border-radius: 6px;
		outline: none;
	}
	/* Your own dice: press and hold to discard. A red ring fills while you hold. */
	.dp-die.can-discard {
		position: relative;
		cursor: pointer;
		touch-action: none;
	}
	.dp-die.can-discard img {
		pointer-events: none;
	}
	.dp-die.holding::after {
		content: '';
		position: absolute;
		inset: -4px;
		border-radius: 50%;
		pointer-events: none;
		background: conic-gradient(#ff5b6e calc(var(--hold, 0) * 360deg), rgba(255, 91, 110, 0.18) 0);
		-webkit-mask: radial-gradient(closest-side, transparent calc(100% - 4px), #000 calc(100% - 3px));
		mask: radial-gradient(closest-side, transparent calc(100% - 4px), #000 calc(100% - 3px));
	}
	.dp-die.holding img {
		opacity: calc(1 - var(--hold, 0) * 0.6);
		transform: scale(calc(1 - var(--hold, 0) * 0.12));
	}
	.ft-hold {
		font-size: 0.72rem;
		line-height: 1.25;
		color: #ff9aa6;
	}
	.dp-die.tip-open,
	.dp-die:focus-visible {
		box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.7);
	}

	/* Die-face popover: floats above the hovered die, never moves the row. */
	.face-tip {
		position: absolute;
		z-index: 20;
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		padding: 0.5rem 0.6rem 0.6rem;
		border-radius: 10px;
		border: 1px solid color-mix(in srgb, var(--tier) 60%, transparent);
		border-top: 3px solid var(--tier);
		background: linear-gradient(180deg, rgba(18, 10, 38, 0.98), rgba(8, 5, 16, 0.99));
		box-shadow: 0 12px 36px rgba(0, 0, 0, 0.6);
		pointer-events: none;
		font-variant-numeric: tabular-nums;
	}
	.ft-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.ft-name {
		font-family: var(--font-display);
		font-size: 0.82rem;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--tier);
		white-space: nowrap;
	}
	.ft-avg {
		font-size: 0.72rem;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--color-fog, #9a93b0);
		white-space: nowrap;
	}
	.ft-faces {
		display: grid;
		grid-template-columns: repeat(6, 1fr);
		gap: 0.25rem;
	}
	.ft-face {
		display: grid;
		place-items: center;
		aspect-ratio: 1;
		border-radius: 6px;
		background: color-mix(in srgb, var(--tier) 26%, rgba(8, 5, 16, 0.9));
		box-shadow: inset 0 0 0 1.5px var(--tier);
		font-family: var(--font-display);
		font-size: 1.05rem;
		color: #fff;
	}
	.ft-face.zero {
		background: rgba(8, 5, 16, 0.85);
		color: rgba(244, 241, 255, 0.5);
	}
	.dp-dice-grid:has(.dp-stat-label) {
		grid-template-columns: auto;
	}
	.dp-die img {
		width: 100%;
		height: 100%;
		object-fit: contain;
		display: block;
	}
	.dp-die-fb {
		width: 100%;
		height: 100%;
		display: grid;
		place-items: center;
		border-radius: 6px;
		background: rgba(0, 0, 0, 0.35);
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 50%, transparent);
		font-family: var(--font-display);
		font-size: clamp(0.72rem, 2.4vh, 1rem);
		color: #fff;
	}
	.dp-avg {
		display: inline-flex;
		flex-direction: column;
		align-items: center;
		gap: 0.12rem;
		padding: 0.1rem 0.62rem;
	}
	.dp-avg-val {
		font-family: var(--font-display);
		font-size: clamp(1.1rem, 3.6vh, 1.5rem);
		font-weight: 700;
		line-height: 1;
		color: #fff;
	}
	/* More damage that needs a condition ("+5 vs a monster"): not in the number above. */
	.dp-avg-extra {
		white-space: nowrap;
		font-size: clamp(0.56rem, 1.7vh, 0.74rem);
		line-height: 1.1;
		color: color-mix(in srgb, var(--accent) 55%, #fff);
	}
	.dp-avg-label {
		white-space: nowrap;
		font-size: clamp(0.58rem, 1.9vh, 0.8rem);
		letter-spacing: 0.09em;
		text-transform: uppercase;
		color: var(--color-fog, #9a93b0);
	}

	.board-area {
		position: relative;
		flex: 1 1 auto;
		min-height: 0;
		width: 100%;
		display: grid;
		place-items: center;
		/* Become a size container so the board can size itself to the largest
		   square that fits this box (both width AND height) — see .hex-wrap. */
		container-type: size;
	}
	.hex-wrap {
		position: relative;
		/* Largest square that fits the board-area in BOTH dimensions, capped by a
		   viewport-relative ceiling. Using cqw/cqh (not just width + max-height)
		   means the square actually shrinks its width to honor the available
		   height, so it never spills into the stats below on short viewports. */
		width: min(100cqw, 100cqh, clamp(300px, 82vmin, 720px));
		aspect-ratio: 1;
		display: grid;
		place-items: center;
	}
	.hex-wrap :global(.hex-grid) {
		width: 100%;
		height: 100%;
	}

	/* ── Board + monster hand. The row lives inside the board-area size container, so
	   the cards (and the board beside them) size from that box: cards to the right of
	   the board on wide boxes, under it on narrow ones. ── */
	.board-row {
		display: flex;
		flex-direction: row;
		align-items: center;
		justify-content: center;
		gap: 1.2rem;
		width: 100%;
		height: 100%;
	}
	.board-row.with-hand {
		/* Cards sit in up to 2 rows (3 cards: 2 columns), each with its Barrier strip; the
		   card width is the largest that fits the box height and 40 % of its width. */
		--mh-gap: 0.6rem;
		--mh-strip: 3.1rem;
		--card-w: min(
			170px,
			calc((100cqh - 1.6rem - var(--rows) * var(--mh-strip) - (var(--rows) - 1) * var(--mh-gap)) / var(--rows) * 0.6),
			calc((40cqw - (var(--cols) - 1) * var(--mh-gap)) / var(--cols))
		);
		--hand-w: calc(var(--cols) * var(--card-w) + (var(--cols) - 1) * var(--mh-gap));
	}
	.board-row.with-hand .hex-wrap {
		width: min(calc(100cqw - var(--hand-w) - 1.2rem), 100cqh, clamp(300px, 82vmin, 720px));
	}
	/* One card (the hand limit): the card column is as tall as the hex board beside it.
	   Board side B and card width w solve  B = 100cqw - w - gap  and  w = 0.6 * (B - e),
	   where e is the title and the Barrier strip around the card (card is 3 : 5). */
	.board-row.with-hand.single-card {
		--mh-extra: calc(1.6rem + var(--mh-strip));
		--board: min(
			calc((100cqw - 1.2rem + 0.6 * var(--mh-extra)) / 1.6),
			100cqh,
			clamp(300px, 82vmin, 720px)
		);
		--card-w: calc((var(--board) - var(--mh-extra)) * 0.6);
		--hand-w: var(--card-w);
	}
	.board-row.with-hand.single-card .hex-wrap {
		width: var(--board);
	}
	.monster-hand {
		flex: 0 0 auto;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.4rem;
		width: var(--hand-w);
	}
	.mh-title {
		font-family: var(--font-display);
		font-size: 0.78rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		white-space: nowrap;
		color: var(--color-fog, #9a93b0);
	}
	.mh-cards {
		display: grid;
		grid-template-columns: repeat(var(--cols), var(--card-w));
		gap: var(--mh-gap);
		justify-content: center;
	}
	.mh-card {
		display: flex;
		flex-direction: column;
		gap: 0.3rem;
		width: var(--card-w);
		min-width: 0;
	}
	.mh-card-art {
		width: 100%;
	}
	/* A damaged card reads damaged: a red glow behind it. */
	.mh-card.hurt .mh-card-art {
		filter: drop-shadow(0 0 6px rgba(255, 90, 90, 0.55));
	}
	.mh-barrier {
		display: flex;
		flex-direction: column;
		gap: 0.22rem;
		padding: 0.25rem 0.4rem 0.35rem;
		border-radius: 8px;
		background: rgba(8, 5, 16, 0.62);
		box-shadow: inset 0 0 0 1px rgba(159, 216, 255, 0.35);
		font-variant-numeric: tabular-nums;
	}
	.mh-card.hurt .mh-barrier {
		box-shadow: inset 0 0 0 1px rgba(255, 110, 110, 0.6);
		background: rgba(60, 10, 22, 0.7);
	}
	.mh-barrier-text {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: center;
		row-gap: 0.1rem;
		white-space: nowrap;
		line-height: 1;
		color: #fff;
	}
	.mh-barrier-k {
		margin-right: 0.35rem;
		font-size: 0.66rem;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--color-fog, #9a93b0);
	}
	.mh-barrier-text b {
		font-family: var(--font-display);
		font-size: 1.15rem;
		font-weight: 700;
		color: #9fd8ff;
	}
	.mh-card.hurt .mh-barrier-text b {
		color: #ff8a8a;
	}
	.mh-barrier-max {
		font-size: 0.82rem;
		color: rgba(244, 241, 255, 0.75);
	}
	.mh-bar {
		position: relative;
		display: block;
		height: 6px;
		border-radius: 999px;
		background: rgba(255, 255, 255, 0.12);
		overflow: hidden;
	}
	.mh-bar-fill {
		position: absolute;
		inset: 0 auto 0 0;
		border-radius: inherit;
		background: linear-gradient(90deg, #5cb8ff, #9fd8ff);
	}
	.mh-card.hurt .mh-bar-fill {
		background: linear-gradient(90deg, #d8394f, #ff8a8a);
	}

	/* Narrow (portrait) box: the cards go under the board, side by side. */
	@container (max-aspect-ratio: 1 / 1) {
		.board-row.with-hand,
		.board-row.with-hand.single-card {
			flex-direction: column;
			gap: 0.6rem;
			--card-w: min(
				130px,
				calc((100cqw - (var(--n) - 1) * var(--mh-gap)) / var(--n)),
				calc((34cqh - 1.4rem - var(--mh-strip)) * 0.6)
			);
			--hand-w: calc(var(--n) * var(--card-w) + (var(--n) - 1) * var(--mh-gap));
		}
		.board-row.with-hand .hex-wrap,
		.board-row.with-hand.single-card .hex-wrap {
			width: min(
				100cqw,
				calc(100cqh - var(--card-w) * 5 / 3 - var(--mh-strip) - 2.4rem),
				clamp(300px, 82vmin, 720px)
			);
		}
		.mh-cards {
			grid-template-columns: repeat(var(--n), var(--card-w));
		}
	}

	/* Size to the actual stage between the trait list and the leaderboard.
	   On a narrow stage, status and ability move together, never one below the other. */
	.info-slot {
		flex: 0 0 auto;
		width: min(100%, 64rem);
		container: profile-stats / inline-size;
		min-height: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: flex-start;
	}
	.info-slot > .dice-pool {
		width: 100%;
	}
	@container profile-stats (max-width: 880px) {
		.dp-stat, .dp-avg {
			padding-inline: 0.46rem;
		}
		.dp-stat-label, .dp-avg-label {
			font-size: 0.66rem;
			letter-spacing: 0.05em;
		}
		.dp-stat-val, .dp-avg-val {
			font-size: 1.2rem;
		}
		.dp-dice-grid {
			--dp-die-size: 1.55rem;
		}
	}
	@container profile-stats (max-width: 735px) {
		.dp-row {
			grid-template-columns: minmax(0, 1fr);
			gap: 0.55rem;
		}
		.dp-character {
			max-width: 34rem;
			justify-self: center;
		}
		.dp-stat.status {
			border-left: 0;
			padding-inline: 0 0.75rem;
		}
	}
	@container profile-stats (max-width: 465px) {
		.dp-row {
			gap: 0.32rem;
		}
		.dp-combat {
			display: grid;
			grid-template-columns: auto repeat(3, minmax(0, 1fr));
		}
		.dp-stat, .dp-avg {
			padding-inline: 0.15rem;
		}
		.dp-stat-val, .dp-avg-val {
			font-size: clamp(0.88rem, 4cqw, 1.12rem);
		}
		.dp-avg-extra, .dp-stat-label, .dp-avg-label {
			white-space: normal;
			text-align: center;
			font-size: clamp(0.56rem, 2.5cqw, 0.65rem);
			line-height: 1.15;
			letter-spacing: 0.02em;
		}
		.dp-stat.status {
			padding-right: 0.45rem;
		}
		.dp-ability {
			font-size: clamp(0.7rem, 3.3cqw, 0.8rem);
			line-height: 1.25;
		}
		.dp-dice-grid {
			--dp-die-size: clamp(0.82rem, 5.65cqw, 1.36rem);
			gap: 1px;
			padding-right: 0.25rem;
			min-width: 0;
		}
	}

	/* ── Spirit detail card (in-flow inside the info slot). The BODY is the scroll
	   region — header and action footer stay pinned, so a long class description
	   scrolls between them and the discard controls never cover the text. ── */
	.detail-card {
		flex: 0 1 auto;
		width: 100%;
		max-height: 100%;
		overflow: hidden;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		padding: 1rem 1.1rem;
		border-radius: 14px;
		border: 1px solid color-mix(in srgb, var(--accent) 50%, transparent);
		border-top: 3px solid var(--accent);
		background: linear-gradient(180deg, rgba(18, 10, 38, 0.98), rgba(8, 5, 16, 0.99));
		box-shadow: 0 18px 60px rgba(0, 0, 0, 0.6);
		animation: card-in var(--m-move) var(--ease-pop) both;
	}
	.dc-head {
		display: flex;
		align-items: center;
		gap: 0.6rem;
		flex-shrink: 0;
	}
	.dc-name {
		font-family: var(--font-display);
		font-size: 1.4rem;
		letter-spacing: 0.02em;
		text-transform: uppercase;
		color: #fff;
		line-height: 1.05;
		flex: 1;
		min-width: 0;
	}
	.dc-tag {
		flex-shrink: 0;
		font-family: var(--font-display);
		font-size: 0.8rem;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		padding: 3px 8px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--color-fog, #8d8aa1) 28%, transparent);
		color: var(--color-parchment, #e7e0cf);
	}
	.dc-close {
		flex-shrink: 0;
		width: 28px;
		height: 28px;
		display: grid;
		place-items: center;
		border-radius: 6px;
		border: 1px solid var(--color-mist, #3a2670);
		background: rgba(10, 7, 20, 0.6);
		color: var(--color-fog, #8d8aa1);
		font-size: 0.85rem;
		line-height: 1;
		cursor: pointer;
		transition: border-color 140ms ease, color 140ms ease;
	}
	@media (hover: hover) and (pointer: fine) {
		.dc-close:hover {
			border-color: var(--color-blood, #e05858);
			color: var(--color-blood, #e05858);
		}
	}
	.dc-close:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	.dc-body {
		display: flex;
		flex-direction: column;
		gap: 0.9rem;
		flex: 1 1 auto;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
	}
	.dc-section {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}
	.dc-label {
		font-family: var(--font-display);
		font-size: 0.8rem;
		letter-spacing: 0.16em;
		text-transform: uppercase;
		color: var(--brand-cyan, #5cdfff);
	}
	.dc-class {
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.dc-class-name {
		font-family: var(--font-display);
		font-size: 1.05rem;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--c);
	}
	.dc-desc {
		margin: 0;
		font-size: 0.95rem;
		line-height: 1.45;
		color: var(--color-parchment, #e7e0cf);
	}
	.dc-desc.muted {
		color: var(--color-whisper, #6a6680);
	}
	.dc-runes {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.dc-rune {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 4px 8px 4px 4px;
		border-radius: 999px;
		background: rgba(47, 199, 199, 0.1);
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--brand-teal, #2fc7c7) 55%, transparent);
	}
	.dc-rune img {
		width: 26px;
		height: 26px;
		object-fit: contain;
	}
	.dc-rune-fb {
		width: 26px;
		height: 26px;
		display: grid;
		place-items: center;
		border-radius: 50%;
		background: #140a24;
		font-family: var(--font-display);
		color: var(--brand-teal, #2fc7c7);
	}
	/* Wildcard awaken costs ("Any Rune") are labelled chips, not icons. */
	.dc-rune.wild {
		padding: 4px 10px;
		background: rgba(157, 77, 255, 0.12);
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--brand-violet, #9d4dff) 55%, transparent);
	}
	.dc-rune-wild {
		font-size: 1rem;
		line-height: 1;
		color: var(--brand-violet, #c89bff);
	}
	.dc-rune-label {
		font-family: var(--font-display);
		font-size: 0.82rem;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: var(--color-parchment, #e7e0cf);
	}
	.dc-rune-x {
		font-family: var(--font-display);
		font-variant-numeric: tabular-nums;
		font-size: 0.9rem;
		color: #fff;
	}
	/* Action footer — pinned under the scrolling body, hairline-separated. */
	.dc-actions {
		flex-shrink: 0;
		display: flex;
		flex-direction: column;
		gap: 0.55rem;
		padding-top: 0.7rem;
		border-top: 1px solid rgba(255, 255, 255, 0.12);
	}
	.dc-confirm-copy {
		font-size: 0.9rem;
		line-height: 1.35;
		color: var(--color-parchment, #e7e0cf);
	}
	.dc-confirm-row {
		display: flex;
		gap: 0.55rem;
	}
	.dc-confirm-row > * {
		flex: 1;
	}
	.dc-keep {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 9px 14px;
		border-radius: 8px;
		border: 1px solid rgba(255, 255, 255, 0.22);
		background: rgba(255, 255, 255, 0.04);
		color: var(--color-parchment, #e7e0cf);
		font-family: var(--font-display);
		font-size: 0.8rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		cursor: pointer;
		transition: border-color 140ms ease, background 140ms ease;
	}
	.dc-keep:not(:disabled):hover {
		border-color: rgba(255, 255, 255, 0.45);
		background: rgba(255, 255, 255, 0.08);
	}
	.dc-keep:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.dc-keep:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	/* The armed discard reads hotter than the entry button — it commits for real. */
	.dc-discard.confirm {
		background: color-mix(in srgb, var(--color-blood, #e05858) 30%, transparent);
		border-color: var(--color-blood, #e05858);
		color: #fff;
	}
	.dc-discard {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		padding: 9px 14px;
		border-radius: 8px;
		border: 1px solid color-mix(in srgb, var(--color-blood, #e05858) 55%, transparent);
		background: color-mix(in srgb, var(--color-blood, #e05858) 12%, transparent);
		color: var(--color-blood, #ff8585);
		font-family: var(--font-display);
		font-size: 0.8rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		cursor: pointer;
		transition: border-color 140ms ease, background 140ms ease, color 140ms ease;
	}
	.dc-discard:not(:disabled):hover {
		border-color: var(--color-blood, #e05858);
		background: color-mix(in srgb, var(--color-blood, #e05858) 22%, transparent);
		color: #fff;
	}
	.dc-discard:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
	.dc-discard:focus-visible {
		outline: 2px solid var(--color-blood, #e05858);
		outline-offset: 2px;
	}

	/* ── Augment "to place" tray — floated above the hex board (own seat only) ── */
	.augment-tray {
		position: absolute;
		top: 0;
		left: 0;
		right: 0;
		z-index: 2;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
	}
	.aug-tray-label {
		font-family: var(--font-display);
		font-size: 0.8rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: #d6b24a;
	}

	@keyframes fade {
		from {
			opacity: 0;
		}
		to {
			opacity: 1;
		}
	}
	@keyframes card-in {
		from {
			opacity: 0;
			transform: translateY(8px) scale(0.98);
		}
		to {
			opacity: 1;
			transform: translateY(0) scale(1);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.composition,
		.detail-card {
			animation: none;
		}
	}

	/* ── Short landscape (phone): the 40% info slot leaves the detail body a sliver,
	   so give the card more of the column and slim its chrome — the hex board
	   shrinks to make room (it's the flexible row). ── */
	@media (orientation: landscape) and (max-height: 520px) and (pointer: coarse) {
		.detail-card {
			padding: 0.6rem 0.8rem;
			gap: 0.5rem;
		}
		.dc-name {
			font-size: 1.05rem;
		}
		.dc-label {
			font-size: 0.68rem;
		}
		.dc-desc,
		.dc-confirm-copy {
			font-size: 0.82rem;
			line-height: 1.3;
		}
		.dc-body {
			gap: 0.55rem;
		}
		.dc-actions {
			padding-top: 0.45rem;
			gap: 0.4rem;
		}
		.dc-discard,
		.dc-keep {
			padding: 6px 10px;
		}
	}

	/* ── Wide screens: keep the board + info stacked (board on top, info below),
	   just bound the column width and centre it in the gutter the side floats
	   (trait list + leaderboard) leave. ── */
	@media (min-width: 1200px) and (orientation: landscape) {
		.composition {
			width: 100%;
			max-width: min(1040px, 100%);
			margin: 0 auto;
		}
	}
</style>
