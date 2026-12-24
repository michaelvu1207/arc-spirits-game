<script lang="ts">
	import { BOTS_ENABLED } from '$lib/play/botAvailability';
	import { isBotSeat, startHostBotTicks, type BotTickReply } from '$lib/play/hostBotTicks';
	import { BOT_NAME_PREFIX } from '$lib/play/roomLifecycle';
	import { browser } from '$app/environment';
	import { goto, invalidate, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { onDestroy, onMount, tick, untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import GameBoard2D from '$lib/components/play2d/board/GameBoard2D.svelte';
	import AssetLoadingScreen from '$lib/components/play2d/shell/AssetLoadingScreen.svelte';
	import GameIcon from '$lib/components/GameIcon.svelte';
	import MenuShell from '$lib/components/play2d/shell/MenuShell.svelte';
	import GuardianPicker from '$lib/components/play2d/shell/GuardianPicker.svelte';
	import GameChat from '$lib/components/play2d/hud/GameChat.svelte';
	import RotateGate, { ROTATE_QUERY } from '$lib/components/play2d/shell/RotateGate.svelte';
	import SeatTakeback from '$lib/components/play2d/hud/SeatTakeback.svelte';
	import ConnectionStatus from '$lib/components/ConnectionStatus.svelte';
	import { PLAYER_ACCENT } from '$lib/components/play2d/helpers';
	import { requestWakeLock, releaseWakeLock } from '$lib/play/wakeLock';
	import { installScrollLock } from '$lib/play/touchSurface';
	import {
		getAssetState,
		preloadAssetImages,
		loadAssetDataSkipImages,
		getGuardianAsset
	} from '$lib/stores/assetStore.svelte';
	import { stopMenu, playMenuSfx } from '$lib/stores/menuAudio.svelte';
	import {
		applyTickRoomView,
		claimSeat,
		seatTakeback,
		getPlayState,
		hydratePlayRoom,
		joinPlayRoom,
		loadPlayRoom,
		postPlayJson,
		retargetPlayRoom,
		sendPlayCommand,
		setRoomChatOpen,
		startPlayGame
	} from '$lib/stores/playStore.svelte';
	import { apiUrl } from '$lib/play/apiBase';
	import { auth } from '$lib/auth/auth.svelte';
	import { readPreference, writePreference } from '$lib/preferences';
	import { beginSeatIntent } from '$lib/play/seatIntent';
	import type { RoomView } from '$lib/play/server/service';
	import type { SeatColor } from '$lib/play/types';
	import { AI_MODELS, DEFAULT_AI_MODEL_KEY, aiModelKey } from '$lib/play/bots/contract';
	import { SEAT_COLORS, NAVIGATION_TIMER_OPTIONS } from '$lib/play/types';

	interface Props {
		data: { initialView?: RoomView | null };
	}
	let { data }: Props = $props();

	const playState = getPlayState();
	const assetState = getAssetState();
	// Match RotateGate's CSS. The opaque prompt blocks taps on its own, but
	// without inert a previously focused button can still activate underneath.
	const rotateRequired = new MediaQuery(ROTATE_QUERY);

	let pendingAction = $state<string | null>(null);
	let actionError = $state<string | null>(null);
	let routeError = $state<string | null>(null);

	// ── Route-param re-targeting (rematch, in-app room links) ─────────────────
	// SvelteKit REUSES this component instance for a /play/A → /play/B param
	// navigation: onMount does NOT re-run, so without this the URL would say B
	// while room A stayed rendered, connected and polling under it. The effect
	// below watches the param, and on a change SYNCHRONOUSLY removes room A as
	// the authoritative target — retargetPlayRoom tears down its channel/
	// transport/timers, fences every in-flight operation AND clears the rendered
	// room/member, so during the gap while B loads NOTHING on this page can
	// initiate a fresh HTTP action against A (the loading branch renders, and
	// every store mutation refuses with "No room is loaded").
	const normalizeCode = (code: string) => code.trim().toUpperCase();
	const routeCode = $derived(normalizeCode(String(page.params.roomCode ?? '')));
	/** The room code this page instance currently targets (set on mount, moved by
	 *  the re-target effect). Null until the initial mount has claimed a target. */
	let targetedCode = $state<string | null>(null);

	$effect(() => {
		const target = routeCode;
		if (!browser || !target || targetedCode === null || target === targetedCode) return;
		targetedCode = target;
		untrack(resetSeatIntent);
		// Reset this page's per-room UI state alongside the store re-target.
		routeError = null;
		actionError = null;
		pendingAction = null;
		pickerSeat = null;
		inviteOpen = false;
		copied = false;
		if (chatOpen) setChat(false);
		void openRoom(target, true);
	});

	// Only bridge SSR until mount. A later account switch must never revive
	// the first viewer while their replacement is loading, even in the same room.
	const targetedInitialView = $derived(targetedCode === null ? data.initialView : null);
	const room = $derived(playState.room ?? targetedInitialView?.projection ?? null);
	const member = $derived(playState.member ?? targetedInitialView?.member ?? null);
	const isLobby = $derived(room?.status === 'lobby');
	// Terminal state: the room was reaped server-side — a lobby that aged out
	// (≥30 min unstarted) or was abandoned, or a live game everyone left. Show a
	// closed card and bounce back to the browser.
	const isClosed = $derived(room?.status === 'closed');
	const isHost = $derived(member?.role === 'host');

	$effect(() => {
		if (!isLobby) stopMenu();
	});

	// Once the room reports `closed`, stop the live connection and return the player
	// to the server browser after a short beat so they can read the message.
	$effect(() => {
		if (!isClosed) return;
		playState.disconnect();
		const timer = setTimeout(() => void goto('/play'), 4000);
		return () => clearTimeout(timer);
	});

	// Keep the screen awake during an active match so the device doesn't sleep
	// mid-turn (and silently drop the player). Released when the game ends/unmounts.
	$effect(() => {
		if (room?.status === 'active') {
			requestWakeLock();
			return () => void releaseWakeLock();
		}
	});

	const botLabel = (name: string) =>
		name.startsWith(BOT_NAME_PREFIX) ? name.slice(BOT_NAME_PREFIX.length).trim() : name;

	// AI players (Claude, played from the owner's laptop worker): offered only when the server
	// has the worker key (`aiPlayers` in /api/play/config). A room with an AI seat needs the
	// host's bot tick even while the built-in bots are paused — the tick is what lets the
	// built-in bot stand in for an AI seat whose worker is off or slow.
	let aiPlayers = $state(false);
	const hasAiSeats = $derived(room ? SEAT_COLORS.some((s) => room.seats[s]?.isAi === true) : false);
	const hasBuiltInBots = $derived(
		BOTS_ENABLED && room
			? SEAT_COLORS.some((s) => isBotSeat(room.seats[s]) && room.seats[s]?.isAi !== true)
			: false
	);
	// SvelteKit can reuse this page when the room changes. An old host's late
	// tick must neither update nor block the new room, even with the same URL.
	// Derive primitive IDs: a fresh member object on every poll isn't a new host.
	const botHostId = $derived(isHost ? member?.id : null);
	const botRoomCode = $derived(
		room?.status === 'active' &&
			room.roomCode === routeCode &&
			routeCode === targetedCode &&
			(hasBuiltInBots || hasAiSeats)
			? routeCode
			: null
	);
	$effect(() => {
		const code = botRoomCode;
		const hostId = botHostId;
		if (!code || !hostId) return;
		// The scheduler samples the initial revision synchronously. Don't restart
		// it (and abort a potentially productive search) on every bot move.
		return untrack(() =>
			startHostBotTicks(
				code,
				hostId,
				() => {
					if (!room || code !== botRoomCode || hostId !== botHostId) return null;
					return {
						revision: room.revision,
						deadline:
							room.phaseDeadline ?? (room.phase === 'navigation' ? room.navigationDeadline : null),
						builtIn: hasBuiltInBots,
						ai: hasAiSeats
					};
				},
				(signal) =>
					postPlayJson<BotTickReply>(
						`/api/play/sessions/${encodeURIComponent(code)}/bots/tick`,
						{},
						{ signal }
					),
				applyTickRoomView
			)
		);
	});

	// ── Party derivations ────────────────────────────────────────────────────
	/** In the room (joined), as opposed to a visitor who only opened the link. */
	const isMember = $derived(member?.id != null);
	const mySeat = $derived(
		room && member?.id
			? (SEAT_COLORS.find((s) => room.seats[s]?.memberId === member.id) ?? null)
			: null
	);
	const occupiedSeats = $derived(room ? SEAT_COLORS.filter((s) => room.seats[s]?.memberId) : []);
	const openSeats = $derived(room ? SEAT_COLORS.filter((s) => !room.seats[s]?.memberId) : []);

	// Server-computed start gate (§5.5 in plans/ux-overhaul.md, fixes S4): present only
	// for the HOST viewer of a lobby-status room, engine-computed from the same rule the
	// startGame reducer enforces. Falls back to the legacy any-seat-occupied rule when
	// absent (older server snapshots) so nothing regresses.
	const serverCanStart = $derived(room?.canStart ?? null);
	const canStart = $derived(serverCanStart ? serverCanStart.ok : occupiedSeats.length > 0);
	const startBlockedReason = $derived(
		!canStart ? (serverCanStart?.reason ?? 'Waiting for players to sit…') : null
	);

	function guardianArt(name: string): string | null {
		const g = getGuardianAsset(name);
		// Show the character icon (fall back to chibi/mat only if it's missing).
		return g?.iconUrl ?? g?.chibiUrl ?? g?.matUrl ?? null;
	}
	/** Guardians claimed by OTHER seats → the name of that player, for the picker's chips. */
	function takenByOthers(exceptSeat: SeatColor | null): Map<string, string> {
		const map = new Map<string, string>();
		if (!room) return map;
		for (const s of SEAT_COLORS) {
			if (s === exceptSeat) continue;
			const g = room.seats[s]?.selectedGuardian;
			if (g) map.set(g, room.seats[s]?.displayName ?? 'Taken');
		}
		return map;
	}

	// ── Character picker ─────────────────────────────────────────────────────
	let pickerSeat = $state<SeatColor | null>(null);
	let pickerIsBot = $state(false);
	$effect(() => {
		if (!browser) return;
		document.body.classList.toggle('guardian-picker-open', pickerSeat !== null);
		return () => document.body.classList.remove('guardian-picker-open');
	});
	function openMyPicker() {
		if (mySeat) {
			pickerSeat = mySeat;
			pickerIsBot = false;
		}
	}
	function openBotPicker(seat: SeatColor) {
		pickerSeat = seat;
		pickerIsBot = true;
	}
	async function handlePick(name: string) {
		const seat = pickerSeat;
		const bot = pickerIsBot;
		pickerSeat = null;
		if (!seat) return;
		if (bot)
			await runAction('botguardian', () => postBots('guardian', { seat, guardianName: name }));
		else
			await runAction('guardian', () =>
				sendPlayCommand({ type: 'selectGuardian', guardianName: name })
			);
	}

	// ── Invite ───────────────────────────────────────────────────────────────
	let inviteOpen = $state(false);
	let copied = $state(false);
	// A public room is entered with its plain address. A private room does not exist for
	// people outside it, so its address is useless to a friend: the link for a private room is
	// an invitation the server makes, and each one lets one player in.
	const isPrivateRoom = $derived(room?.visibility === 'private');
	/** The site serves invitation links (`invitations` in /api/play/config). */
	let invitations = $state(false);
	/** This room can be handed to a friend: a private room needs an invitation link. */
	const canInvite = $derived(!isPrivateRoom || invitations);
	// A private invitation belongs to one room and member. SvelteKit can reuse
	// this page for a new room while the old request is still in flight.
	const someoneDropped = $derived(
		room?.status === 'active' && room.activeSeats.some((seat) => room?.seats[seat]?.canTakeBack)
	);
	const inviteScope = $derived(
		room && member?.id && isPrivateRoom && invitations && (isLobby || someoneDropped)
			? room.roomCode + ':' + member.id
			: null
	);
	let privateInvite = $state<string | null>(null);
	let inviteError = $state<string | null>(null);
	let inviteRequest: AbortController | null = null;

	async function makePrivateInvite(): Promise<string | null> {
		const scope = inviteScope;
		if (!scope || !room || inviteRequest) return null;
		const request = new AbortController();
		inviteRequest = request;
		inviteError = null;
		try {
			const invite = await postPlayJson<{ url: string }>(
				'/api/play/social/invites',
				{
					kind: 'room',
					roomCode: room.roomCode
				},
				{ signal: request.signal }
			);
			if (request.signal.aborted || inviteScope !== scope) return null;
			privateInvite = new URL(invite.url, location.origin).toString();
			return privateInvite;
		} catch (err) {
			if (!request.signal.aborted && inviteScope === scope) {
				inviteError = err instanceof Error ? err.message : 'Could not make an invitation.';
			}
			return null;
		} finally {
			if (inviteRequest === request) inviteRequest = null;
		}
	}

	$effect(() => {
		// Pre-fetch once per scope, not on every poll: some browsers won't
		// accept a clipboard write after waiting for a network request.
		const scope = inviteScope;
		privateInvite = inviteError = null;
		if (scope) untrack(() => void makePrivateInvite());
		return () => {
			inviteRequest?.abort();
			inviteRequest = null;
		};
	});

	const inviteUrl = $derived(
		!room
			? ''
			: isPrivateRoom
				? (privateInvite ?? '')
				: browser
					? `${location.origin}/play/${room.roomCode}`
					: `/play/${room.roomCode}`
	);
	// Only retire the exact link just handed out. A second tap must not give
	// the next player the same single-use invitation.
	function inviteHandedOut(url: string) {
		if (isPrivateRoom && privateInvite === url) {
			privateInvite = null;
			void makePrivateInvite();
		}
	}
	$effect(() => {
		if (!copied) return;
		const timer = setTimeout(() => (copied = false), 1600);
		return () => clearTimeout(timer);
	});
	const canShare = $derived(browser && typeof navigator.share === 'function');
	let sharing = $state(false);
	const preparingLink = $derived(sharing || (isPrivateRoom && !inviteUrl && !inviteError));

	async function sendInvite(share: boolean) {
		if (preparingLink) return;
		const code = routeCode;
		sharing = true;
		try {
			const url = inviteUrl || (await makePrivateInvite());
			if (!url || code !== routeCode) return;
			if (share) await navigator.share({ title: 'Arc Spirits', text: 'Join my room!', url });
			else await navigator.clipboard.writeText(url);
			if (code !== routeCode) return;
			copied = !share;
			inviteHandedOut(url);
		} catch (err) {
			if (share && err instanceof DOMException && err.name === 'AbortError') return;
			// Clipboard or Web Share blocked: offer a selectable link instead.
			if (code === routeCode) inviteOpen = true;
		} finally {
			sharing = false;
		}
	}
	const copyInvite = () => sendInvite(false);
	const shareInvite = () => sendInvite(true);

	// ── Joining from the invite link ─────────────────────────────────────────
	// A friend who opens the link is only looking at the room. Tapping a seat asks for a
	// name, makes the guest identity, joins the room and takes that seat.
	const NAME_KEY = 'arc-player-name';
	// A full account plays under its own name; a guest types one.
	const accountName = $derived(auth.isPermanent ? auth.displayName || 'Nameless Spirit' : null);
	let joinSeat = $state<SeatColor | null>(null);
	let joinName = $state('');
	let joinError = $state<string | null>(null);
	let takebackBusy = $state(false);
	let takebackError = $state<string | null>(null);
	let seatIntent: ReturnType<typeof beginSeatIntent> | null = null;

	function resetSeatIntent() {
		seatIntent?.cancel();
		seatIntent = null;
		if (pendingAction === 'claim') pendingAction = null;
		joinSeat = null;
		joinName = '';
		joinError = null;
		takebackBusy = false;
		takebackError = null;
	}

	// A first guest's sign-in momentarily clears the room. Keep that intent,
	// but retire any sheet/request belonging to a previous player or phase.
	let seatViewer: string | null | undefined;
	$effect(() => {
		const user = auth.user?.id ?? null;
		const status = room?.status;
		const claiming = joinSeat || pendingAction === 'claim';
		if (
			(seatViewer !== undefined && user !== seatViewer && !seatIntent?.current()) ||
			(status && ((claiming && status !== 'lobby') || (takebackBusy && status !== 'active')))
		) {
			untrack(resetSeatIntent);
		}
		seatViewer = user;
	});

	function openJoin(seat: SeatColor) {
		if (seatIntent || pendingAction !== null) return;
		joinName = accountName ?? auth.displayName ?? readPreference(NAME_KEY) ?? '';
		joinError = null;
		joinSeat = seat;
	}
	function closeJoin() {
		resetSeatIntent();
	}

	function confirmJoin() {
		if (!joinSeat || pendingAction !== null) return;
		const typed = (accountName ?? joinName).trim();
		if (!typed) {
			joinError = 'Enter a name first.';
			return;
		}
		return runSeatIntent(joinSeat, 'claim', typed);
	}

	async function runSeatIntent(
		seat: SeatColor,
		kind: 'claim' | 'ask' | 'allow' | 'refuse',
		name?: string
	) {
		const code = room?.roomCode;
		if (!room || !code || code !== routeCode || code !== targetedCode || seatIntent) return;
		const lobby = kind === 'claim';
		if (lobby && pendingAction !== null) return;
		const holder = room.seats[seat]?.memberId;
		const requestId = room.seatRequests?.[seat]?.requestId;
		const intent = beginSeatIntent(() => ({
			roomCode:
				targetedCode === routeCode && (!room || room.roomCode === routeCode) ? routeCode : null,
			userId: auth.user?.id ?? null,
			anonymous: auth.isAnonymous,
			pending: auth.pending || auth.isQuarantined
		}));
		seatIntent = intent;
		if (lobby) {
			pendingAction = 'claim';
			actionError = joinError = null;
		} else {
			takebackBusy = true;
			takebackError = null;
		}
		try {
			const entry =
				name === undefined
					? undefined
					: {
							resolve: async () => {
								const player = await auth.resolvePlayIdentity(name);
								// Let the root layout start its guest re-entry first. Our join
								// supersedes that read, not the other way round.
								await tick();
								return player;
							},
							join: (player: string, signal: AbortSignal) => {
								if (lobby && !auth.isPermanent) writePreference(NAME_KEY, name);
								return joinPlayRoom(code, player, { signal });
							}
						};
			const done = await intent.run(async (signal) => {
				if (room?.roomCode !== code || !isMember) throw new Error('Please rejoin the room.');
				if (lobby) {
					if (mySeat === seat) return;
					if (!isLobby || mySeat || room.seats[seat]?.memberId) {
						throw new Error('That seat is no longer available.');
					}
					await claimSeat(seat, { signal });
				} else {
					// A fresh join may have restored a seat or an earlier request.
					// Never replace it, or act on a newly occupied or returned seat.
					if (
						kind === 'ask' &&
						(mySeat || Object.values(room.seatRequests ?? {}).some((r) => r?.mine))
					)
						return;
					if (
						room.status !== 'active' ||
						!room.seats[seat]?.canTakeBack ||
						room.seats[seat]?.memberId !== holder ||
						room.seatRequests?.[seat]?.requestId !== requestId
					) {
						throw new Error('That seat has changed. Please check the board.');
					}
					await seatTakeback(seat, kind === 'ask' ? undefined : kind === 'allow', { signal });
				}
			}, entry);
			if (done && intent.current() && lobby && isLobby && mySeat === seat) {
				joinSeat = null;
				pickerSeat = seat;
				pickerIsBot = false;
			}
		} catch (err) {
			if (!intent.current()) return;
			const message = err instanceof Error ? err.message : 'Could not update this seat.';
			if (!lobby) takebackError = message;
			else if (joinSeat) joinError = message;
			else actionError = message;
		} finally {
			if (seatIntent === intent) {
				seatIntent = null;
				if (lobby && pendingAction === 'claim') pendingAction = null;
				if (!lobby) takebackBusy = false;
			}
		}
	}

	// ── Chat drawer ──────────────────────────────────────────────────────────
	let chatOpen = $state(false);
	function setChat(open: boolean) {
		chatOpen = open;
		// Pause unread counting while the drawer is up.
		setRoomChatOpen(open);
	}
	// The shell's top-right controls yield while a lobby overlay is up (they'd
	// otherwise paint over the overlay's own close button).
	$effect(() => {
		if (!browser) return;
		document.body.classList.toggle(
			'pregame-overlay-open',
			chatOpen || (inviteOpen && canInvite && isLobby) || joinSeat !== null
		);
		return () => document.body.classList.remove('pregame-overlay-open');
	});

	onMount(() => {
		const params = new URLSearchParams(location.search);
		const isE2E = params.has('e2e');
		// A host can opt into sharing straight from room setup.
		if (params.get('invite') === '1') {
			inviteOpen = true;
			params.delete('invite');
			const query = params.toString();
			const url = location.pathname + (query ? '?' + query : '') + location.hash;
			// It is a one-time request, not part of the room link.
			try {
				replaceState(url, page.state);
			} catch {
				// The initial document mount can precede SvelteKit's router.
				window.history.replaceState(window.history.state, '', url);
			}
		}

		const initialView = data.initialView;
		if (initialView) {
			targetedCode = normalizeCode(initialView.projection.roomCode);
			hydratePlayRoom(initialView);
		} else {
			const roomCode = String(page.params.roomCode ?? '')
				.trim()
				.toUpperCase();
			targetedCode = roomCode || null;
			if (!roomCode) {
				routeError = 'Missing room code.';
			} else {
				void openRoom(roomCode);
			}
		}

		const preloadAbort = new AbortController();
		// E2E: `?e2e` skips the ~240-image board-art preload (which otherwise saturates
		// the network and gates the board) and renders with placeholder art instead.
		if (isE2E) {
			void loadAssetDataSkipImages();
		} else {
			void preloadAssetImages(preloadAbort.signal);
		}

		void fetch(apiUrl('/api/play/config'))
			.then((res) => (res.ok ? res.json() : null))
			.then((config: { aiPlayers?: unknown; invitations?: unknown } | null) => {
				aiPlayers = config?.aiPlayers === true;
				invitations = config?.invitations === true;
			})
			.catch(() => {});

		let removeImmersiveInputGuard: (() => void) | null = null;
		if (browser) {
			document.documentElement.classList.add('immersive-play');
			document.body.classList.add('immersive-play');
			window.scrollTo(0, 0);
			removeImmersiveInputGuard = installScrollLock();
		}

		return () => {
			++openRun;
			resetSeatIntent();
			openAbort?.abort();
			preloadAbort.abort();
			playState.disconnect();
			if (browser) {
				removeImmersiveInputGuard?.();
				document.documentElement.classList.remove('immersive-play');
				document.body.classList.remove('immersive-play');
			}
		};
	});

	onDestroy(() => {
		if (!browser) playState.disconnect();
	});

	async function runAction(label: string, work: () => Promise<unknown>): Promise<boolean> {
		pendingAction = label;
		actionError = null;
		try {
			await work();
			return true;
		} catch (err) {
			actionError = err instanceof Error ? err.message : 'Action failed.';
			return false;
		} finally {
			pendingAction = null;
		}
	}

	async function postBots(path: string, body?: unknown) {
		if (!room) throw new Error('No room is loaded.');
		await postPlayJson(`/api/play/sessions/${encodeURIComponent(room.roomCode)}/bots/${path}`, {
			...((body && typeof body === 'object' ? body : {}) as Record<string, unknown>)
		});
	}

	/** Claim a specific seat slot (tapping an open frame), then pick a guardian. */
	function takeSeat(seat?: SeatColor) {
		const target = seat ?? openSeats[0];
		if (!target) return;
		// Not in the room yet (came by the invite link): name, join, then sit.
		if (!isMember) {
			openJoin(target);
			return;
		}
		return runSeatIntent(target, 'claim');
	}
	// Live bots use the shared arc-bot-v1 contract. The only public policy key is the
	// trained ML policy (badged "ML Bot" on the seat frame); old heuristic difficulty
	// names normalize to this server-side.
	const addBotAction = () => runAction('add-bot', () => postBots('add', { difficulty: 'neural' }));
	// The Claude model of the next AI seat (Opus or Fable); the choice is remembered on this device.
	const AI_MODEL_KEY = 'arc-ai-model';
	let aiModel = $state<string>(DEFAULT_AI_MODEL_KEY);
	onMount(() => {
		try {
			aiModel = aiModelKey(localStorage.getItem(AI_MODEL_KEY)) ?? DEFAULT_AI_MODEL_KEY;
		} catch {
			/* storage blocked */
		}
	});
	function setAiModel(value: string) {
		aiModel = aiModelKey(value) ?? DEFAULT_AI_MODEL_KEY;
		try {
			localStorage.setItem(AI_MODEL_KEY, aiModel);
		} catch {
			/* storage blocked */
		}
	}
	const aiModelLabel = $derived(AI_MODELS.find((m) => m.key === aiModel)?.label ?? 'Opus');
	const addAiAction = () =>
		runAction('add-ai', () => postBots('add', { difficulty: 'ai', model: aiModel }));
	// Navigation timer (host-only, lobby-only). The <select> works in strings, so "none"
	// is the sentinel for the no-limit (null) preset.
	const navTimerDuration = $derived(room?.navigationDurationMs ?? null);
	const navTimerValue = $derived(navTimerDuration == null ? 'none' : String(navTimerDuration));
	const navTimerLabel = $derived(
		NAVIGATION_TIMER_OPTIONS.find((o) => o.ms === navTimerDuration)?.label ?? 'Custom'
	);
	const setNavTimer = (value: string) =>
		runAction('nav-timer', () =>
			sendPlayCommand({
				type: 'setNavigationTimer',
				durationMs: value === 'none' ? null : Number(value)
			})
		);
	const removeBotAction = (seat: SeatColor) =>
		runAction(`remove-${seat}`, () => postBots('remove', { seat }));
	const releaseMySeat = () => runAction('release', () => sendPlayCommand({ type: 'releaseSeat' }));
	const startGame = () => {
		playMenuSfx('game-start', { volume: 0.85 });
		return runAction('start', () => startPlayGame());
	};

	// Lobby UI sounds via a delegated action: every button/link plays a hover +
	// click one-shot (Start Game gets its own launch sound, fired in startGame).
	// Using use: keeps the handlers off the element as inline attributes, so the
	// container <div> stays a clean non-interactive node (no a11y warnings).
	function lobbySfx(node: HTMLElement) {
		let last: Element | null = null;
		const over = (e: Event) => {
			// A finger does not hover: without this a tap played the hover sound and the click.
			if ((e as PointerEvent).pointerType !== 'mouse') return;
			const btn = (e.target as Element)?.closest?.('button, a');
			if (!btn || (btn as HTMLButtonElement).disabled) {
				last = null;
				return;
			}
			if (btn === last) return;
			last = btn;
			playMenuSfx('ui-hover', { volume: 0.4 });
		};
		const click = (e: Event) => {
			const btn = (e.target as Element)?.closest?.('button, a');
			if (!btn || (btn as HTMLButtonElement).disabled) return;
			if (btn.getAttribute('data-testid') === 'start-game') return; // launch sound instead
			playMenuSfx('ui-click');
		};
		node.addEventListener('pointerover', over);
		node.addEventListener('click', click);
		return {
			destroy() {
				node.removeEventListener('pointerover', over);
				node.removeEventListener('click', click);
			}
		};
	}

	// ── Opening the room: never a dead end ────────────────────────────────────
	// A dropped connection or a slow answer used to leave "Opening room" up for good, or an
	// error card with no way forward (Michael, 2026-11-29: "the game wouldn't open from his
	// browser again"). A load that does not answer in time is tried again, and both the wait and
	// the error offer "Try again".
	const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
	const OPEN_TIMEOUT_MS = 12_000;
	const OPEN_ATTEMPTS = 3;
	let opening = $state(false);
	let openSlow = $state(false);
	let openRun = 0;
	let openAbort: AbortController | null = null;
	const openingError = $derived(
		routeError ?? (!opening && !playState.isLoading && (!room || !member) ? playState.error : null)
	);
	async function openRoom(roomCode: string, retarget = false) {
		openAbort?.abort();
		const run = ++openRun;
		routeError = null;
		opening = true;
		openSlow = false;
		let lastError: unknown = null;
		for (let attempt = 0; attempt < OPEN_ATTEMPTS; attempt++) {
			const abort = new AbortController();
			openAbort = abort;
			const timer = setTimeout(() => {
				if (run !== openRun) return;
				openSlow = true;
				abort.abort();
			}, OPEN_TIMEOUT_MS);
			try {
				const load = retarget && attempt === 0 ? retargetPlayRoom : loadPlayRoom;
				await load(roomCode, { signal: abort.signal });
				if (run === openRun) opening = false;
				return;
			} catch (err) {
				lastError = abort.signal.aborted ? new Error('The server did not answer in time.') : err;
			} finally {
				clearTimeout(timer);
				if (openAbort === abort) openAbort = null;
			}
			if (run !== openRun || targetedCode !== roomCode) return;
			// A room that does not exist, or that this browser may not see, will not appear by waiting.
			if (lastError instanceof Error && /status (403|404)/.test(lastError.message)) break;
			await pause(900 * (attempt + 1));
			if (run !== openRun || targetedCode !== roomCode) return;
		}
		opening = false;
		const message = lastError instanceof Error ? lastError.message : 'Failed to load room.';
		routeError = /status 404/.test(message)
			? 'This room does not exist, or it is private and this browser is not one of its players.'
			: `${message} Check your connection and try again.`;
	}
	function retryOpen() {
		if (routeCode) void openRoom(routeCode);
	}

	// ── Taking back a seat in a running game (SeatTakeback.svelte, seatPresence.ts) ──
	function askForSeat(seat: SeatColor) {
		const name = isMember
			? undefined
			: (accountName ?? auth.displayName ?? readPreference(NAME_KEY)) ||
				room?.seats[seat]?.displayName ||
				'Player';
		return runSeatIntent(seat, 'ask', name);
	}
	/** Copy the link that lets a dropped player open this game again (SeatTakeback). */
	async function copyRejoinLink(): Promise<boolean> {
		try {
			const url = inviteUrl || (isPrivateRoom ? await makePrivateInvite() : '');
			if (!url) return false;
			await navigator.clipboard.writeText(url);
			inviteHandedOut(url);
			return true;
		} catch {
			return false;
		}
	}
	function answerSeat(seat: SeatColor, allow: boolean) {
		return runSeatIntent(seat, allow ? 'allow' : 'refuse');
	}

	function openDialog(node: HTMLDialogElement) {
		node.showModal();
		return { destroy: () => node.close() };
	}

	async function leaveRoom() {
		resetSeatIntent();
		// Give up my seat (if I hold one) so it frees up, then return to the room list.
		if (member?.seatColor) {
			try {
				await sendPlayCommand({ type: 'releaseSeat' });
			} catch {
				/* leave regardless */
			}
		}
		await goto('/play/browse');
	}
</script>

<svelte:head>
	<title>{room?.roomCode ?? 'Room'} | Arc Spirits Play</title>
</svelte:head>

<div class:immersive-route={!!room && !isLobby && !isClosed} class="play-room">
	{#if openingError}
		<MenuShell>
			<div class="closed">
				<h1 class="closed-title">Room unavailable</h1>
				<p class="closed-sub" data-testid="room-error">{openingError}</p>
				<button type="button" class="game-btn ghost" data-testid="room-retry" onclick={retryOpen}
					>Try again</button
				>
				<button type="button" class="game-btn ghost" onclick={() => goto('/play/browse')}>
					← Back to rooms
				</button>
			</div>
		</MenuShell>
	{:else if !room || !member}
		<MenuShell>
			<div class="closed">
				<h1 class="closed-title">Opening room</h1>
				<p class="closed-sub">
					{#if auth.pending || auth.isQuarantined}
						Checking your account before reopening this room…
					{:else}
						{openSlow
							? 'This is taking longer than it should. Still trying…'
							: 'Loading the live room state.'}
					{/if}
				</p>
				{#if auth.pending || auth.isQuarantined}
					<button type="button" class="game-btn ghost" onclick={() => invalidate('supabase:auth')}
						>Check again</button
					>
					<button type="button" class="game-btn ghost" onclick={() => goto('/play')}
						>Back to menu</button
					>
				{:else if openSlow}
					<button type="button" class="game-btn ghost" data-testid="room-retry" onclick={retryOpen}
						>Try again</button
					>
				{/if}
			</div>
		</MenuShell>
	{:else if isClosed}
		<MenuShell>
			<div class="closed">
				<span class="game-eyebrow amber">Room {room.roomCode}</span>
				<h1 class="closed-title">Room closed</h1>
				<p class="closed-sub">
					This room was closed because everyone left, or it stayed open too long without a game
					finishing.
				</p>
				<button type="button" class="game-btn ghost" onclick={() => goto('/play/browse')}>
					← Back to rooms
				</button>
				<span class="closed-hint">Returning to the room list…</span>
			</div>
		</MenuShell>
	{:else if isLobby}
		<MenuShell>
			<div
				class="lobby"
				data-testid="lobby"
				use:lobbySfx
				inert={!!pickerSeat || chatOpen || (inviteOpen && canInvite) || !!joinSeat}
			>
				<div class="tools">
					<button
						class="game-btn ghost leave-btn"
						type="button"
						data-testid="leave-room"
						onclick={leaveRoom}
					>
						<GameIcon name="back" size={17} /> Leave
					</button>
					<button
						type="button"
						class="game-btn ghost chat-tab"
						data-testid="lobby-chat-tab"
						onclick={() => setChat(true)}
						aria-label="Open room chat"
					>
						<svg viewBox="0 0 24 24" aria-hidden="true"
							><path
								d="M4 6a3 3 0 013-3h10a3 3 0 013 3v7a3 3 0 01-3 3H9l-4.2 3.6c-.5.4-.8.2-.8-.4V6z"
								fill="none"
								stroke="currentColor"
								stroke-width="1.7"
								stroke-linejoin="round"
							/></svg
						>
						<span>Chat</span>
						{#if playState.chatUnread > 0}
							<span class="chat-badge" data-testid="chat-unread"
								>{Math.min(playState.chatUnread, 9)}</span
							>
						{/if}
					</button>
				</div>

				<header class="room-title">
					<div class="status" class:off={!playState.isConnected} role="status">
						{isPrivateRoom ? 'Private room' : 'Public room'}
						<span
							>{playState.isConnected
								? 'Live'
								: playState.isReconnecting
									? 'Reconnecting'
									: 'Offline'}</span
						>
					</div>
					<h1 data-testid="room-code" data-selectable>{room.roomCode}</h1>
					{#if canInvite}
						<div class="sharing">
							<button
								type="button"
								class="game-btn ghost copy-chip"
								disabled={preparingLink}
								onclick={copyInvite}
								title="Copy the invite link"
							>
								{copied ? '✓ Copied' : 'Copy link'}
							</button>
							{#if canShare}<button
									type="button"
									class="game-btn ghost"
									disabled={preparingLink}
									onclick={shareInvite}>Share</button
								>{/if}
						</div>
					{:else}
						<span data-testid="room-closed-to-links">Private · no invite link</span>
					{/if}
				</header>
				{#if actionError || inviteError}
					<p class="error" role="alert">{actionError ?? inviteError}</p>
				{/if}

				<section class="party">
					<h2>
						{!mySeat && openSeats.length
							? 'Choose a seat'
							: mySeat && !room.seats[mySeat]?.selectedGuardian
								? 'Choose a Guardian'
								: 'Your party'}
						<span>{occupiedSeats.length} / {SEAT_COLORS.length}</span>
					</h2>
					<ul class="seats">
						{#each SEAT_COLORS as seat, index (seat)}
							{@const s = room.seats[seat]}
							{@const filled = !!s?.memberId}
							{@const bot = filled && isBotSeat(s)}
							{@const mine = filled && s.memberId === member.id}
							{@const gname = filled ? s.selectedGuardian : null}
							{@const art = gname ? guardianArt(gname) : null}
							{@const actable = mine || (isHost && bot)}
							{@const player = bot ? botLabel(s.displayName ?? '') : (s.displayName ?? 'Player')}
							<li class="seat" class:mine>
								{#if filled}
									<button
										type="button"
										class="seat-hit"
										disabled={!actable || pendingAction !== null}
										onclick={() => (mine ? openMyPicker() : openBotPicker(seat))}
										aria-label={actable
											? `${gname ? 'Change' : 'Choose'} ${mine ? 'your' : `${s.displayName ?? 'the bot'}'s`} guardian`
											: `${player} — ${gname ?? 'no guardian yet'}`}
									>
										<span class="portrait">
											{#if art}
												<img src={art} alt="" />
											{:else}
												{player.slice(0, 1)}
											{/if}
										</span>
										<span class="pname" title={player}>{player}</span>
										<span class="guardian">{gname ?? 'No Guardian'}</span>
										{#if mine || bot}
											<span class="badge"
												>{mine ? 'You' : s.isAi ? 'AI' : 'Bot'}{actable
													? gname
														? ' · Change'
														: ' · Choose'
													: ''}</span
											>
										{/if}
									</button>
									{#if mine || (isHost && bot)}
										<button
											type="button"
											class="game-close seat-x"
											data-testid={bot ? 'remove-bot-' + seat : undefined}
											title={mine ? 'Leave your seat' : 'Remove bot'}
											aria-label={mine ? 'Leave your seat' : 'Remove ' + player}
											onclick={() => (mine ? releaseMySeat() : removeBotAction(seat))}
											disabled={pendingAction !== null}><GameIcon name="close" size={17} /></button
										>
									{/if}
								{:else}
									<button
										type="button"
										class="seat-hit vacant"
										data-testid={!mySeat && seat === openSeats[0] ? 'take-seat' : undefined}
										onclick={() => (!mySeat ? takeSeat(seat) : (inviteOpen = canInvite))}
										disabled={pendingAction !== null || (mySeat !== null && !canInvite)}
										aria-label={!mySeat
											? `Sit at seat ${index + 1}`
											: canInvite
												? 'Invite a player'
												: 'Empty seat'}
									>
										<span class="portrait" aria-hidden="true"
											>{!mySeat || canInvite ? '+' : '–'}</span
										>
										<span class="pname">Seat {index + 1}</span>
										<span class="guardian">
											{!mySeat ? 'Take seat' : canInvite ? 'Invite player' : 'Open'}
										</span>
									</button>
								{/if}
							</li>
						{/each}
					</ul>
				</section>
				<div class="lbar">
					<div class="settings">
						{#if isHost}
							<label class="setting" data-testid="nav-timer-field">
								<span class="setting-label">Nav timer</span>
								<select
									class="ctl"
									data-testid="nav-timer"
									value={navTimerValue}
									onchange={(e) => setNavTimer((e.currentTarget as HTMLSelectElement).value)}
									disabled={pendingAction !== null}
									aria-label="Navigation timer per round"
								>
									{#each NAVIGATION_TIMER_OPTIONS as opt (opt.label)}
										<option value={opt.ms == null ? 'none' : String(opt.ms)}>{opt.label}</option>
									{/each}
								</select>
							</label>
							{#if BOTS_ENABLED}
								<button
									class="game-btn ghost"
									data-testid="add-bot"
									onclick={addBotAction}
									disabled={pendingAction !== null || openSeats.length === 0}
								>
									{pendingAction === 'add-bot' ? 'Summoning…' : '+ Add bot'}
								</button>
							{/if}
							{#if aiPlayers}
								<label class="setting" data-testid="ai-model-field">
									<span class="setting-label">AI model</span>
									<select
										class="ctl"
										data-testid="ai-model"
										value={aiModel}
										onchange={(e) => setAiModel((e.currentTarget as HTMLSelectElement).value)}
										disabled={pendingAction !== null}
										aria-label="Claude model of the next AI player"
									>
										{#each AI_MODELS as m (m.key)}
											<option value={m.key}>{m.label}</option>
										{/each}
									</select>
								</label>
								<button
									class="game-btn ghost"
									data-testid="add-ai"
									onclick={addAiAction}
									disabled={pendingAction !== null || openSeats.length === 0}
									title="Add an AI player (Claude {aiModelLabel})"
								>
									{pendingAction === 'add-ai' ? 'Summoning…' : '+ Add AI'}
								</button>
							{/if}
						{:else}
							<span class="setting-chip" data-testid="nav-timer-readonly"
								>Nav timer · {navTimerLabel}</span
							>
						{/if}
					</div>

					{#if isHost}
						<div class="start-wrap">
							{#if startBlockedReason}
								<span class="start-reason" data-testid="start-blocked-reason"
									>{startBlockedReason}</span
								>
							{/if}
							<button
								class="game-btn amber start"
								data-testid="start-game"
								onclick={startGame}
								disabled={pendingAction !== null || !canStart}
							>
								<span>{pendingAction === 'start' ? 'Starting…' : 'Start Game'}</span>
							</button>
						</div>
					{:else}
						<span class="wait-chip" data-testid="lobby-wait"
							>{mySeat
								? 'Waiting for the host…'
								: openSeats.length
									? 'Choose a seat to join'
									: 'The room is full'}</span
						>
					{/if}
				</div>
			</div>

			{#if inviteOpen && canInvite}
				<dialog
					class="invite-sheet"
					aria-label="Invite players"
					use:openDialog
					data-scrolls
					oncancel={() => (inviteOpen = false)}
				>
					<span class="dialog-title">Invite players</span>
					<p class="ihint" data-testid="invite-hint">
						{isPrivateRoom
							? 'This room is private. Each link lets one player in: copy a new link for each friend.'
							: 'Anyone with this link lands straight in this room.'}
					</p>
					{#if inviteError}<p class="error" role="alert">{inviteError}</p>{/if}
					<div class="irow">
						<input
							readonly
							placeholder={preparingLink ? 'Preparing link…' : 'Select Copy to retry'}
							aria-label="Invite link"
							value={inviteUrl}
							onclick={(e) => (e.currentTarget as HTMLInputElement).select()}
						/>
						<button class="game-btn amber" disabled={preparingLink} onclick={copyInvite}
							>{copied ? '✓ Copied' : 'Copy'}</button
						>
						{#if canShare}
							<button class="game-btn amber" disabled={preparingLink} onclick={shareInvite}
								>Share</button
							>
						{/if}
					</div>
					<button class="game-btn ghost idone" onclick={() => (inviteOpen = false)}>Done</button>
				</dialog>
			{/if}
			{#if joinSeat}
				<dialog
					class="invite-sheet"
					use:openDialog
					aria-label="Join this room"
					data-scrolls
					oncancel={closeJoin}
				>
					<form
						data-testid="join-sheet"
						aria-label="Join this room"
						onsubmit={(e) => {
							e.preventDefault();
							void confirmJoin();
						}}
					>
						<span class="dialog-title">Join this room</span>
						<p class="ihint">
							{accountName
								? `You will play as ${accountName}.`
								: 'Choose the name the other players will see.'}
						</p>
						<div class="irow">
							{#if accountName === null}
								<!-- svelte-ignore a11y_autofocus -->
								<input
									class="join-name"
									aria-label="Your name"
									data-testid="join-name"
									disabled={pendingAction !== null}
									bind:value={joinName}
									maxlength="40"
									placeholder="Your name"
									autocomplete="nickname"
									autofocus
								/>
							{/if}
							<button
								class="game-btn amber"
								type="submit"
								data-testid="join-confirm"
								disabled={pendingAction !== null}
							>
								{pendingAction === 'claim'
									? 'Joining…'
									: `Take seat ${SEAT_COLORS.indexOf(joinSeat) + 1}`}
							</button>
						</div>
						{#if joinError}
							<p class="ihint join-error" role="alert" data-testid="join-error">{joinError}</p>
						{/if}
						<button type="button" class="game-btn ghost idone" onclick={closeJoin}>Cancel</button>
					</form>
				</dialog>
			{/if}
			<GameChat variant="drawer" open={chatOpen} onClose={() => setChat(false)} />

			<GuardianPicker
				open={pickerSeat !== null}
				title={pickerIsBot ? `Set ${pickerSeat} bot's Guardian` : 'Choose your Guardian'}
				subtitle={pickerIsBot
					? 'As host, you pick the bot’s champion.'
					: 'Bind a champion to your seat.'}
				guardians={room.guardianPool ?? []}
				takenBy={takenByOthers(pickerSeat)}
				current={pickerSeat ? (room.seats[pickerSeat]?.selectedGuardian ?? null) : null}
				accent={PLAYER_ACCENT}
				onPick={handlePick}
				onClose={() => (pickerSeat = null)}
			/>
		</MenuShell>
	{:else}
		<div class="game-viewport" inert={rotateRequired.current}>
			{#if !assetState.imagesReady}
				<AssetLoadingScreen progress={assetState.imageProgress} dataReady={assetState.isLoaded} />
			{:else}
				<GameBoard2D
					{room}
					{member}
					assets={assetState}
					behindRotateGate={rotateRequired.current}
					onCopyGameLink={canInvite ? copyRejoinLink : null}
				/>
				<SeatTakeback
					{room}
					{mySeat}
					busy={takebackBusy}
					error={takebackError}
					onAsk={askForSeat}
					onAnswer={answerSeat}
					onCopyLink={canInvite ? copyRejoinLink : null}
				/>
			{/if}
		</div>
		<!-- The board is landscape-only; pre-game screens are portrait-capable. -->
		<RotateGate />
	{/if}

	{#if room && member && !isClosed && !openingError}
		<ConnectionStatus
			isConnected={playState.isConnected}
			isReconnecting={playState.isReconnecting}
			onReconnect={() => playState.connect()}
		/>
	{/if}
</div>

<style>
	:global(html.immersive-play),
	:global(body.immersive-play) {
		height: 100%;
		overflow: hidden;
		overscroll-behavior: none;
	}
	:global(body.immersive-play) {
		position: fixed;
		inset: 0;
		width: 100%;
		max-width: 100%;
		height: 100vh;
		height: 100dvh;
		margin: 0;
		touch-action: none;
	}
	:global(body.immersive-play .topbar) {
		display: none !important;
	}
	:global(body.immersive-play .app),
	:global(body.immersive-play .app > .flex-1) {
		position: fixed;
		inset: 0;
		width: 100%;
		height: 100vh; /* fallback */
		height: 100dvh;
		min-height: 0;
		overflow: hidden;
		overscroll-behavior: none;
		touch-action: none;
	}

	.play-room {
		max-width: 1320px;
		margin: 0 auto;
		padding: 32px 24px 80px;
	}
	.play-room.immersive-route {
		/* The fixed insets already fill the visible viewport. Explicit vw/dvh
		   sizes can lag a resize by one frame in Firefox, clipping the board. */
		position: fixed;
		inset: 0;
		max-width: none;
		margin: 0;
		padding: 0;
		overflow: hidden;
		overscroll-behavior: none;
		touch-action: none;
	}
	.game-viewport {
		position: relative;
		width: 100%;
		height: 100%;
		overflow: hidden;
		overscroll-behavior: none;
		touch-action: none;
		background: var(--color-void);
	}

	/* Keep all seats on the same table, with room tools above and host actions below. */
	.lobby {
		width: min(100%, 1340px);
		margin: auto;
		padding: var(--menu-clearance) max(4vw, env(safe-area-inset-right))
			max(24px, env(safe-area-inset-bottom)) max(4vw, env(safe-area-inset-left));
		display: flex;
		flex-direction: column;
		gap: clamp(24px, 6dvh, 80px);
		min-width: 0;
	}
	.tools,
	.sharing,
	.status,
	.lbar,
	.settings,
	.setting,
	.start-wrap,
	.irow {
		display: flex;
		align-items: center;
		gap: 10px;
	}
	.tools {
		position: absolute;
		left: calc(var(--menu-edge) + env(safe-area-inset-left));
		top: var(--menu-top);
	}
	.tools button {
		padding-inline: 14px;
	}
	.chat-tab :global(svg) {
		width: 19px;
		height: 19px;
	}
	.chat-badge {
		background: var(--menu-gold);
		color: #090610;
		padding: 3px 6px;
		border-radius: 99px;
	}
	.room-title {
		display: grid;
		justify-items: center;
		gap: 12px;
		color: var(--color-parchment);
	}
	.status {
		font-size: 0.9rem;
	}
	.status span {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.status span::before {
		content: '';
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: #82e6b2;
	}
	.status.off span::before {
		background: #ffbc70;
	}
	.room-title h1,
	.closed-title,
	.dialog-title,
	.party h2 {
		margin: 0;
		font: normal clamp(2.3rem, 4.1vw, 4rem)/1.08 var(--font-display);
		letter-spacing: 0.065em;
		color: var(--menu-cream);
	}
	.room-title h1 {
		letter-spacing: 0.12em;
		padding-left: 0.12em;
	}
	.error,
	.join-error {
		color: #ffb4ac;
		text-align: center;
		overflow-wrap: anywhere;
	}
	.party h2 {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 14px;
		font-size: clamp(1.25rem, 2vw, 1.65rem);
	}
	.party h2::before,
	.party h2::after {
		content: '';
		height: 1px;
		background: var(--menu-border);
		flex: 1;
	}
	.party h2 span {
		color: var(--menu-gold);
		font-size: 0.85em;
		letter-spacing: 0.04em;
		white-space: nowrap;
	}
	.seats {
		--portrait: clamp(76px, min(10vw, 15dvh), 138px);
		display: grid;
		grid-template-columns: repeat(6, minmax(0, 1fr));
		align-items: start;
		gap: clamp(8px, 1vw, 18px);
		padding: 0;
		margin: clamp(18px, 4dvh, 44px) 0 0;
		list-style: none;
	}
	.seat {
		position: relative;
		min-width: 0;
	}
	.seat-hit {
		display: flex;
		flex-direction: column;
		gap: 5px;
		align-items: center;
		width: 100%;
		color: var(--menu-cream);
		min-width: 0;
		cursor: pointer;
	}
	.seat-hit:disabled {
		cursor: default;
	}
	.seat-hit:focus-visible {
		outline: 2px solid white;
		outline-offset: 4px;
		border-radius: 10px;
	}
	.portrait {
		display: grid;
		place-items: center;
		overflow: hidden;
		width: var(--portrait);
		aspect-ratio: 1;
		border-radius: 50%;
		border: 2px solid #998ba3;
		margin-bottom: 10px;
		color: var(--menu-cream);
		background: rgb(21 16 35 / 74%);
		font: normal calc(var(--portrait) * 0.42)/1 var(--font-display);
		box-shadow:
			0 0 0 3px #0d0a17,
			0 0 0 4px var(--menu-border);
		transition: transform var(--m-quick) var(--ease-out);
	}
	.portrait img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.mine .portrait {
		border-color: var(--menu-gold);
	}
	.vacant .portrait {
		box-shadow: none;
		color: #e4d6b5;
		font: 200 calc(var(--portrait) * 0.42)/1 var(--font-body);
		border: 1px dashed rgb(241 223 187 / 50%);
		background: rgb(12 9 26 / 26%);
	}
	.seat-hit:hover:not(:disabled) .portrait,
	.seat-hit:focus-visible .portrait {
		transform: translateY(-3px);
		border-color: var(--menu-gold);
		background: #27202f;
	}
	.pname,
	.guardian,
	.badge {
		display: block;
		white-space: nowrap;
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.pname {
		font: normal clamp(1rem, 1.45vw, 1.3rem)/1.25 var(--font-display);
		letter-spacing: 0.045em;
	}
	.guardian {
		font-size: 0.9rem;
		color: var(--color-parchment);
	}
	.badge {
		color: var(--menu-gold);
		font-size: 0.82rem;
	}
	.seat-x {
		position: absolute;
		top: -6px;
		right: max(-3px, calc(50% - var(--portrait) * 0.6));
		border-radius: 50%;
		background: #17152a;
	}
	.seat-x:hover {
		background: #502e3f;
	}
	.lbar {
		border-top: 1px solid var(--menu-border);
		padding-top: clamp(15px, 3dvh, 30px);
		justify-content: space-between;
		gap: 16px;
		flex-wrap: wrap;
		color: var(--color-parchment);
		font-size: 0.92rem;
	}
	.settings,
	.start-wrap {
		max-width: 100%;
		flex-wrap: wrap;
	}
	.start-wrap {
		margin-left: auto;
	}
	.start {
		min-width: 180px;
		min-height: 50px;
	}
	.start-reason {
		max-width: 240px;
		line-height: 1.35;
		font-size: 0.88rem;
		text-align: right;
	}
	.ctl,
	.irow input {
		min-width: 0;
		min-height: 44px;
		padding: 0 12px;
		background: #100c1c;
		color: white;
		border: 1px solid var(--menu-border);
		border-radius: 9px;
		font-size: 1rem;
	}
	.ctl {
		cursor: pointer;
	}
	.invite-sheet input:focus-visible,
	.ctl:focus-visible {
		outline: 2px solid var(--menu-gold);
		outline-offset: 2px;
	}
	.ctl:disabled {
		opacity: 0.55;
	}
	.invite-sheet {
		margin: auto;
		width: min(530px, 100vw - 28px);
		max-height: calc(100dvh - 32px);
		overflow-y: auto;
		overscroll-behavior: contain;
		touch-action: pan-y;
		background: #12101f;
		color: var(--menu-cream);
		padding: clamp(16px, 4vw, 32px);
		border-radius: 16px;
		border: 1px solid var(--menu-border);
	}
	.invite-sheet::backdrop {
		background: rgb(5 3 12 / 78%);
	}
	.dialog-title {
		font-size: 1.6rem;
	}
	.ihint {
		margin: 12px 0 20px;
		line-height: 1.48;
		overflow-wrap: anywhere;
	}
	.irow {
		flex-wrap: wrap;
	}
	.irow input {
		flex: 1 1 165px;
	}
	.idone {
		margin-top: 16px;
	}
	.closed {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 18px;
		width: min(100%, 570px);
		margin: auto;
		text-align: center;
		padding: var(--menu-clearance) 20px 28px;
		overflow-wrap: anywhere;
	}
	.closed-title {
		font-size: clamp(2rem, 5vw, 3rem);
	}
	.closed-sub,
	.closed-hint {
		color: var(--color-parchment);
		line-height: 1.55;
	}
	@media (max-width: 830px) and (min-height: 541px) {
		.seats {
			grid-template-columns: repeat(3, minmax(0, 1fr));
			row-gap: 26px;
			--portrait: clamp(68px, min(20vw, 12dvh), 120px);
		}
		.lobby {
			gap: clamp(22px, 4dvh, 40px);
		}
		.lbar,
		.settings,
		.start-wrap {
			justify-content: center;
		}
		.start-wrap {
			margin-inline: auto;
		}
		.start-reason {
			text-align: center;
		}
	}
	@media (max-width: 560px) {
		.tools {
			gap: 6px;
		}
		.tools button {
			padding-inline: 9px;
		}
		.chat-tab {
			width: 44px;
			position: relative;
		}
		.chat-tab span:not(.chat-badge) {
			display: none;
		}
		.chat-badge {
			position: absolute;
			top: -3px;
			right: -3px;
		}
		.room-title {
			gap: 9px;
		}
		.guardian,
		.badge {
			font-size: 0.8rem;
		}
		.lbar {
			gap: 12px;
		}
		.start-wrap,
		.start {
			width: 100%;
		}
		.start-reason {
			max-width: 100%;
		}
		.settings .game-btn {
			padding-inline: 0.8rem;
		}
	}
	@media (max-height: 540px) and (orientation: landscape) {
		.lobby {
			padding: var(--menu-top) max(14px, env(safe-area-inset-right))
				max(12px, env(safe-area-inset-bottom)) max(14px, env(safe-area-inset-left));
			gap: clamp(12px, 3.5dvh, 22px);
		}
		.room-title {
			display: flex;
			justify-content: center;
			align-items: center;
			gap: 12px;
			flex-wrap: wrap;
			min-height: 44px;
			padding-inline: 150px 105px;
		}
		.room-title h1 {
			font-size: 1.65rem;
		}
		.status {
			font-size: 0.78rem;
			gap: 6px;
		}
		.status {
			flex-direction: column;
			gap: 2px;
		}
		.seats {
			--portrait: clamp(50px, min(10vw, 18dvh), 88px);
			margin-top: 14px;
			gap: 6px;
		}
		.portrait {
			margin-bottom: 2px;
		}
		.party h2 {
			font-size: 1rem;
		}
		.seat-hit {
			gap: 2px;
		}
		.seat-x {
			top: -12px;
			right: -2px;
		}
		.guardian,
		.badge,
		.start-reason,
		.setting {
			font-size: 0.78rem;
		}
		.start {
			min-width: 118px;
			min-height: 44px;
		}
		.start-reason {
			max-width: 165px;
		}
		.tools button,
		.sharing button,
		.settings button {
			padding-inline: 10px;
		}
		.chat-tab {
			width: 44px;
		}
		.chat-tab span:not(.chat-badge) {
			display: none;
		}
		.lbar {
			padding-top: 10px;
			gap: 8px;
		}
		.settings {
			gap: 6px;
		}
		.ctl {
			padding-inline: 7px;
		}
	}
	@media (max-height: 540px) and (max-width: 700px) {
		.status:not(.off) {
			display: none;
		}
		.setting {
			gap: 5px;
		}
		.setting-label {
			font-size: 0.74rem;
		}
		.room-title {
			padding-inline: 134px 100px;
			gap: 7px;
		}
	}
	@media (max-width: 550px) and (orientation: landscape) {
		.lobby {
			padding-top: var(--menu-clearance);
		}
		.room-title {
			padding-inline: 0;
		}
		.seats {
			grid-template-columns: repeat(3, minmax(0, 1fr));
			row-gap: 20px;
		}
	}
</style>
