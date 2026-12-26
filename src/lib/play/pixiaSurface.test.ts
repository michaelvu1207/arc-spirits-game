import { describe, expect, it } from 'vitest';
import { agentLegalCommands } from './agents/actionSurface';
import { loadFrozenCatalog } from './agents/catalog';
import { buildDecision } from './agents/decision';
import { EventLog, recordCommandEvents } from './agents/events';
import { renderDecisionMessage } from './agents/prompt';
import { createAgentLobby } from './agents/setup';
import { seatProjection, spectatorProjection } from './agents/view';
import { offerDiceReplacement } from './diceReplacement';
import { OCEAN_KING_REDIRECT } from './effects/classes/deepSeaHunter';
import { PIXIA_GAIN_KIND, PIXIA_NAVIGATE_KIND, navigatesWithAPlayer, pixiaPartners } from './guardians';
import { canApply } from './legality';
import { legalActions, legalActionsWithNext, policyPreviewState } from './ml/actions';
import { encodeAction, encodeObs } from './ml/encode';
import { selectableCandidateIndices } from './ml/neuralBot';
import { applyDeadlineAdvance, applyGameCommand } from './runtime';
import { visibleHistory } from './seatHistory';
import { recordStepHistory } from './seatHistoryRecord';
import { botActorFor, botSeatNeedsToAct } from './server/botPolicy';
import { ALL_DESTINATIONS, SEAT_COLORS, type GameCommand, type NavigationDestination, type PublicGameState, type SeatColor } from './types';
import { computeAffordances } from './viewV2';

// A null origin deliberately gives every player an opening rune card, ahead of Pixia's.
const guardians = ['Pixia', 'Myrtle', 'Pip', 'Taron', 'Illumina', 'Petra'];
const catalog = {
	...loadFrozenCatalog(),
	guardians: guardians.map((name) => ({ name, id: name, originId: null }))
};

function start(count = 3) {
	return createAgentLobby(catalog, 76, SEAT_COLORS.slice(0, count).map((seat, i) => ({
		seat, guardian: guardians[i]
	})));
}

function answer(state: PublicGameState, seat: SeatColor, kind: string, optionId: string): GameCommand {
	const decision = state.players[seat]!.pendingDecisions.find((d) => d.kind === kind)!;
	return { type: 'resolveDecision', decisionId: decision.id, optionId };
}

function act(state: PublicGameState, seat: SeatColor, command: GameCommand) {
	const result = applyGameCommand(state, botActorFor(state, seat), command, catalog);
	if (!result.ok) throw new Error(result.error.message);
	return result.state;
}

function follow(state: PublicGameState, leader: SeatColor = 'Blue') {
	return act(state, 'Red', answer(state, 'Red', PIXIA_NAVIGATE_KIND, 'with:' + leader));
}

function reveal(destination: NavigationDestination, oceanKing = false) {
	let state = follow(start(2));
	if (oceanKing) {
		state.players.Red!.spirits[0].classes = { 'Jungle Girl': 1 };
		state.players.Blue!.spirits[0].classes = { 'Ocean King': 1 };
	}
	state = act(state, 'Blue', { type: 'lockNavigation', destination });
	applyDeadlineAdvance(state, catalog);
	expect(state.phase).toBe('location');
	return state;
}

function modelPrompt(state: PublicGameState, seat: SeatColor) {
	return renderDecisionMessage(buildDecision({
		state, seat, catalog, gameId: 'pixia', requestId: 'turn', events: [], phaseDecisionIndex: 0
	}).request);
}

describe('Pixia: every seat surface can make progress', () => {
	it.each([2, 3, 4, 5, 6])('offers the same %i-player follow choices without a dummy unlock', (count) => {
		const state = start(count);
		const seats = state.activeSeats.slice(1);
		const expected = seats.map((s) => answer(state, 'Red', PIXIA_NAVIGATE_KIND, 'with:' + s));
		expect(pixiaPartners(seatProjection(state, 'Red'), 'Red')).toEqual(seats);
		const menu = legalActionsWithNext(state, 'Red', catalog);
		expect(menu.map((a) => a.cmd)).toEqual(expected);
		expect(legalActions(state, 'Red', catalog)).toEqual(expected);
		expect(selectableCandidateIndices(state, 'Red', menu)).toEqual(seats.map((_, i) => i));
		const actual = agentLegalCommands(state, 'Red', catalog).commands;
		expect(actual.filter((c) => c.type === 'resolveDecision' && c.optionId.startsWith('with:'))).toEqual(expected);
		expect(actual.some((c) => c.type === 'unlockNavigation' || c.type === 'lockNavigation')).toBe(false);
		const card = state.players.Red!.pendingDecisions.find((d) => d.kind === PIXIA_NAVIGATE_KIND)!;
		expect(computeAffordances(state, 'Red', catalog)).toMatchObject({
			legalCommandTypes: ['resolveDecision'], hasResolutionWork: true,
			pendingWork: [{ kind: 'decision', ids: [card.id] }]
		});
		for (const { next } of menu) expect(botSeatNeedsToAct(next, 'Red')).toBe(false);
	});

	it('rejects stale unlock, legacy destination, wrong partner and replayed card after undo', () => {
		const state = start();
		const first = answer(state, 'Red', PIXIA_NAVIGATE_KIND, 'with:Blue');
		const locked = act(state, 'Red', first);
		const restored = JSON.parse(JSON.stringify(locked)) as PublicGameState;
		expect(computeAffordances(restored, 'Red', catalog).legalCommandTypes).toContain('unlockNavigation');
		expect(seatProjection(restored, 'Red').players.Red!.navigateWith).toBe('Blue');
		const open = act(restored, 'Red', { type: 'unlockNavigation' });
		for (const cmd of [
			{ type: 'unlockNavigation' },
			{ type: 'selectNavigationDestination', destination: 'Fire Region' },
			{ type: 'lockNavigation', destination: 'Fire Region' },
			answer(open, 'Red', PIXIA_NAVIGATE_KIND, 'with:Red'),
			first
		] as GameCommand[]) {
			const actor = botActorFor(open, 'Red');
			expect(canApply(open, actor, cmd, catalog)).toBe(false);
			expect(applyGameCommand(open, actor, cmd, catalog).ok).toBe(false);
		}
		expect(follow(open, 'Orange').players.Red!.navigateWith).toBe('Orange');
	});

	it('leaves the ordinary four destinations available with no other player', () => {
		const state = start(1);
		expect(navigatesWithAPlayer(seatProjection(state, 'Red'), 'Red')).toBe(false);
		expect(legalActions(state, 'Red', catalog).filter((c) => c.type === 'lockNavigation'))
			.toEqual(ALL_DESTINATIONS.map((destination) => ({ type: 'lockNavigation', destination })));
		const locked = act(state, 'Red', { type: 'lockNavigation', destination: 'Fire Region' });
		applyDeadlineAdvance(locked, catalog);
		expect(locked.players.Red!.navigationDestination).toBe('Fire Region');
		expect(locked.players.Red!.pendingDecisions.some((d) => d.kind === PIXIA_GAIN_KIND)).toBe(false);
	});

	it('includes every self-gain on both menus and prioritizes dice before the card', () => {
		const state = reveal('Water Region');
		const options = ['die', 'barrier', 'upgrade', 'no'].map((id) => answer(state, 'Red', PIXIA_GAIN_KIND, id));
		const original = structuredClone(state.players.Blue);
		for (const menu of [legalActions(state, 'Red', catalog), agentLegalCommands(state, 'Red', catalog).commands]) {
			expect(menu).toEqual(expect.arrayContaining(options));
		}
		for (const option of options) expect(act(state, 'Red', option).players.Blue).toEqual(original);
		expect(computeAffordances(state, 'Red', catalog)).toMatchObject({
			canPass: true, pendingWork: [{ kind: 'decision' }], legalCommandTypes: expect.arrayContaining(['resolveDecision'])
		});
		state.players.Red!.attackDice = Array.from({ length: 10 }, (_, i) => ({ tier: 'basic', instanceId: 'd' + i }));
		offerDiceReplacement(state, state.players.Red!, 'arcane', 1);
		const keep = answer(state, 'Red', 'replaceAttackDice', 'keep');
		for (const menu of [legalActions(state, 'Red', catalog), agentLegalCommands(state, 'Red', catalog).commands]) {
			expect(menu).toContainEqual(keep);
			expect(menu).not.toContainEqual(options[0]);
		}
		expect(legalActions(act(state, 'Red', keep), 'Red', catalog)).toEqual(expect.arrayContaining(options));
	});
});

describe('Pixia: hidden choices, redirects and deadlines', () => {
	it('keeps alternate targets indistinguishable to rivals, spectators and bots until reveal', () => {
		const before = start();
		function visible(leader: SeatColor) {
			const cmd = answer(before, 'Red', PIXIA_NAVIGATE_KIND, 'with:' + leader);
			const after = act(before, 'Red', cmd);
			recordStepHistory(after, before, { seat: 'Red', command: cmd, bot: { reason: 'Follow ' + leader }, catalog });
			expect(visibleHistory(after, 'Red', 'Red').entries[0].reason).toContain(leader);
			expect(visibleHistory(after, 'Red', 'Blue').entries).toEqual([]);
			expect(visibleHistory(after, 'Red').entries).toEqual([]);
			const events = new EventLog();
			recordCommandEvents(events, 'Red', cmd, 'Follow ' + leader,
				seatProjection(before, 'Red'), seatProjection(after, 'Red'), spectatorProjection(before), spectatorProjection(after));
			const observations = {
				rival: seatProjection(after, 'Blue').players.Red,
				spectator: spectatorProjection(after).players.Red,
				events: events.takeFor('Blue'), prompt: modelPrompt(after, 'Blue'),
				obs: encodeObs(after, 'Blue', catalog),
				features: legalActionsWithNext(after, 'Blue', catalog)
					.map((a) => encodeAction(after, 'Blue', a.cmd, policyPreviewState(a), catalog))
			};
			expect(observations.rival).toMatchObject({ navigateWith: null, lastAction: null, pendingDecisions: [] });
			applyDeadlineAdvance(after, catalog);
			expect(spectatorProjection(after).players.Red!.navigateWith).toBe(leader);
			return observations;
		}
		expect(visible('Blue')).toEqual(visible('Orange'));
	});

	it('changes the follower’s own Jungle Girl action when Ocean King enters the Abyss', () => {
		const state = reveal('Water Region', true);
		const next = act(state, 'Blue', answer(state, 'Blue', OCEAN_KING_REDIRECT, 'Arcane Abyss'));
		expect(next.players.Red!.extraActions.combat).toBe(1);
		expect(next.locationOccupancy['Arcane Abyss']).toEqual(['Red', 'Blue']);
	});

	it('allows settling a revealed monster after being redirected away, but no further draw', () => {
		let state = reveal('Arcane Abyss', true);
		expect(state.players.Red!.extraActions.combat).toBe(1);
		state = act(state, 'Red', { type: 'drawMonsterCards', difficulty: 1 });
		state = act(state, 'Blue', answer(state, 'Blue', OCEAN_KING_REDIRECT, 'Water Region'));
		expect(state.players.Red!.extraActions.combat).toBe(0);
		expect(state.players.Red!.navigationDestination).toBe('Water Region');
		expect(computeAffordances(state, 'Red', catalog).passBlockedReason).toMatch(/revealed monster/);
		for (const menu of [legalActions(state, 'Red', catalog), agentLegalCommands(state, 'Red', catalog).commands]) {
			expect(menu.some((c) => c.type === 'drawMonsterCards')).toBe(false);
			const choices = menu.filter((c) => c.type === 'keepMonsterCard');
			expect(choices).toHaveLength(2);
			for (const choice of choices) {
				const settled = act(state, 'Red', choice);
				expect(settled.players.Red!.pendingMonsterDraw).toBeNull();
				expect(computeAffordances(settled, 'Red', catalog).canPass).toBe(true);
			}
		}
	});

	it('drops unanswered Ocean King on rollover and rejects a stale saved redirect in secret Navigation', () => {
		const state = reveal('Arcane Abyss', true);
		const card = state.players.Blue!.pendingDecisions.find((d) => d.kind === OCEAN_KING_REDIRECT)!;
		for (let i = 0; i < 8 && state.round === 1; i++) applyDeadlineAdvance(state, catalog);
		expect(state.phase).toBe('navigation');
		expect(state.players.Blue!.pendingDecisions).not.toContainEqual(card);
		const chosen = follow(state);
		chosen.players.Blue!.pendingDecisions.push(card); // pre-fix persisted game
		const cmd = answer(chosen, 'Blue', OCEAN_KING_REDIRECT, 'Water Region');
		const actor = botActorFor(chosen, 'Blue');
		expect(canApply(chosen, actor, cmd, catalog)).toBe(false);
		expect(applyGameCommand(chosen, actor, cmd, catalog).ok).toBe(false);
		expect(spectatorProjection(chosen).locationOccupancy).toEqual({});
		expect(seatProjection(chosen, 'Blue').players.Blue!.pendingDecisions).not.toContainEqual(card);
	});
});
