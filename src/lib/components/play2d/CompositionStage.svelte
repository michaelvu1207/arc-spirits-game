<script lang="ts">
	import type { getAssetState } from '$lib/stores/assetStore.svelte';
	import type {
		DiceTier,
		PlayerProjection,
		PrivatePlayerState,
		SeatColor,
		SpectatorProjection
	} from '$lib/play/types';
	import { DICE_TIER_ORDER, MAX_ATTACK_DICE, STATUS_LADDER } from '$lib/play/types';
	import { statusAccent, storageUrl, spiritBackImageUrl, augmentIconForClass, iconPoolUrl } from './helpers';
	import { REWARD_ICON_SEMANTICS } from '$lib/play/locationInteractions';
	import { restPreview } from '$lib/play/restPreview';
	import { DICE_TIER_FACES, attackAverage, attackAverageTitle } from '$lib/play/combat';
	import { INITIATIVE_DIE_SIDES, MONSTER_HAND_LIMIT, initiativeHits } from '$lib/play/rules';
	import { TIER_COLOR } from './takeover/DieGem.svelte';
	import HexGrid from '$lib/components/HexGrid.svelte';
	import MonsterCard from './MonsterCard.svelte';
	import { onDestroy } from 'svelte';
	import { browser } from '$app/environment';
	import { PHASE_LABELS } from '$lib/play/viewV2';
	import type { BotReasoningEntry } from '$lib/play/types';
	import type { SeatReasoning } from '$lib/play/botReasoning';
	import {
		fetchSeatReasoning,
		sendPlayCommand,
		sendPlayCommandKeepalive
	} from '$lib/stores/playStore.svelte';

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
	const diceSlots = $derived(
		Array.from({ length: MAX_ATTACK_DICE }, (_, i) => diceList[i] ?? null)
	);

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
	const canDiscardDice = $derived(isMe && !busy && !!onDiscardDie);
	const DIE_HOLD_MS = 650;
	let dieHold = $state<{ key: string; progress: number } | null>(null);
	let dieHoldTimer: ReturnType<typeof setTimeout> | null = null;
	let dieHoldFrame: number | null = null;
	let dieHoldStart = 0;
	let dieHoldFired = false;
	function cancelDieHold() {
		if (dieHoldTimer !== null) clearTimeout(dieHoldTimer);
		if (dieHoldFrame !== null) cancelAnimationFrame(dieHoldFrame);
		dieHoldTimer = null;
		dieHoldFrame = null;
		dieHold = null;
	}
	function startDieHold(event: PointerEvent, key: string) {
		if (!canDiscardDice || event.button !== 0) return;
		cancelDieHold();
		dieHoldFired = false;
		dieHoldStart = performance.now();
		dieHold = { key, progress: 0 };
		const tick = (now: number) => {
			if (!dieHold || dieHoldTimer === null) return;
			dieHold = { key, progress: Math.min(1, (now - dieHoldStart) / DIE_HOLD_MS) };
			dieHoldFrame = requestAnimationFrame(tick);
		};
		dieHoldFrame = requestAnimationFrame(tick);
		dieHoldTimer = setTimeout(() => {
			dieHoldTimer = null;
			dieHoldFired = true;
			cancelDieHold();
			faceTip = null;
			onDiscardDie?.(key);
		}, DIE_HOLD_MS);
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
		if (rest.optionalExtra > 0) text += `, and Healer may restore ${rest.optionalExtra} more`;
		return text;
	});

	// ── Bot reasoning tab ──────────────────────────────────────────────────────
	// A bot seat (AI or built-in) gets a second tab with what it did each turn and why. Reading
	// is public: a seated reader is announced to the room (openReasoning / closeReasoning, no
	// game effect); spectators read without a mark. The log comes from its own route, fetched
	// while the tab is open and again whenever the room revision changes.
	const viewedIsBot = $derived(room.seats[viewedSeat]?.isBot === true);
	const viewedIsAi = $derived(room.seats[viewedSeat]?.isAi === true);
	let tab = $state<'board' | 'reasoning'>('board');
	let tabSeat = $state<SeatColor | null>(null);
	$effect(() => {
		// A new seat opens on its board; a human seat has no tabs at all.
		if (tabSeat !== viewedSeat) {
			tabSeat = viewedSeat;
			tab = 'board';
		}
		if (!viewedIsBot && tab !== 'board') tab = 'board';
	});
	const reasoningOpen = $derived(tab === 'reasoning' && viewedIsBot);

	let reasoning = $state<SeatReasoning | null>(null);
	let reasoningError = $state<string | null>(null);
	let reasoningKey = '';
	let reasoningInFlight = false;
	let reasoningAgain = false;
	async function loadReasoning(roomCode: string, seat: SeatColor) {
		if (reasoningInFlight) {
			reasoningAgain = true;
			return;
		}
		reasoningInFlight = true;
		try {
			const next = await fetchSeatReasoning(roomCode, seat);
			if (next.seat === viewedSeat) {
				reasoning = next;
				reasoningError = null;
			}
		} catch (err) {
			reasoningError = err instanceof Error ? err.message : 'Could not load the reasoning.';
		} finally {
			reasoningInFlight = false;
			if (reasoningAgain) {
				reasoningAgain = false;
				if (reasoningOpen) void loadReasoning(room.roomCode, viewedSeat);
			}
		}
	}
	$effect(() => {
		if (!browser || !reasoningOpen) return;
		const key = `${room.roomCode}:${viewedSeat}:${room.revision}`;
		if (key === reasoningKey) return;
		if (reasoning && reasoning.seat !== viewedSeat) reasoning = null;
		reasoningKey = key;
		void loadReasoning(room.roomCode, viewedSeat);
	});

	// Entries grouped by round (newest round first, entries newest first).
	const reasoningRounds = $derived.by(() => {
		const groups: { round: number; entries: BotReasoningEntry[] }[] = [];
		for (const entry of reasoning?.seat === viewedSeat ? reasoning.entries : []) {
			const last = groups.at(-1);
			if (last && last.round === entry.round) last.entries.push(entry);
			else groups.push({ round: entry.round, entries: [entry] });
		}
		return groups;
	});
	const hiddenCount = $derived(reasoning?.seat === viewedSeat ? reasoning.hiddenCount : 0);
	const hasWrittenReasons = $derived(
		reasoning?.seat === viewedSeat && reasoning.entries.some((e) => !!e.reason)
	);
	function phaseName(phase: string): string {
		return (PHASE_LABELS as Record<string, string>)[phase] ?? phase;
	}

	// Who reads this bot's reasoning now (public, from the room projection).
	const readers = $derived(
		(Object.entries(room.reasoningReaders ?? {}) as [SeatColor, SeatColor][])
			.filter(([, target]) => target === viewedSeat)
			.map(([reader]) => reader)
	);
	const otherReaderNames = $derived(
		readers.filter((r) => r !== mySeat).map((r) => room.seats[r]?.displayName ?? r)
	);
	const iAmReading = $derived(!!mySeat && readers.includes(mySeat));
	function listNames(names: string[]): string {
		if (names.length <= 1) return names[0] ?? '';
		return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
	}

	// Announce / withdraw this seat's mark. The server drops marks at each new round and when
	// the game ends; while the tab stays open the mark is announced again (once per round).
	let pageVisible = $state(!browser || document.visibilityState !== 'hidden');
	let announcedKey = '';
	let markedRoom: string | null = null;
	const wantMark = $derived(
		reasoningOpen && pageVisible && !!mySeat && mySeat !== viewedSeat && room.status === 'active'
	);
	$effect(() => {
		if (!browser) return;
		if (wantMark) {
			if (room.reasoningReaders?.[mySeat!] === viewedSeat) {
				markedRoom = room.roomCode;
				return;
			}
			const key = `${room.roomCode}:${viewedSeat}:${room.round}`;
			if (key === announcedKey) return;
			announcedKey = key;
			markedRoom = room.roomCode;
			void sendPlayCommand({ type: 'openReasoning', seatColor: viewedSeat }).catch(() => {});
		} else {
			withdrawMark();
		}
	});
	function withdrawMark() {
		announcedKey = '';
		if (!markedRoom) return;
		const code = markedRoom;
		markedRoom = null;
		sendPlayCommandKeepalive(code, { type: 'closeReasoning' });
	}
	function onVisibility() {
		pageVisible = document.visibilityState !== 'hidden';
	}
	$effect(() => {
		if (!browser) return;
		document.addEventListener('visibilitychange', onVisibility);
		window.addEventListener('pagehide', withdrawMark);
		return () => {
			document.removeEventListener('visibilitychange', onVisibility);
			window.removeEventListener('pagehide', withdrawMark);
		};
	});
	onDestroy(() => {
		if (browser) withdrawMark();
	});
</script>

<div class="composition" class:with-tabs={viewedIsBot} style="--accent: {accent}" data-testid="composition-stage" data-seat={viewedSeat} bind:this={compositionEl}>
	{#if viewedIsBot}
		<div class="stage-tabs" role="tablist" aria-label="Bot player view">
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
				class:active={tab === 'reasoning'}
				role="tab"
				aria-selected={tab === 'reasoning'}
				data-testid="reasoning-tab"
				onclick={() => (tab = 'reasoning')}
			>
				Reasoning
				{#if readers.length > 0}
					<span class="tab-eye" title={`Being read by ${listNames(readers.map((r) => (r === mySeat ? 'you' : (room.seats[r]?.displayName ?? r))))}`} aria-label="Someone is reading this">
						<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M12 5C6.5 5 2.7 9.2 1.5 12c1.2 2.8 5 7 10.5 7s9.3-4.2 10.5-7C21.3 9.2 17.5 5 12 5Zm0 11.5A4.5 4.5 0 1 1 12 7.5a4.5 4.5 0 0 1 0 9Zm0-2.3a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z"/></svg>
					</span>
				{/if}
			</button>
		</div>
	{/if}

	{#if reasoningOpen}
		<section class="reasoning" data-testid="reasoning-panel" aria-label="Bot reasoning">
			<div class="rs-readers" class:on={readers.length > 0} data-testid="reasoning-readers" aria-live="polite">
				<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 5C6.5 5 2.7 9.2 1.5 12c1.2 2.8 5 7 10.5 7s9.3-4.2 10.5-7C21.3 9.2 17.5 5 12 5Zm0 11.5A4.5 4.5 0 1 1 12 7.5a4.5 4.5 0 0 1 0 9Zm0-2.3a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z"/></svg>
				<span>
					{#if iAmReading && otherReaderNames.length > 0}
						You and {listNames(otherReaderNames)} are reading this; the other players can see that.
					{:else if iAmReading}
						You are reading this; the other players can see that.
					{:else if otherReaderNames.length > 0}
						{listNames(otherReaderNames)} {otherReaderNames.length === 1 ? 'is' : 'are'} reading this.
					{:else if mySeat && room.status === 'active'}
						Opening this tab tells the other players you are reading it.
					{:else if !mySeat}
						Public: you read as a spectator, without a mark.
					{:else}
						Nobody is reading this now.
					{/if}
				</span>
			</div>

			<div class="rs-list" data-testid="reasoning-list">
				{#if reasoning?.seat === viewedSeat && !viewedIsAi && reasoning.entries.length > 0 && !hasWrittenReasons}
					<p class="rs-note">This is a built-in bot: it writes no reasoning. Its actions are listed below.</p>
				{/if}
				{#if hiddenCount > 0}
					<p class="rs-note rs-hidden" data-testid="reasoning-hidden">
						{hiddenCount} choice{hiddenCount === 1 ? '' : 's'} of this round {hiddenCount === 1 ? 'is' : 'are'} shown after the destinations are revealed.
					</p>
				{/if}
				{#if !reasoning || reasoning.seat !== viewedSeat}
					<p class="rs-empty">{reasoningError ?? 'Loading…'}</p>
				{:else if reasoningRounds.length === 0 && hiddenCount === 0}
					<p class="rs-empty" data-testid="reasoning-empty">No turns yet.</p>
				{:else}
					{#each reasoningRounds as group (group.round)}
						<div class="rs-round">
							<h4 class="rs-round-title">Round {group.round}</h4>
							<ol class="rs-entries">
								{#each group.entries as entry (entry.revision + ':' + entry.label)}
									<li class="rs-entry" data-testid="reasoning-entry">
										<div class="rs-head">
											<span class="rs-phase">{phaseName(entry.phase)}</span>
											<span class="rs-action" class:muted={entry.redacted}>{entry.label}</span>
										</div>
										{#if entry.reason}
											<p class="rs-reason">{entry.reason}</p>
										{:else if entry.auto}
											<p class="rs-reason muted">The AI did not answer in time; the built-in bot made this move.</p>
										{/if}
									</li>
								{/each}
							</ol>
						</div>
					{/each}
				{/if}
			</div>
		</section>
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
				<HexGrid
					spirits={player?.spirits ?? []}
					spiritAssets={spiritImages}
					{backImageBySlot}
					{augmentsBySlot}
					discardMode={isMe && !busy}
					holdToDiscard={isMe && !busy}
					onDiscard={onDiscardSpirit}
				/>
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
				title="Attack dice and the average total damage of a roll"
			>
				<div class="dp-row" data-testid="scout-combat-stats">
					<div class="dp-dice-grid" aria-label="Attack dice">
						{#each diceSlots as d, i (d?.instanceId ?? `empty-${i}`)}
							<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
							<span
								class="dp-die"
								class:empty={!d}
								class:tip-open={!!d && faceTip?.key === d.instanceId}
								class:can-discard={!!d && canDiscardDice}
								class:holding={!!d && dieHold?.key === d.instanceId}
								style={d && dieHold?.key === d.instanceId ? `--hold: ${dieHold.progress}` : undefined}
								data-testid={d ? `scout-die-${d.tier}` : undefined}
								title={d ? undefined : 'Empty attack die slot'}
								aria-label={d ? `${d.label} Attack die: faces ${DICE_TIER_FACES[d.tier].join(', ')}${canDiscardDice ? '. Press and hold to discard it' : ''}` : undefined}
								aria-hidden={!d}
								tabindex={d ? 0 : undefined}
								onpointerenter={d ? (e) => e.pointerType === 'mouse' && showFaces(e, d.instanceId, d.tier) : undefined}
								onpointerleave={d
									? (e) => {
											cancelDieHold();
											if (e.pointerType === 'mouse') hideFaces(d.instanceId);
										}
									: undefined}
								onpointerdown={d ? (e) => startDieHold(e, d.instanceId) : undefined}
								onpointerup={d ? (e) => endDiePress(e, d.instanceId, d.tier) : undefined}
								onpointercancel={d ? cancelDieHold : undefined}
								oncontextmenu={d && canDiscardDice ? (e) => e.preventDefault() : undefined}
								onfocus={d ? (e) => showFaces(e, d.instanceId, d.tier) : undefined}
								onblur={d ? () => hideFaces(d.instanceId) : undefined}
							>
								{#if d}
									{#if d.imageUrl}
										<img src={d.imageUrl} alt={`${d.label} die`} loading="lazy" decoding="async" />
									{:else}
										<span class="dp-die-fb">{d.label.slice(0, 1)}</span>
									{/if}
								{/if}
							</span>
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
						<span class="dp-stat-val" data-testid="profile-initiative">{initiative}</span>
						<span class="dp-stat-label">{initiativeDice > 1 ? 'initiative dice' : 'initiative die'}</span>
					</span>
					{#if rest}
						<span class="dp-stat rest" class:capped={rest.capped} data-testid="profile-rest" title={restTitle} aria-label={restTitle}>
							<span class="dp-stat-val">
								{#if restIcon}<img class="dp-rest-icon" src={restIcon} alt="" />{/if}+{rest.restored}{#if rest.optionalExtra > 0}<span class="dp-rest-extra">+{rest.optionalExtra}</span>{/if}
							</span>
							<span class="dp-stat-label">{rest.capped ? (rest.restored === 0 ? 'rest (full)' : 'rest (capped)') : 'rest'}</span>
						</span>
					{/if}
					<span class="dp-stat status" style="--s: {statusColor}">
						<span class="dp-stat-val" data-testid="profile-status">{statusLabel}</span>
						<span class="dp-stat-label">status</span>
					</span>
				</div>
			</section>
	</div>
	{/if}
	{#if faceTip && !reasoningOpen}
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
		justify-content: center;
		gap: 1rem;
		min-height: 0;
		padding: 0.5rem;
		animation: fade 140ms ease both;
	}

	/* ── Bot view tabs (Board · Reasoning) ─────────────────────────────────── */
	.composition.with-tabs {
		justify-content: flex-start;
		gap: 0.6rem;
	}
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
		touch-action: manipulation;
		-webkit-tap-highlight-color: transparent;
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

	/* ── Reasoning panel: readers line + a list that scrolls inside the view ── */
	.reasoning {
		flex: 1 1 auto;
		min-height: 0;
		width: min(760px, 100%);
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		pointer-events: auto;
	}
	.rs-readers {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.4rem 0.75rem;
		border-radius: 8px;
		background: rgba(8, 5, 16, 0.62);
		box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.12);
		font-size: 0.85rem;
		line-height: 1.3;
		color: var(--color-fog, #9a93b0);
	}
	.rs-readers.on {
		color: #ffe2a6;
		background: rgba(60, 40, 8, 0.6);
		box-shadow: inset 0 0 0 1px rgba(255, 210, 122, 0.45);
	}
	.rs-readers svg {
		flex: 0 0 auto;
	}
	.rs-list {
		flex: 1 1 auto;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
		-webkit-overflow-scrolling: touch;
		touch-action: pan-y;
		display: flex;
		flex-direction: column;
		gap: 0.7rem;
		padding: 0.1rem 0.25rem 0.5rem 0;
	}
	.rs-note,
	.rs-empty {
		margin: 0;
		font-size: 0.85rem;
		line-height: 1.35;
		color: var(--color-fog, #9a93b0);
	}
	.rs-empty {
		padding: 1.5rem 0;
		text-align: center;
		font-family: var(--font-display);
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}
	.rs-hidden {
		padding: 0.35rem 0.6rem;
		border-radius: 6px;
		border: 1px dashed rgba(255, 255, 255, 0.2);
		font-style: italic;
	}
	.rs-round {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}
	.rs-round-title {
		margin: 0;
		font-family: var(--font-display);
		font-size: 0.78rem;
		font-weight: 400;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: var(--accent);
	}
	.rs-entries {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}
	.rs-entry {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		padding: 0.45rem 0.65rem;
		border-radius: 8px;
		background: rgba(8, 5, 16, 0.62);
		box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.1);
		border-left: 3px solid color-mix(in srgb, var(--accent) 70%, transparent);
	}
	.rs-head {
		display: flex;
		align-items: baseline;
		gap: 0.55rem;
		min-width: 0;
	}
	.rs-phase {
		flex: 0 0 auto;
		font-size: 0.66rem;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--color-fog, #9a93b0);
	}
	.rs-action {
		min-width: 0;
		font-size: 0.9rem;
		line-height: 1.3;
		color: #fff;
		overflow-wrap: anywhere;
	}
	.rs-action.muted {
		color: var(--color-fog, #9a93b0);
		font-style: italic;
	}
	/* Model text: plain text only, line breaks kept, very long words cut. */
	.rs-reason {
		margin: 0;
		font-size: 0.85rem;
		line-height: 1.4;
		color: var(--color-parchment, #e7e0cf);
		white-space: pre-line;
		overflow-wrap: anywhere;
		word-break: break-word;
	}
	.rs-reason.muted {
		color: var(--color-fog, #9a93b0);
		font-style: italic;
	}
	@media (orientation: landscape) and (max-height: 520px) {
		.composition.with-tabs {
			gap: 0.35rem;
			padding: 0.3rem;
		}
		.stage-tab {
			padding: 0.2rem 0.7rem;
			font-size: 0.7rem;
		}
		.rs-readers {
			padding: 0.25rem 0.55rem;
			font-size: 0.75rem;
		}
		.rs-entry {
			padding: 0.3rem 0.5rem;
		}
		.rs-action {
			font-size: 0.8rem;
		}
		.rs-reason {
			font-size: 0.76rem;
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
	.dp-rest-extra {
		margin-left: 0.15rem;
		font-size: 0.65em;
		color: #8ff0b0;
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
		display: flex;
		flex-wrap: nowrap;
		align-items: center;
		justify-content: center;
		max-width: 100%;
		overflow: hidden;
	}
	/* Thin white divider between every die and before the average readout. */
	.dp-row > * + * {
		border-left: 1px solid rgba(255, 255, 255, 0.28);
	}
	.dp-dice-grid {
		--dp-die-size: clamp(1.35rem, 5.4vh, 2rem);
		display: grid;
		grid-template-rows: repeat(2, var(--dp-die-size));
		grid-template-columns: repeat(5, var(--dp-die-size));
		gap: 0.08rem 0.16rem;
		align-items: center;
		justify-content: center;
		padding: 0.08rem 0.5rem 0.08rem 0;
		min-width: calc((var(--dp-die-size) * 5) + (0.16rem * 4));
	}
	.dp-die {
		display: flex;
		align-items: center;
		justify-content: center;
		min-width: 0;
		min-height: 0;
	}
	.dp-die:not(.empty) {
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
		user-select: none;
		-webkit-user-select: none;
		-webkit-touch-callout: none;
	}
	.dp-die.can-discard img {
		pointer-events: none;
		-webkit-user-drag: none;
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
	.dp-die:not(.empty):focus-visible {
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
	.dp-die.empty {
		border-radius: 6px;
		background: rgba(8, 5, 16, 0.42);
		box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.08);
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

	/* ── Bottom info slot: holds either the Dice Pool or a selected spirit's
	   details, directly under the board. Bounded height so a long detail scrolls
	   rather than shoving the board off-screen. ─────────────────────────────── */
	.info-slot {
		flex: 0 0 auto;
		width: min(640px, 98%);
		max-height: 40%;
		min-height: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: flex-start;
	}
	.info-slot > .dice-pool {
		width: 100%;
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
		animation: card-in 180ms cubic-bezier(0.22, 1.2, 0.36, 1) both;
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
		touch-action: manipulation;
		-webkit-tap-highlight-color: transparent;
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
	/* Wildcard awaken costs ("Any Rune" / "Any Relic") are labelled chips, not icons. */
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
		touch-action: manipulation;
		-webkit-tap-highlight-color: transparent;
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
		touch-action: manipulation;
		-webkit-tap-highlight-color: transparent;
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
		.info-slot {
			max-height: 60%;
		}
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
