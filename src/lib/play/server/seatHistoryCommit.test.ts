/**
 * The bot reasoning log rides the action's own commit (one ledger row, one revision), and the
 * reasoning route's loader withholds a secret Navigation entry until the reveal. Runs the real
 * service (actForAiSeat → runRoomCommand → commit) against the FakePlayDb store emulator.
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { loadFrozenCatalog } from '../agents/catalog';
import { agentMemberId, createAgentLobby, pickGuardians, seatsFor } from '../agents/setup';
import type { PlayCatalog, PublicGameState, SeatColor } from '../types';
import { FakePlayDb } from './fakePlayDb';

const catalog: PlayCatalog = loadFrozenCatalog();
const holder = vi.hoisted(() => ({ db: null as unknown }));
vi.mock('$lib/server/supabaseAdmin', () => ({ getSupabaseAdmin: () => holder.db }));
vi.mock('./catalog', () => ({ loadPlayCatalog: async () => catalog }));

import { actForAiSeat, buildAiDecision } from './aiSeats';
import { loadSeatHistory, runRoomCommand } from './service';

const ROOM = 'REASN1';
const SESSION = 'sess-reason-1';
const HUMAN_UID = 'uid-human';

let db: FakePlayDb;
let seats: SeatColor[];

function session(): Record<string, unknown> {
	return db.getSession(ROOM)!;
}
function state(): PublicGameState {
	return session().public_state as PublicGameState;
}
function ledger(): Record<string, unknown>[] {
	return (db.tables.get('play_game_session_events') ?? []) as Record<string, unknown>[];
}

beforeEach(() => {
	db = new FakePlayDb({ rpc: true });
	holder.db = db;
	seats = seatsFor(2);
	const guardians = pickGuardians(catalog, 5, 2);
	const game = createAgentLobby(
		catalog,
		5,
		seats.map((seat, i) => ({ seat, guardian: guardians[i] }))
	);
	game.roomCode = ROOM;
	// The first seat is a human, the second an AI seat (bot member, "ai" profile).
	db.seedSession({
		id: SESSION,
		room_code: ROOM,
		status: 'active',
		revision: game.revision,
		public_state: game
	});
	db.seedMember({
		id: agentMemberId(seats[0]),
		session_id: SESSION,
		user_id: HUMAN_UID,
		display_name: 'Human',
		is_bot: false,
		seat_color: seats[0]
	});
	db.seedMember({
		id: agentMemberId(seats[1]),
		session_id: SESSION,
		display_name: 'Claude',
		is_bot: true,
		bot_profile: 'ai',
		seat_color: seats[1]
	});
});

describe('AI seat answer → history entry in the same commit', () => {
	test('one commit, one revision, the entry carries a plain label and the cleaned reason; hidden until the reveal', async () => {
		const ai = seats[1];
		// Clear any opening Power drafts first (listed as private choices), so the answer below
		// is the secret destination itself.
		for (let i = 0; i < 6; i++) {
			const offered = buildAiDecision(state(), ai, catalog, ROOM).built.request.actions;
			if (offered.some((a) => a.command.type === 'lockNavigation')) break;
			await runRoomCommand({
				roomCode: ROOM,
				trustedMemberId: agentMemberId(ai),
				expectedRevision: null,
				command: offered[0].command
			});
		}
		const before = state();
		expect(before.phase).toBe('navigation');
		const had = (before.seatHistory?.[ai] ?? []).length;
		const decision = buildAiDecision(before, ai, catalog, ROOM).built.request;
		const pick = decision.actions.find((a) => a.command.type === 'lockNavigation')!;
		expect(pick).toBeDefined();
		const ledgerBefore = ledger().length;

		const result = await actForAiSeat({
			model: 'claude-opus-5-6',
			roomCode: ROOM,
			seat: ai,
			revision: before.revision,
			decisionKey: '',
			actionId: pick.id,
			reason: '  I pick this\n\nbecause <b>it</b> is best.\u0000 ' + 'x'.repeat(800)
		});
		expect(result.status).toBe(200);
		const after = state();
		expect(after.revision).toBe(before.revision + 1);
		expect(session().revision).toBe(before.revision + 1);
		expect(ledger().length - ledgerBefore).toBe(1);
		const log = after.seatHistory?.[ai] ?? [];
		expect(log).toHaveLength(had + 1);
		const entry = log.at(-1)!;
		expect(entry).toMatchObject({
			round: before.round,
			phase: 'navigation',
			kind: 'lockNavigation',
			revision: before.revision,
			secret: true
		});
		// The label is the short history wording, not the long option text the model was shown.
		expect(entry.label).toMatch(/^Went to /);
		expect(entry.label).not.toBe(pick.label);
		expect(entry.reason!.startsWith('I pick this\n\nbecause <b>it</b> is best.')).toBe(true);
		expect(entry.reason!.length).toBeLessThanOrEqual(400);

		// The route's loader: hidden from the human player AND from an anonymous spectator.
		for (const viewer of [{ userId: HUMAN_UID }, {}]) {
			const read = await loadSeatHistory(ROOM, ai, viewer);
			expect(read.entries).toEqual([]);
			expect(read.hiddenCount).toBe(had + 1);
		}

		// Everybody locks; the reveal (deadline advance) shows it.
		await runRoomCommand({
			roomCode: ROOM,
			userId: HUMAN_UID,
			expectedRevision: null,
			command: { type: 'lockNavigation', destination: 'Arcane Abyss' }
		});
		const mid = await loadSeatHistory(ROOM, ai, { userId: HUMAN_UID });
		if (state().revealedDestinations || state().phase !== 'navigation') {
			expect(mid.hiddenCount).toBe(0);
		} else {
			expect(mid.hiddenCount).toBe(had + 1);
			const { applyDeadlineAdvance } = await import('../runtime');
			const s = structuredClone(state());
			applyDeadlineAdvance(s, catalog);
			session().public_state = s;
			session().revision = s.revision;
		}
		const shown = await loadSeatHistory(ROOM, ai, { userId: HUMAN_UID });
		expect(shown.hiddenCount).toBe(0);
		expect(shown.entries.some((e) => e.kind === 'lockNavigation' && e.label === entry.label)).toBe(true);
	});

	test('a built-in bot move is logged without a reason, in its one commit', async () => {
		const bot = seats[1];
		const before = state();
		const decision = buildAiDecision(before, bot, catalog, ROOM).built.request;
		const ledgerBefore = ledger().length;
		await runRoomCommand({
			roomCode: ROOM,
			trustedMemberId: agentMemberId(bot),
			expectedRevision: null,
			command: decision.actions[0].command,
			reasoning: { auto: true }
		});
		expect(state().revision).toBe(before.revision + 1);
		expect(ledger().length - ledgerBefore).toBe(1);
		const entry = state().seatHistory![bot]!.at(-1)!;
		expect(entry.label.length).toBeGreaterThan(0);
		expect(entry).not.toHaveProperty('reason');
		expect(entry.auto).toBe(true);
	});

	test('a wire command can never attach a reason', async () => {
		const human = seats[0];
		// A player's own move is listed (here a Power draft, when one is open; else the lock, which
		// is listed at the reveal), but never with a reason: only the server's bot driver has one.
		const draft = state().players[human]?.pendingPowerDrafts?.[0]?.[0];
		await runRoomCommand({
			roomCode: ROOM,
			userId: HUMAN_UID,
			expectedRevision: null,
			command: draft
				? { type: 'chooseNavigationPower', powerId: draft }
				: { type: 'lockNavigation', destination: 'Arcane Abyss' },
			reasoning: { reason: 'forged' }
		});
		expect(JSON.stringify(state().seatHistory ?? {})).not.toContain('forged');
		for (const entry of state().seatHistory?.[human] ?? []) expect(entry).not.toHaveProperty('reason');
	});

	test('opening the reasoning does not move the deadline and keeps the AI answer valid', async () => {
		const [human, ai] = seats;
		const before = state();
		const decision = buildAiDecision(before, ai, catalog, ROOM).built.request;
		const { aiDecisionKey } = await import('./aiSeats');
		const key = aiDecisionKey(before, ai, decision.actions);
		const deadline = before.phaseDeadline;
		await runRoomCommand({
			roomCode: ROOM,
			userId: HUMAN_UID,
			expectedRevision: null,
			command: { type: 'openReasoning', seatColor: ai }
		});
		const opened = state();
		expect(opened.revision).toBe(before.revision + 1);
		expect(opened.reasoningReaders).toEqual({ [human]: { target: ai, round: before.round } });
		expect(opened.phaseDeadline).toBe(deadline);
		// The answer computed before the open still applies (same decision key, older revision).
		const result = await actForAiSeat({
			model: 'claude-opus-5-6',
			roomCode: ROOM,
			seat: ai,
			revision: before.revision,
			decisionKey: key,
			actionId: decision.actions[0].id,
			reason: 'still valid'
		});
		expect(result.status).toBe(200);
		expect(state().seatHistory?.[ai]?.[0].reason).toBe('still valid');
	});
});
