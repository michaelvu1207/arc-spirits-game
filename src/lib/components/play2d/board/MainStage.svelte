<script lang="ts">
	/**
	 * The centre stage: it decides WHAT owns the stage right now and draws the title line over
	 * it. Each thing that can own it is a component of its own under ../stage (the awakening
	 * offers, a forced discard, the augment placement, the Abyss, the draw tray …); the layout
	 * classes they share are in ../stage/scene.css. Rules: docs/play-stage-rules.md.
	 */
	import type { AwakenDiscardRef, SpectatorProjection, SeatColor, NavigationDestination, PlayerProjection } from '$lib/play/types';
	import { RUNE_CARRY_LIMIT } from '$lib/play/types';
	import { INITIATIVE_DIE_SIDES, initiativeHits } from '$lib/play/rules';
	import { abyssAffordance } from '$lib/play/abyssAffordance';
	import { showsAugmentPlacement } from '../stage/stagePriority';
	import { NOX, PETRA, PIXIA_NAVIGATE_KIND, PIXIA_GAIN_KIND } from '$lib/play/guardians';
	import { getLocationConfig, LOCATION_ACCENT } from '$lib/play/locations';
	import { buildLocationInteractions, isMonsterFightRow, plainsFightCredit, type LocationInteraction } from '$lib/play/locationInteractions';
	import PlainsTrade from '../stage/PlainsTrade.svelte';
	import PlainsPayment, { type PlainsTarget } from '../stage/PlainsPayment.svelte';
	import type { getAssetState } from '$lib/stores/assetStore.svelte';
	import { attackDieImageUrl, classIconByName, playerRing } from '../helpers';
	import '../stage/scene.css';
	import PlayerNavigation from '../stage/PlayerNavigation.svelte';
	import SpiritWorldBoard from './SpiritWorldBoard.svelte';
	import ConfirmDestinationCircle from '../stage/ConfirmDestinationCircle.svelte';
	import DrawTray from '../stage/DrawTray.svelte';
	import CombatOverlay from '../stage/CombatOverlay.svelte';
	import LocationInteractionMenu from '../stage/LocationInteractionMenu.svelte';
	import ActionResult from '../stage/ActionResult.svelte';
	import MonsterRewards from '../stage/MonsterRewards.svelte';
	import AwakenRewardClaim from '../stage/AwakenRewardClaim.svelte';
	import AwakeningStage from '../stage/AwakeningStage.svelte';
	import AugmentPlacement from '../stage/AugmentPlacement.svelte';
	import CorruptionDiscard from '../stage/CorruptionDiscard.svelte';
	import RuneDiscard from '../stage/RuneDiscard.svelte';
	import { pendingDiceReplacement } from '$lib/play/diceReplacement';
	import DecisionCards from '../stage/DecisionCards.svelte';
	import InfiltratorSwap from '../stage/InfiltratorSwap.svelte';
	import AbyssStage, { type AbyssAction, type AbyssView, type KeepOptions } from '../stage/AbyssStage.svelte';
	import { abyssActionButtons, abyssRowNeedsMenu, monsterDeckProgress } from '../stage/abyssSurface';
	import EncounterStage from '../stage/EncounterStage.svelte';
	import { encounterTargetCards, encounterTargetSeats, encounterVoters } from '../stage/encounterSurface';
	import type { SeatAffordances } from '$lib/play/viewV2';

	export type StageTakeover = 'monster' | 'choice' | null;
	export type ActiveAction = 'rest' | 'cultivate' | 'combat' | 'reward' | null;

	interface Props {
		room: SpectatorProjection;
		mySeat: SeatColor | null;
		myPlayer: PlayerProjection | null;
		assets: ReturnType<typeof getAssetState>;
		spiritImages?: Map<string, string>;
		activeAction: ActiveAction;
		/** Navigation: can this viewer still pick/lock a destination. */
		canPick: boolean;
		playerNavigation?: boolean;
		following?: SeatColor | null;
		onChoosePlayer?: (id: string, seat: SeatColor) => void;
		navExpired: boolean;
		changingDestination?: boolean;
		lockedDestination: NavigationDestination | null;
		/** When the local player has locked (navigation still open), the chosen
		 *  destination — drives the full-screen "confirmed" zoom panel. */
		confirmedDestination?: NavigationDestination | null;
		onExitConfirmed?: () => void;
		/** True once the local player has stepped into the committed realm. */
		inRealm?: boolean;
		/** While the reveal → realm-enter choreography is playing, keep the stage clear
		 *  so the location interaction UI doesn't flash in before the zoom completes. */
		holdRealmEntry?: boolean;
		/** Another moment owns the centre (stagePriority.ts `stageMoment`): this stage stays
		 *  mounted, so staged picks survive, but is not drawn or clickable. */
		covered?: boolean;
		/** Highlighted sector (hover, keyboard focus or locked pick). */
		focusedDestination?: NavigationDestination | null;
		onHoverDestination?: (destination: NavigationDestination | null) => void;
		onSelectDestination: (destination: NavigationDestination) => void;
		onResolveInteraction: (rowIndex: number, choices: number[], costChoices: number[]) => void;
		/** Fight the monster card at this index of the player's hand (Arcane Abyss; at the Great
		 *  Plains with the payment of its Monster Fight trade). */
		onStartCombat: (handIndex: number, costChoices?: number[]) => void | Promise<unknown>;
		/** Keep one of the two revealed monster cards; resolves once the room view updates. */
		onKeepMonsterCard: (index: number, options?: KeepOptions) => void | Promise<unknown>;
		/** Draw from a monster deck (reveal 2); resolves once the room view updates. */
		onDrawMonsterCards: (difficulty: 1 | 2 | 3, permanent?: boolean, costChoices?: number[]) => void | Promise<unknown>;
		/** Claim monster-kill rewards (Arcane Abyss): picks = track indices. */
		onClaimReward: (picks: number[], choices: number[]) => void;
		/** The automatic claim of a no-choice reward failed: the rewards row offers a button. */
		rewardClaimFailed?: boolean;
		onSummon: (guid: string, replaceSlotIndex?: number) => Promise<void>;
		onDiscard: () => void;
		/** Mystic: return the current draw and draw again (one-shot per summon). */
		onRedraw: () => void;
		/** Dismiss a result/combat stage → back to the action grid. */
		onContinue: () => void;
		/** Awaken a face-down spirit; `discardRefs` names which items pay a discard
		 *  cost when the owner chose (omitted ⇒ engine auto-picks). */
		onAwaken: (slotIndex: number, discardRefs?: AwakenDiscardRef[]) => void;
		/** Discard held runes during Cleanup to get under the carry limit —
		 *  the whole staged batch commits at once (W2c). */
		onDiscardRunes: (slotIndexes: number[]) => void;
		/** 'Mountain Goat': swap one attack die with each co-located player. */
		onInfiltratorSwap: (
			swaps: { targetSeat: SeatColor; myInstanceId: string; theirInstanceId: string }[]
		) => void;
		/** Cast this Evil player's vote to attack the Good players sharing the location. */
		onAttackGroup: () => void;
		/** Hold/decline the encounter (an Evil decline cancels the group attack here). */
		onPass: () => void;
		/** Claim the Cursed Spirit corruption-stage choices during Benefits. */
		onClaimAwakenReward: (
			taintedPotential: number,
			corruptPotential: number,
			corruptRunePicks: number[],
			fallenPotential: number
		) => void;
		/** The Benefits claim asks nothing and the board is taking it: show no claim page. */
		benefitsTakenForMe?: boolean;
		/** Something the player was just given with nothing to choose: it takes the title line
		 *  for a few seconds (the board decides for how long). */
		notice?: { title: string; lines: string[] } | null;
		/** Resolve an opt-in/choice class ability card. */
		onResolveDecision: (
			decisionId: string,
			optionId: string,
			selectedInstanceIds?: string[]
		) => void;
		/** Dismiss a hand-resolved (manual) prompt. */
		onDismissManual: (id: string) => void;
		/** Confirm an awaken-sourced manual prompt: manualAwaken (flip + clear). */
		onConfirmManualAwaken?: (slotIndex: number) => void;
		/** Place a chosen Spirit Augment (class) onto a spirit (in-stage placement). */
		onPlaceAugment: (
			augmentIndex: number,
			augmentRuneId: string,
			spiritSlotIndex: number,
			className: string
		) => void;
		/** Finish augment placement — forfeit any that remain unplaced. */
		onDiscardAugments: () => void;
		/** Discard spirits by slot index (forced corruption discard) — the whole
		 *  staged batch commits at once (W2c). */
		onDiscardSpirits: (slotIndexes: number[]) => void;
		busy?: boolean;
		/** This seat's engine-computed action surface (RoomView v2). Null for
		 *  spectators / when the projection predates affordances. */
		seatAffordances?: SeatAffordances | null;
		/** Fires when a stage takeover (payment picker / armed trade) opens or
		 *  closes, so the board can park the pass-turn control meanwhile. */
		onTakeoverChange?: (view: StageTakeover) => void;
	}

	let {
		room,
		mySeat,
		myPlayer,
		assets,
		spiritImages = new Map(),
		activeAction,
		canPick,
		playerNavigation = false,
		following = null,
		onChoosePlayer,
		navExpired,
		changingDestination = false,
		lockedDestination,
		confirmedDestination = null,
		onExitConfirmed,
		inRealm = false,
		holdRealmEntry = false,
		covered = false,
		focusedDestination = null,
		onHoverDestination,
		onSelectDestination,
		onResolveInteraction,
		onStartCombat,
		onKeepMonsterCard,
		onDrawMonsterCards,
		onClaimReward,
		rewardClaimFailed = false,
		onSummon,
		onDiscard,
		onRedraw,
		onContinue,
		onAwaken,
		onDiscardRunes,
		onInfiltratorSwap,
		onAttackGroup,
		onPass,
		onClaimAwakenReward,
		benefitsTakenForMe = false,
		notice = null,
		onResolveDecision,
		onDismissManual,
		onConfirmManualAwaken,
		onPlaceAugment,
		onDiscardAugments,
		onDiscardSpirits,
		busy = false,
		seatAffordances = null,
		onTakeoverChange
	}: Props = $props();

	const myLocationConfig = $derived(
		myPlayer?.navigationDestination ? getLocationConfig(myPlayer.navigationDestination) : null
	);
	const myLocationAsset = $derived(
		myPlayer?.navigationDestination
			? (assets.gameLocations.get(myPlayer.navigationDestination) ?? null)
			: null
	);
	const myAccent = $derived(
		myLocationConfig ? (LOCATION_ACCENT[myLocationConfig.name] ?? '#8d8aa1') : '#8d8aa1'
	);
	const pendingDraw = $derived(myPlayer?.pendingDraw ?? null);
	const pendingReward = $derived(myPlayer?.pendingReward ?? null);
	const myReady = $derived(myPlayer?.phaseReady ?? false);

	// ── What the Benefits / Awakening / Cleanup steps hold for this seat (the title line reads
	// these; the pieces themselves are AwakenRewardClaim, AwakeningStage and RuneDiscard) ──
	const awakenReward = $derived(myPlayer?.pendingAwakenReward ?? null);
	const awakeningChoices = $derived(myPlayer?.pendingDecisions ?? []);
	const awakenOffers = $derived(myPlayer?.awakenOffers ?? []);
	const manualPrompts = $derived(myPlayer?.manualPrompts ?? []);
	const runeOverLimit = $derived((myPlayer?.mats ?? []).filter((r) => r.hasRune).length > RUNE_CARRY_LIMIT);

	// The board parks pass-turn while a takeover is staging a decision.
	/** The awaken payment picker is open (AwakeningStage tells us). */
	let awakenPicking = $state(false);
	let interactionArmed = $state(false);
	let showInfiltrator = $state(false);
	// The Abyss deck picker and reveal are one decision: pass-turn waits until it closes.
	let abyssView = $state<AbyssView>('home');
	const deckProgress = $derived(monsterDeckProgress(room, mySeat));

	// A full board lets a summon replace a spirit: the summon tray asks which spirit leaves. From the affordances; before they arrive, from
	// the board this seat sees.
	const summonReplace = $derived.by(() => {
		if (seatAffordances) return seatAffordances.summonReplace ?? null;
		const slots = (myPlayer?.spirits ?? []).map((s) => s.slotIndex);
		return [1, 2, 3, 4, 5, 6, 7].every((slot) => slots.includes(slot)) ? { slots } : null;
	});

	// At the Abyss a player has one battle action a round, plus a class's extra ones (Monster
	// Hunter). What is left, how a draw works and who draws first come from the server's
	// affordances; before they arrive, the same function reads the room this seat sees.
	const abyss = $derived(
		seatAffordances?.abyss ??
			(mySeat ? abyssAffordance(room as never, mySeat) : undefined) ??
			null
	);
	const abyssBattle = $derived({
		left: abyss?.battleActionsLeft ?? 0,
		total: abyss?.battleActions ?? 1,
		summonUsesOne: abyss?.summonUsesBattleAction ?? false,
		summonTaken: abyss?.summonTaken ?? false
	});
	const abyssDraw = $derived({
		reveals: abyss?.drawReveals ?? 2,
		canReturn: abyss?.canReturnDraw ?? false,
		// Draws of this visit: 1, or 2 with an active Tidal Tempo (Star Traveler gives none here).
		total: abyss?.draws ?? 1,
		left: abyss?.drawsLeft ?? 0,
		waitsOn: abyss?.drawWaitsOn
			? (room.seats[abyss.drawWaitsOn]?.displayName ?? abyss.drawWaitsOn)
			: null
	});
	// The initiative die: the sides that hit at my status.
	const myInitiative = $derived({ hits: initiativeHits(myPlayer?.statusLevel ?? 0), sides: INITIATIVE_DIE_SIDES });

	// The Abyss's own location actions (a free Arcane Abyss Summon) ride the Abyss stage as
	// ghost buttons. A plain free gain resolves in one tap; a row that needs a payment or a
	// choice opens the regular interaction menu instead.
	let abyssMenuOpen = $state(false);
	const abyssRows = $derived<LocationInteraction[]>(
		myLocationConfig?.combatOnly
			? buildLocationInteractions(myLocationAsset?.reward_rows, myLocationAsset?.name ?? undefined)
			: []
	);
	const abyssActions = $derived<AbyssAction[]>(
		abyssActionButtons({
			rows: abyssRows,
			player: myPlayer,
			affordances: seatAffordances,
			assets,
			battle: abyssBattle
		})
	);
	function runAbyssAction(key: string) {
		const row = abyssRows.find((r) => String(r.rowIndex) === key);
		if (!row || busy) return;
		if (abyssRowNeedsMenu(row, myPlayer)) abyssMenuOpen = true;
		else onResolveInteraction(row.rowIndex, [], []);
	}
	$effect(() => {
		// Leaving the Abyss (or the phase) closes the fallback menu.
		if (!myLocationConfig?.combatOnly || room.phase !== 'location') abyssMenuOpen = false;
	});

	// One price, two independent actions. Choose the target first so Back never spends
	// anything. Only the server's current-round credit can waive the second payment.
	const plainsTrade = $derived(
		buildLocationInteractions(myLocationAsset?.reward_rows, myPlayer?.navigationDestination ?? undefined)
			.find(isMonsterFightRow)
	);
	const plainsCredit = $derived(plainsFightCredit(myPlayer, room.round));
	let plainsStep = $state<'decks' | PlainsTarget | null>(null);
	let submittingPlains = $state(false);
	// A late Ocean King redirect can move Pixia while her monster is face up.
	// Keep the existing reveal playable even if the new location has no decks.
	const revealedMonster = $derived(!!myPlayer?.pendingMonsterDraw?.cards.length);
	const plainsDecks = $derived(
		(!!plainsTrade && plainsStep === 'decks') || (revealedMonster && !myLocationConfig?.combatOnly)
	);
	const plainsTarget = $derived(plainsStep && plainsStep !== 'decks' ? plainsStep : null);
	const targetCard = $derived(plainsTarget?.kind === 'fight' ? myPlayer?.monsterHand?.[plainsTarget.index] : null);
	const targetDifficulty = $derived(plainsTarget?.kind === 'draw'
		? plainsTarget.permanent ? null : plainsTarget.difficulty
		: targetCard?.permanent ? null : targetCard?.difficulty);
	const targetPaid = $derived((plainsTarget?.kind === 'fight' ? plainsCredit.fights : plainsCredit.draws) > 0);
	const targetAvailable = $derived.by(() => {
		const target = plainsTarget;
		if (!target || !plainsTrade) return false;
		const legal = seatAffordances?.locationInteractions?.find((it) => it.rowIndex === plainsTrade.rowIndex)?.plains;
		if (legal?.[target.kind] === false) return false;
		if (target.kind === 'fight') return targetCard?.id === target.cardId && targetCard.hp > 0;
		if (target.permanent) return !!room.permanentMonster && !room.permanentMonsterHeldBy;
		return !!room.monsterDecks?.some((deck) => deck.difficulty === target.difficulty && (deck.count ?? deck.total) > 0);
	});
	async function choosePlainsDraw(difficulty: 1 | 2 | 3, permanent = false) {
		if (busy || submittingPlains) return;
		if (plainsCredit.draws > 0) {
			// Keep the picker mounted through the request so a slow connection
			// doesn't flash the action menu or offer a second paid click.
			submittingPlains = true;
			try {
				await onDrawMonsterCards(difficulty, permanent);
			} finally {
				submittingPlains = false;
				if (plainsStep === 'decks') plainsStep = null;
			}
			return;
		}
		plainsStep = { kind: 'draw', difficulty, permanent };
	}
	async function confirmPlains(costChoices: number[]) {
		const target = plainsTarget;
		if (busy || submittingPlains || !target || !targetAvailable || costChoices.length !== (targetPaid ? 0 : plainsTrade?.cost.length)) return;
		submittingPlains = true;
		try {
			if (target.kind === 'draw') await onDrawMonsterCards(target.difficulty, target.permanent, costChoices);
			else await onStartCombat(target.index, costChoices);
		} finally {
			submittingPlains = false;
			if (plainsStep === target) plainsStep = null;
		}
	}
	$effect(() => {
		if (!plainsTrade || room.phase !== 'location' || myReady || myPlayer?.pendingMonsterDraw?.cards.length) plainsStep = null;
	});

	const takeover = $derived<StageTakeover>(
		abyssView !== 'home' || plainsDecks || plainsTarget
			? 'monster'
			: awakenPicking || interactionArmed || showInfiltrator ? 'choice' : null
	);
	$effect(() => {
		onTakeoverChange?.(takeover);
	});

	// ── 'Mountain Goat': Location-phase dice swap (W2d — InfiltratorSwap takeover) ──
	// The opportunity is ENGINE-OWNED (§5.4 `SeatAffordances.infiltratorSwap`,
	// voluntary so it rides beside pendingWork): present exactly when the seat has
	// an awakened, unused Infiltrator sharing a location. The client only decorates
	// seats with names/accents.
	const infiltratorWork = $derived(seatAffordances?.infiltratorSwap ?? null);
	const infiltratorTargets = $derived(
		(infiltratorWork?.targets ?? [])
			.map((t) => ({
				seat: t.seat,
				name: room.players[t.seat]?.displayName ?? t.seat,
				accent: playerRing(room, t.seat),
				dice: t.dice
			}))
			.filter((t) => t.dice.length > 0)
	);
	const canInfiltrate = $derived(
		infiltratorWork != null &&
			(infiltratorWork.myDice.length ?? 0) > 0 &&
			infiltratorTargets.length > 0
	);
	$effect(() => {
		// Auto-close the swap screen if eligibility lapses (swap done / left location).
		if (showInfiltrator && !canInfiltrate) showInfiltrator = false;
	});

	// Spectators always see the read-only destination board.
	// A decision card that is open in the Navigation phase (the "rune of your choice" a player
	// with no mat rune starts with, 2 December 2026) owns the stage before the destination pick.
	const otherDecisions = $derived((myPlayer?.pendingDecisions ?? []).filter(
		(d) => !playerNavigation || d.kind !== PIXIA_NAVIGATE_KIND
	));
	const navDecision = $derived(room.phase === 'navigation' && !!mySeat && otherDecisions.length > 0);
	const showPlayerPick = $derived(playerNavigation && !navDecision);
	const showNavBoard = $derived((room.phase === 'navigation' || !mySeat) && !navDecision && !playerNavigation);
	// The play area's real size, so the summon tray can choose the card layout that gives
	// the biggest cards (one row vs 2 x 2 …) from the space it truly has.
	let viewWidth = $state(0);
	let viewHeight = $state(0);
	let instructionHeight = $state(0);
	const drawTrayFit = $derived(
		viewWidth > 0 && viewHeight > 0
			? {
					width: viewWidth,
					// Minus the title and the spacing above / under it (top row + body gap).
					height: Math.max(0, viewHeight - instructionHeight - 28)
				}
			: null
	);

	// ── The encounter surface (who can be attacked, who has voted): stage/encounterSurface.ts ──
	const encounterWork = $derived(seatAffordances?.encounter ?? null);
	const encounterTargets = $derived(encounterTargetSeats(room, mySeat, myPlayer, encounterWork));
	const encounterTargetCardList = $derived(encounterTargetCards(room, assets, encounterTargets));
	const encounterVoterList = $derived(encounterVoters(room, mySeat, myPlayer, encounterWork));
	const myEncounterVote = $derived(myPlayer?.encounterVote ?? null);


	const replacingDice = $derived(!!pendingDiceReplacement(myPlayer));
	const needsCorruptionDiscard = $derived(
		!replacingDice && activeAction !== 'combat' && (myPlayer?.pendingCorruptionDiscard?.count ?? 0) > 0
	);
	// In the Awakening step a pending decision card comes before the augment
	// placement screen, which used to cover it (play test 2; see stagePriority.ts).
	// Petra (guardian) keeps unplaced augments as a reserve: the placement screen is offered
	// once a round, in the Awakening step, and "Keep in reserve" puts it away for that round.
	const isPetra = $derived(myPlayer?.selectedGuardian === PETRA);
	let reserveKeptRound = $state<number | null>(null);
	const reservePlaceable = $derived(
		(seatAffordances?.pendingWork?.find((w) => w.kind === 'augment')?.augments ?? []).some(
			(a) => a.eligibleSpiritSlots.length > 0
		)
	);
	const needsAugmentPlacement = $derived(
		!replacingDice && showsAugmentPlacement({
			phase: room.phase,
			activeAction,
			unplacedAugments: myPlayer?.unplacedAugments?.length ?? 0,
			pendingDecisions: myPlayer?.pendingDecisions?.length ?? 0,
			reserve: isPetra,
			reservePlaceable,
			reserveKept: reserveKeptRound === room.round
		})
	);
	const needsAbilityDecision = $derived(
		replacingDice ||
			(activeAction !== 'combat' &&
				(room.phase === 'location' || room.phase === 'encounter' || navDecision) &&
				(myPlayer?.pendingDecisions?.length ?? 0) > 0)
	);
	/** The pending monster reward asks the player something (one of several, or a rune). */
	const rewardAsks = $derived.by(() => {
		const resolved = seatAffordances?.pendingReward;
		if (!pendingReward || !resolved) return false;
		return (
			(!!(resolved.chooseOne ?? pendingReward.chooseOne) && resolved.options.length > 1) ||
			resolved.options.some((option) => option.effect === 'chooseRune')
		);
	});
	const mainInstruction = $derived.by(() => {
		if (holdRealmEntry) return '';
		if (showPlayerPick) {
			if (navExpired) return 'Revealing destinations…';
			if (changingDestination) return 'Changing player…';
			return following ? 'Following' : 'Choose a player to follow.';
		}
		if (showNavBoard) {
			if (changingDestination) return 'Changing destination…';
			if (navExpired && mySeat) return 'Revealing destinations…';
			return confirmedDestination && mySeat ? 'Destination Locked.' : 'Choose a Destination.';
		}
		if (replacingDice) return 'Attack dice full.';
		if (needsCorruptionDiscard) return 'Discard Spirits.';
		if (needsAugmentPlacement) return 'Place Augments.';
		if (needsAbilityDecision) {
			if (otherDecisions.length === 1 && otherDecisions[0].kind === PIXIA_GAIN_KIND) return 'Choose your bonus.';
			const onlyRunes = otherDecisions.every((d) => d.kind === 'runeOfChoice');
			return onlyRunes ? 'Choose a Rune.' : 'Resolve Ability.';
		}
		if (room.phase === 'encounter') {
			if (encounterTargets.length > 0) {
				return myEncounterVote === 'attack' ? 'Waiting for Allies.' : 'Choose Encounter Action.';
			}
			if (myReady) return 'Waiting for Players.';
			return 'Resolving Encounters.';
		}
		if (room.phase === 'location') {
			// No large title over a spirit draw (Michael, 2026-11-28): the tray names the bag and
			// says "Choose a spirit — N picks left" itself.
			if (pendingDraw) return '';
			// A kill's rewards are gained on the fight screen; only a real choice gets a title.
			if (activeAction === 'combat') return rewardAsks ? 'Choose a Reward.' : 'Resolve Combat.';
			if (pendingReward) return rewardAsks ? 'Choose a Reward.' : 'Rewards.';
			if (activeAction === 'rest' || activeAction === 'cultivate' || activeAction === 'reward') {
				return 'Review Result.';
			}
			if (myReady) return 'Waiting for Players.';
			if (revealedMonster) return 'Choose a Monster.';
			if (plainsDecks) return 'Choose a Deck.';
			if (plainsTarget) return targetPaid ? (plainsTarget.kind === 'fight' ? 'Fight Monster.' : 'Draw Monster.') : 'Choose 2 Runes.';
			if (myLocationConfig?.combatOnly && !abyssMenuOpen) {
				if (abyssView === 'reveal') return 'Choose a Monster.';
				if (abyssView === 'decks') return 'Choose a Deck.';
				return 'Arcane Abyss';
			}
			if (showInfiltrator) return 'Swap Dice.';
			return 'Choose an Action.';
		}
		if (room.phase === 'benefits') {
			if (myReady) return 'Waiting for Players.';
			return awakenReward && !benefitsTakenForMe ? 'Claim Benefits.' : '';
		}
		if (room.phase === 'awakening') {
			if (myReady) return 'Waiting for Players.';
			if (awakeningChoices.length > 0 || manualPrompts.length > 0) return 'Resolve Ability.';
			if (awakenOffers.length > 0) return 'Awaken Spirits.';
			return '';
		}
		if (room.phase === 'cleanup') {
			if (myReady) return 'Waiting for Players.';
			return runeOverLimit ? 'Discard Runes.' : '';
		}
		return '';
	});
</script>

<div
	class="stage"
	class:realm={inRealm}
	class:covered
	inert={covered}
	data-testid="main-stage"
	data-phase={room.phase}
>
	{#if inRealm}<div class="realm-veil" aria-hidden="true"></div>{/if}
	<div
		class="view"
		class:centered={!showNavBoard && !holdRealmEntry}
		class:follow={showPlayerPick}
		bind:clientWidth={viewWidth}
		bind:clientHeight={viewHeight}
	>
		<div
			class="main-instruction"
			class:blank={!mainInstruction && !notice}
			class:notice={!!notice}
			bind:offsetHeight={instructionHeight}
			data-testid="main-scene-instruction"
			aria-live="polite"
		>
			{#if notice}
				<span data-testid="gain-note">{notice.title}: {notice.lines.join(' ')}</span>
			{:else}
				{mainInstruction}
			{/if}
		</div>
		<div class="view-body">
			{#if holdRealmEntry}
				<!-- Reveal → realm-enter choreography is playing over the splat; hold the stage
		     clear so the location interaction UI doesn't flash in before the zoom. -->
			{:else if showPlayerPick && mySeat}
				<PlayerNavigation
					{room}
					seat={mySeat}
					{assets}
					partner={following}
					disabled={!canPick || busy || navExpired}
					onChoose={(id, seat) => onChoosePlayer?.(id, seat)}
					onChange={() => onExitConfirmed?.()}
				/>
			{:else if showNavBoard}
				{#if confirmedDestination && mySeat}
					<!-- The navigator clears to an enhanced "Going to {World}" circle hosting the
			     chosen world's still image. It measures its cell and sizes itself with
			     compassDiameter (like the compass) so it is never cropped, and falls back to
			     the plain confirmed panel when a circle won't fit. -->
					<ConfirmDestinationCircle
						destination={confirmedDestination}
						location={assets.gameLocations.get(confirmedDestination) ?? null}
						iconPool={assets.iconPool}
						accent={LOCATION_ACCENT[confirmedDestination] ?? '#8d8aa1'}
						canExit={canPick && !busy}
						onExit={() => onExitConfirmed?.()}
					/>
				{:else}
					<SpiritWorldBoard
						{room}
						{mySeat}
						selectable={canPick}
						selectedDestination={lockedDestination}
						{focusedDestination}
						onHover={onHoverDestination}
						onSelect={onSelectDestination}
						gameLocations={assets.gameLocations}
						iconPool={assets.iconPool}
						guardianAssets={assets.guardianAssets}
					/>
				{/if}
			{:else if needsCorruptionDiscard}
				<!-- The forced corruption discard, in whatever phase it is owed (a fight sets it in
				     location or encounter). -->
				<CorruptionDiscard {myPlayer} {assets} {spiritImages} {seatAffordances} {busy} {onDiscardSpirits} />
			{:else if needsAugmentPlacement}
				<!-- Spirit Augment placement: pick an augment icon, then a spirit. -->
				<AugmentPlacement
					{myPlayer}
					{assets}
					{spiritImages}
					{seatAffordances}
					{busy}
					{onPlaceAugment}
					{onDiscardAugments}
					reserve={isPetra}
					onKeepReserve={() => (reserveKeptRound = room.round)}
				/>
			{:else if needsAbilityDecision}
				<!-- W2b: decisions as ability cards — class art header, prompt headline,
				     full-width choice rows; pickers (Arcane Alchemist dice) live inside the card. -->
				<div class="scene-flow decision-flow" data-scrolls data-testid="decision-cards">
					<DecisionCards
						{myPlayer}
						{assets}
						{seatAffordances}
						{busy}
						choices={otherDecisions}
						testidPrefix="decision"
						onResolve={onResolveDecision}
					/>
				</div>
			{:else if room.phase === 'encounter'}
				{#if encounterTargets.length > 0}
					<!-- W2d: targets as guardian-portrait cards, Attack/Hold in the commit bar,
					     the unanimity requirement shown as live per-seat vote chips. Stays on
					     stage AFTER voting (readiness flips then) so the aggressor watches the
					     ally votes come in instead of a blank waiting screen. -->
					<EncounterStage
						targets={encounterTargetCardList}
						voters={encounterVoterList}
						myVote={myEncounterVote}
						{busy}
						eclipseDuel={!!encounterWork?.eclipseDuel}
						nox={myPlayer?.selectedGuardian === NOX}
						onAttack={onAttackGroup}
						onHold={onPass}
					/>
				{:else if myReady}
					<!-- The large title already says "Waiting for Players."; say it once. -->
					<span class="stage-mark" data-testid="stage-waiting" aria-hidden="true"></span>
				{:else}
					<!-- The large title already says "Resolving Encounters."; say it once. -->
					<span class="stage-mark" aria-hidden="true"></span>
				{/if}
			{:else if room.phase === 'location'}
				{#if pendingDraw}
					<div class="summon-stage">
						<DrawTray
							player={myPlayer}
							fit={drawTrayFit}
							{spiritImages}
							disabled={busy}
							replace={summonReplace}
							{onSummon}
							{onDiscard}
							{onRedraw}
						/>
					</div>
				{:else if activeAction === 'combat'}
					<div class="combat-stage">
						<CombatOverlay combats={room.combats} {mySeat} />
						<!-- The kill's rewards, inline on the fight screen: gained at once when there is
						     nothing to choose, one tap when there is (MonsterRewards). -->
						<MonsterRewards
							reward={pendingReward}
							resolved={seatAffordances?.pendingReward ?? null}
							{assets}
							{busy}
							claimFailed={rewardClaimFailed}
							onClaim={onClaimReward}
						/>
						<button
							type="button"
							class="game-btn continue"
							data-testid="combat-continue"
							onclick={() => onContinue()}
						>
							Continue
						</button>
					</div>
				{:else if pendingReward}
					<!-- A reward still waiting away from the fight screen (a reload, or a class card
					     answered first): the same inline row, by itself. -->
					<MonsterRewards
						reward={pendingReward}
						resolved={seatAffordances?.pendingReward ?? null}
						{assets}
						{busy}
						claimFailed={rewardClaimFailed}
						onClaim={onClaimReward}
					/>
				{:else if activeAction === 'rest' || activeAction === 'cultivate' || activeAction === 'reward'}
					<ActionResult result={myPlayer?.lastAction ?? null} {onContinue} />
				{:else if myReady}
					<!-- The large title already says "Waiting for Players."; say it once. -->
					<span class="stage-mark" data-testid="stage-waiting" aria-hidden="true"></span>
				{:else if plainsTarget && plainsTrade && myPlayer && !plainsDecks}
					<PlainsPayment
						target={plainsTarget}
						trade={plainsTrade}
						player={myPlayer}
						{assets}
						permanent={room.permanentMonster ?? null}
						debuff={targetDifficulty ? deckProgress[targetDifficulty].debuff : null}
						paid={targetPaid}
						available={targetAvailable}
						busy={busy || submittingPlains}
						onPay={confirmPlains}
						onBack={() => (plainsStep = plainsTarget?.kind === 'draw' ? 'decks' : null)}
					/>
				{:else if (myLocationConfig?.combatOnly && !abyssMenuOpen) || plainsDecks || revealedMonster}
					<!-- Both locations render directly in the measured stage. A shrink-wrapped
					     parent collapses the size-contained deck picker to zero height. -->
					<AbyssStage
						hand={myPlayer?.monsterHand ?? []}
						pending={myPlayer?.pendingMonsterDraw}
						decks={room.monsterDecks ?? []}
						{deckProgress}
						permanent={room.permanentMonster ?? null}
						permanentHeldBy={room.permanentMonsterHeldBy
							? (room.permanentMonsterHolders ?? [room.permanentMonsterHeldBy]).includes(mySeat as never)
								? 'your'
								: (room.permanentMonsterHolders ?? [room.permanentMonsterHeldBy]).map((seat) => room.seats[seat]?.displayName ?? seat).join(' and ')
							: null}
						drawUsed={!plainsDecks && (abyss ? abyss.drawsLeft <= 0 : myPlayer?.monsterDrawRound === room.round)}
						plains={plainsDecks ? { paid: plainsCredit.draws > 0, back: () => (plainsStep = null) } : undefined}
						battle={abyssBattle}
						draw={plainsDecks ? { reveals: 1, canReturn: true, waitsOn: null } : abyssDraw}
						initiative={myInitiative}
						barrier={myPlayer?.barrier ?? 0}
						actions={abyssActions}
						busy={busy || submittingPlains}
						onDraw={plainsDecks ? choosePlainsDraw : onDrawMonsterCards}
						onKeep={onKeepMonsterCard}
						onFight={onStartCombat}
						onAction={runAbyssAction}
						onViewChange={(view) => (abyssView = view)}
					/>
				{:else}
					<div class="location-action-view">
						<div class="location-action-body">
							{#if myLocationConfig?.combatOnly}
								<!-- An Abyss location action that needs a payment or a choice. -->
								<LocationInteractionMenu
									location={myLocationAsset}
									iconPool={assets.iconPool}
									{assets}
									player={myPlayer}
									accent={myAccent}
									{busy}
									{seatAffordances}
									onArmedChange={(armed) => (interactionArmed = armed)}
									onResolve={onResolveInteraction}
								/>
								{#if !interactionArmed}
									<button
										type="button"
										class="game-btn ghost ghost-btn"
										disabled={busy}
										data-testid="abyss-menu-back"
										onclick={() => (abyssMenuOpen = false)}>Back</button
									>
								{/if}
							{:else if showInfiltrator}
								<!-- W2d: real gem-token dice in facing rows, staged pairs, commit bar. -->
								<InfiltratorSwap
									targets={infiltratorTargets}
									myDice={infiltratorWork?.myDice ?? []}
									dieImage={(tier) => attackDieImageUrl(assets, tier)}
									classIcon={classIconByName(assets, 'Mountain Goat')}
									{busy}
									onConfirm={(swaps) => {
										onInfiltratorSwap(swaps);
										showInfiltrator = false;
									}}
									onCancel={() => (showInfiltrator = false)}
								/>
							{:else}
								{#if canInfiltrate}
									<button
										type="button"
										class="game-btn ghost infil-open"
										disabled={busy}
										data-testid="infiltrator-open"
										onclick={() => (showInfiltrator = true)}
									>
										🎴 Infiltrator — swap dice with co-located players
									</button>
								{/if}
								<LocationInteractionMenu
									location={myLocationAsset}
									iconPool={assets.iconPool}
									{assets}
									player={myPlayer}
									accent={myAccent}
									{busy}
									{seatAffordances}
									onArmedChange={(armed) => (interactionArmed = armed)}
									onResolve={onResolveInteraction}
								>
									{#snippet plains(trade)}
										{#if myPlayer}
											<PlainsTrade
												{trade} {room} {assets} {seatAffordances} {busy}
												player={myPlayer}
												onDraw={() => (plainsStep = 'decks')}
												onFight={(index) => {
													const card = myPlayer?.monsterHand?.[index];
													if (card) plainsStep = { kind: 'fight', index, cardId: card.id };
												}}
											/>
										{/if}
									{/snippet}
								</LocationInteractionMenu>
							{/if}
						</div>
					</div>
				{/if}
			{:else if room.phase === 'benefits'}
				{#if awakenReward && !benefitsTakenForMe}
					<!-- The Benefits claim, inline: one line per gain, the options of each Cursed
					     Spirit side by side (AwakenRewardClaim). -->
					<AwakenRewardClaim grants={awakenReward.grants} {assets} {busy} onClaim={onClaimAwakenReward} />
				{/if}
			{:else if room.phase === 'awakening'}
				<!-- Ability cards, the spirits that can awaken (and the locked ones), reminders;
				     a cost with a choice opens the payment picker in place. -->
				<AwakeningStage
					{myPlayer}
					{assets}
					{seatAffordances}
					{busy}
					{onAwaken}
					{onResolveDecision}
					{onDismissManual}
					{onConfirmManualAwaken}
					onPickingChange={(open) => (awakenPicking = open)}
				/>
			{:else if room.phase === 'cleanup'}
				{#if runeOverLimit}
					<!-- More runes than carry over: staged marks, then one confirm. -->
					<RuneDiscard {myPlayer} {assets} {seatAffordances} {busy} {onDiscardRunes} />
				{/if}
			{/if}
		</div>
	</div>
</div>

<style>
	/* Each phase renders exactly ONE .view. The stage is a robust full-area grid
	   that centers that view on both axes — independent of any other view's
	   layout, and with no bottom reservation pinning it upward. */
	.stage {
		width: 100%;
		height: 100%;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		place-items: center;
		min-height: 0;
		overflow: hidden;
	}
	/* Hidden under a moment: its looping animations rest too. */
	.stage.covered :global(*) {
		animation-play-state: paused !important;
	}
	.stage.covered {
		visibility: hidden;
	}
	/* A stable top row and the full remaining stage for the dial or interaction. */
	.view {
		position: relative;
		z-index: 1;
		display: grid;
		grid-template-rows: minmax(0, 1fr);
		justify-items: center;
		align-items: stretch;
		gap: 0;
		width: 100%;
		max-width: 100%;
		height: 100%;
		max-height: 100%;
		min-height: 0;
	}
	/* At larger text sizes the side columns can take most of a tablet.
	   Fit the heading to the same cell as the dial, not the whole window. */
	.view.follow,
	.view:not(.centered) {
		container-type: inline-size;
	}
	.view.follow > .main-instruction:not(.notice) {
		font-size: clamp(1rem, 5.5cqw, var(--stage-title-size, clamp(1.8rem, 3.2vw, 2.8rem)));
		white-space: normal;
		text-wrap: balance;
	}
	.view:not(.centered) > .main-instruction:not(.notice) {
		font-size: clamp(1rem, 8cqw, var(--stage-title-size, clamp(1.8rem, 3.2vw, 2.8rem)));
		padding-inline: 0;
		line-height: 1;
		white-space: normal;
		text-wrap: balance;
	}
	.main-instruction {
		position: absolute;
		inset: var(--stage-instruction-top, 0.75rem) 0 auto;
		z-index: 3;
		height: var(--stage-instruction-height, calc(var(--rune-row-slot-size, 3rem) + 2px));
		display: flex;
		align-items: center;
		justify-content: center;
		min-width: 0;
		padding-inline: 0.5rem;
		font-family: var(--font-display);
		font-size: var(--stage-title-size, clamp(1.8rem, 3.2vw, 2.8rem));
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #fff;
		text-align: center;
		line-height: 1.1;
		text-shadow: 0 2px 16px rgba(0, 0, 0, 0.45);
		pointer-events: none;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	/* What was just given (a Benefits claim with nothing to choose) takes the line for a few
	   seconds: smaller, so a whole sentence fits, and in the colour of a reward. */
	.main-instruction.notice {
		font-size: clamp(1rem, 1.9vw, 1.5rem);
		color: var(--brand-amber-soft, #ffd56a);
	}
	.main-instruction.notice > span {
		overflow: hidden;
		text-overflow: ellipsis;
		animation: notice-in var(--m-move) var(--ease-out) both;
	}
	@keyframes notice-in {
		from {
			opacity: 0;
			transform: translateY(8px);
		}
	}
	.view-body {
		--stage-content-top-inset: calc(
			var(--stage-instruction-top, 0.75rem) +
				var(--stage-instruction-height, calc(var(--rune-row-slot-size, 3rem) + 2px)) +
				var(--stage-view-gap, 1rem)
		);
		box-sizing: border-box;
		grid-row: 1;
		min-height: 0;
		width: 100%;
		height: 100%;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--stage-view-gap, 1rem);
		position: relative;
		overflow: hidden;
		--view-pad-top: var(--stage-content-top-inset);
		padding-top: var(--view-pad-top);
	}
	/* One owner at a time (rule 1). A piece that is leaving may still be playing its own exit
	   (the monster screen's cards fade for about 0.2 s), and until that ends it is still here,
	   in front of the new owner. It must not hold its place meanwhile: the new owner would be
	   drawn underneath it and jump up when it goes. So everything but the newest piece is
	   lifted out of the flow at once (it stays where it was: an absolute child of a flex box
	   is placed as if it were alone) and fades, and the new owner starts in its final place. */
	.view > .view-body > :global(:not(:last-child)) {
		position: absolute;
		/* Its percentages now count from the body's whole box, padding included: keep the
		   height it had inside the padding. */
		max-height: calc(100% - var(--view-pad-top));
		pointer-events: none;
		animation: owner-leave var(--m-quick) var(--ease-out) forwards;
	}
	@keyframes owner-leave {
		to {
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.view > .view-body > :global(:not(:last-child)) {
			animation: none;
			visibility: hidden;
		}
	}

	/* Content-sized stages (location action cards, draw tray, combat, results, decision
	   cards, offers, waiting text …): the title and the content sit together as ONE block
	   in the vertical middle of the play area. The title joins the grid flow, the content
	   row is only as tall as its content (minmax(0, max-content)), and two equal 1fr
	   rows above and below absorb the spare height. Content taller than the area gets the
	   whole remaining row and scrolls inside its own scroll region from the top, so
	   nothing is ever cut off above the scroll origin.
	   Stages that are laid out to FILL the area keep the top-pinned title: the
	   navigation board, takeovers (rack centered inside + commit bar at the bottom), the
	   Abyss scene (sized from its container), the hex-board decisions, the benefits claim
	   and the rune discard (both center their own list above a pinned commit bar). */
	.view.centered:not(
			:has(
				:global(
					.takeover,
					.board-decision,
					[data-testid='abyss-stage'],
					[data-testid='awaken-claim'],
					[data-testid='rune-discard']
				)
			)
		) {
		grid-template-rows:
			minmax(var(--stage-instruction-top, 0.75rem), 1fr) auto minmax(0, max-content)
			minmax(0, 1fr);
	}
	.view.centered:not(
			:has(
				:global(
					.takeover,
					.board-decision,
					[data-testid='abyss-stage'],
					[data-testid='awaken-claim'],
					[data-testid='rune-discard']
				)
			)
		)
		> .main-instruction {
		position: relative;
		inset: auto;
		grid-row: 2;
		box-sizing: border-box;
		width: 100%;
	}
	.view.centered:not(
			:has(
				:global(
					.takeover,
					.board-decision,
					[data-testid='abyss-stage'],
					[data-testid='awaken-claim'],
					[data-testid='rune-discard']
				)
			)
		)
		> .main-instruction.blank {
		height: 0;
	}
	.view.centered:not(
			:has(
				:global(
					.takeover,
					.board-decision,
					[data-testid='abyss-stage'],
					[data-testid='awaken-claim'],
					[data-testid='rune-discard']
				)
			)
		)
		> .view-body {
		grid-row: 3;
		--view-pad-top: var(--stage-view-gap, 1rem);
		padding-top: var(--view-pad-top);
	}
	/* Inside the realm the splat is sharp and full behind the HUD — a soft pool of
	   shade under the centered content keeps it legible against the live world
	   without hiding the surrounding scene. */
	.realm-veil {
		position: absolute;
		inset: 0;
		z-index: 0;
		pointer-events: none;
		background: radial-gradient(
			ellipse 58% 54% at 50% 52%,
			rgba(8, 5, 16, 0.62) 0%,
			rgba(8, 5, 16, 0.32) 55%,
			transparent 100%
		);
		animation: veil-in var(--m-move) var(--ease-out) forwards;
	}
	/* The HUD rises into place as the camera dollies into the realm. */
	.stage.realm .view-body {
		animation: hud-rise var(--m-scene) var(--ease-out) both;
	}
	@keyframes veil-in {
		from {
			opacity: 0;
		}
		to {
			opacity: 1;
		}
	}
	@keyframes hud-rise {
		from {
			opacity: 0;
			transform: translateY(14px) scale(0.98);
		}
		to {
			opacity: 1;
			transform: translateY(0) scale(1);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.realm-veil,
		.stage.realm .view-body {
			animation-duration: 1ms;
			animation-delay: 0ms;
		}
	}
	.view-body :global(.board) {
		width: 100%;
		align-self: center;
	}
	.view-body :global([data-testid='confirmed-destination']),
	.view-body :global([data-testid='monster-reward-menu']),
	.view-body :global([data-testid='abyss-stage']),
	.view-body :global([data-testid='draw-tray']),
	.view-body :global([data-testid='action-result']),
	.view-body :global([data-testid='awaken-claim']),
	.view-body :global([data-testid='awakening-actions']),
	.view-body :global([data-testid='rune-discard']),
	.view-body :global([data-testid='decision-cards']),
	.view-body :global([data-testid='augment-placement']),
	.view-body :global([data-testid='corruption-discard']),
	.view-body :global([data-testid='infiltrator-swap']),
	.view-body :global([data-testid='combat-overlay']) {
		box-sizing: border-box;
		max-height: 100%;
		min-height: 0;
	}
	/* Takeover-rooted views (monster rewards, infiltrator swap) scroll inside their
	   own rack column — they are NOT in this overflow list. */
	.view-body :global([data-testid='confirmed-destination']),
	.view-body :global([data-testid='draw-tray']),
	.view-body :global([data-testid='action-result']),
	.view-body :global([data-testid='awaken-claim']),
	.view-body :global([data-testid='awakening-actions']) {
		overflow-y: auto;
		overscroll-behavior: contain;
		-webkit-overflow-scrolling: touch;
		touch-action: pan-y;
	}
	/* A row of ability cards scrolls inside the stage (the column itself is scene.css). */
	.decision-flow {
		touch-action: pan-y;
		gap: clamp(0.6rem, 1.6vh, 1rem);
		overflow-y: auto;
		overscroll-behavior: contain;
		-webkit-overflow-scrolling: touch;
	}
	.location-action-view {
		box-sizing: border-box;
		width: 100%;
		height: 100%;
		min-height: 0;
		max-height: 100%;
		display: flex;
		flex-direction: column;
		align-items: stretch;
		justify-content: center;
		overflow: hidden;
	}
	.location-action-body {
		width: 100%;
		height: 100%;
		min-height: 0;
		max-height: 100%;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--stage-card-gap, 0.85rem);
		overflow: hidden;
	}
	.location-action-body :global(.int-scroll) {
		flex: 1 1 auto;
		align-self: stretch;
	}
	/* An empty marker for a stage whose only message is the large title (kept for tests). */
	.stage-mark {
		display: block;
		width: 1px;
		height: 1px;
	}
	.summon-stage {
		width: 100%;
		height: 100%;
		min-height: 0;
		max-height: 100%;
	}
	.infil-open {
		margin-bottom: 0.8rem;
	}
	.combat-stage {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.9rem;
		width: min(560px, 100%);
		max-height: 100%;
		min-height: 0;
	}
	/* The fight panel gives way (it scrolls inside); the rewards row and Continue keep
	   their height, so neither is ever squeezed onto the other. */
	.combat-stage > :global([data-testid='combat-overlay']) {
		flex: 0 1 auto;
		min-height: 0;
		overflow-y: auto;
	}
	.combat-stage > :global([data-testid='monster-reward-menu']),
	.combat-stage > .continue {
		flex: 0 0 auto;
	}

	@media (orientation: landscape) and (max-height: 520px) and (pointer: coarse) {
		.view {
			gap: 0;
		}
		.view-body {
			gap: var(--stage-view-gap, 0.55rem);
		}
		.main-instruction {
			font-size: var(--stage-title-size, 1.15rem);
			line-height: 1;
		}
		.location-action-body {
			gap: 0.45rem;
		}
		.infil-open {
			margin-bottom: 0.35rem;
		}
		.combat-stage {
			gap: 0.55rem;
			width: min(460px, 100%);
		}
	}
	@media (orientation: landscape) and (max-height: 520px) {
		.decision-flow {
			gap: 0.45rem;
		}
	}
</style>
