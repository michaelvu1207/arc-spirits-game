import { browser, dev } from '$app/environment';
import { isE2eHarness } from '$lib/play/e2eHarness';
import { env } from '$env/dynamic/public';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '$lib/supabase';
import type { RoomView } from '$lib/play/server/service';
import type { SeatHistory } from '$lib/play/seatHistory';
import { isStaleRoomUpdate } from '$lib/play/roomView';
import { reconcile } from '$lib/play/reconcile';
import { apiUrl, isCrossOrigin } from '$lib/play/apiBase';
import { auth } from '$lib/auth/auth.svelte';
import type { RoomViewV2, SeatAffordances } from '$lib/play/viewV2';
import { WsTransport, nextCommandId } from '$lib/stores/wsTransport';
import type {
	GameCommand,
	RoomChatMessage,
	RoomSummary,
	SeatColor,
	SpectatorProjection
} from '$lib/play/types';

let room = $state<SpectatorProjection | null>(null);
let member = $state<RoomView['member'] | null>(null);
let isLoading = $state(false);
let error = $state<string | null>(null);
let isConnected = $state(false);
let isReconnecting = $state(false);
let chatMessages = $state<RoomChatMessage[]>([]);
let chatUnread = $state(0);
let chatError = $state<string | null>(null);
let chatLoading = $state(false);
let chatOpen = $state(false);
let chatRoomCode = $state<string | null>(null);
// Per-seat action surface from RoomView v2, delivered on BOTH transports (WS acks/deltas
// and the HTTP /view + /commands payloads). Drives pass-turn legality and the §5.2
// location-interaction affordances in the play board.
let affordances = $state<Partial<Record<SeatColor, SeatAffordances>>>({});

// Live transport: a Supabase Realtime broadcast channel (push) backed by an adaptive
// safety/enforcement poll. The DB trigger broadcasts `{revision}` on `room:<code>`
// when a command commits, and chat broadcasts `chat` on `room:<code>`. While Realtime
// is subscribed, backup polls run every 25s with `?sinceRevision=N` (304 Not Modified
// when unchanged). Finished/closed rooms stop polling altogether.
let channel: RealtimeChannel | null = null;
let realtimeSubscribed = false;
let deadlineTimer: ReturnType<typeof setTimeout> | null = null;
let checkedDeadline: number | null = null;
let serverClockOffsetMs = 0;
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let chatPollTimer: ReturnType<typeof setInterval> | null = null;
let watchdogTimer: ReturnType<typeof setInterval> | null = null;
let refreshDebounce: ReturnType<typeof setTimeout> | null = null;
let pendingSyncRevision = -1;
let attachedRoomCode: string | null = null;
let activeRefresh: AbortController | null = null;
let refreshQueued = false;
// A failed optimistic move must reconcile against a BODY, even if revision N never changed.
// Keep that requirement through coalescing and failed requests, not just the first attempt.
let fullViewRequired = false;
let lastOkAt = 0;
let consecutiveErrors = 0;
let nextAllowedRefreshAt = 0;
let lifecycleBound = false;

// Optional long-lived WebSocket projection transport (server/protocol.ts). It layers ON TOP
// of the Supabase broadcast + poll machinery below and is deliberately READ-ONLY from the
// browser's perspective: every mutation uses the HTTP command boundary, while WS supplies
// joined views, deltas and explicit resyncs. Keeping one command authority prevents a WS room
// actor and a serverless HTTP handler from independently planning the same next revision.
// `wsConnected` is retained for diagnostics/resync status only; the disconnect banner remains
// owned by the poll/watchdog so a WS blip never flaps it.
let transport: WsTransport | null = null;
let wsConnected = false;
const WS_URL_STORAGE_KEY = 'arc-play-ws-url';

// ── Live-connection diagnostics (dev/e2e only) ─────────────────────────────────
// The journey suite must prove a route re-target ACTUALLY moved the live page:
// the rendered store room is the new one, the old room's transport/channel are
// gone, and exactly one transport owns the page. These counters exist for that
// proof; they are exposed on window only in dev (see the bottom of this module).
let transportRoomCode: string | null = null;
let openTransportCount = 0;
let channelTopic: string | null = null;
let pendingSubscribe: ReturnType<typeof setTimeout> | null = null;

/** The exact upgrade path the room server accepts (server/protocol.ts WS_UPGRADE_PATH). */
const WS_PATH = '/ws';

/** Pin the destination: normalize a configured base URL onto the exact ws(s) origin +
 *  upgrade path, refusing anything that is not a WebSocket URL. */
function pinnedWsUrl(raw: string | null | undefined): string | null {
	if (!raw) return null;
	try {
		const url = new URL(raw);
		if (url.protocol !== 'ws:' && url.protocol !== 'wss:') return null;
		url.username = '';
		url.password = '';
		url.search = '';
		url.hash = '';
		if (url.pathname === '/' || url.pathname === '') url.pathname = WS_PATH;
		return url.toString();
	} catch {
		return null;
	}
}

/**
 * The room WebSocket URL, or null to stay on pure HTTP.
 *
 * PRODUCTION: exclusively the `PUBLIC_WS_SERVER_URL` build-time config — a query
 * param or localStorage value can NEVER redirect the client (and its auth/tickets)
 * to an attacker-chosen server.
 *
 * DEV ONLY (fallback/e2e testing): `?ws=<url>` overrides, `?ws=0` disables,
 * `?ws=1` forces the env default, and `localStorage['arc-play-ws-url']` persists a
 * local override.
 */
function resolveWsUrl(): string | null {
	if (browser && dev) {
		try {
			const q = new URLSearchParams(window.location.search).get('ws');
			if (q === '0' || q === 'false') return null;
			if (q === '1' || q === 'true') return pinnedWsUrl(env.PUBLIC_WS_SERVER_URL);
			if (q) return pinnedWsUrl(q);
			const stored = localStorage.getItem(WS_URL_STORAGE_KEY);
			if (stored) return pinnedWsUrl(stored);
		} catch {
			// URL/storage access denied — fall through to the env default.
		}
	}
	return pinnedWsUrl(env.PUBLIC_WS_SERVER_URL);
}

// Safety/enforcement poll cadence. Realtime broadcasts cover the responsive path
// (≈150ms after any commit); while Realtime is subscribed, backup/heartbeat pulls run
// every 25s using `?sinceRevision=N` (metadata-only 304 on the server) — comfortably
// inside SEAT_AWAY_MS (40s). If Realtime drops, cadence tightens to 5s until it rejoins.
const POLL_REALTIME_MS = 25_000;
const POLL_FALLBACK_MS = 5_000;
// Chat messages are pushed over Realtime `chat` broadcasts; polling is a slow fallback
// (visible multi-human rooms or open drawer only).
const CHAT_POLL_MS = 30_000;
// Only surface the "Connection lost / Reconnecting" banner once our state is THIS
// stale (scaled to the active poll cadence so healthy 25s polls never false-trip).
const STALE_REALTIME_MS = 60_000;
const STALE_FALLBACK_MS = 16_000;
const WATCHDOG_TICK_MS = 5_000;
const MAX_ERROR_BACKOFF_MS = 60_000;
// Coalesce a burst of broadcasts (e.g. several rapid commits) into one fetch.
const REFRESH_DEBOUNCE_MS = 80;
const VIEW_TIMEOUT_MS = 12_000;
const COMMAND_TIMEOUT_MS = 20_000;
// Creating a table can mean claiming several bot seats before play starts.
const ENTRY_TIMEOUT_MS = 60_000;
// The server enforces strictly AFTER the deadline, including a five-second all-locked grace.
const DEADLINE_MARGIN_MS = 150;

// ── Identity handling ──────────────────────────────────────────────────────────
// `member.id` is the PUBLIC participant identity (seat/"you" labeling only — the
// server never accepts it as authorization). The durable principal is the VALIDATED
// Supabase account (session cookie same-origin; Bearer token cross-origin): every
// HTTP call re-proves it, and the WebSocket boundary is entered with a short-lived
// ONE-USE ticket minted per (re)connect by the authenticated `/ws-ticket` endpoint.
// NOTHING durable is stored in browser storage — legacy credential keys are purged.
const LEGACY_STORAGE_PREFIXES = ['arc-play-member-secret:', 'arc-play-member:'];

// ── Identity generation fence ──────────────────────────────────────────────────
// Sign-out / account switch must be ATOMIC from this store's perspective: work
// started under the previous account (a held /view response, a chat poll, a command
// round-trip, a WS ticket mint) must never apply its result after the identity
// changed — a stale response authorized by account A's cookie/Bearer would silently
// repopulate A's host/member/chat state while the auth store already says "signed
// out". Every async path therefore captures the CURRENT generation before its first
// await; resetPlayIdentityState() bumps the generation (synchronously, before any
// teardown), and a result from an older generation is DISCARDED — reads return
// nothing, mutations reject — regardless of which transport or timer carried it.
let identityGeneration = 0;

/** True when work captured at `generation` no longer speaks for the current account. */
function staleIdentity(generation: number): boolean {
	return generation !== identityGeneration;
}

/** The rejection every fenced mutation surfaces — callers treat it like any other
 *  failed request; nothing from the old account is applied. */
function identityChangedError(): Error {
	return new Error('Your account changed while this request was in flight — nothing was applied.');
}

// ── Room-scope fence ───────────────────────────────────────────────────────────
// The identity fence alone cannot stop SAME-ACCOUNT races: a /view poll, chat
// fetch or command started while the player was in room A must not mutate state
// after the store re-targeted room B (or tore the room down entirely). The epoch
// bumps on every re-target/teardown; a room-scoped operation captures
// (identityGeneration, roomEpoch) at start and discards its result — including
// its catch/finally state writes — when EITHER moved on. The two counters are
// deliberately separate: a token refresh for the SAME account bumps neither.
let roomEpoch = 0;

/** Fence token for one room-scoped operation: capture at operation start (before
 *  the first await), consult after EVERY await — headers, body parse, ack. */
interface RoomOpToken {
	generation: number;
	epoch: number;
}

function roomOpToken(): RoomOpToken {
	return { generation: identityGeneration, epoch: roomEpoch };
}

/** True when the operation no longer speaks for the current account OR the store
 *  has re-targeted/torn down the room it was started in. */
function staleRoomOp(token: RoomOpToken): boolean {
	return token.generation !== identityGeneration || token.epoch !== roomEpoch;
}

// ── Navigation fence ───────────────────────────────────────────────────────────
// Operations that SET the active room (load, create, solo, debug, join, the
// post-reset re-entry, a synchronous hydrate) are serialized by intent: each
// takes the next sequence number, and only the LATEST may apply its result,
// surface its error, or clear the shared loading flag. This closes the
// room-A-response-after-entering-room-B race — a superseded navigation neither
// installs its (older) room nor clobbers the newer operation's state.
let navigationSeq = 0;
let navigationRequest: AbortController | null = null;
let waitingForRoomIdentity = false;

function beginNavigation(controller: AbortController | null = null): number {
	waitingForRoomIdentity = false;
	const previous = navigationRequest;
	navigationRequest = controller;
	const seq = ++navigationSeq;
	previous?.abort();
	return seq;
}

/** The rejection a superseded operation surfaces — the newer navigation owns the
 *  store; nothing from this one is applied. */
function supersededError(): Error {
	return new Error('This request was superseded by newer activity — nothing was applied.');
}

// ── Component-lane cancellation ────────────────────────────────────────────────
// The navigation fence stops an OLDER navigation from clobbering a NEWER one, but
// a component that unmounts (or a user who backs out) with its navigation still
// in flight has no newer navigation to hide behind: the late response would still
// install the room, open its channel/transport, and hand the dead component a
// resolved promise whose `.then(goto)` navigates a page nobody is on. Initiating
// components therefore pass an AbortSignal they abort on unmount/cancel; once it
// fires, the operation can neither install a view, connect, surface an error,
// nor resolve successfully — it rejects with {@link RoomNavigationCancelled}
// (which callers use to also skip their own goto/error handling). The loading
// flag is released only when the cancelled operation still OWNS it (it is still
// the latest navigation) — a stale cancel can never blank a newer operation's
// loading state.
export class RoomNavigationCancelled extends Error {
	constructor() {
		super('This navigation was cancelled — nothing was applied.');
		this.name = 'RoomNavigationCancelled';
	}
}

export interface RoomNavigationOptions {
	/** Abort on unmount/cancel: fences the operation out at every await boundary. */
	signal?: AbortSignal;
}

/** Bound BOTH the response headers and the body. Abort the network request, but also
 *  settle the caller if a fetch wrapper or body reader ignores cancellation. Only the
 *  caller of this helper may apply the result to the store. */
async function withDeadline<T>(
	work: (signal: AbortSignal) => Promise<T>,
	controller: AbortController,
	kind: 'read' | 'move' | 'entry' = 'read',
	owner?: AbortSignal
): Promise<T> {
	if (owner?.aborted) throw new RoomNavigationCancelled();
	const { signal } = controller;
	if (signal.aborted) throw supersededError();
	// Some WebViews implement abort but not AbortSignal.reason. A timeout
	// must not masquerade as "superseded / nothing was applied" there.
	let reason: Error | undefined;
	const abort = (cause: Error) => {
		reason = cause;
		controller.abort(cause);
	};
	const cancel = () => abort(new RoomNavigationCancelled());
	owner?.addEventListener('abort', cancel, { once: true });
	let onAbort: () => void;
	const cancelled = new Promise<never>((_, reject) => {
		onAbort = () => reject(reason ?? signal.reason ?? supersededError());
		signal.addEventListener('abort', onAbort, { once: true });
	});
	const timer = setTimeout(
		() => {
			const message =
				kind === 'move'
					? 'Your move was not confirmed. Checking the board for updates.'
					: 'The server did not answer in time.';
			abort(new Error(message));
		},
		kind === 'move' ? COMMAND_TIMEOUT_MS : kind === 'entry' ? ENTRY_TIMEOUT_MS : VIEW_TIMEOUT_MS
	);
	try {
		return await Promise.race([work(signal), cancelled]);
	} finally {
		clearTimeout(timer);
		signal.removeEventListener('abort', onAbort!);
		owner?.removeEventListener('abort', cancel);
	}
}

function normalizeRoomCode(roomCode: string): string {
	return roomCode.trim().toUpperCase();
}

/** Delete every retired room-credential key still lingering in this profile. */
function purgeLegacyCredentialStorage() {
	if (!browser) return;
	try {
		const doomed: string[] = [];
		for (let i = 0; i < localStorage.length; i += 1) {
			const key = localStorage.key(i);
			if (key && LEGACY_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
				doomed.push(key);
			}
		}
		for (const key of doomed) localStorage.removeItem(key);
	} catch {
		// Storage denial — nothing to purge then.
	}
}

/**
 * Mint a fresh ONE-USE WS join ticket for a room from the authenticated, no-store
 * endpoint. Called once per (re)connect — the raw ticket goes straight into the
 * join frame and is never stored anywhere. Null ⇒ the transport stays down and the
 * HTTP path carries the session (never a silent, credential-less spectator join).
 */
async function fetchWsTicket(roomCode: string): Promise<string | null> {
	if (!browser) return null;
	const token = roomOpToken();
	try {
		const headers: Record<string, string> = {
			Accept: 'application/json',
			'Content-Type': 'application/json'
		};
		if (isCrossOrigin) {
			const bearer = auth.session?.access_token;
			if (bearer) headers['Authorization'] = `Bearer ${bearer}`;
		}
		const res = await fetch(
			apiUrl(`/api/play/sessions/${encodeURIComponent(roomCode)}/ws-ticket`),
			{
				method: 'POST',
				headers,
				credentials: isCrossOrigin ? 'include' : 'same-origin',
				body: JSON.stringify({})
			}
		);
		// A ticket minted under the PREVIOUS account — or for a room the store has
		// since left — must never enter a join frame.
		if (staleRoomOp(token) || !res.ok) return null;
		const payload = (await res.json().catch(() => null)) as { ticket?: string } | null;
		return staleRoomOp(token) ? null : (payload?.ticket ?? null);
	} catch {
		return null;
	}
}

function ensureChatRoom(roomCode: string) {
	const normalized = normalizeRoomCode(roomCode);
	if (chatRoomCode === normalized) return;
	chatRoomCode = normalized;
	chatMessages = [];
	chatUnread = 0;
	chatError = null;
	chatLoading = false;
	chatOpen = false;
}

// ── A move in flight is not overwritten by a background refresh ──────────────────────
// A tap shows its result at once as a guess (applyOptimistic). The background refresh (the
// broadcast or the poll) used to land in the middle and put the board back to what the
// server last had: the tapped thing snapped back, then jumped forward again when the move's
// own answer arrived. So while a move is on its way, views that are not that move's answer
// are held, and the newest of them is applied once the move has settled.
let commandsInFlight = 0;
// One in-memory retry key for an ambiguous command. Never persisted or replayed on our own.
let unconfirmedMove: { signature: string; cmdId: string } | null = null;
let heldView: (RoomView & { affordances?: Partial<Record<SeatColor, SeatAffordances>> }) | null =
	null;

/** True when a background view was set aside because a move is on its way. */
function holdBackgroundView(
	view: RoomView & { affordances?: Partial<Record<SeatColor, SeatAffordances>> }
): boolean {
	if (commandsInFlight <= 0) return false;
	if (!room || view.projection.roomCode !== room.roomCode) return false;
	if (!heldView || view.projection.revision >= heldView.projection.revision) heldView = view;
	return true;
}

/** The move has settled: apply the newest view that was set aside (if it is still news). */
function releaseHeldView() {
	const held = heldView;
	heldView = null;
	if (held && room && held.projection.roomCode === room.roomCode) setRoomView(held);
}

function setRoomView(
	view: RoomView & {
		affordances?: Partial<Record<SeatColor, SeatAffordances>>;
	}
) {
	// Ignore stale updates FOR THE SAME ROOM. Play is simultaneous: a player's own
	// command response (older revision) can arrive AFTER an SSE snapshot that
	// already reflects a newer state from another player; applying it would regress
	// the board. A view for a DIFFERENT room is never stale — creating/joining a new
	// room lands on a lower revision than the previous game, and rejecting it would
	// strand the player on that previous game.
	if (isStaleRoomUpdate(room, view.projection)) {
		// The whole view is one snapshot: a projection too old to apply carries an
		// equally old member/seat picture. Applying member alone would regress the
		// viewer's own identity (e.g. un-claim a seat a newer view already showed),
		// so a stale view is discarded WHOLE. Every membership change commits with
		// a revision bump, so nothing is lost by waiting for the fresher view.
		return;
	}
	if (room?.revision !== view.projection.revision || member?.id !== view.member?.id) {
		unconfirmedMove = null;
	}
	ensureChatRoom(view.projection.roomCode);
	// Same room → reconcile the fresh projection INTO the existing reactive object
	// so only the leaves that actually changed invalidate (a phase tick no longer
	// re-renders the trait tracker, board, every player panel, …). A different room
	// (or first load) has no shared identity to preserve, so swap wholesale — and
	// bump the room epoch so operations still in flight for the PREVIOUS room can
	// never mutate this one's state.
	if (room && room.roomCode === view.projection.roomCode) {
		reconcile(room, view.projection);
	} else {
		roomEpoch += 1;
		checkedDeadline = null;
		unconfirmedMove = null;
		cancelRefresh();
		chatInFlight?.controller.abort();
		heldView = null;
		commandsInFlight = 0;
		room = view.projection;
	}
	member = view.member;
	// HTTP /view + /commands now carry the seat's affordances alongside the
	// projection (the WS path applies its own via applyServerView). A payload
	// WITHOUT the key (e.g. lobby endpoints) leaves the last block in place.
	if (view.affordances) affordances = view.affordances;
	error = null;
	scheduleDeadlineCheck();
	// Terminal room states (`finished` / `closed`) never need live `/view` polling or the
	// hidden-tab presence worker. Keep chat open on `finished` only via Realtime/manual open.
	if (room.status === 'finished' || room.status === 'closed') {
		clearTimers();
		cancelRefresh();
		retireHiddenBeat();
		if (room.status === 'closed') {
			closeChannel();
			stopTransport();
		}
	}
}

/** Apply a RoomView returned by an auxiliary endpoint (e.g. host `/bots/tick`) so the
 *  client doesn't discard bot moves and wait for another `/view` poll. */
export function applyTickRoomView(
	view: RoomView & { affordances?: Partial<Record<SeatColor, SeatAffordances>> }
) {
	if (!isRoomLive() || !room || view.projection.roomCode !== room.roomCode) return;
	if (!holdBackgroundView(view)) setRoomView(view);
	lastOkAt = Date.now();
	isConnected = true;
	isReconnecting = false;
}

/**
 * Apply an authoritative RoomView v2 delivered over the WebSocket transport (joined / ack /
 * delta). Reuses setRoomView (so the same-room staleness guard + reconcile path apply), then
 * stores affordances only when the view was actually applied (not a stale, board-regressing
 * one). WS activity also refreshes the liveness clock so the poll/watchdog stays quiet while
 * the socket is healthy.
 */
function applyServerView(view: RoomViewV2) {
	const stale = isStaleRoomUpdate(room, view.projection);
	if (
		!holdBackgroundView({
			projection: view.projection,
			member: view.member,
			affordances: view.affordances ?? {}
		})
	) {
		setRoomView({ projection: view.projection, member: view.member });
		if (!stale) affordances = view.affordances ?? {};
	}
	lastOkAt = Date.now();
	isConnected = true;
	isReconnecting = false;
}

/** Tear down the WS transport (leaves the HTTP poll/channel machinery untouched). */
function stopTransport() {
	if (transport) {
		transport.close();
		transport = null;
		openTransportCount = Math.max(0, openTransportCount - 1);
	}
	transportRoomCode = null;
	wsConnected = false;
}

/** Start (or restart) the WS transport for the current room when a URL is configured.
 *  Additive to the existing broadcast/poll path — never replaces it. The transport
 *  mints a fresh one-use join ticket per (re)connect via the authenticated endpoint. */
function startTransport() {
	if (!browser || !room?.roomCode || room.status === 'closed') return;
	const url = resolveWsUrl();
	if (!url) return;
	stopTransport();
	const roomCode = room.roomCode;
	// The transport speaks for the identity AND room it was started under.
	// resetPlayIdentityState / a room re-target close it synchronously, but every
	// callback is ALSO scoped to this exact instance: a view frame, status flip or
	// fatal teardown from a transport that has since been replaced must never
	// mutate the current connection's state (flip wsConnected under the successor,
	// kill the successor via a late fatal, or apply a dead room's view).
	const token = roomOpToken();
	const instance: WsTransport = new WsTransport({
		onView: (view) => {
			if (transport !== instance || staleRoomOp(token)) return;
			applyServerView(view);
		},
		onStatus: ({ connected }) => {
			if (transport !== instance) return;
			wsConnected = connected;
			// Pause HTTP backup polls while WS is healthy; resume immediately if WS drops.
			scheduleNextPoll();
		},
		onFatal: () => {
			if (transport !== instance) return;
			// Bad join / bad ticket / room gone — drop to the HTTP path, which will
			// surface any real error (never a silent identity downgrade).
			stopTransport();
		}
	});
	transport = instance;
	transportRoomCode = roomCode;
	openTransportCount += 1;
	instance.connect(url, roomCode, () => fetchWsTicket(roomCode));
}

/**
 * Optimistically mutate the local room IN PLACE for instant tap feedback, before
 * the server round-trip lands. Safe because the authoritative `/view` that follows
 * every command is `reconcile`d over this guess — any divergence self-corrects on
 * the next revision. Use only for trivially-predictable, owner-local changes
 * (toggling ready, locking a destination); never to fake rule resolution.
 */
export function applyOptimistic(mutate: (room: SpectatorProjection) => void) {
	if (room) mutate(room);
}

export async function postPlayJson<T>(
	path: string,
	body: Record<string, unknown>,
	opts: { signal?: AbortSignal; keepalive?: boolean } = {}
): Promise<T> {
	const generation = identityGeneration;
	const headers: Record<string, string> = { 'Content-Type': 'application/json' };
	// Cross-origin (Capacitor) has no session cookie — the VALIDATED account travels
	// as the Bearer access token instead. That is the only identity channel: no room
	// credentials, no member ids, nothing in the URL.
	if (isCrossOrigin) {
		const token = auth.session?.access_token;
		if (token) headers['Authorization'] = `Bearer ${token}`;
	}
	const response = await fetch(apiUrl(path), {
		method: 'POST',
		headers,
		credentials: isCrossOrigin ? 'include' : 'same-origin',
		body: JSON.stringify(body),
		// An aborted navigation kills the REQUEST itself (not just the local fence):
		// in the common race the server never acts at all, so there is nothing to
		// compensate afterwards.
		signal: opts.signal,
		keepalive: opts.keepalive
	});

	// EVERY play mutation flows through here (commands, seats, chat, create/join,
	// matchmaking) — one fence covers them all: a response authorized by the previous
	// account's cookie/Bearer rejects instead of handing its view to the caller.
	if (staleIdentity(generation)) throw identityChangedError();

	const payload = (await response.json().catch(() => null)) as T | { message?: string } | null;
	// The body parse is its own await: headers can arrive under the old identity's
	// window closing and the DELAYED body land after the account changed. Re-fence.
	if (staleIdentity(generation)) throw identityChangedError();
	if (!response.ok) {
		const message =
			payload &&
			typeof payload === 'object' &&
			'message' in payload &&
			typeof payload.message === 'string'
				? payload.message
				: `Request failed with status ${response.status}`;
		throw new PlayHttpError(response.status, message);
	}

	return payload as T;
}

function clearDeadlineCheck() {
	if (deadlineTimer) clearTimeout(deadlineTimer);
	deadlineTimer = null;
}

function phaseDeadline(): number | null {
	if (!isRoomLive() || room?.status !== 'active') return null;
	const deadline =
		room.phaseDeadline ?? (room.phase === 'navigation' ? room.navigationDeadline : null);
	return deadline != null && Number.isFinite(deadline) ? deadline : null;
}

/** The server checks expired phases on /view. The normal 25s heartbeat can miss a 5s
 *  grace by most of a turn. Arm one read for this deadline, never a phase command.
 *  If the server returns the same timestamp, let ordinary polls recover; no hot loop. */
function scheduleDeadlineCheck() {
	clearDeadlineCheck();
	const deadline = phaseDeadline();
	if (deadline == null || deadline === checkedDeadline) return;
	const delay = deadline - (Date.now() + serverClockOffsetMs) + DEADLINE_MARGIN_MS;
	// Avoid overflowing the browser's signed 32-bit timer on a malformed date.
	if (delay > 2_147_483_647) return;
	deadlineTimer = setTimeout(
		() => {
			deadlineTimer = null;
			if (deadline !== phaseDeadline()) return;
			checkedDeadline = deadline;
			void refresh({ forceFull: true });
		},
		Math.max(0, delay)
	);
}

function clearTimers() {
	clearDeadlineCheck();
	if (pollTimer) {
		clearTimeout(pollTimer);
		pollTimer = null;
	}
	if (chatPollTimer) {
		clearInterval(chatPollTimer);
		chatPollTimer = null;
	}
	if (watchdogTimer) {
		clearInterval(watchdogTimer);
		watchdogTimer = null;
	}
	pendingSyncRevision = -1;
	if (refreshDebounce) {
		clearTimeout(refreshDebounce);
		refreshDebounce = null;
	}
}

/** True while this room is live and needs periodic backup polling (`lobby` or `active`). */
function isRoomLive(): boolean {
	return (
		!!room?.roomCode &&
		attachedRoomCode === room.roomCode &&
		room.status !== 'closed' &&
		room.status !== 'finished'
	);
}

/** True when this viewer holds a seat or hosts a live room and must maintain presence
 *  even while the tab is hidden (spectators & finished rooms never run the hidden worker). */
function needsHiddenPresence(): boolean {
	if (!isRoomLive()) return false;
	return member?.seatColor != null || member?.role === 'host';
}

/** True when this room has multiple human players (or the chat drawer is currently open)
 *  so fallback chat polling is useful. Solo/vs-AI games with a closed drawer skip polling. */
function shouldPollChat(): boolean {
	if (!isRoomLive()) return false;
	if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return false;
	if (chatOpen) return true;
	const seats = room?.seats;
	if (!seats) return true;
	let humanSeats = 0;
	for (const s of Object.values(seats)) {
		if (s?.memberId && !s.isBot) humanSeats += 1;
	}
	// Lobby or multi-human game: poll slowly as fallback behind Realtime `chat` push.
	return room?.status === 'lobby' || humanSeats > 1;
}

function scheduleNextPoll() {
	if (pollTimer) {
		clearTimeout(pollTimer);
		pollTimer = null;
	}
	if (!browser || !isRoomLive() || wsConnected) return;
	const backoff = nextAllowedRefreshAt - Date.now();
	const interval =
		realtimeSubscribed || document.visibilityState === 'hidden'
			? POLL_REALTIME_MS
			: POLL_FALLBACK_MS;
	pollTimer = setTimeout(
		() => {
			pollTimer = null;
			if (!isRoomLive() || activeRefresh) return; // the active read schedules its successor
			// Keep a real fallback when the worker is unavailable, blocked or suspended. The
			// worker checks lastOkAt too, so the two do not duplicate healthy heartbeats.
			if (document.visibilityState === 'hidden' && !needsHiddenPresence()) {
				scheduleNextPoll();
				return;
			}
			void refresh();
		},
		backoff > 0 ? Math.max(1_000, backoff) : interval
	);
}

/** The `/view` URL. Identity NEVER rides the URL: same-origin sends the session
 *  cookie, cross-origin sends the Bearer token via {@link playGetHeaders}. */
function viewUrl(roomCode: string, sinceRevision?: number | null): string {
	const base = `/api/play/sessions/${encodeURIComponent(roomCode)}/view`;
	if (sinceRevision != null && Number.isInteger(sinceRevision) && sinceRevision >= 0) {
		return apiUrl(`${base}?sinceRevision=${sinceRevision}`);
	}
	return apiUrl(base);
}

function chatUrl(roomCode: string, after?: string | null): string {
	const params = new URLSearchParams();
	if (after) params.set('after', after);
	const query = params.toString();
	return apiUrl(
		`/api/play/sessions/${encodeURIComponent(roomCode)}/chat${query ? `?${query}` : ''}`
	);
}

/** Headers for authenticated GETs: the cross-origin (Capacitor) shell carries the
 *  validated account as a Bearer token; same-origin relies on the session cookie. */
function playGetHeaders(_roomCode: string): Record<string, string> {
	const headers: Record<string, string> = { Accept: 'application/json' };
	if (isCrossOrigin) {
		const token = auth.session?.access_token;
		if (token) headers['Authorization'] = `Bearer ${token}`;
	}
	return headers;
}

class PlayHttpError extends Error {
	constructor(
		readonly status: number,
		message: string
	) {
		super(message);
	}
}

/** A broken transport, timeout, unreadable body or 5xx can all follow a commit. */
function isDefiniteRejection(err: unknown): err is PlayHttpError {
	return (
		err instanceof PlayHttpError && err.status >= 400 && err.status < 500 && err.status !== 408
	);
}

/** Null means a conditional read was explicitly acknowledged as unchanged. */
function readRoomView(code: string, controller: AbortController, sinceRevision?: number | null) {
	const headers = playGetHeaders(code);
	// A comparison hint only. The server derives the actual viewer from its session.
	if (sinceRevision != null) headers['X-Arc-Viewer'] = member?.id ?? 'spectator';
	return withDeadline(async (signal) => {
		const res = await fetch(viewUrl(code, sinceRevision), {
			headers,
			credentials: isCrossOrigin ? 'include' : 'same-origin',
			signal
		});
		if (signal.aborted) throw supersededError();
		const unchanged = res.status === 304 && sinceRevision != null;
		if (!res.ok && !unchanged) {
			throw new PlayHttpError(res.status, `Failed to load room (status ${res.status})`);
		}
		// HTTP Date has one-second precision. Use it conservatively to avoid firing
		// early on a fast PC clock or waiting for a slow one to catch up.
		const serverDate = Date.parse(res.headers?.get('date') ?? '');
		if (Number.isFinite(serverDate)) {
			serverClockOffsetMs = serverDate - Date.now();
			// An initial snapshot may have armed an early read before we knew the skew.
			if (checkedDeadline != null && checkedDeadline > serverDate + 1_000) checkedDeadline = null;
		}
		if (unchanged) return null;
		const view = (await res.json()) as RoomView;
		if (view?.projection?.roomCode !== normalizeRoomCode(code))
			throw new Error('Invalid room view.');
		return view;
	}, controller);
}

function cancelRefresh() {
	const obsolete = activeRefresh;
	activeRefresh = null;
	refreshQueued = false;
	fullViewRequired = false;
	obsolete?.abort();
}

/** A single read at a time. An overlapping broadcast or rollback gets exactly one more
 *  read, and a superseded request cannot release a newer request's lock or timers. */
async function refresh(opts: { forceFull?: boolean } = {}): Promise<void> {
	if (!browser || !isRoomLive() || !room?.roomCode) return;
	if (opts.forceFull) fullViewRequired = true;
	if (activeRefresh) {
		refreshQueued = true;
		return;
	}
	if (Date.now() < nextAllowedRefreshAt) {
		scheduleNextPoll();
		return;
	}
	const controller = new AbortController();
	activeRefresh = controller;
	const token = roomOpToken();
	const current = () => activeRefresh === controller && !staleRoomOp(token);
	const deadline = phaseDeadline();
	const deadlineDue =
		deadline != null && Date.now() + serverClockOffsetMs >= deadline + DEADLINE_MARGIN_MS;
	if (deadlineDue) {
		checkedDeadline = deadline;
		clearDeadlineCheck();
	}
	// Away flags can clear and requests can expire without a revision bump.
	const hasPresence =
		Object.values(room.seats ?? {}).some((seat) => seat?.away || seat?.canTakeBack) ||
		Object.keys(room.seatRequests ?? {}).length > 0;
	const sinceRevision = !fullViewRequired && !deadlineDue && !hasPresence ? room.revision : null;
	fullViewRequired = false;
	try {
		const view = await readRoomView(room.roomCode, controller, sinceRevision);
		if (!current()) return;
		if (!view) scheduleDeadlineCheck();
		else if (!holdBackgroundView(view)) setRoomView(view);
		lastOkAt = Date.now();
		consecutiveErrors = 0;
		nextAllowedRefreshAt = 0;
		isConnected = true;
		isReconnecting = false;
	} catch (err) {
		if (!current()) return;
		if (sinceRevision == null) fullViewRequired = true;
		consecutiveErrors += 1;
		const rateLimited = err instanceof PlayHttpError && (err.status === 402 || err.status === 429);
		const delay = rateLimited
			? MAX_ERROR_BACKOFF_MS
			: Math.min(MAX_ERROR_BACKOFF_MS, 5_000 * 2 ** Math.min(consecutiveErrors, 4));
		// The watchdog, worker and broadcasts must honor the same backoff as the poll.
		nextAllowedRefreshAt = Date.now() + delay;
	} finally {
		if (current()) {
			activeRefresh = null;
			const syncNeeded = !refreshDebounce && takePendingSync();
			if (syncNeeded) fullViewRequired = true;
			const queued = refreshQueued || syncNeeded;
			refreshQueued = false;
			if (queued && Date.now() >= nextAllowedRefreshAt) void refresh();
			else scheduleNextPoll();
		}
	}
}

/** A deadline GET can itself advance the room. If its broadcast arrives before its
 *  response, the response already covers that revision; do not fetch it twice. */
function takePendingSync(): boolean {
	const revision = pendingSyncRevision;
	pendingSyncRevision = -1;
	return revision > Math.max(room?.revision ?? -1, heldView?.projection.revision ?? -1);
}

function scheduleRefresh(revision: number | null) {
	pendingSyncRevision = Math.max(pendingSyncRevision, revision ?? Infinity);
	if (refreshDebounce) return;
	refreshDebounce = setTimeout(() => {
		refreshDebounce = null;
		// An in-flight read checks this watermark in its finally.
		if (!activeRefresh && takePendingSync()) void refresh({ forceFull: true });
	}, REFRESH_DEBOUNCE_MS);
}

function closeChannel() {
	if (pendingSubscribe) clearTimeout(pendingSubscribe);
	pendingSubscribe = null;
	if (channel) {
		const old = channel;
		channel = null;
		try {
			void Promise.resolve(supabase.removeChannel(old)).catch(() => {});
		} catch {
			// The optional push channel must never prevent a room change.
		}
	}
	realtimeSubscribed = false;
	channelTopic = null;
}

/** (Re)subscribe to the room's realtime broadcast topic. Each `sync` message
 *  (emitted by the DB trigger on every revision bump) triggers a debounced refetch
 *  ONLY when its revision exceeds what we already have (eliminating self-echo after
 *  our own POST /commands). `chat` broadcasts trigger an immediate incremental chat pull. */
function openChannel() {
	if (!browser || !room?.roomCode || room.status === 'closed') return;
	closeChannel();
	const code = room.roomCode;
	const subscribe = () => {
		pendingSubscribe = null;
		if (room?.roomCode !== code || room.status === 'closed') return;
		try {
			subscribeRoom(code);
		} catch {
			// Some browser policies throw synchronously on WebSocket creation.
			// HTTP polling and player commands are independent of broadcasts.
			closeChannel();
		}
	};
	// Realtime ignores connect() while the previous socket is closing.
	// Delay only this handoff, never the HTTP view. A subsequent navigation
	// cancels the pending callback.
	if (supabase.realtime?.isDisconnecting?.()) pendingSubscribe = setTimeout(subscribe, 125);
	else subscribe();
}

function subscribeRoom(code: string) {
	const ch = supabase.channel(`room:${code}`, {
		config: { broadcast: { self: false }, private: false }
	});
	// Scope callbacks to THIS channel instance: a broadcast or subscribe status from
	// a channel that has since been replaced (room re-target, reset) must not drive
	// refreshes against the current room's state.
	ch.on('broadcast', { event: 'sync' }, (msg?: { payload?: { revision?: unknown } }) => {
		if (channel !== ch) return;
		const rev = typeof msg?.payload?.revision === 'number' ? msg.payload.revision : null;
		// Self-echo & duplicate guard: if we already have this revision (e.g. from our
		// own POST /commands response), skip the redundant GET /view!
		if (rev !== null && room && rev <= room.revision) return;
		scheduleRefresh(rev);
	});
	ch.on('broadcast', { event: 'chat' }, () => {
		if (channel !== ch || !room?.roomCode || room.status === 'closed') return;
		// Ordinary polls and opening the drawer coalesce. A broadcast is new
		// information: the in-flight response may predate the new message.
		if (chatInFlight?.roomCode === room.roomCode && !staleRoomOp(chatInFlight.token)) {
			chatInFlight.catchUp = true;
			return;
		}
		void loadRoomChat(room.roomCode);
	});
	channel = ch;
	channelTopic = `room:${code}`;
	ch.subscribe((status) => {
		if (channel !== ch) return;
		if (status === 'SUBSCRIBED') {
			if (realtimeSubscribed) return;
			realtimeSubscribed = true;
			// A commit between the snapshot and this acknowledgement was never broadcast
			// to us, even on a fast join. Read conditionally AFTER the acknowledgement.
			// An earlier in-flight read cannot cover that gap; refresh coalesces behind it.
			if (isRoomLive()) void refresh();
		} else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
			realtimeSubscribed = false;
			scheduleNextPoll();
		}
	});
}

/** Periodically check whether our state has gone stale (no successful refresh
 *  within the active stale window). Only then do we show the banner AND try to
 *  recover — respecting error backoff so a 402/outage never triggers a retry storm. */
function startWatchdog() {
	if (watchdogTimer) clearInterval(watchdogTimer);
	watchdogTimer = setInterval(() => {
		if (!isRoomLive() || (document.visibilityState === 'hidden' && !needsHiddenPresence())) return;
		const staleLimit = realtimeSubscribed ? STALE_REALTIME_MS : STALE_FALLBACK_MS;
		if (Date.now() - lastOkAt <= staleLimit) return;
		isConnected = false;
		isReconnecting = true;
		if (activeRefresh || Date.now() < nextAllowedRefreshAt) return;
		if (!realtimeSubscribed) openChannel();
		if (!activeRefresh) void refresh();
	}, WATCHDOG_TICK_MS);
}

// ── Hidden-tab heartbeat ────────────────────────────────────────────────────
// A browser slows the timers of a hidden tab (after some minutes, to about one a minute), so
// the poll can stop telling the server that a seated player is here (seatPresence.ts). A
// worker supplements it where available, ticking every 25s ONLY for seated humans/hosts
// in a live room — sending `?sinceRevision=N` (metadata-only 304 on the server). Spectators
// and finished/closed rooms never run the hidden worker.
const HIDDEN_BEAT_MS = 25_000;
let hiddenBeat: Worker | null = null;
let pageDeparted = false;
function retireHiddenBeat() {
	const worker = hiddenBeat;
	if (!worker) return;
	hiddenBeat = null;
	worker.onmessage = worker.onerror = null;
	worker.terminate();
}

function setHiddenBeat(on: boolean) {
	if (!browser || typeof Worker === 'undefined') return;
	const active = on && !pageDeparted && needsHiddenPresence();
	try {
		if (!hiddenBeat) {
			if (!active) return;
			// WebKit can fetch a blob worker after its URL was revoked. Let
			// the bundler produce an ordinary same-origin, versioned script.
			const worker = new Worker(new URL('./hiddenBeat.worker.ts', import.meta.url));
			hiddenBeat = worker;
			worker.onerror = (event) => {
				// A policy or a failed download may reject the worker asynchronously.
				// The regular poll is already running. Retry on the next hide.
				event.preventDefault();
				if (worker === hiddenBeat) retireHiddenBeat();
			};
			worker.onmessage = () => {
				if (worker !== hiddenBeat || pageDeparted || document.visibilityState !== 'hidden') return;
				if (!needsHiddenPresence()) {
					setHiddenBeat(false);
					return;
				}
				if (!activeRefresh && Date.now() - lastOkAt >= HIDDEN_BEAT_MS - 1_000) void refresh();
			};
		}
		hiddenBeat.postMessage(active ? HIDDEN_BEAT_MS : 0);
	} catch {
		// No workers here (an old browser, a strict policy): the page's own poll is all there is.
		retireHiddenBeat();
	}
}

/** Retry/return to foreground must not queue behind a hung request. Unlike fresh
 *  hydration, merely attempting to reconnect is NOT evidence we are connected. */
function wake() {
	if (!isRoomLive()) return;
	cancelRefresh();
	nextAllowedRefreshAt = 0;
	consecutiveErrors = 0;
	void refresh({ forceFull: true });
	openChannel();
	if (shouldPollChat() && room?.roomCode) void loadRoomChat(room.roomCode);
	if (wsConnected) transport?.resync();
}

function bindLifecycle() {
	if (!browser || lifecycleBound) return;
	lifecycleBound = true;
	window.addEventListener('offline', () => {
		if (!isRoomLive()) return;
		cancelRefresh();
		fullViewRequired = true;
		isConnected = false;
		isReconnecting = true;
		// Keep a fallback poll even if the browser never delivers an online event.
		scheduleNextPoll();
	});
	window.addEventListener('online', wake);
	// On a reload WebKit fires pagehide, then visibilitychange. Do not
	// create a heartbeat for a document being discarded or put in bfcache.
	window.addEventListener('pagehide', () => {
		pageDeparted = true;
		retireHiddenBeat();
	});
	window.addEventListener('pageshow', () => {
		if (!pageDeparted) return;
		pageDeparted = false;
		if (document.visibilityState === 'hidden') setHiddenBeat(true);
		else wake();
	});
	document.addEventListener('visibilitychange', () => {
		if (pageDeparted) return;
		const visible = document.visibilityState === 'visible';
		setHiddenBeat(!visible && needsHiddenPresence());
		if (visible) wake();
	});
}

function disconnect() {
	// Teardown is a fence event: every in-flight room-scoped operation (poll, chat
	// fetch, command, ticket mint) and every pending navigation is cancelled — its
	// late result must not repopulate state after the page/room has been left.
	attachedRoomCode = null;
	checkedDeadline = null;
	serverClockOffsetMs = 0;
	unconfirmedMove = null;
	roomEpoch += 1;
	cancelRefresh();
	chatInFlight?.controller.abort();
	heldView = null;
	commandsInFlight = 0;
	beginNavigation();
	isLoading = false;
	consecutiveErrors = 0;
	nextAllowedRefreshAt = 0;
	clearTimers();
	retireHiddenBeat();
	closeChannel();
	stopTransport();
	isConnected = false;
	isReconnecting = false;
}

/**
 * The durable identity CHANGED (sign-out, account switch, account deletion): make
 * the transition ATOMIC from this store's perspective. Synchronously, before
 * anything can interleave: (1) the identity generation is bumped, so every
 * in-flight request/timer/socket result started under the previous account is
 * fenced out no matter when it lands; (2) the WS transport (whose join ticket
 * proved the OLD identity), the realtime channel, all timers, the member identity
 * and chat are torn down — nothing keeps acting or viewing as the previous
 * account. Only then, if the player is still on a room page, the room is
 * re-entered as whoever they are NOW (under the NEW generation): a public room
 * downgrades to its public projection; a private room refuses the new identity
 * entirely. A cross-tab auth event can precede the cookie change. In that case
 * detach now, but do not fetch even a single view until verification settles.
 */
export function resetPlayIdentityState({ waitForAuth = false } = {}) {
	identityGeneration += 1;
	const staleRoomCode = attachedRoomCode;
	disconnect();
	room = null;
	member = null;
	affordances = {};
	chatMessages = [];
	chatUnread = 0;
	chatError = null;
	chatOpen = false;
	chatRoomCode = null;
	error = null;
	if (staleRoomCode && browser) {
		// Keep the target separate from the old account's cleared projection: a
		// second account change during recovery still knows which room to re-enter.
		attachedRoomCode = staleRoomCode;
		waitingForRoomIdentity = true;
		isLoading = true;
		if (!waitForAuth) resumePlayAfterAuth();
	}
}

/** One-shot: leaving, retargeting or starting any other navigation cancels it. */
export function resumePlayAfterAuth() {
	if (!waitingForRoomIdentity || !attachedRoomCode) return;
	// loadPlayRoom synchronously takes navigation ownership, including the
	// timeout and retry UI. Never clear a later navigation from the catch.
	void loadPlayRoom(attachedRoomCode).catch(() => {});
}

function connect(opts: { skipInitialRefresh?: boolean } = {}) {
	if (!browser || !room?.roomCode) return;
	attachedRoomCode = room.roomCode;
	bindLifecycle();
	clearTimers();
	cancelRefresh();
	// A room opened in a tab that is already hidden (a reload behind another tab).
	setHiddenBeat(document.visibilityState === 'hidden' && needsHiddenPresence());
	ensureChatRoom(room.roomCode);
	// Retired credentials must not linger in browser profiles.
	purgeLegacyCredentialStorage();
	// We just hydrated authoritative server state, so we ARE connected — start the
	// clock fresh so the watchdog doesn't false-trip before the first poll lands.
	isReconnecting = false;
	isConnected = true;
	consecutiveErrors = 0;
	nextAllowedRefreshAt = 0;
	lastOkAt = Date.now();
	// Closed/finished rooms do not need live polling loops (finished still loads chat once
	// and keeps the Realtime channel open for post-game chat messages).
	if (room.status === 'closed') return;
	openChannel();
	void loadRoomChat(room.roomCode, { countUnread: false });
	if (!isRoomLive()) return;
	startTransport();
	scheduleDeadlineCheck();
	// SSR-hydrated views may lag by a beat, so hydratePlayRoom runs one conditional refresh;
	// client-fetched loads (loadPlayRoom / create / join) just received fresh state and skip it.
	if (!opts.skipInitialRefresh && !activeRefresh) void refresh();
	scheduleNextPoll();
	chatPollTimer = setInterval(() => {
		if (shouldPollChat()) void loadRoomChat(room?.roomCode ?? null);
	}, CHAT_POLL_MS);
	startWatchdog();
}

export function hydratePlayRoom(view: RoomView) {
	// A synchronous navigation landing: it supersedes any in-flight load so a
	// slower, older response cannot replace the room just hydrated.
	beginNavigation();
	isLoading = false;
	setRoomView(view);
	if (browser) {
		connect();
	}
}

/**
 * A navigation operation: capture the fence BEFORE the first await, re-check it
 * after EVERY await (headers AND delayed body), and let only the CURRENT
 * navigation apply its view, surface its error, or clear the shared loading
 * flag — a superseded/stale operation rejects without touching anything.
 */
export async function loadPlayRoom(roomCode: string, options: RoomNavigationOptions = {}) {
	const generation = identityGeneration;
	const controller = new AbortController();
	const nav = beginNavigation(controller);
	const current = () => generation === identityGeneration && nav === navigationSeq;
	const cancelled = () => options.signal?.aborted === true;
	const cancel = () => controller.abort();
	options.signal?.addEventListener('abort', cancel, { once: true });
	isLoading = true;
	try {
		if (cancelled()) throw new RoomNavigationCancelled();
		const view = await readRoomView(roomCode, controller);
		if (staleIdentity(generation)) throw identityChangedError();
		if (!current()) throw supersededError();
		if (cancelled()) throw new RoomNavigationCancelled();
		if (!view) throw new Error('Missing room view.');
		setRoomView(view);
		if (browser) connect({ skipInitialRefresh: true });
		return view;
	} catch (err) {
		// A cancelled operation surfaces NO error — its component is gone.
		if (cancelled())
			throw err instanceof RoomNavigationCancelled ? err : new RoomNavigationCancelled();
		if (staleIdentity(generation)) throw identityChangedError();
		if (!current()) throw supersededError();
		error = err instanceof Error ? err.message : 'Failed to load room.';
		throw err;
	} finally {
		options.signal?.removeEventListener('abort', cancel);
		if (navigationRequest === controller) navigationRequest = null;
		if (current()) isLoading = false;
	}
}

/**
 * Re-target the store to a DIFFERENT room (a /play/A → /play/B route-param
 * navigation: rematch, in-app room links). SYNCHRONOUSLY — before any await can
 * interleave — the OLD room stops being an authoritative target: `disconnect()`
 * bumps the room/navigation fences and tears down its channel/transport/timers,
 * and the rendered room/member/affordances/chat are CLEARED, so nothing on the
 * page can initiate a fresh HTTP action against room A during the gap while
 * room B loads (every store mutation refuses with "No room is loaded"). The new
 * room then loads through the normal navigation fence and reconnects on arrival.
 */
export function retargetPlayRoom(
	roomCode: string,
	options: RoomNavigationOptions = {}
): Promise<RoomView> {
	disconnect();
	room = null;
	member = null;
	affordances = {};
	chatMessages = [];
	chatUnread = 0;
	chatError = null;
	chatLoading = false;
	chatOpen = false;
	chatRoomCode = null;
	error = null;
	return loadPlayRoom(roomCode, options);
}

/**
 * Seed the active membership ahead of navigating into a room — used by matchmaking
 * and rematch, where the server created this player's membership and the client
 * learns it from the response. `memberId` is the PUBLIC identity (labeling only) —
 * the validated account owns the membership, and the first /view poll re-derives
 * everything authoritatively. Returns the PREVIOUS member picture so a failed
 * navigation can roll the seed back (see {@link restoreActiveMember}) instead of
 * leaving room A rendered with room B's member identity.
 */
export function setActiveMember(memberId: string): RoomView['member'] | null {
	const previous = member;
	member = { id: memberId, role: 'player', seatColor: null, displayName: null };
	return previous;
}

/** Roll back a {@link setActiveMember} seed after a FAILED navigation: restore the
 *  member picture of the room still on screen — but only while the seed is still
 *  the live value (a completed navigation/authoritative view wins otherwise). */
export function restoreActiveMember(previous: RoomView['member'] | null, seededMemberId: string) {
	if (member?.id === seededMemberId) member = previous;
}

/** 32 random bytes, base64url, `peo_`-prefixed: the client-minted ENTRY-OP id —
 *  the ambiguous-commit compensation contract for create/solo/join. Minted
 *  BEFORE the request is sent, so an aborted operation can name (and unwind)
 *  its exact server effect even when the response never arrived. */
export function mintEntryOpId(): string {
	const cryptoObj = globalThis.crypto;
	if (!cryptoObj?.getRandomValues) {
		throw new Error('Secure randomness unavailable — cannot start a room operation.');
	}
	const bytes = new Uint8Array(32);
	cryptoObj.getRandomValues(bytes);
	let bin = '';
	for (const byte of bytes) bin += String.fromCharCode(byte);
	return `peo_${btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')}`;
}

/** Shared navigation-op harness for the room-entering mutations (create / solo /
 *  debug / join): one fence discipline — capture before the first await, apply /
 *  surface / clear ONLY while still the current navigation for the current
 *  account. The AbortSignal is passed INTO the network request, so an unmount
 *  that wins the race usually cancels the request before the server acts at all.
 *
 *  ABORT COMPENSATION is OP-BOUND: each operation mints an ENTRY-OP id before
 *  sending; the server stamps whatever the op CREATES (the session for
 *  create/solo, the membership for a join that actually added one). A cancelled
 *  operation — whether its response arrived or the fetch died with the commit
 *  AMBIGUOUS — compensates through POST /abandon-entry {opId}: the server
 *  tombstones the op (so a commit still in flight self-compensates on its
 *  post-commit re-check) and unwinds exactly what the op created. A join that
 *  merely reused a PRE-EXISTING membership stamped nothing, so that membership
 *  is untouchable through the op. A superseded (not cancelled) request's server
 *  effect is untouched; only this client refuses to act on the stale response. */
async function runRoomNavigation(
	target: 'create' | 'solo' | 'debug' | { join: string },
	fallbackMessage: string,
	request: (signal: AbortSignal, opId: string) => Promise<RoomView>,
	options: RoomNavigationOptions = {}
): Promise<RoomView> {
	if (options.signal?.aborted) throw new RoomNavigationCancelled();
	// Prepare before taking ownership: if secure randomness is unavailable, we
	// must not supersede another request and strand its loading flag.
	const opId = mintEntryOpId();
	const generation = identityGeneration;
	const entry = new AbortController();
	const nav = beginNavigation(entry);
	const current = () => generation === identityGeneration && nav === navigationSeq;
	let confirmed = false;
	isLoading = true;
	error = null;
	try {
		const view = await withDeadline(
			(signal) => request(signal, opId),
			entry,
			'entry',
			options.signal
		);
		if (staleIdentity(generation)) throw identityChangedError();
		if (!current()) throw supersededError();
		if (options.signal?.aborted) throw new RoomNavigationCancelled();
		// A 2xx whose body was lost, truncated or for another room is NOT a
		// confirmed entry. Never install it or hand it to the caller's goto.
		const code = view?.projection?.roomCode;
		if (
			typeof code !== 'string' ||
			!code.trim() ||
			!Number.isSafeInteger(view.projection.revision) ||
			!view.member?.id ||
			(typeof target === 'object' && code !== normalizeRoomCode(target.join))
		) {
			throw new Error('The server did not return a valid room. Please try again.');
		}
		confirmed = true;
		setRoomView(view);
		if (browser) connect({ skipInitialRefresh: true });
		return view;
	} catch (err) {
		// A later join can have reused this membership. Mere supersession must
		// NOT abandon it; only a caller cancellation that won first may do so.
		// Never send compensation under a different account. Solo setup can
		// reject a seat/guardian/start command AFTER its room was created.
		const cancelled = !!options.signal?.aborted;
		const ambiguous =
			!isDefiniteRejection(err) || (target === 'solo' && [400, 403, 409].includes(err.status));
		if (
			!confirmed &&
			!staleIdentity(generation) &&
			(current() || err instanceof RoomNavigationCancelled) &&
			(cancelled || ambiguous)
		) {
			// Independent, bounded and best-effort: neither replay the entry nor
			// make a dead connection hold the UI while we abandon its op.
			void withDeadline(
				(signal) => postPlayJson('/api/play/abandon-entry', { opId }, { signal, keepalive: true }),
				new AbortController()
			).catch(() => {});
		}
		if (cancelled) throw new RoomNavigationCancelled();
		if (staleIdentity(generation)) throw identityChangedError();
		if (!current()) throw supersededError();
		error = err instanceof Error ? err.message : fallbackMessage;
		throw err;
	} finally {
		if (navigationRequest === entry) navigationRequest = null;
		if (current()) isLoading = false;
	}
}

export async function createPlayRoom(
	displayName: string,
	options: RoomNavigationOptions & { visibility?: 'public' | 'private' } = {}
) {
	return runRoomNavigation(
		'create',
		'Failed to create room.',
		(signal, opId) =>
			postPlayJson<RoomView>(
				'/api/play/sessions',
				{
					displayName,
					opId,
					visibility: options.visibility ?? 'public'
				},
				{ signal }
			),
		options
	);
}

export async function createSoloPlayRoom(
	displayName: string,
	options: RoomNavigationOptions & { mode?: 'solo' | 'heads-up' | 'solo-only' } = {}
) {
	const mode = options.mode ?? 'solo';
	return runRoomNavigation(
		'solo',
		mode === 'heads-up'
			? 'Failed to start heads-up game.'
			: mode === 'solo-only'
				? 'Failed to start solo mode.'
				: 'Failed to start solo game.',
		(signal, opId) =>
			postPlayJson<RoomView>('/api/play/solo', { displayName, opId, mode }, { signal }),
		options
	);
}

/** Dev-only: spawn a seeded solo game parked in the Awakening phase to test a
 *  class's ability UX. Returns the room view so the caller can navigate in. */
export async function createDebugPlayRoom(
	className: string,
	displayName = 'Debug Player',
	options: RoomNavigationOptions = {}
) {
	return runRoomNavigation(
		'debug',
		'Failed to create debug room.',
		(signal, opId) =>
			postPlayJson<RoomView>('/api/play/debug', { className, displayName, opId }, { signal }),
		options
	);
}

export async function joinPlayRoom(
	roomCode: string,
	displayName: string,
	options: RoomNavigationOptions = {}
) {
	return runRoomNavigation(
		{ join: roomCode },
		'Failed to join room.',
		(signal, opId) =>
			postPlayJson<RoomView>(
				`/api/play/sessions/${encodeURIComponent(roomCode)}/join`,
				{ displayName, opId },
				{ signal }
			),
		options
	);
}

/** Fetch the public server-browser list of open lobbies + live games. */
export async function fetchOpenRooms(): Promise<RoomSummary[]> {
	const response = await fetch(apiUrl('/api/play/sessions'), {
		headers: { Accept: 'application/json' },
		credentials: isCrossOrigin ? 'include' : 'same-origin'
	});
	if (!response.ok) {
		throw new Error(`Failed to load rooms (status ${response.status})`);
	}
	const payload = (await response.json().catch(() => null)) as { rooms?: RoomSummary[] } | null;
	return payload?.rooms ?? [];
}

function mergeChatMessages(nextMessages: RoomChatMessage[], opts: { countUnread?: boolean } = {}) {
	if (nextMessages.length === 0) return;
	const previousIds = new Set(chatMessages.map((message) => message.id));
	const byId = new Map(chatMessages.map((message) => [message.id, message]));
	for (const message of nextMessages) {
		byId.set(message.id, message);
	}
	const freshMessages = nextMessages.filter((message) => !previousIds.has(message.id));
	chatMessages = Array.from(byId.values()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	if (opts.countUnread !== false && !chatOpen) {
		const myMemberId = member?.id ?? null;
		chatUnread += freshMessages.filter((message) => message.memberId !== myMemberId).length;
	}
}

export function setRoomChatOpen(open: boolean) {
	chatOpen = open;
	if (open) {
		chatUnread = 0;
		if (room?.roomCode && room.status !== 'closed') {
			void loadRoomChat(room.roomCode, { countUnread: false });
		}
	}
}

// ── Chat operation sequencing + same-room coalescing ───────────────────────────
// The room-scope fence (roomOpToken) covers cross-room and cross-identity races,
// but two overlapping operations for the SAME room passed it equally: an OLDER
// load's failure could overwrite a NEWER operation's clean state, and its finally
// could clear the loading flag while the newer request was still pending. Three
// rules close it:
//   - COALESCE: while a load for a room is in flight, a second call for the same
//     room returns the SAME promise — overlapping same-room requests structurally
//     cannot exist (the poll timer and drawer-open both just ride along).
//   - SEQUENCE — loads AND sends: every chat operation (load or send) claims the
//     next operation number; only the LATEST operation may write chatError /
//     chatLoading. A successful SEND is a newer operation than any load already
//     in flight, so that load's later failure/finally can never surface an error
//     (or blank the loading flag) over the send's clean state.
//   - MERGE STAYS MONOTONIC AND UN-SEQUENCED: message merging is id-keyed and
//     order-insensitive (mergeChatMessages), so an older operation that still
//     passes the room/identity fence may always merge what it fetched — the
//     sequencing protects the error/loading STATE, never drops messages.
let chatOpSeq = 0;
let chatInFlight: {
	roomCode: string;
	token: RoomOpToken;
	controller: AbortController;
	catchUp: boolean;
	promise: Promise<RoomChatMessage[]>;
} | null = null;

export async function loadRoomChat(
	roomCode: string | null | undefined = room?.roomCode,
	opts: { countUnread?: boolean } = {}
) {
	if (!browser || !roomCode) return [];
	const normalized = normalizeRoomCode(roomCode);
	// Coalesce onto an in-flight SAME-room load only while that load still speaks
	// for the current account + room scope — a fenced-out (identity change,
	// re-target) load will discard everything, so a new caller must never ride it.
	if (chatInFlight && chatInFlight.roomCode === normalized && !staleRoomOp(chatInFlight.token)) {
		return chatInFlight.promise;
	}
	const token = roomOpToken();
	const controller = new AbortController();
	const promise = runChatLoad(normalized, opts, controller).finally(() => {
		if (chatInFlight?.promise !== promise) return;
		const { catchUp } = chatInFlight;
		chatInFlight = null;
		if (catchUp && !controller.signal.aborted && !staleRoomOp(token) &&
			room?.roomCode === normalized && room.status !== 'closed') {
			void loadRoomChat(normalized);
		}
	});
	chatInFlight = { roomCode: normalized, token, controller, catchUp: false, promise };
	return promise;
}

async function runChatLoad(
	roomCode: string,
	opts: { countUnread?: boolean },
	controller: AbortController
): Promise<RoomChatMessage[]> {
	ensureChatRoom(roomCode);
	const token = roomOpToken();
	const targetChatRoom = chatRoomCode;
	const op = ++chatOpSeq;
	// Scoped = still the current account + room + chat target: the gate for ANY
	// effect of this operation (merging included). Latest = additionally still the
	// newest chat operation (no newer load OR SEND started): the gate for the
	// shared error/loading state. Both consulted after every await (headers AND
	// delayed body, catch AND finally).
	const scoped = () => !staleRoomOp(token) && chatRoomCode === targetChatRoom;
	const latest = () => scoped() && op === chatOpSeq;
	const after = chatMessages.at(-1)?.id ?? null;
	const headers = playGetHeaders(roomCode);
	if (isCrossOrigin) {
		const bearer = auth.session?.access_token;
		if (bearer) headers['Authorization'] = `Bearer ${bearer}`;
	}
	chatLoading = chatMessages.length === 0;
	try {
		const { response, payload } = await withDeadline(async (signal) => {
			const response = await fetch(chatUrl(roomCode, after), {
				headers,
				credentials: isCrossOrigin ? 'include' : 'same-origin',
				signal
			});
			if (!scoped() || signal.aborted) throw supersededError();
			const payload = (await response.json().catch(() => null)) as {
				messages?: RoomChatMessage[];
				message?: string;
			} | null;
			return { response, payload };
		}, controller);
		if (!scoped()) return [];
		if (!response.ok) {
			const message =
				payload && typeof payload.message === 'string'
					? payload.message
					: `Failed to load chat (status ${response.status})`;
			throw new Error(message);
		}
		const messages = payload?.messages ?? [];
		// Merging is monotonic (id-keyed, order-insensitive), so even an operation
		// superseded by a newer load/send may still contribute its messages.
		mergeChatMessages(messages, opts);
		// The shared error state belongs to the LATEST operation only: an older
		// load's success must not clear an error a newer operation just surfaced.
		if (latest()) chatError = null;
		return messages;
	} catch (err) {
		// A stale/superseded operation's failure must not clobber the newer state —
		// including a load that was already in flight when a SEND succeeded.
		if (latest()) chatError = err instanceof Error ? err.message : 'Failed to load chat.';
		return [];
	} finally {
		// Likewise the loading flag: only the LATEST operation that still owns the
		// chat room may clear it — a stale finally must not blank a newer op's state.
		if (latest()) chatLoading = false;
	}
}

export async function sendRoomChat(body: string) {
	if (!room) throw new Error('No room is loaded.');
	// Exact-room scope, captured before the await: the message belongs to THIS
	// room; its response must neither merge into a successor room's thread nor
	// clear that room's chat error. The send ALSO claims the next chat operation
	// number — it participates in the same ordering as loads, so an OLDER load
	// still in flight can no longer surface its failure (or clear the loading
	// flag) over this send's newer, successful state.
	const token = roomOpToken();
	const roomCode = room.roomCode;
	const targetChatRoom = chatRoomCode;
	const op = ++chatOpSeq;
	const scoped = () => !staleRoomOp(token) && chatRoomCode === targetChatRoom;
	const latest = () => scoped() && op === chatOpSeq;
	let payload: { message: RoomChatMessage };
	try {
		payload = await postPlayJson<{ message: RoomChatMessage }>(
			`/api/play/sessions/${encodeURIComponent(roomCode)}/chat`,
			{ body }
		);
	} catch (err) {
		// A FAILED send is still the newest chat operation: by claiming the op
		// number it fenced every older load out of the loading/error state, so it
		// must SETTLE that state itself — otherwise an older load's spinner (whose
		// own finally is now non-latest) would hang forever behind this failure.
		// The caller surfaces the thrown error in the composer; messages are
		// untouched (monotonic merge only ever ADDS).
		if (latest()) chatLoading = false;
		throw err;
	}
	if (!scoped()) throw supersededError();
	mergeChatMessages([payload.message], { countUnread: false });
	if (latest()) {
		chatError = null;
		// The thread visibly has content now; an older load's pending spinner state
		// must not linger (its own finally is fenced out as a non-latest op).
		chatLoading = false;
	}
	return payload.message;
}

// A seat request can commit before its response is lost. Never repeat it:
// reconcile from an authoritative view, and only for the original room/account.
async function submitSeatAction<T>(
	action: 'claim-seat' | 'seat-takeback' | 'concede',
	body: Record<string, unknown>,
	apply: (result: T, roomCode: string) => void,
	owner?: AbortSignal
): Promise<T> {
	if (!room) throw new Error('No room is loaded.');
	if (owner?.aborted) throw new RoomNavigationCancelled();
	const roomCode = room.roomCode;
	const token = roomOpToken();
	try {
		const result = await withDeadline(
			(signal) =>
				postPlayJson<T>(`/api/play/sessions/${encodeURIComponent(roomCode)}/${action}`, body, {
					signal
				}),
			new AbortController(),
			'move',
			owner
		);
		if (owner?.aborted) throw new RoomNavigationCancelled();
		if (staleRoomOp(token)) throw supersededError();
		apply(result, roomCode);
		return result;
	} catch (err) {
		if (!staleRoomOp(token) && !isDefiniteRejection(err)) void refresh({ forceFull: true });
		throw err;
	}
}

function applySeatView(view: RoomView, roomCode: string) {
	if (view?.projection?.roomCode !== roomCode || !Number.isSafeInteger(view.projection.revision)) {
		throw new Error('Invalid seat response.');
	}
	setRoomView(view);
}

export async function claimSeat(seatColor: SeatColor, options: RoomNavigationOptions = {}) {
	return submitSeatAction<RoomView>(
		'claim-seat',
		{ seatColor, expectedRevision: room?.revision, cmdId: nextCommandId() },
		applySeatView,
		options.signal
	);
}

/**
 * Ask for an away player's seat (`allow` left out), or allow / refuse the open request for
 * it (seatPresence.ts). Returns what happened: the seat is ours now, a player must allow it
 * first, or the request was refused.
 */
export async function seatTakeback(
	seatColor: SeatColor,
	allow?: boolean,
	options: RoomNavigationOptions = {}
): Promise<'taken' | 'asked' | 'refused'> {
	const result = await submitSeatAction<{ status: 'taken' | 'asked' | 'refused'; view: RoomView }>(
		'seat-takeback',
		allow === undefined
			? { seat: seatColor }
			: { seat: seatColor, allow, requestId: room?.seatRequests?.[seatColor]?.requestId },
		(payload, code) => {
			if (!['taken', 'asked', 'refused'].includes(payload?.status)) {
				throw new Error('Invalid seat response.');
			}
			applySeatView(payload.view, code);
		},
		options.signal
	);
	return result.status;
}

export async function concedePlaySeat(): Promise<void> {
	await submitSeatAction<{ conceded: true }>('concede', {}, (result) => {
		if (result?.conceded !== true) throw new Error('Invalid concession response.');
		// This endpoint acknowledges the change but supplies NO view. The
		// viewer may now be a spectator without a board revision change.
		void refresh({ forceFull: true });
	});
}

export async function startPlayGame() {
	if (!room) throw new Error('No room is loaded.');
	const token = roomOpToken();
	const roomCode = room.roomCode;
	const expectedRevision = room.revision;
	const view = await postPlayJson<RoomView>(
		`/api/play/sessions/${encodeURIComponent(roomCode)}/start`,
		{ expectedRevision, cmdId: nextCommandId() }
	);
	if (staleRoomOp(token)) throw supersededError();
	setRoomView(view);
	return view;
}

export async function sendPlayCommand(command: GameCommand): Promise<RoomView> {
	if (!room) throw new Error('No room is loaded.');
	// Capture the room epoch, exact room/revision, and one idempotency key before the
	// request. A retry therefore targets the same durable history, while a route or
	// identity change fences the response from reaching the new room.
	const token = roomOpToken();
	const roomCode = room.roomCode;
	const expectedRevision = room.revision;
	// A second tap before a lost response is resolved must not spend the same cost
	// twice. Reuse the durable ledger key ONLY for an identical operation against
	// precisely the same actor, game, turn and revision. A new view that has moved
	// on (or a confirmed command) permits an intentional repeated action.
	const signature = JSON.stringify(
		[
			roomCode,
			room.gameId,
			room.round,
			room.phase,
			member?.id,
			member?.seatColor,
			expectedRevision,
			command
		],
		// Compare wire values, not object insertion order, just like the server ledger.
		(_, value) =>
			value && typeof value === 'object' && !Array.isArray(value)
				? Object.fromEntries(
						Object.keys(value)
							.sort()
							.map((key) => [key, value[key]])
					)
				: value
	);
	const cmdId = unconfirmedMove?.signature === signature ? unconfirmedMove.cmdId : nextCommandId();
	// Mutations intentionally never ride `transport`. The socket's RoomHost is a
	// projection/tick cache over the durable row; allowing clients to choose between
	// that actor and HTTP recreated split ownership under simultaneous actions. HTTP
	// is therefore the one player-command ingress on web and Godot. The cmdId still
	// gives safe same-request retries at the durable ledger boundary.
	commandsInFlight += 1;
	let applied = false;
	try {
		const view = await withDeadline(
			(signal) =>
				postPlayJson<RoomView>(
					`/api/play/sessions/${encodeURIComponent(roomCode)}/commands`,
					{ expectedRevision, command, cmdId },
					{ signal }
				),
			new AbortController(),
			'move'
		);
		if (staleRoomOp(token)) throw supersededError();
		if (view?.projection?.roomCode !== roomCode) throw new Error('Invalid move response.');
		setRoomView(view);
		if (unconfirmedMove?.cmdId === cmdId) unconfirmedMove = null;
		applied = true;
		return view;
	} catch (err) {
		// A transport failure, timeout, invalid body or 5xx can arrive AFTER commit.
		// A definite client rejection is not an unacknowledged move.
		if (!staleRoomOp(token)) {
			if (isDefiniteRejection(err)) {
				if (unconfirmedMove?.cmdId === cmdId) unconfirmedMove = null;
			} else {
				unconfirmedMove = { signature, cmdId };
			}
		}
		throw err;
	} finally {
		// A late command from room A cannot release room B's move or clear its held view.
		if (!staleRoomOp(token)) {
			commandsInFlight -= 1;
			if (commandsInFlight === 0) releaseHeldView();
			// A timeout is an ambiguous commit. Never replay the move. Re-read the whole
			// board: a conditional 304 cannot undo an optimistic lock at the same revision.
			if (!applied) void refresh({ forceFull: true });
		}
	}
}

/**
 * One seat's history (newest first; secret Navigation entries withheld by the server until
 * the reveal). Read-only: never touches the room store.
 */
export async function fetchSeatHistory(
	roomCode: string,
	seat: SeatColor,
	opts: { signal?: AbortSignal } = {}
): Promise<SeatHistory> {
	const response = await fetch(
		apiUrl(
			`/api/play/sessions/${encodeURIComponent(roomCode)}/history?seat=${encodeURIComponent(seat)}`
		),
		{
			headers: playGetHeaders(roomCode),
			credentials: isCrossOrigin ? 'include' : 'same-origin',
			signal: opts.signal
		}
	);
	const payload = (await response.json().catch(() => null)) as
		| SeatHistory
		| { message?: string }
		| null;
	if (!response.ok || !payload || !('entries' in payload)) {
		const message = payload && 'message' in payload ? payload.message : null;
		throw new Error(message || `Failed to load the history (status ${response.status})`);
	}
	return payload;
}

/**
 * Fire-and-forget command that survives the page going away (`keepalive`): used to say
 * "I stopped reading this bot's reasoning" on close, hide and leave. The view it returns is
 * not applied; the next room poll carries the change.
 */
export function sendPlayCommandKeepalive(roomCode: string, command: GameCommand): void {
	if (!browser) return;
	const headers: Record<string, string> = { 'Content-Type': 'application/json' };
	if (isCrossOrigin) {
		const token = auth.session?.access_token;
		if (token) headers['Authorization'] = `Bearer ${token}`;
	}
	void fetch(apiUrl(`/api/play/sessions/${encodeURIComponent(roomCode)}/commands`), {
		method: 'POST',
		headers,
		credentials: isCrossOrigin ? 'include' : 'same-origin',
		body: JSON.stringify({ expectedRevision: null, command, cmdId: nextCommandId() }),
		keepalive: true
	}).catch(() => {});
}

export function getPlayState() {
	return {
		/** HTTP Date is rounded down to whole seconds. Don't add that rounding
		 * error to an already aligned clock. The poll still uses the conservative
		 * estimate so it can't consume its one deadline check too early. */
		serverNow() {
			const skew = serverClockOffsetMs;
			return Date.now() + (skew >= -1000 && skew <= 0 ? 0 : skew);
		},
		get room() {
			return room;
		},
		get member() {
			return member;
		},
		get isLoading() {
			return isLoading;
		},
		get error() {
			return error;
		},
		get isConnected() {
			return isConnected;
		},
		get isReconnecting() {
			return isReconnecting;
		},
		get chatMessages() {
			return chatMessages;
		},
		get chatUnread() {
			return chatUnread;
		},
		get chatError() {
			return chatError;
		},
		get chatLoading() {
			return chatLoading;
		},
		get chatOpen() {
			return chatOpen;
		},
		/** Per-seat action surface from RoomView v2 (both transports). */
		get affordances() {
			return affordances;
		},
		connect: wake,
		disconnect,
		loadRoomChat,
		sendRoomChat,
		setRoomChatOpen
	};
}

// DEV/E2E-ONLY test hook (mirrors window.__arcAuth in +layout.svelte): the journey
// suite proves route re-targeting with it — the STORE's live room (not just the
// URL), which room the transport/channel currently serve, and that exactly one
// (or zero, HTTP-only) transport owns the page. The `?e2e` gate exists because
// the deterministic journey lane runs the BUILT preview bundle (dev=false); the
// hook is READ-ONLY introspection of the viewer's own connection state — no
// secrets, no overrides (see $lib/play/e2eHarness.ts; the ws override above
// stays dev-only).
if (browser && (dev || isE2eHarness())) {
	(window as unknown as { __arcPlayDiag?: () => Record<string, unknown> }).__arcPlayDiag = () => ({
		roomCode: room?.roomCode ?? null,
		revision: room?.revision ?? null,
		phase: room?.phase ?? null,
		memberId: member?.id ?? null,
		isConnected,
		transportRoom: transportRoomCode,
		openTransports: openTransportCount,
		channelTopic
	});
}
