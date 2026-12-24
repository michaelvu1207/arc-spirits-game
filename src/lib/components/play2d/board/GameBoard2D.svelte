<script lang="ts">
	/**
	 * The game board: the whole /play screen of a running game.
	 *
	 * It holds what belongs to the screen as a whole: which player is looked at, what is being
	 * sent to the server, the walk from navigation into a realm (reveal, dive, splat), who owns
	 * the centre (stagePriority.ts), and when a step is passed for the player. What is DRAWN is
	 * in the pieces around it: BoardTopBar, PhaseRail, and inside BoardFrame's three columns
	 * the SeatColumn, MainStage (or a player's CompositionStage) with PassTurn under it, and
	 * the Leaderboard; then the overlays of a moment
	 * (RealmEnter, DestinationReveal, GameStartCutscene). Listening-only logic sits beside it:
	 * boardSounds.svelte.ts, sceneInput.ts, locationContent.ts, ../hud/infoContext.ts.
	 */
	import { onDestroy } from 'svelte';
	import { stageMoment } from '../stage/stagePriority';
	import { latestSeatCombat } from '../stage/combatReport';
	import { browser, dev } from '$app/environment';
	import { sendPlayCommand, applyOptimistic, getPlayState, concedePlaySeat } from '$lib/stores/playStore.svelte';
	import { getAssetState } from '$lib/stores/assetStore.svelte';
	import type {
		AwakenDiscardRef,
		GameCommand,
		MemberRole,
		NavigationDestination,
		SeatColor,
		SpectatorProjection
	} from '$lib/play/types';
	import { RUNE_CARRY_LIMIT, isEvilAlignment } from '$lib/play/types';
	import { monsterFightsLeft } from '$lib/play/locationInteractions';
	import { abyssAffordance } from '$lib/play/abyssAffordance';
	import { buildMonsterRewards } from '$lib/play/monsterRewards';
	import type { NavigationPowerId } from '$lib/play/navigationPowers';
	import {
		navigationPowerAccess,
		navigationPowerChoice,
		type NavigationPowerFlow
	} from '$lib/play/navigationPowerView';
	import SeatColumn from '../seat/SeatColumn.svelte';
	import NavigationPowerStage from '../stage/NavigationPowerStage.svelte';
	import { LOCATION_ACCENT, splatFor } from '$lib/play/locations';
	import { fixedGainLabel, spiritImageMap, playerRing, storageUrl } from '../helpers';
	import BoardTopBar from './BoardTopBar.svelte';
	import PhaseRail from './PhaseRail.svelte';
	import PassTurn from './PassTurn.svelte';
	import BoardFrame from './BoardFrame.svelte';
	import RealmEnter, { measurePortal, type PortalGeometry } from './RealmEnter.svelte';
	import { watchBoardSounds, watchSceneMusic } from './boardSounds.svelte';
	import { sceneInputSurface } from './sceneInput';
	import { locationHasContent } from './locationContent';
	import InfoLegend from '../hud/InfoLegend.svelte';
	import { infoContextFor } from '../hud/infoContext';
	import Leaderboard from '../hud/Leaderboard.svelte';
	import type { NavigationSceneControls } from './navigationSceneControls';
	import MainStage, { type ActiveAction } from './MainStage.svelte';
	import CompositionStage from '../seat/CompositionStage.svelte';
	import DestinationReveal from '../stage/DestinationReveal.svelte';
	import GameStartCutscene from '../stage/GameStartCutscene.svelte';
	import SplatBackground from '../shell/SplatBackground.svelte';
	import { prefersReducedData } from '$lib/play/dataSaver';
	import { getGraphicsSettings } from '$lib/stores/graphicsSettings.svelte';
	import { pulseHaptic } from '$lib/stores/accessibilitySettings.svelte';
	import BagViewer from '../seat/BagViewer.svelte';
	import DebugPanel from '../hud/DebugPanel.svelte';
	import SummonFxLayer from './SummonFxLayer.svelte';
	import PostGameView from '../hud/PostGameView.svelte';
	import GuidedCoach from '../hud/GuidedCoach.svelte';
	import GameChat from '../hud/GameChat.svelte';
	import { stopMusic, playSfx } from '$lib/stores/gameAudio.svelte';

	const playState = getPlayState();


	interface Member {
		id: string | null;
		role: MemberRole;
		seatColor: SeatColor | null;
		displayName: string | null;
	}

	interface Props {
		room: SpectatorProjection;
		member: Member;
		assets: ReturnType<typeof getAssetState>;
		behindRotateGate?: boolean;
		/** Copy the link that opens this game (the page knows it: a private room's link is an
		 *  invitation); true when copied. Absent where the room has no link to give. */
		onCopyGameLink?: (() => Promise<boolean>) | null;
	}

	let { room, member, assets, behindRotateGate = false, onCopyGameLink = null }: Props = $props();
	const e2eMode = browser && new URLSearchParams(window.location.search).has('e2e');
	const forceStartCutscene =
		(dev || e2eMode) && browser && new URLSearchParams(window.location.search).has('showStartCutscene');
	const forceDestinationReveal =
		(dev || e2eMode) && browser && new URLSearchParams(window.location.search).has('showDestinationReveal');

	let pendingAction = $state<string | null>(null);
	let actionError = $state<string | null>(null);
	let settingsOpen = $state(false);
	let infoOpen = $state(false);
	let chatOpen = $state(false);
	let bagOpen = $state(false);
	let concedeArmed = $state(false);
	/** Which action sub-view the central stage is showing (null = the action grid). */
	let activeAction = $state<ActiveAction>(null);
	// Presentation only. Keep one completion marker per scene in this tab, never
	// the invitation code, combat log or a copy of the player's board.
	function tabMarker(key: string): string | null {
		try {
			return browser ? sessionStorage.getItem(key) : null;
		} catch {
			return null;
		}
	}
	function rememberInTab(key: string, value: string) {
		try {
			sessionStorage.setItem(key, value);
		} catch {
			// Blocked storage or quota: the in-memory guard still works.
		}
	}

	const mySeat = $derived(member.seatColor);
	const isHost = $derived(member.role === 'host');
	const myPlayer = $derived(mySeat ? (room.players[mySeat] ?? null) : null);
	const busy = $derived(pendingAction !== null);
	// This seat's engine-computed action surface (RoomView v2 affordances, threaded
	// over both the WS and HTTP transports). Null until the server ships it.
	const myAffordances = $derived(mySeat ? (playState.affordances[mySeat] ?? null) : null);
	const guidePendingKind = $derived(myAffordances?.pendingWork?.[0]?.kind ?? null);
	// A stage takeover (awaken payment / armed trade) is staging a decision — park
	// the pass control so "I'm done" can't race a half-built selection.
	let stageTakeoverOpen = $state(false);

	const spiritImages = $derived(spiritImageMap(assets.spiritAssets));

	async function concedeRankedSeat() {
		if (busy || boardCovered || !mySeat || room.status !== 'active') return;
		if (!concedeArmed) {
			concedeArmed = true;
			return;
		}
		pendingAction = 'concede';
		try {
			await concedePlaySeat();
			actionError = 'Seat conceded. A disclosed server bot now completes the live match; you may spectate.';
			settingsOpen = false;
		} catch (cause) {
			actionError = cause instanceof Error ? cause.message : 'Could not concede this ranked seat.';
		} finally {
			pendingAction = null;
			concedeArmed = false;
		}
	}

	// ── Composition view: replace the MainStage content with a player's 7-hex board ──
	// viewedSeat = null → normal stage; a seat → that player's composition fills the
	// main stage. Opened (and hidden) by clicking that player in the leaderboard — there
	// is no back button. The pending action state lives here and MainStage is stateless,
	// so the stage is restored exactly when viewedSeat clears.
	let viewedSeat = $state<SeatColor | null>(null);
	const viewingProfile = $derived(viewedSeat !== null);
	// While viewing, the LEFT trait list reflects the viewed player; otherwise it's mine.
	const traitPlayer = $derived(viewedSeat ? (room.players[viewedSeat] ?? null) : myPlayer);
	function scoutSeat(seat: SeatColor) {
		viewedSeat = viewedSeat === seat ? null : seat;
		// On mobile the three columns are full-width swipe pages; the composition fills
		// the Stage page (the middle one). Tapping a player on the Leaderboard page
		// auto-swipes to the Stage so their board is actually visible.
		if (viewedSeat) frame?.showStage();
	}

	// Drop back to the action grid whenever we leave the Location phase.
	$effect(() => {
		if (room.phase !== 'location') activeAction = null;
	});

	// A group Encounter (PvP) combat resolves as the phase flips to 'location' (it's
	// driven by the unanimous vote, not a "start" click), so surface its CombatOverlay
	// the same way monster fights do: flag activeAction='combat' the first time a fresh
	// pvp combat involving my seat appears. continueAction() marks it seen so the
	// lingering combat doesn't re-open for the rest of the round.
	const lastCombat = $derived(latestSeatCombat(room.combats, mySeat));
	const myPvpCombat = $derived(lastCombat?.kind === 'pvp' ? lastCombat : null);
	const encounterKey = 'asp:last-encounter';
	let dismissedEncounter = $state(tabMarker(encounterKey));
	// The same encounter can arrive in later revisions. A new game can
	// reuse a seeded combat id, and another seat has its own result to read.
	const encounter = $derived(
		myPvpCombat ? JSON.stringify([room.gameId, room.round, mySeat, myPvpCombat.id]) : null
	);
	$effect(() => {
		if (
			encounter &&
			encounter !== dismissedEncounter &&
			room.phase === 'location' &&
			activeAction === null &&
			!myPlayer?.pendingDraw &&
			!myPlayer?.pendingReward
		) {
			activeAction = 'combat';
		}
	});

	const navOpen = $derived(room.phase === 'navigation' && !room.revealedDestinations);
	// One clock for both layouts and the controls. At zero the last projection
	// can still be "navigation" while we wait for the server's reveal.
	const navDeadline = $derived(
		navOpen ? (room.navigationDeadline ?? room.phaseDeadline ?? null) : null
	);
	let navNow = $state(playState.serverNow());
	$effect.pre(() => {
		if (navDeadline == null) return;
		const tick = () => { navNow = playState.serverNow(); };
		tick();
		const timer = setInterval(tick, 200);
		document.addEventListener('visibilitychange', tick);
		return () => {
			clearInterval(timer);
			document.removeEventListener('visibilitychange', tick);
		};
	});
	const navRemainingMs = $derived(
		navDeadline == null ? null : Math.max(0, navDeadline - navNow)
	);
	const navExpired = $derived(navRemainingMs === 0);

	// Defensive: a seated player must never be stranded on the composition view while
	// they owe a turn-blocking action. The destination picker, draw tray, reward menu
	// and combat overlay all live in MainStage, which the inline view unmounts — and
	// there is no back button, so snap back to the main stage the instant an obligation
	// appears. Spectators (no seat) may keep browsing freely.
	$effect(() => {
		if (!mySeat) return;
		if (
			navOpen ||
			myPlayer?.pendingDraw ||
			myPlayer?.pendingReward ||
			(room.phase === 'cleanup' && myPlayer?.pendingCorruptionDiscard) ||
			activeAction !== null ||
			powerChoice !== null
		) {
			viewedSeat = null;
		}
	});

	// Forced corruption discard + Spirit Augment placement render IN-STAGE (inside
	// MainStage's view), prioritized there ahead of the phase content — no floating
	// overlay here. The auto-pass / scout-view gates below still key off the raw
	// pendingCorruptionDiscard / unplacedAugments state.

	// Navigation is interactive whenever it's open — clicking a card locks it in,
	// clicking the locked card unlocks, clicking another switches the choice.
	const hasPowerWork = $derived((myPlayer?.pendingPowerDrafts?.length ?? 0) > 0 || (myPlayer?.navigationPowerOffers?.length ?? 0) > 0 || !!myPlayer?.pendingNavigationTrade);
	const canPickDestination = $derived(navOpen && !navExpired && !!mySeat && !hasPowerWork && !busy);
	// Re-read time at input, including the gap before the next timer tick or
	// the first click after the browser has suspended a background tab.
	function canSubmitDestination() {
		return canPickDestination && !boardCovered &&
			(navDeadline == null || playState.serverNow() < navDeadline);
	}
	// Show the map immediately while changing a selection. Keep the authoritative
	// lock intact until the reply so a rejection restores the panel even offline.
	const lockedDestination = $derived(
		pendingAction === 'unlock' ? null : (myPlayer?.pendingDestination ?? null)
	);
	// The local player has locked a destination (navigation still open) → show the
	// full-screen "confirmed" zoom panel instead of the carousel, with a back-out.
	const myConfirmedDestination = $derived(
		navOpen && mySeat && lockedDestination && room.navigation[mySeat]?.locked
			? lockedDestination
			: null
	);

	// ── Splat background ───────────────────────────────────────────────────
	const graphics = getGraphicsSettings();
	// Skip the WebGL splat when the player disabled it (Settings → Background → Off)
	// OR on metered/slow/Data-Saver connections — the board is fully playable with
	// just the radial-gradient base background. prefersReducedData() returns false
	// conservatively where the Network Information API is unavailable (Safari/Firefox).
	// Reactive so toggling the in-game setting starts/stops the renderer live.
	const showSplat = $derived(!e2eMode && graphics.splatEnabled && !prefersReducedData());

	// Each destination maps to a Gaussian-splat world (static .spz under /splats);
	// the map + defaults are the single source of truth in locations.ts (splatFor).
	// Before a destination is picked, the default (sunset valley) shows.
	// Follow the local player's pick the moment they lock it in (pendingDestination),
	// then the committed destination keeps it steady through every later phase.
	const activeDestination = $derived(
		(myPlayer?.pendingDestination ??
			myPlayer?.navigationDestination ??
			null) as NavigationDestination | null
	);
	// Browsing the carousel, the world under the cursor previews as a live "portal";
	// null clears the preview back to the locked / committed pick.
	let hoveredDestination = $state<NavigationDestination | null>(null);
	let pendingPowerDestination = $state<NavigationDestination | null>(null);
	// The carousel unmounts on commit, and a disabled card never fires mouseleave, so
	// clear the hover whenever the pick UI closes — otherwise a stale hover bleeds a
	// phantom "Live" portal into the next navigation round.
	$effect(() => {
		if (!canPickDestination) hoveredDestination = null;
	});
	// The local player has stepped *into* the realm once the round leaves navigation
	// with a committed destination — the splat stops being wallpaper and becomes the
	// stage (sharp + dollied in). Spectators always stay in the browsing view.
	const inRealm = $derived(
		!!mySeat &&
			(room.phase === 'location' ||
				room.phase === 'encounter' ||
				room.phase === 'benefits' ||
				room.phase === 'awakening' ||
				room.phase === 'cleanup')
	);
	// Spectators can't hover or lock a pick, so frame the busiest realm for them — one
	// card always reads as the live window and the splat shows a real world.
	const spectatorFocus = $derived.by<NavigationDestination | null>(() => {
		if (mySeat) return null;
		let best: NavigationDestination | null = null;
		let most = 0;
		for (const [dest, occ] of Object.entries(room.locationOccupancy ?? {})) {
			const n = (occ as SeatColor[]).length;
			if (n > most) {
				most = n;
				best = dest as NavigationDestination;
			}
		}
		return best;
	});
	// One shared "browse focus" so the open portal card and the splat always agree on
	// which world is live: hover → locked pick → committed → (spectator) busiest realm.
	const browseFocus = $derived(
		hoveredDestination ?? lockedDestination ?? activeDestination ?? spectatorFocus
	);
	// Browse → the shared focus; inside the realm → lock onto the committed destination.
	// Drives per-scene music (navigation music ignores the destination, so hovering the
	// carousel never changes the soundtrack — only the realm phases do).
	const focusDestination = $derived(inRealm ? activeDestination : browseFocus);
	// ── Navigation → realm presentation choreography (client-only) ─────────────
	// The engine reveals destinations and steps into the location phase in a single
	// atomic transition. We replay it as an ordered beat for the local view so the
	// player reads it as: confirmation panel → "who went where" reveal → realm-enter
	// flourish (the splat finally dollies in) → location interaction.
	//   'idle'   — normal play (carousel / confirmed panel / location UI)
	//   'reveal' — the "Destinations Revealed" overlay (rendered from a frozen snapshot)
	//   'enter'  — the iris + "Entering {Realm}" flourish while the splat zooms in
	let revealSeq = $state<'idle' | 'reveal' | 'enter'>('idle');
	// Occupancy frozen at the instant of reveal so the overlay can never blank out if the
	// room advances underneath it.
	let revealOccupancy = $state<SpectatorProjection['locationOccupancy']>({});
	let enteredRealm = $state<string | null>(null);
	let enterTimer: ReturnType<typeof setTimeout> | null = null;
	// ── Portal-dive geometry ───────────────────────────────────────────────────
	// The realm-enter dive (RealmEnter) grows a world-filled circle from the navigator's centre
	// out past the screen edges. Its origin is measured from the stage cell the instant the
	// enter beat begins (the cell is still mounted under the reveal overlay).
	let stageCellEl = $state<HTMLDivElement | null>(null);
	let portal = $state<PortalGeometry>({ cx: 0, cy: 0, hole0: 0, coverR: 0 });


	// ── Backdrop world continuity ─────────────────────────────────────────────
	// The full-screen splat follows the MUSIC-continuity rule (see watchSceneMusic in boardSounds.svelte.ts):
	// it shows the world the local player is engaged with and only CHANGES when they lock a
	// NEW destination. So it never snaps back to the neutral wallpaper when the navigation
	// phase re-opens between rounds, and backing out of a pick ("Change selection") leaves
	// the backdrop untouched. Swiping the carousel never swaps it — only a deliberate lock
	// does (which fires the splat's own world-switch warp). Before anyone has committed
	// (round 1) it's the default wallpaper. Through browse/confirm it stays a blurred
	// wallpaper; it sharpens and dollies in only on the realm-enter dive. The confirm
	// CIRCLE uses a sharp still from the same world, not a second WebGL context.
	let navSplatDestination = $state<NavigationDestination | null>(null);
	$effect(() => {
		if (room.status !== 'active') {
			navSplatDestination = null; // fresh game → reset to the default wallpaper
			return;
		}
		// Inside the realm the backdrop IS the committed world — record it so it carries
		// through cleanup and into the next navigation phase. A fresh lock during
		// navigation moves the backdrop to that world at once; unlock leaves it put.
		if (inRealm && activeDestination) navSplatDestination = activeDestination;
		else if (lockedDestination) navSplatDestination = lockedDestination;
	});
	// In the realm the committed destination is authoritative (no one-frame latch lag);
	// during navigation the sticky backdrop drives it; spectators frame the busiest realm.
	const splatFocus = $derived(
		inRealm ? activeDestination : mySeat ? navSplatDestination : spectatorFocus
	);
	const splatSrc = $derived(splatFor(splatFocus as NavigationDestination | null));
	// Zoom (dolly-in) + full sharpness happen only during the 'enter' flourish and once
	// settled inside the realm — NOT while merely confirmed or during the reveal overlay,
	// so the "zoom into the new world" beat lands AFTER the destinations are revealed.
	const splatZoomed = $derived(revealSeq === 'enter' || (revealSeq === 'idle' && inRealm));
	const splatPush = $derived(splatZoomed ? 1 : 0);
	// Wallpaper blur while browsing/confirming (the confirm circle owns the chosen-world
	// preview now); sharp once zoomed in.
	const splatBlur = $derived(splatZoomed ? 0 : mySeat ? 13 : 8);

	// ── navView: a single derived presentation state, computed PURELY from existing
	// flags (no new server state). First match wins (priority order matters). This is the
	// canonical mapping for which navigator-area view the local player sees.
	//   'reveal' — DestinationReveal overlay beat (frozen "who went where" snapshot)
	//   'enter'  — iris + dolly flourish (main splat push→1)
	//   'realm'  — committed, inside location/encounter/cleanup (splat sharp + dollied)
	//   'confirm'— locked a pick, navigation still open (the confirm circle)
	//   'browse' — carousel / compass (or spectator wallpaper)
	const navView = $derived<'browse' | 'confirm' | 'reveal' | 'enter' | 'realm'>(
		revealSeq === 'reveal'
			? 'reveal'
			: revealSeq === 'enter'
				? 'enter'
				: inRealm
					? 'realm'
					: myConfirmedDestination
						? 'confirm'
						: 'browse'
	);

	// ── Scene music (boardSounds.svelte.ts) ─────────────────────────────────────
	watchSceneMusic(() => ({
		room,
		inRealm,
		activeDestination,
		focusDestination: focusDestination as NavigationDestination | null,
		inCombat: activeAction === 'combat'
	}));

	// ── Game-start cutscene ──────────────────────────────────────────────────
	// A one-shot "here are your spirits — good luck" overlay shown once per game,
	// to seated players, the first time navigation opens (round 1). Remember
	// only the last completed opening in this tab, not a history of rooms.
	const openingKey = 'asp:last-opening';
	let showStartCutscene = $state(false);
	let cutsceneShownFor = $state<string | null>(null);
	function finishOpening() {
		showStartCutscene = false;
		if (!cutsceneShownFor || forceStartCutscene) return;
		rememberInTab(openingKey, cutsceneShownFor);
	}
	const myGuardianName = $derived(mySeat ? (room.seats[mySeat]?.selectedGuardian ?? null) : null);
	const myGuardianIcon = $derived(
		myGuardianName
			? storageUrl(assets.guardianAssets.get(myGuardianName)?.icon_image_path ?? null)
			: null
	);
	$effect(() => {
		if (
			!mySeat || !room.gameId || room.status !== 'active' ||
			(e2eMode && !forceStartCutscene) || room.round !== 1 ||
			room.phase !== 'navigation' || room.revealedDestinations
		) {
			showStartCutscene = false;
			return;
		}
		const key = room.gameId + ':' + mySeat;
		if (cutsceneShownFor === key || !myPlayer?.spirits?.length) return;
		cutsceneShownFor = key;
		// A returning player may already have committed a destination from
		// another device. Never cover an active selection with the first-run show.
		const seen = !!room.navigation[mySeat]?.locked || tabMarker(openingKey) === key;
		showStartCutscene = forceStartCutscene || !seen;
	});

	// ── Who owns the centre of the screen ───────────────────────────────────────
	// A Power screen the player opened from the held-Powers list (trade, gain a Power). The
	// game opens the others itself (a draft, an offer, a trade offer, a destination pick).
	let powerFlow = $state<NavigationPowerFlow | null>(null);
	const powerAccess = $derived(navigationPowerAccess(room, mySeat));
	$effect(() => {
		// The step moved on, or the trade/purchase is no longer possible: close the screen.
		if (
			(powerFlow === 'trade' && !powerAccess.tradeEnabled) ||
			(powerFlow === 'acquire' && !powerAccess.canAcquire)
		) {
			powerFlow = null;
		}
	});
	const powerChoice = $derived(
		navigationPowerChoice(room, mySeat, { destination: pendingPowerDestination, flow: powerFlow })
	);
	function closePowerChoice() {
		powerFlow = null;
		pendingPowerDestination = null;
	}
	// The starting-spirits show, the destination reveal, the dive into the realm and a Power
	// choice each take the whole centre. ONE owns it at a time and the others wait their turn
	// (stagePriority.ts) — none is drawn on top of another.
	const moment = $derived(
		stageMoment({
			startCutscene: showStartCutscene && !!myPlayer,
			destinationReveal: revealSeq === 'reveal' || forceDestinationReveal,
			realmEnter: revealSeq === 'enter' && !!enteredRealm,
			powerChoice: powerChoice !== null
		})
	);
	// These animations are siblings of the HUD. In particular the portal is
	// transparent to pointer events: without inert, a tap during the dive can
	// pass the turn before any of the location choices have appeared. The
	// in-stage Power picker, unlike the cinematic overlays, lives IN the HUD.
	const boardCovered = $derived(moment !== null && moment !== 'powerChoice');

	// ── State-change sound effects (boardSounds.svelte.ts) ──────────────────────
	watchBoardSounds(
		() => ({ room, myPlayer, actionError }),
		() => {
			// Destinations were just revealed: freeze occupancy at this instant, then start the
			// reveal → enter beat. JSON clone, not structuredClone: `room` is a Svelte reactive
			// proxy and structuredClone throws DataCloneError on it. locationOccupancy is plain
			// JSON-safe data (seat→destination map), so a JSON round-trip is a safe freeze.
			revealOccupancy = JSON.parse(JSON.stringify(room.locationOccupancy ?? {}));
			revealSeq = e2eMode ? 'idle' : 'reveal';
		}
	);


	// ── "Entering the realm" flourish (stage 'enter' of the choreography) ───────
	// A one-shot iris + title beat that masks the reveal→HUD swap behind the dolly-in.
	// It runs only after the reveal overlay is dismissed, so the order reads
	// reveal → zoom-in → location, never all at once. enteredRealm/enterTimer are
	// declared up top with revealSeq; onDestroy clears the timer on teardown.
	// Arm the enter stage: the actual enter→idle transition now fires from the MAIN
	// splat's onZoomSettled (when the dolly reaches the world — the GOAL-B beat "you zoom
	// into that splat and it becomes the background splat"), NOT a fixed timer. A generous
	// fallback timeout still GUARANTEES the transition so a missing callback (reduced-motion
	// edge, lost WebGL context) can never strand the stage in 'enter' — which would freeze
	// the location auto-pass gate (shouldAutoPassLocation is keyed on revealSeq==='idle').
	function beginEnterStage() {
		enteredRealm = activeDestination;
		portal = measurePortal(stageCellEl); // capture the dive origin before the overlay renders
		revealSeq = 'enter';
		playSfx('realm-enter');
		if (enterTimer) clearTimeout(enterTimer);
		enterTimer = setTimeout(() => finishEnterStage(), 2000);
	}
	// Idempotent: the onZoomSettled callback and the fallback timeout can race, and a fresh
	// navigation phase can already have snapped us out of 'enter' — only act once, while
	// still in 'enter'.
	function finishEnterStage() {
		if (revealSeq !== 'enter') return;
		revealSeq = 'idle';
		if (enterTimer) {
			clearTimeout(enterTimer);
			enterTimer = null;
		}
	}
	// Reveal overlay dismissed (auto-timer or tap): seated players dive into the realm
	// with the zoom flourish; spectators just return to their framed wallpaper.
	function closeReveal() {
		// Reduced motion removes the veil animation (and the renderer may be
		// off), so neither animationend nor zoom completion is guaranteed.
		if (mySeat && activeDestination && !graphics.reducedMotion) beginEnterStage();
		else {
			if (mySeat && activeDestination) playSfx('realm-enter');
			revealSeq = 'idle';
		}
	}
	$effect(() => {
		// Snap the choreography back to idle whenever a fresh navigation phase opens
		// (next round) or the game ends, so a stranded timer can't keep the stage
		// hidden. Same-value $state writes are no-ops, so this never loops.
		if (room.status !== 'active' || (room.phase === 'navigation' && !room.revealedDestinations)) {
			revealSeq = 'idle';
			if (enterTimer) {
				clearTimeout(enterTimer);
				enterTimer = null;
			}
		}
	});
	onDestroy(() => {
		if (enterTimer) clearTimeout(enterTimer);
		stopMusic();
	});
	// Authoring aid: press ` (backtick) to toggle a WASD + mouse fly camera over the
	// splat to find a good starting pose (press P in-mode to log it to the console).
	let flyMode = $state(false);
	function onSplatFlyKey(e: KeyboardEvent) {
		if (!dev) return;
		if (e.key === 'Escape') flyMode = false;
		if (e.code !== 'Backquote' || e.repeat || !showSplat || boardCovered) return;
		const t = e.target as HTMLElement | null;
		if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
		flyMode = !flyMode;
	}

	// ── Full-screen scene input ──────────────────────────────────────────────
	// Empty gameplay space now manipulates the navigation carousel. HUD controls sit
	// above this surface and keep normal pointer behavior, while transparent HUD gaps
	// fall through to this shared input layer.
	let navSceneControls = $state<NavigationSceneControls | null>(null);
	const sceneInputActive = $derived(
		navView === 'browse' &&
			navOpen &&
			!navExpired &&
			!!navSceneControls &&
			!flyMode &&
			moment === null &&
			!settingsOpen &&
			!infoOpen &&
			!bagOpen &&
			!showStartCutscene
	);
	/** What the full-screen pointer surface reads on each event (sceneInput.ts). */
	const readSceneInput = () => ({ active: sceneInputActive, controls: navSceneControls });

	// ── The three columns (BoardFrame) ─────────────────────────────────────────
	// The frame lays out the trait list, the stage and the players, and owns the paging of a
	// narrow phone. The board asks it to bring the stage forward, and reads which side page
	// is shown (for the icon guide).
	let frame = $state<ReturnType<typeof BoardFrame> | null>(null);
	let sidePage = $state<'traits' | 'players' | null>(null);
	// On a paged phone the centre is its own swipe page: bring it forward when a choice opens there.
	$effect(() => {
		if (moment === 'powerChoice') frame?.showStage();
	});


	async function runAction(label: string, work: () => Promise<unknown>) {
		pendingAction = label;
		actionError = null;
		pulseHaptic('commit');
		try {
			await work();
		} catch (err) {
			pulseHaptic('error');
			actionError = err instanceof Error ? err.message : 'Action failed.';
		} finally {
			pendingAction = null;
		}
	}

	function send(label: string, command: GameCommand) {
		return runAction(label, () => sendPlayCommand(command));
	}

	// ── Navigation ─────────────────────────────────────────────────────────
	function unlockDestination() {
		if (!canSubmitDestination() || !lockedDestination) return;
		playSfx('nav-unlock');
		void send('unlock', { type: 'unlockNavigation' });
	}

	function handleSelectDestination(destination: NavigationDestination) {
		if (!canSubmitDestination()) return;
		// Choose a held consumable only after choosing a location. With an empty
		// inventory, lock directly; choosing a destination should not add a dead step.
		if (lockedDestination === destination) {
			unlockDestination();
		} else {
			pendingPowerDestination = destination;
			if (!(myPlayer?.powerInventory?.length)) commitNavigationPower(null);
		}
	}

	$effect(() => {
		if (!navOpen || navExpired || room.status !== 'active') pendingPowerDestination = null;
	});

	function commitNavigationPower(powerId: NavigationPowerId | null) {
		if (!pendingPowerDestination || !canSubmitDestination()) return;
		const destination = pendingPowerDestination;
		pendingPowerDestination = null;
		const seat = mySeat;
		playSfx('nav-lock');
		applyOptimistic((r) => {
			const p = seat ? r.players[seat] : null;
			if (p) {
				p.pendingDestination = destination;
				p.pendingNavigationPower = powerId;
			}
			if (seat && r.navigation[seat]) r.navigation[seat].locked = true;
		});
		send('lock', { type: 'lockNavigation', destination, navigationPowerId: powerId });
	}

	// Navigation timeout is enforced SERVER-side (the SSE poll's deadline enforcement
	// reveals + advances exactly once). The client must NOT also send forceAdvancePhase
	// here: enforcement runs at the top of runRoomCommand, so a client force would land
	// on the already-advanced phase and skip a phase (it ate the whole location step).

	// ── Location actions ───────────────────────────────────────────────────
	// A location's interactions ARE its DB reward rows. Resolving one may grant a
	// summon (which drives its own DrawTray view via pendingDraw — that branch
	// takes UI precedence) or runes/potential/cultivate/rest (shown on the result
	// card). We set `reward` either way; the pendingDraw branch wins when present.
	async function resolveInteraction(
		rowIndex: number,
		choices: number[],
		costChoices: number[] = []
	) {
		if (busy) return;
		// The interaction card flips IN PLACE to show its result (no full-stage result
		// card) — we stay on the action grid to reduce friction. A summon row still
		// flows into the DrawTray (driven by pendingDraw, which takes view precedence).
		pendingAction = `row:${rowIndex}`;
		actionError = null;
		try {
			playSfx('ui-click');
			pulseHaptic('commit');
			await sendPlayCommand({ type: 'resolveLocationInteraction', rowIndex, choices, costChoices });
			activeAction = null;
		} catch (err) {
			pulseHaptic('error');
			actionError = err instanceof Error ? err.message : 'Action failed.';
		} finally {
			pendingAction = null;
		}
	}

	/** Fight the monster card at `handIndex` of my hand (Arcane Abyss; at the Great Plains with the
	 *  payment of its Monster Fight trade). */
	async function startCombat(handIndex: number, costChoices: number[] = []) {
		if (busy) return;
		pendingAction = 'combat';
		actionError = null;
		try {
			playSfx('combat-start');
			pulseHaptic('impact');
			await sendPlayCommand({ type: 'startCombat', handIndex, ...(costChoices.length ? { costChoices } : {}) });
			activeAction = 'combat';
		} catch (err) {
			pulseHaptic('error');
			actionError = err instanceof Error ? err.message : 'Action failed.';
		} finally {
			pendingAction = null;
		}
	}

	/** Keep a revealed monster card. A one-card draw may also put it back on
	 *  top of its deck (`returnToDeck`) or keep it in place of a held card (`replaceHandIndex`). */
	async function keepMonsterCard(
		index: number,
		options: { returnToDeck?: boolean; replaceHandIndex?: number } = {}
	) {
		if (busy) return;
		try {
			playSfx('ui-click');
			await sendPlayCommand({
				type: 'keepMonsterCard',
				index,
				...(options.returnToDeck ? { returnToDeck: true } : {}),
				...(options.replaceHandIndex !== undefined
					? { replaceHandIndex: options.replaceHandIndex }
					: {})
			});
		} catch (err) {
			actionError = err instanceof Error ? err.message : 'Monster card choice failed.';
		}
	}

	async function drawMonsterCards(difficulty: 1 | 2 | 3, permanent = false, costChoices: number[] = []) {
		if (busy) return;
		try {
			playSfx('ui-click');
			// `permanent`: take the permanent monster (one card) instead of drawing from a deck.
			await sendPlayCommand({
				type: 'drawMonsterCards',
				difficulty,
				...(permanent ? { permanent: true } : {}),
				// At the Great Plains: the rune slots that pay the trade (one payment: a draw and a fight).
				...(costChoices.length ? { costChoices } : {})
			});
		} catch (err) {
			actionError = err instanceof Error ? err.message : 'Monster deck draw failed.';
		}
	}

	// Claim monster-kill rewards (Arcane Abyss). A picked summon flows into the
	// DrawTray (pendingDraw takes UI precedence); everything else shows the result
	// card. Mirrors resolveInteraction's draw-vs-result handling.
	async function claimReward(picks: number[], choices: number[]) {
		if (busy) return;
		const byIndex = new Map(
			buildMonsterRewards(myPlayer?.pendingReward?.rewardTrack ?? []).map((o) => [o.index, o])
		);
		const triggersDraw = picks.some((i) => {
			const e = byIndex.get(i)?.effect;
			return (
				e?.type === 'action' && (e.action === 'spiritWorldSummon' || e.action === 'abyssSummon')
			);
		});
		pendingAction = 'claim-reward';
		actionError = null;
		try {
			playSfx('reward-pick');
			pulseHaptic('success');
			await sendPlayCommand({ type: 'resolveMonsterReward', picks, choices });
			rewardClaimFailed = false;
			// On the fight screen the rewards row already shows what was gained: stay there.
			// A summon reward goes to the draw; a claim made elsewhere shows its result.
			activeAction = triggersDraw ? null : activeAction === 'combat' ? 'combat' : 'reward';
		} catch (err) {
			// Another tab of this seat may have claimed first: then there is nothing left to
			// take and nothing went wrong.
			if (!myPlayer?.pendingReward) return;
			rewardClaimFailed = true;
			pulseHaptic('error');
			actionError = err instanceof Error ? err.message : 'Action failed.';
		} finally {
			pendingAction = null;
		}
	}

	// ── A kill with nothing to choose gives its rewards at once ──────────────────
	// A kill grants every reward on the card (owner rule, 2026-11-03). Only two rewards ask
	// the player anything: the permanent monster (one reward of its card) and an "any rune".
	// Every other kill is claimed here with no screen and no button (Michael, 2026-11-29).
	let rewardClaimFailed = $state(false);
	let rewardAutoClaimed = false;
	const rewardNeedsChoice = $derived.by(() => {
		const pending = myPlayer?.pendingReward;
		if (!pending) return false;
		const options = buildMonsterRewards(pending.rewardTrack);
		return (
			(!!pending.chooseOne && options.length > 1) ||
			options.some((option) => option.effect.type === 'chooseRune')
		);
	});
	$effect(() => {
		const pending = myPlayer?.pendingReward;
		if (!pending) {
			rewardAutoClaimed = false;
			rewardClaimFailed = false;
			return;
		}
		if (
			rewardAutoClaimed ||
			busy ||
			rewardNeedsChoice ||
			// Not while something else owns the centre (a reveal, a Power choice) or a forced
			// discard is owed: the rewards are taken where the player can see them arrive.
			moment !== null ||
			!!myPlayer?.pendingCorruptionDiscard ||
			room.phase !== 'location' ||
			(myPlayer?.pendingDecisions?.length ?? 0) > 0
		) {
			return;
		}
		const options = buildMonsterRewards(pending.rewardTrack);
		// A summon reward opens a spirit draw, which takes the stage: it waits for Continue,
		// so the fight is read first. The row on the fight screen already lists it.
		const opensDraw = options.some(
			(option) =>
				option.effect.type === 'action' &&
				(option.effect.action === 'spiritWorldSummon' || option.effect.action === 'abyssSummon')
		);
		if (opensDraw && activeAction === 'combat') return;
		rewardAutoClaimed = true;
		void claimReward(
			options.map((option) => option.index),
			[]
		);
	});

	function continueAction() {
		// Only Continue acknowledges the result. A reload during the reveal
		// must still show it; an acknowledged fight must not look like a new hit.
		if (activeAction === 'combat' && encounter) {
			dismissedEncounter = encounter;
			if (room.gameId) rememberInTab(encounterKey, encounter);
		}
		activeAction = null;
	}

	/** Summon a drawn spirit. `replaceSlotIndex`: the board is full and the summon takes the
	 *  place of the spirit in that slot. */
	function summonDraw(guid: string, replaceSlotIndex?: number) {
		playSfx('summon-pick');
		return send('summon', {
			type: 'spawnHandSpirit',
			guid,
			...(replaceSlotIndex !== undefined ? { replaceSlotIndex } : {})
		});
	}
	function discardDraws() {
		playSfx('summon-discard');
		send('discard', { type: 'discardHandDraws' });
	}
	function redrawDraws() {
		playSfx('summon-draw');
		send('redraw', { type: 'redrawHandDraws' });
	}
	function awakenSpirit(slotIndex: number, discardRefs?: AwakenDiscardRef[]) {
		playSfx('awaken');
		send('awaken', { type: 'awakenSpirit', slotIndex, discardRefs });
	}
	function infiltratorSwap(
		swaps: { targetSeat: SeatColor; myInstanceId: string; theirInstanceId: string }[]
	) {
		send('infiltrator-swap', { type: 'infiltratorSwap', swaps });
	}
	// Scout-inspector discard (CompositionStage) — single, immediate.
	function discardSpirit(slotIndex: number) {
		if (!mySeat || viewedSeat !== mySeat || room.status !== 'active' || busy || moment !== null) return;
		send('discard-spirit', { type: 'discardSpirit', slotIndex });
	}
	// Press and hold a die in the player info bar: that attack die is thrown away.
	function discardAttackDie(instanceId: string) {
		if (!mySeat || viewedSeat !== mySeat || room.status !== 'active' || busy || moment !== null) return;
		send('discard-attack-die', { type: 'discardAttackDie', instanceId });
	}
	// W2c staged batches: the commit bar confirms N discards at once. Sent
	// SEQUENTIALLY (each awaited) so the reducer sees them in pick order and the
	// obligation count decrements deterministically.
	function discardSpirits(slotIndexes: number[]) {
		return runAction('discard-spirits', async () => {
			for (const slotIndex of slotIndexes) {
				await sendPlayCommand({ type: 'discardSpirit', slotIndex });
			}
		});
	}
	function discardRunes(slotIndexes: number[]) {
		return runAction('discard-runes', async () => {
			for (const slotIndex of slotIndexes) {
				await sendPlayCommand({ type: 'discardRune', slotIndex });
			}
		});
	}
	function resolveDecision(decisionId: string, optionId: string, selectedInstanceIds?: string[]) {
		send('resolve-decision', {
			type: 'resolveDecision',
			decisionId,
			optionId,
			...(selectedInstanceIds ? { selectedInstanceIds } : {})
		});
	}
	function dismissManual(id: string) {
		send('dismiss-manual', { type: 'dismissManualPrompt', id });
	}
	// Awaken-sourced manual prompt confirmed: the server contract is manualAwaken
	// (flip the spirit face-up AND clear the prompt) — dismissManualPrompt alone
	// would clear the reminder while leaving the spirit face-down.
	function confirmManualAwaken(slotIndex: number) {
		send('manual-awaken', { type: 'manualAwaken', slotIndex });
	}
	function grantDebug(
		grant: import('$lib/play/types').DebugGrant,
		seatColor?: import('$lib/play/types').SeatColor
	) {
		send('debug', { type: 'debugGrant', grant, ...(seatColor ? { seatColor } : {}) });
	}
	function placeAugment(
		augmentIndex: number,
		augmentRuneId: string,
		spiritSlotIndex: number,
		className?: string
	) {
		send('place-augment', {
			type: 'placeAugmentOnSpirit',
			augmentIndex,
			augmentRuneId,
			spiritSlotIndex,
			className
		});
	}
	// Finish placing — forfeit any augments that can't (or won't) be placed so the
	// optional placement step never blocks the turn.
	function discardAugments() {
		playSfx('ui-click');
		send('discard-augments', { type: 'discardUnplacedAugments' });
	}
	// Cast this Evil player's vote to attack the Good players sharing the location.
	// The group strike fires once every co-located Evil player has agreed (engine-side).
	function attackGroup() {
		playSfx('pvp-initiate');
		send('pvp', { type: 'initiatePvp' });
	}
	// Hold / decline the encounter (an Evil decline cancels the group attack here).
	function holdEncounter() {
		playSfx('ui-click');
		send('pass', { type: 'passEncounter' });
	}
	// Claim the Cursed Spirit Awakening-Phase rewards (Cleanup). `taintedMaxBarrier` =
	// units of the Tainted line taken as potential (the rest become Enchanted Attack).
	function claimAwakenReward(
		taintedMaxBarrier: number,
		corruptMaxBarrier: number,
		corruptRunePicks: number[],
		fallenMaxBarrier: number
	) {
		playSfx('reward-pick');
		send('awaken-reward', {
			type: 'resolveAwakenReward',
			taintedMaxBarrier,
			corruptMaxBarrier,
			corruptRunePicks,
			fallenMaxBarrier
		});
	}

	// ── Benefits with nothing to choose are taken at once ────────────────────────
	// Rule 3 of docs/play-stage-rules.md: where the rules leave nothing to choose, the result
	// is given and shown, with no page to confirm. A Benefits claim asks something only when a
	// Cursed Spirit line is in it; a claim of fixed gains (a King's point) is sent here, and
	// what it gave is shown for a few seconds in the stage's title line (MainStage `notice`):
	// nothing floats over the board and nothing waits for it. If the claim does not go through,
	// the claim page comes back with its button.
	let benefitsClaimFailed = $state(false);
	let benefitsAutoRound = -1;
	let gainNote = $state<{ title: string; lines: string[] } | null>(null);
	let gainNoteTimer: ReturnType<typeof setTimeout> | null = null;
	function showGain(title: string, lines: string[]) {
		if (gainNoteTimer) clearTimeout(gainNoteTimer);
		gainNote = { title, lines };
		gainNoteTimer = setTimeout(() => (gainNote = null), 5000);
	}
	const benefitsAskSomething = $derived(
		(myPlayer?.pendingAwakenReward?.grants ?? []).some(
			(grant) => grant.kind === 'taintedChoice' || grant.kind === 'corruptChoice' || grant.kind === 'fallenChoice'
		)
	);
	/** A claim that needs no answer: MainStage shows no claim page for it. */
	const benefitsTakenForMe = $derived(
		!!myPlayer?.pendingAwakenReward && !benefitsAskSomething && !benefitsClaimFailed
	);
	$effect(() => {
		const pending = myPlayer?.pendingAwakenReward;
		if (!pending) {
			benefitsClaimFailed = false;
			return;
		}
		// Not while something else owns the centre (a reveal still playing): the gain is taken
		// when the player can see it arrive.
		if (!mySeat || room.phase !== 'benefits' || benefitsAskSomething || busy || moment !== null) return;
		if (benefitsAutoRound === room.round) return;
		benefitsAutoRound = room.round;
		void takeBenefits(pending.grants.map((grant) => `${grant.source}: ${fixedGainLabel(grant)}`));
	});
	async function takeBenefits(fallbackLines: string[]) {
		pendingAction = 'awaken-reward';
		try {
			await sendPlayCommand({
				type: 'resolveAwakenReward',
				taintedMaxBarrier: 0,
				corruptMaxBarrier: 0,
				corruptRunePicks: [],
				fallenMaxBarrier: 0
			});
			playSfx('reward-pick');
			// The engine's own words for what was given (they also say what a claim cost: an
			// Evil King is discarded), when no later action has replaced them.
			const last = myPlayer?.lastAction;
			showGain('Benefits', last?.key === 'awaken-reward' && last.log.length ? last.log : fallbackLines);
		} catch {
			// Another tab of this seat may have claimed first; otherwise the claim page takes over.
			if (myPlayer?.pendingAwakenReward) benefitsClaimFailed = true;
		} finally {
			pendingAction = null;
		}
	}

	// Held runes over the carry limit must be discarded before cleanup can end.
	const runeOverflow = $derived(
		(myPlayer?.mats ?? []).filter((r) => r.hasRune).length > RUNE_CARRY_LIMIT
	);

	const infoContext = $derived(
		infoContextFor({
			room,
			mySeat,
			myPlayer,
			viewedSeat,
			bagOpen,
			settingsOpen,
			sidePage,
			navView,
			navOpen,
			confirmedDestination: myConfirmedDestination,
			activeAction
		})
	);


	// ── "Pass turn" — the single per-phase "I'm done" control ───────────────
	// An Evil player being offered the encounter Attack/Hold decision (co-located Good
	// targets, not yet voted). They decline via MainStage's "Hold", so we suppress the
	// generic footer "Pass turn" for them — otherwise two different controls both
	// decline the group attack, which is ambiguous and accident-prone.
	const amUndecidedAggressor = $derived(
		!!mySeat &&
			room.phase === 'encounter' &&
			!myPlayer?.phaseReady &&
			isEvilAlignment(myPlayer?.statusLevel ?? 0) &&
			myPlayer?.navigationDestination != null &&
			myPlayer?.navigationDestination !== 'Arcane Abyss' &&
			room.activeSeats.some(
				(s) =>
					s !== mySeat &&
					room.players[s]?.navigationDestination === myPlayer?.navigationDestination &&
					!isEvilAlignment(room.players[s]?.statusLevel ?? 0)
			)
	);
	// View-state gates the engine can't know about (profile browsing, an open result
	// card, the encounter Attack/Hold fork, a staging takeover).
	const passViewGates = $derived(
		!!mySeat &&
			!boardCovered &&
			!viewingProfile &&
			room.status === 'active' &&
			!myPlayer?.phaseReady &&
			!myPlayer?.pendingDraw &&
			!myPlayer?.pendingReward &&
			!myPlayer?.pendingAwakenReward &&
			activeAction === null &&
			!amUndecidedAggressor &&
			!(room.phase === 'cleanup' && runeOverflow) &&
			// Corruption is a cleanup-only ritual: it blocks ending the round (cleanup)
			// until resolved, but a corrupted player can still finish location/encounter
			// at low health and REACH cleanup (no location/encounter deadlock).
			!(room.phase === 'cleanup' && myPlayer?.pendingCorruptionDiscard) &&
			(room.phase === 'location' ||
				room.phase === 'benefits' ||
				room.phase === 'awakening' ||
				room.phase === 'cleanup' ||
				room.phase === 'encounter')
	);
	// A decision is being staged in the centre (a payment takeover, a Power choice): the pass
	// control parks until it is finished or cancelled.
	const stageDeciding = $derived(stageTakeoverOpen || moment === 'powerChoice');
	// The RULES verdict comes from the engine when available (F3: the client no
	// longer re-derives phase legality and misses cases like a location-phase
	// corruption discard). Without affordances, keep the legacy client guess.
	const canPassTurn = $derived(
		passViewGates && !stageDeciding && (myAffordances ? myAffordances.canPass : true)
	);
	// Why the pass control is parked (spec §5.4 passBlockedReason once the engine
	// ships it; the takeover reason is client view-state).
	const passBlockedReason = $derived.by(() => {
		if (!passViewGates) return null;
		if (stageDeciding) return 'Finish or cancel the current action';
		if (myAffordances && !myAffordances.canPass) {
			return myAffordances.passBlockedReason ?? myAffordances.pendingWork[0]?.label ?? null;
		}
		return null;
	});
	function passTurn() {
		if (busy || !canPassTurn) return;
		playSfx('ui-click');
		if (room.phase === 'location') send('end', { type: 'endLocationActions' });
		else if (room.phase === 'benefits') send('benefits', { type: 'commitBenefits' });
		else if (room.phase === 'awakening') send('awakening', { type: 'commitAwakening' });
		else if (room.phase === 'cleanup') send('cleanup', { type: 'commitCleanup' });
		else if (room.phase === 'encounter') send('pass', { type: 'passEncounter' });
	}
	// Phase-aware label for the single "I'm done" footer control.
	const passLabel = $derived(
		room.phase === 'benefits'
			? 'Continue →'
			: room.phase === 'awakening'
				? 'Done awakening →'
				: room.phase === 'cleanup'
					? 'Pass turn'
					: 'Pass turn'
	);
	function forceAdvance() {
		send('force', { type: 'forceAdvancePhase' });
	}

	// ── Resolution sequence (benefits → awakening → cleanup) ───────────────────
	// The ENGINE now auto-readies any seat with nothing to do in these steps and
	// collapses the whole sequence server-side when that's everyone (phases.ts
	// seatHasResolutionWork / autoAdvanceResolution). The client never needs to
	// rubber-stamp empty steps: a player with no resolution work arrives already
	// phaseReady and simply idles on the stable "Waiting for Players." view until
	// the round rolls over; a player WITH work still gets that step's UI.

	// ── Location auto-pass ───────────────────────────────────────────────────
	// What the seat may still do at the Arcane Abyss under the rules of the game (battle
	// actions left, whether a full hand may still draw): the server's affordances, or the
	// same function on the room this seat sees until they arrive.
	const myAbyss = $derived(
		myAffordances?.abyss ??
			(mySeat ? abyssAffordance(room as never, mySeat) : undefined) ??
			null
	);
	// A fight uses a battle action (one a round plus a class's extra ones; the Arcane Abyss
	// Summon action uses one too when the rules say so).
	const myCombatUsed = $derived.by(() => {
		if (myAbyss) return myAbyss.battleActionsLeft <= 0;
		return myPlayer ? monsterFightsLeft(myPlayer, true, room.round) <= 0 : false;
	});
	// True while the player's location still has SOMETHING to show (locationContent.ts).
	// Auto-pass keys off the ABSENCE of this, so a location is never skipped silently while
	// the player could still see or consider an interaction.
	const hasLocationContent = $derived(
		locationHasContent({
			room,
			player: myPlayer,
			abyss: myAbyss,
			combatUsed: myCombatUsed,
			gameLocations: assets.gameLocations
		})
	);
	const hasManualPrompts = $derived(
		(myPlayer?.manualPrompts?.length ?? 0) > 0 || (myPlayer?.pendingDecisions?.length ?? 0) > 0
	);
	// A single STABLE boolean: true once there's nothing left to do at the location.
	// The auto-pass effect depends ONLY on this, so realtime polls (which hand us a
	// fresh room/myPlayer object every tick) don't re-run the effect and cancel its
	// timer — it re-runs only when readiness actually flips.
	// Gated on revealSeq==='idle' so a no-action location is NOT silently auto-passed
	// while the reveal → realm-enter choreography is still playing over the hidden stage
	// (otherwise the player never sees their location — the original "skipped" symptom).
	const shouldAutoPassLocation = $derived(
		revealSeq === 'idle' &&
			room.phase === 'location' &&
			canPassTurn &&
			!busy &&
			!hasLocationContent &&
			!hasManualPrompts &&
			!hasPowerWork
	);
	// Pass for the player after a short beat (so a just-flipped result card is read).
	let locationPassTimer: ReturnType<typeof setTimeout> | null = null;
	// Busy resets even after an uncertain/failed POST. Never turn that into an
	// automatic retry loop. Pass turn stays available as a manual action.
	let autoPassAttempt: string | null = null;
	$effect(() => {
		const ready = shouldAutoPassLocation;
		if (locationPassTimer !== null) {
			clearTimeout(locationPassTimer);
			locationPassTimer = null;
		}
		if (!ready) return;
		const turn = [room.roomCode, room.gameId, mySeat, room.round].join(':');
		if (autoPassAttempt === turn) return;
		locationPassTimer = setTimeout(() => {
			locationPassTimer = null;
			autoPassAttempt = turn;
			passTurn(); // → endLocationActions
		}, 900);
		return () => {
			if (locationPassTimer !== null) {
				clearTimeout(locationPassTimer);
				locationPassTimer = null;
			}
		};
	});
</script>


<svelte:window onkeydown={dev ? onSplatFlyKey : undefined} />

<div class="tft" class:scene-capture={sceneInputActive}>
	<!-- ── Splat world: blurred, vignetted live background behind everything ── -->
	<!-- Skipped on metered/slow/Data-Saver connections; board remains fully playable
	     with the radial-gradient base background defined on .tft in this file. -->
	{#if showSplat}
		<div
			class="splat-layer"
			class:fly={flyMode}
			class:in-realm={inRealm}
			class:diving={revealSeq === 'enter'}
		>
			<SplatBackground
				src={splatSrc}
				paused={behindRotateGate}
				blur={splatBlur}
				push={splatPush}
				controls={flyMode}
				onZoomSettled={() => {
					// The dolly reaches push≈1 both on the 'enter' beat and when entering
					// 'realm' directly; only the 'enter' beat consumes it (then hands off to
					// idle → the location stage un-gates).
					if (revealSeq === 'enter') finishEnterStage();
				}}
			/>
		</div>
	{/if}

	<div
		class="scene-input"
		class:active={sceneInputActive}
		aria-hidden="true"
		data-testid="scene-input"
		use:sceneInputSurface={readSceneInput}
	></div>

	<!-- ── Floating HUD stack: the splat owns the full viewport, while traits, stage,
	     leaderboard, controls and the phase rail float above it. Transparent HUD gaps
	     fall through to the full-screen scene input during navigation. ── -->
	<div class="shell" inert={boardCovered}>
		<!-- ── Nav bar: round/phase/timer (centered) + game controls (right) ── -->
		<!-- ── Top bar: round/phase/timer (centred) + game controls and menu (right) ── -->
		<BoardTopBar
			{room}
			{navRemainingMs}
			{mySeat}
			{isHost}
			{busy}
			chatUnread={playState.chatUnread}
			bind:settingsOpen
			{concedeArmed}
			onInfo={() => (infoOpen = true)}
			onChat={() => (chatOpen = true)}
			onBags={() => (bagOpen = true)}
			onForceAdvance={forceAdvance}
			onConcede={concedeRankedSeat}
			{onCopyGameLink}
		/>

		<GameChat variant="drawer" open={chatOpen} onClose={() => (chatOpen = false)} />

		<PhaseRail round={room.round} phase={room.phase} />

		<!-- Icon guide — a full-screen reference of the game's icons and action types. -->
		{#if infoOpen}
			<InfoLegend {assets} context={infoContext} onClose={() => (infoOpen = false)} />
		{/if}

		<!-- ── The three columns: trait list · stage · players (BoardFrame lays them out). ── -->
		<BoardFrame bind:this={frame} bind:stageCell={stageCellEl} bind:sidePage>
			{#snippet left()}
				<!-- The trait list reflects the scouted player while scouting; the rune
				     carry slots sit as a row directly above it. -->
				<SeatColumn
					{room}
					{mySeat}
					{busy}
					player={traitPlayer}
					{assets}
					onOpenPower={(flow) => (powerFlow = flow)}
				/>
			{/snippet}
			{#snippet stage()}
				<!-- The main stage, or a player's 7-hex composition. -->
				{#if viewedSeat}
					<CompositionStage
						{room}
						{viewedSeat}
						{mySeat}
						{assets}
						{spiritImages}
						busy={busy || moment !== null}
						onDiscardSpirit={discardSpirit}
						onDiscardDie={discardAttackDie}
						onPlaceAugment={placeAugment}
					/>
				{:else}
					<MainStage
						{room}
						{mySeat}
						{myPlayer}
						{assets}
						{spiritImages}
						{activeAction}
						canPick={canPickDestination}
						{navExpired}
						{lockedDestination}
						confirmedDestination={myConfirmedDestination}
						changingDestination={pendingAction === 'unlock'}
						onExitConfirmed={unlockDestination}
						{inRealm}
						holdRealmEntry={navView === 'reveal' || navView === 'enter'}
						covered={moment === 'powerChoice'}
						focusedDestination={browseFocus}
						onHoverDestination={(d) => {
							if (d && d !== hoveredDestination) playSfx('nav-hover', { volume: 0.4 });
							hoveredDestination = d;
						}}
						onSelectDestination={handleSelectDestination}
						onResolveInteraction={resolveInteraction}
						onStartCombat={startCombat}
						onKeepMonsterCard={keepMonsterCard}
						onDrawMonsterCards={drawMonsterCards}
						onClaimReward={claimReward}
						{rewardClaimFailed}
						onSummon={summonDraw}
						onDiscard={discardDraws}
						onRedraw={redrawDraws}
						onContinue={continueAction}
						onAwaken={awakenSpirit}
						onDiscardRunes={discardRunes}
						onInfiltratorSwap={infiltratorSwap}
						onAttackGroup={attackGroup}
						onPass={holdEncounter}
						onClaimAwakenReward={claimAwakenReward}
						{benefitsTakenForMe}
						notice={gainNote}
						onResolveDecision={resolveDecision}
						onDismissManual={dismissManual}
						onConfirmManualAwaken={confirmManualAwaken}
						onPlaceAugment={placeAugment}
						onDiscardAugments={discardAugments}
						onDiscardSpirits={discardSpirits}
						onSceneControls={(controls) => (navSceneControls = controls)}
						{busy}
						seatAffordances={myAffordances}
						onTakeoverOpenChange={(open) => (stageTakeoverOpen = open)}
					/>
				{/if}
				{#if moment === 'powerChoice' && powerChoice}
					<!-- A Power choice owns the centre: the stage under it stays mounted (its
					     staged picks survive) but is not drawn until the choice is answered. -->
					<div class="stage-moment" data-testid="stage-moment-power">
						<NavigationPowerStage
							kind={powerChoice}
							{room}
							{mySeat}
							{busy}
							destination={pendingPowerDestination}
							error={actionError}
							onCommit={commitNavigationPower}
							onCancel={closePowerChoice}
							onCommand={(command) => send('power', command)}
						/>
					</div>
				{/if}
			{/snippet}
			{#snippet foot()}
				<!-- Pass-turn: the single per-phase "I'm done" control, under the stage. -->
				<PassTurn
					canPass={canPassTurn}
					blockedReason={passBlockedReason}
					waiting={!viewingProfile &&
						!!mySeat &&
						room.status === 'active' &&
						!!myPlayer?.phaseReady &&
						room.phase !== 'navigation'}
					label={passLabel}
					{busy}
					onPass={passTurn}
				/>
			{/snippet}
			{#snippet right()}
				<Leaderboard {room} {mySeat} {assets} activeSeat={viewedSeat} onSelectSeat={scoutSeat} />
			{/snippet}
		</BoardFrame>
	</div>

	<!-- ── Overlays: transient modals / FX above the frame ─────────────────── -->

	<!-- ── "Entering the realm" flourish: iris sweep + title over the dolly-in ──
	     Stage 'enter' of the choreography — runs only after the reveal is dismissed. -->
	{#if moment === 'realmEnter' && enteredRealm}
		<RealmEnter
			realm={enteredRealm}
			accent={LOCATION_ACCENT[enteredRealm as NavigationDestination] ?? '#8d8aa1'}
			{portal}
			onDone={finishEnterStage}
		/>
	{/if}

	<!-- ── Destination reveal: who went where. Its own beat, right after the
	     confirmation panel; rendered from a frozen occupancy snapshot so it can't
	     blank, and on close it hands off to the realm-enter zoom. ── -->
	{#if moment === 'destinationReveal'}
		<DestinationReveal
			{room}
			{assets}
			{mySeat}
			occupancy={forceDestinationReveal ? room.locationOccupancy : revealOccupancy}
			autoCloseMs={forceDestinationReveal ? 0 : 1300}
			onClose={closeReveal}
		/>
	{/if}

	{#if moment === 'startCutscene' && myPlayer}
		<GameStartCutscene
			spirits={myPlayer.spirits}
			{spiritImages}
			guardianName={myGuardianName}
			guardianIcon={myGuardianIcon}
			accent={mySeat ? playerRing(room, mySeat) : '#ff2bc7'}
			durationMs={forceStartCutscene ? 60_000 : undefined}
			onDone={finishOpening}
		/>
	{/if}

	{#if bagOpen}
		<BagViewer {room} {spiritImages} onClose={() => (bagOpen = false)} />
	{/if}
	{#if !e2eMode && room.status === 'active' && mySeat}
		<!-- The guide stays mounted (it remembers the steps it has shown) but steps aside
		     while a moment owns the centre: on a small screen it would sit on top of it. -->
		<div class="coach-host" class:held={moment !== null} inert={moment !== null}>
			<GuidedCoach
				phase={room.phase}
				mode={room.mode ?? 'casual'}
				pendingKind={guidePendingKind}
				{lockedDestination}
				destination={myPlayer?.navigationDestination ?? null}
			/>
		</div>
	{/if}

	<!-- A Power choice shows its own error, in the stage. -->
	{#if actionError && moment !== 'powerChoice'}<div class="error">{actionError}</div>{/if}
	{#if room.status === 'finished'}
		<PostGameView {room} {mySeat} {assets} {spiritImages} />
	{/if}

	<!-- Spirit/ability interactions (decision cards, corruption discard, Spirit Augment
	     placement) are NOT floating overlays — they render IN-STAGE inside MainStage's
	     view (replacing the stage content), like the Spirit Summon tray. See MainStage. -->

	<!-- Persistent summon FX (sparkle bursts + spirits flying into the tableau).
	     Lives here so the flight finishes even after the draw tray unmounts. -->
	<SummonFxLayer />

	<!-- Dev-only god-mode panel: give yourself any spirit/rune/augment/dice/etc.
	     The debugGrant command is server-gated to dev builds; this never ships. -->
	{#if dev && mySeat}
		<DebugPanel {room} {mySeat} {assets} {busy} onGrant={grantDebug} />
	{/if}
</div>

<style>
	.tft {
		position: absolute;
		inset: 0;
		overflow: hidden;
		overscroll-behavior: none;
		background: radial-gradient(circle at 50% 0%, #160a2e 0%, var(--color-void, #0c0518) 70%);

		--hud-safe-l: env(safe-area-inset-left, 0px);
		--hud-safe-r: env(safe-area-inset-right, 0px);
		--hud-safe-t: env(safe-area-inset-top, 0px);
		--hud-safe-b: env(safe-area-inset-bottom, 0px);
		--hud-pad-x: clamp(8px, 1.4vw, 14px);
		--hud-pad-y: clamp(6px, 1.2vh, 10px);
		--hud-gap: clamp(6px, 1.2vw, 12px);
		--hud-left-w: max-content;
		--hud-right-w: 190px;
		--hud-rail-content-w: 44px;
		--left-w: var(--hud-left-w);
		--right-w: var(--hud-right-w);
	}

	/* ── Floating HUD frame ─────────────────────────────────────────────────
	   The splat scene owns the viewport; this shell is only the overlaid HUD stack. */
	.shell {
		position: absolute;
		inset: 0;
		z-index: 2;
		display: block;
		pointer-events: none;
		overscroll-behavior: none;
	}

	/* Splat background sits behind the frame (and the live world reads through). */
	.splat-layer {
		position: absolute;
		inset: 0;
		z-index: 0;
		pointer-events: none;
	}
	.scene-input {
		position: absolute;
		inset: 0;
		z-index: 1;
		pointer-events: none;
		touch-action: none;
	}
	.scene-input.active {
		pointer-events: auto;
		cursor: grab;
	}
	.scene-input.active:active {
		cursor: grabbing;
	}
	/* Fly mode (authoring): bring the splat above the frame and make it
	   interactive so it can capture the pointer for mouse-look. */
	.splat-layer.fly {
		z-index: 100;
		pointer-events: auto;
	}
	/* Realm-enter dive: lift the world ABOVE the frame so the portal veil's growing
	   window reveals ONLY the splat — otherwise the transparent hole would expose the
	   trait list / leaderboard / nav bar (z 1) that sit between the splat and the veil.
	   Dropped back to z 0 on handoff to the realm, where the HUD must sit over the world
	   again. Still below the veil (z 14) and title (z 15). */
	.splat-layer.diving {
		z-index: 13;
	}

	.shell :global(.legend-backdrop) {
		pointer-events: auto;
	}

	.coach-host {
		display: contents;
	}
	.coach-host.held {
		visibility: hidden;
	}
	/* A moment that owns the centre (a Power choice): it fills the stage area and nothing
	   else — never the whole screen. */
	.stage-moment {
		position: absolute;
		inset: 0;
		z-index: 4;
		display: flex;
		justify-content: center;
		box-sizing: border-box;
		padding-top: var(--stage-instruction-top, 0.75rem);
		pointer-events: auto;
	}

	.error {
		position: absolute;
		top: 56px;
		left: 50%;
		transform: translateX(-50%);
		z-index: 35;
		padding: 0.5rem 0.9rem;
		border-left: 3px solid var(--color-blood, #e05858);
		background: rgba(110, 18, 35, 0.65);
		color: var(--color-parchment, #e7e0cf);
		border-radius: 2px;
	}

	@media (orientation: landscape) and (max-height: 520px) and (pointer: coarse) {
		.tft {
			--hud-pad-x: 7.5px;
			--hud-pad-y: 4.5px;
			--hud-gap: 4.5px;
			--hud-left-w: clamp(142px, 20vw, 180px);
			--hud-right-w: clamp(112px, 16vw, 148px);
			--hud-rail-content-w: 42px;
			--rune-row-slot-size: 1.75rem;
			--rune-gap: 0.22rem;
			--trait-icon: 34px;
			--trait-count-size: 17px;
			--trait-count-font: 0.72rem;
			--trait-row-pad: 6px 7px;
			--trait-gap: 0.5rem;
			--trait-name-size: 0.88rem;
			--trait-state-size: 0.86rem;
			--trait-pip-size: 16px;
			--trait-pip-font: 0.68rem;
			--trait-section-gap: 0.5rem;
			--lb-gap: 18px;
			--lb-row-min-h: 34px;
			--lb-lane: 21px;
			--lb-avatar: 32px;
			--lb-me-avatar: 42px;
			--lb-boss-avatar: 38px;
			--lb-name-size: 0.68rem;
			--lb-name-w: 4.9rem;
			--lb-pts-size: 0.82rem;
			--lb-me-pts-size: 1.15rem;
			--lb-chip-size: 0.68rem;
			--lb-me-chip-size: 0.84rem;
			--lb-pip-size: 9px;
			--lb-me-pip-size: 12px;
			--lb-potential-w: 5rem;
			--lb-bounty-size: 15px;
			--stage-view-gap: 0.55rem;
			--stage-title-size: clamp(1.35rem, 4.4vh, 1.85rem);
			--stage-instruction-height: calc(var(--rune-row-slot-size) + 2px);
			--stage-instruction-top: calc(
				(var(--hud-pad-y) * 0.5) + (var(--rune-row-slot-size) * 0.75) +
					(var(--trait-section-gap) * 0.5) + 0.5rem
			);
			--stage-card-gap: 0.5rem;
			--stage-card-max: 11rem;
			--stage-card-width: clamp(7.8rem, 21vw, 10.8rem);
			--stage-card-min-h: 8.2rem;
			--stage-card-pad: 0.75rem 0.65rem;
			--stage-card-inner-gap: 0.32rem;
			--stage-card-glyph: 1.65rem;
			--stage-card-title: 0.8rem;
			--stage-card-subtitle: 0.68rem;
			--int-grid-gap: 0.55rem;
			--int-card-max: 12.25rem;
			--int-card-radius: 12px;
		}
		.shell {
			box-sizing: border-box;
			padding: 0;
		}
		.error {
			top: 50px;
			max-width: min(
				680px,
				calc(100vw - 48px - env(safe-area-inset-left) - env(safe-area-inset-right))
			);
		}
	}
</style>
