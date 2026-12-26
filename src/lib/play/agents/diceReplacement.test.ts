import { describe, expect, it } from 'vitest';
import { offerDiceReplacement, pendingDiceReplacement } from '../diceReplacement';
import { EMBERS_KIND } from '../guardians';
import { ABYSS_SUMMON_ICON, REWARD_ICON_SEMANTICS } from '../locationInteractions';
import { commandMatches, legalActions, legalActionsWithNext } from '../ml/actions';
import { ACT_DIM, COMMAND_VOCAB, encodeAction } from '../ml/encode';
import { applyDeadlineAdvance, applyGameCommand } from '../runtime';
import {
	botActorFor,
	botSeatNeedsToAct,
	planBotPhaseActions,
	profileFor
} from '../server/botPolicy';
import { GAME_PHASES, type DiceTier, type GameCommand, type PublicGameState } from '../types';
import { agentLegalCommands, MAX_OFFERED_ACTIONS } from './actionSurface';
import { loadFrozenCatalog } from './catalog';
import { buildDecision } from './decision';
import { safeFallback } from './llmSeat';
import { destinationPreviewLines } from './preview';
import { renderDecisionMessage } from './prompt';
import { buildRulesBrief } from './rulesBrief';
import { SCRIPTED_POLICIES, ScriptedSeatController } from './scripted/scriptedSeat';
import { createAgentLobby, pickGuardians, seatsFor } from './setup';

const catalog = loadFrozenCatalog();
const guardians = pickGuardians(catalog, 5, 2);
const start = createAgentLobby(
	catalog,
	5,
	seatsFor(2).map((seat, i) => ({ seat, guardian: guardians[i] }))
);

function fullPool(tiers: DiceTier[] = ['enchanted', 'basic', 'exalted', 'basic']): PublicGameState {
	const state = structuredClone(start);
	const me = state.players.Red!;
	me.pendingDecisions = [];
	me.attackDice = Array.from({ length: 10 }, (_, i) => ({
		instanceId: `die-private-${i}`,
		tier: tiers[i] ?? 'arcane'
	}));
	return state;
}

function ask(state: PublicGameState) {
	return buildDecision({
		state,
		seat: 'Red',
		catalog,
		gameId: 'g',
		requestId: 'r',
		events: [],
		phaseDecisionIndex: 0
	});
}

function commit(state: PublicGameState, command: GameCommand) {
	const result = applyGameCommand(state, botActorFor(state, 'Red'), command, catalog);
	if (!result.ok) throw new Error(result.error.message);
	return result.state;
}

describe('attack-dice replacement for bots', () => {
	it.each(GAME_PHASES)(
		'offers only the first replacement in %s, including partial picks',
		(phase) => {
			const state = fullPool();
			state.phase = phase;
			const me = state.players.Red!;
			me.pendingDecisions.push({
				id: 'embers',
				source: 'class',
				kind: EMBERS_KIND,
				prompt: 'Embers',
				options: [{ id: 'no', label: 'No' }]
			});
			offerDiceReplacement(state, me, 'arcane', 2);
			offerDiceReplacement(state, me, 'enchanted', 1);
			me.phaseReady = true;
			state.navigation.Red = { locked: true };
			expect(botSeatNeedsToAct(state, 'Red')).toBe(true);

			const first = pendingDiceReplacement(me)!;
			const { commands, truncated } = agentLegalCommands(state, 'Red', catalog);
			expect(truncated).toBe(false);
			expect(legalActions(state, 'Red', catalog)).toEqual(commands);
			const outcomes = legalActionsWithNext(state, 'Red', catalog);
			expect(outcomes.map((o) => o.cmd)).toEqual(commands);
			const selections = commands.map((cmd) => {
				if (cmd.type !== 'resolveDecision' || cmd.decisionId !== first.id)
					throw new Error(JSON.stringify(cmd));
				if (cmd.optionId === 'keep') {
					expect(cmd.selectedInstanceIds).toBeUndefined();
					return 'keep';
				}
				expect(cmd.optionId).toBe('replace');
				const ids = cmd.selectedInstanceIds!;
				expect(new Set(ids).size).toBe(ids.length);
				return ids.map((id) => me.attackDice.find((die) => die.instanceId === id)!.tier).join('+');
			});
			expect(selections.sort()).toEqual([
				'basic',
				'basic+basic',
				'basic+enchanted',
				'basic+exalted',
				'enchanted',
				'enchanted+exalted',
				'exalted',
				'keep'
			]);
			const after = outcomes.find(
				({ cmd }) => cmd.type === 'resolveDecision' && cmd.selectedInstanceIds?.length === 2
			)!.next.players.Red!;
			expect(after.attackDice.filter((d) => d.tier === 'arcane')).toHaveLength(8);
			expect(pendingDiceReplacement(after)?.incomingDice?.tier).toBe('enchanted');
		}
	);

	it('keeps the answer actionable even when a mandatory power is also open', () => {
		const state = fullPool();
		const me = state.players.Red!;
		me.navigationPowerOffers = [
			{
				id: 'power',
				kind: 'give-rune',
				mandatory: true,
				powerId: 'stone-shelter',
				prompt: 'Pick a rune',
				options: [{ id: '0', label: 'First rune' }]
			}
		];
		offerDiceReplacement(state, me, 'arcane', 1);
		const surface = agentLegalCommands(state, 'Red', catalog);
		expect(surface.powerPrompt).toBe(false);
		expect(surface.commands).toHaveLength(4);
		expect(legalActionsWithNext(state, 'Red', catalog).map((o) => o.cmd)).toEqual(surface.commands);
		expect(surface.commands).toContainEqual(planBotPhaseActions(state, 'Red', catalog)[0]);
	});

	it('shows what leaves and what arrives, not instance IDs or another seat’s offer', () => {
		const state = fullPool();
		offerDiceReplacement(state, state.players.Red!, 'arcane', 2);
		state.players.Blue!.attackDice = Array.from({ length: 10 }, (_, i) => ({
			instanceId: `blue-die-${i}`,
			tier: 'basic'
		}));
		const { request } = ask(state);
		const prompt = renderDecisionMessage(request);
		expect(request.kind).toBe('decision-card');
		expect(request.situation).not.toContain('another action');
		expect(prompt).toContain('Incoming: 2 arcane attack dice');
		expect(prompt).toContain('Replace 1 basic + 1 enchanted with 2 arcane attack dice');
		expect(prompt).toContain('Replace 1 basic with 1 arcane attack die; decline 1 more');
		expect(prompt).not.toContain('die-private');
		expect(buildRulesBrief(catalog)).toContain('New dice fill empty spaces first');
		expect(safeFallback([...request.actions].reverse()).action.label).toContain(
			'Keep your current dice'
		);
		state.rng = { seed: 987, cursor: 99 };
		expect(offerDiceReplacement(state, state.players.Blue!, 'exalted', 3)).toBe(true);
		expect(renderDecisionMessage(ask(state).request)).toBe(prompt);
	});

	it('encodes offer and outgoing tiers without changing action dimensions or using the hidden roll stream', () => {
		const state = fullPool();
		offerDiceReplacement(state, state.players.Red!, 'arcane', 2);
		const features = () =>
			legalActionsWithNext(state, 'Red', catalog).map(({ cmd, policyNext }) =>
				encodeAction(state, 'Red', cmd, policyNext, catalog)
			);
		const rows = features();
		const p = COMMAND_VOCAB.length;
		for (const row of rows) {
			expect(row).toHaveLength(ACT_DIM);
			expect(row.slice(p, p + 2)).toEqual([1, 0.2]);
		}
		expect(rows.map((row) => row.slice(p + 2, p + 7))).toContainEqual([0.2, 0.1, 0.1, 0, 0]);
		state.rng = { seed: 4567, cursor: 42 };
		expect(features()).toEqual(rows);
		pendingDiceReplacement(state.players.Red)!.incomingDice = { tier: 'enchanted', count: 1 };
		expect(features()[0].slice(p, p + 2)).toEqual([0.5, 0.1]);
	});

	it('matches the exact selection, not an omitted pick or a temporary die', () => {
		const state = fullPool(['basic', 'enchanted', 'basic']);
		const me = state.players.Red!;
		me.attackDice.push({ instanceId: 'arcane-die', tier: 'arcane' });
		me.navigationPowerTemporaryDice = ['die-private-0'];
		offerDiceReplacement(state, me, 'arcane', 2);
		const [cmd] = planBotPhaseActions(state, 'Red', catalog);
		if (cmd.type !== 'resolveDecision') throw new Error(cmd.type);
		expect(cmd.selectedInstanceIds).toEqual(['die-private-2', 'die-private-1']);
		expect(commandMatches(cmd, { ...cmd, selectedInstanceIds: undefined })).toBe(false);
		expect(
			commandMatches(cmd, { ...cmd, selectedInstanceIds: ['die-private-1', 'die-private-2'] })
		).toBe(true);
		expect(agentLegalCommands(state, 'Red', catalog).commands).toContainEqual(cmd);
	});

	it('does not drown out keep or full-size swaps with marked-die variants', () => {
		const state = fullPool([
			'basic',
			'basic',
			'basic',
			'enchanted',
			'enchanted',
			'enchanted',
			'exalted',
			'exalted',
			'exalted',
			'exalted'
		]);
		const me = state.players.Red!;
		me.sentinelDiscardIds = me.attackDice
			.filter((_, i) => i % 2 === 0)
			.map((die) => die.instanceId);
		offerDiceReplacement(state, me, 'arcane', 10);
		const { request, surface } = ask(state);
		expect(surface.truncated).toBe(true);
		expect(request.actions).toHaveLength(MAX_OFFERED_ACTIONS);
		expect(new Set(request.actions.map((a) => a.label)).size).toBe(request.actions.length);
		expect(
			request.actions.some((a) => a.label.includes('cancel the Raged Berserker discard'))
		).toBe(true);
		expect(safeFallback(request.actions).action.label).toContain('Keep your current dice');
		const [chosen] = planBotPhaseActions(state, 'Red', catalog);
		expect(surface.commands).toContainEqual(chosen);
		const after = commit(state, chosen).players.Red!;
		expect(after.attackDice.every((die) => die.tier === 'arcane')).toBe(true);
		expect(after.sentinelDiscardIds).toEqual([]);
	});

	it.each(SCRIPTED_POLICIES)(
		'%s and offline planners take only upgrades, weakest first',
		async (policy) => {
			const state = fullPool(['enchanted', 'basic', 'exalted']);
			const me = state.players.Red!;
			offerDiceReplacement(state, me, 'exalted', 3);
			const { request, view } = ask(state);
			const scripted = new ScriptedSeatController({ policy, catalog });
			const reply = await scripted.decide(request, { rulesBrief: '', view });
			const chosen = request.actions.find((a) => a.id === reply.response.actionId)!.command;
			expect(chosen).toMatchObject({
				optionId: 'replace',
				selectedInstanceIds: ['die-private-1', 'die-private-0']
			});
			expect(planBotPhaseActions(state, 'Red', catalog, undefined, profileFor('medium'))).toEqual([
				chosen
			]);
			const next = commit(state, chosen);
			offerDiceReplacement(next, next.players.Red!, 'basic', 1);
			const { request: lower, view: nextView } = ask(next);
			const keep = await scripted.decide(lower, { rulesBrief: '', view: nextView });
			expect(lower.actions.find((a) => a.id === keep.response.actionId)?.command).toMatchObject({
				optionId: 'keep'
			});
			expect(planBotPhaseActions(next, 'Red', catalog)[0]).toMatchObject({ optionId: 'keep' });
		}
	);

	it.each(['random', 'medium'])('%s resumes a reward summon after choosing dice', (name) => {
		const state = fullPool();
		state.phase = 'location';
		state.revealedDestinations = true;
		const me = state.players.Red!;
		me.navigationDestination = 'Arcane Abyss';
		me.monsterDrawRound = state.round;
		me.monsterDrawCount = 1;
		me.actionsUsedThisRound = ['combat'];
		const [arcane] = Object.entries(REWARD_ICON_SEMANTICS).find(
			([, icon]) => icon.kind === 'attackDice' && icon.tier === 'arcane'
		)!;
		me.pendingReward = {
			monsterId: 'm',
			monsterName: 'M',
			rewardTrack: [arcane, ABYSS_SUMMON_ICON],
			chooseAmount: 2
		};
		const claim = commit(state, { type: 'resolveMonsterReward', picks: [0, 1] });
		expect(claim.players.Red!.pendingDraw).toBeTruthy();
		const plan = (s: PublicGameState) =>
			planBotPhaseActions(
				s,
				'Red',
				catalog,
				{ int: () => 0, chance: () => false },
				profileFor(name)
			);
		const [choice] = plan(claim);
		expect(choice).toMatchObject({ type: 'resolveDecision', optionId: 'replace' });
		const next = commit(claim, choice);
		const resumed = plan(next);
		expect(resumed.length).toBeGreaterThan(0);
		expect(resumed.reduce(commit, next).players.Red!.pendingDraw).toBeNull();
	});

	it('resolves an Ocean King reveal before offering its redirect card', () => {
		const state = fullPool();
		const me = state.players.Red!;
		me.spirits = [{ ...me.spirits[0], isFaceDown: false, classes: { 'Ocean King': 1 } }];
		for (const seat of state.activeSeats) {
			state.players[seat]!.pendingDestination = 'Forest Region';
			state.navigation[seat] = { locked: true };
		}
		applyDeadlineAdvance(state, catalog);
		const { request } = ask(state);
		// Ocean King gains 1 Arcane die at the reveal (2 until 2026-12-26).
		expect(request.viewText).toContain('Incoming: 1 arcane attack die');
		const [chosen] = planBotPhaseActions(state, 'Red', catalog);
		expect(request.actions.map((a) => a.command)).toContainEqual(chosen);
		const basicBefore = state.players.Red!.attackDice.filter((d) => d.tier === 'basic').length;
		const next = commit(state, chosen);
		expect(next.players.Red!.attackDice.filter((d) => d.tier === 'basic')).toHaveLength(basicBefore - 1);
		expect(ask(next).request.actions.some((a) => a.label.includes('Keep my destination'))).toBe(
			true
		);
	});

	it('previews reveal and Rest offers without treating location actions as blocked', () => {
		const state = fullPool();
		const me = state.players.Red!;
		me.spirits = [
			{ ...me.spirits[0], isFaceDown: false, classes: { 'Ocean King': 1, Fighter: 2 } }
		];
		const lines = destinationPreviewLines(state, 'Red', catalog).join('\n');
		expect(lines).toContain('At reveal you may replace dice with 1 arcane attack die');
		expect(lines).toMatch(
			/Rest: possible; effect now: .*choose whether to replace current dice with 1 basic attack die/
		);
		expect(me.pendingDecisions).toEqual([]);
	});
});
