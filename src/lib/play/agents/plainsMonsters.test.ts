import { describe, expect, it } from 'vitest';
import { commandMatches, legalActions, legalActionsWithNext, type LegalAction } from '../ml/actions';
import { ACT_DIM, COMMAND_VOCAB, encodeAction } from '../ml/encode';
import { selectableCandidateIndices } from '../ml/neuralBot';
import { monsterCardFromCatalog } from '../runtime';
import type { GameCommand, PlayCatalogMonster, PublicGameState } from '../types';
import { agentLegalCommands, fairCut } from './actionSurface';
import { loadFrozenCatalog } from './catalog';
import { buildDecision } from './decision';
import { destinationPreviewLines } from './preview';
import { createAgentLobby, pickGuardians, seatsFor } from './setup';

const monster = (name: string, stage: number, barrier: number): PlayCatalogMonster => ({
	id: name, name, stage, barrier, damage: 1, rewardTrack: [], dicePool: [], chooseAmount: 0, order: 0
});
const decks = [monster('Moth', 1, 2), monster('Hare', 1, 4), monster('Spider', 2, 6), monster('Bear', 3, 9)];
const lurker = { ...monster('Abyss Lurker', 1, 2), permanent: true };
const catalog = { ...loadFrozenCatalog(), monsters: [...decks, lurker] };
const guardians = pickGuardians(catalog, 5, 2);
const initial = createAgentLobby(catalog, 5, seatsFor(2).map((seat, i) => ({ seat, guardian: guardians[i] })));

function plains(runes = ['Water', 'Water'], full = false): PublicGameState {
	const state = structuredClone(initial);
	state.phase = 'location';
	state.revealedDestinations = true;
	const me = state.players.Red!;
	me.navigationDestination = 'Forest Region';
	me.pendingDecisions = [];
	me.spirits = [];
	me.mats = runes.map((id, i) => ({ slotIndex: i + 1, hasRune: true, id, type: 'rune', name: id + ' Rune' }));
	me.monsterHand = full ? [monsterCardFromCatalog(monster('Held', 1, 40))] : [];
	state.bags.monsters = {
		count: decks.length,
		contents: decks.map(({ name, id, stage }) => ({ name, id, guid: id, difficulty: stage as 1 | 2 | 3 }))
	};
	return state;
}

const ask = (state: PublicGameState) => buildDecision({
	state, seat: 'Red', catalog, gameId: 'g', requestId: 'r', events: [], phaseDecisionIndex: 0
}).request;

const cardAction = (cmd: GameCommand) =>
	cmd.type === 'drawMonsterCards' || cmd.type === 'keepMonsterCard' || cmd.type === 'startCombat';

/** Compare the text model's menu, the fast legal list, the reducer and the neural chooser. */
function menu(state: PublicGameState) {
	const opus = agentLegalCommands(state, 'Red', catalog).commands.filter(cardAction);
	const all = legalActionsWithNext(state, 'Red', catalog);
	const allowed = selectableCandidateIndices(state, 'Red', all);
	const actions = all.filter(({ cmd }) => cardAction(cmd));
	expect(legalActions(state, 'Red', catalog).filter(cardAction)).toEqual(opus);
	expect(actions.map(({ cmd }) => cmd)).toEqual(opus);
	for (const action of actions) expect(allowed).toContain(all.indexOf(action));
	return actions;
}

function features(state: PublicGameState, action: LegalAction) {
	const row = encodeAction(state, 'Red', action.cmd, action.policyNext, catalog);
	expect(row).toHaveLength(ACT_DIM);
	expect(row.every(Number.isFinite)).toBe(true);
	return row;
}

describe('Great Plains monster choices for Opus and ML', () => {
	it('retains all four draw sources when payment variants exceed the menu limit', () => {
		const state = plains(['Water', 'Fire', 'Forest']);
		const draws = agentLegalCommands(state, 'Red', catalog).commands.filter((cmd) => cmd.type === 'drawMonsterCards');
		expect(draws).toHaveLength(12);
		expect(fairCut(draws, 4)).toEqual([draws[0], draws[3], draws[6], draws[9]]);
	});

	it('offers each distinct payment for both actions, not a selectable Power or a generic trade', () => {
		const state = plains(['Water', 'Water', 'Fire'], true);
		const commands = menu(state);
		expect(commands).toHaveLength(8); // 3 decks and 1 held card × 2 distinct pairs; no Lurker into a full hand
		const labels = ask(state);
		expect(labels.viewText).not.toContain('Navigation Powers');
		expect(labels.actions.map((a) => a.label).join('\n')).not.toMatch(/Power/);
		expect(labels.actions.some(({ command }) => command.type === 'resolveLocationInteraction' && command.rowIndex === 1)).toBe(false);
		for (const type of ['drawMonsterCards', 'startCombat']) {
			const [first, second] = commands.filter(({ cmd }) => cmd.type === type);
			expect(first.cmd).toMatchObject({ costChoices: [0, 1] });
			expect(second.cmd).toMatchObject({ costChoices: [0, 2] });
			expect(commandMatches(first.cmd, second.cmd)).toBe(false);
			expect(features(state, first)).not.toEqual(features(state, second));
		}
	});

	it('charges only on draw, then offers a free fight and a distinct paid re-draw', () => {
		const state = plains(['Water', 'Water', 'Fire', 'Fire']);
		const drawn = menu(state)[0].next;
		const reveal = ask(drawn);
		expect(reveal.kind).toBe('monster-reveal');
		expect(reveal.facts?.join('\n')).toContain('revealed card 1: Moth');
		const choices = menu(drawn);
		expect(choices.map(({ cmd }) => cmd)).toEqual([
			{ type: 'keepMonsterCard', index: 0 },
			{ type: 'keepMonsterCard', index: 0, returnToDeck: true }
		]);
		const kept = choices[0].next;
		const fight = menu(kept).find(({ cmd }) => cmd.type === 'startCombat')!;
		expect(fight.cmd).toEqual({ type: 'startCombat', handIndex: 0 });
		for (const after of [fight.next, fight.policyNext]) {
			expect(after.players.Red!.mats.filter((m) => m.hasRune).map((m) => m.id)).toEqual(['Fire', 'Fire']);
			expect(after.players.Red!.plainsFight).toMatchObject({ draws: 0, fights: 0 });
		}
		const req = ask(kept);
		expect(req.viewText).toContain('draws: 0, fights: 1');
		expect(req.actions.find((a) => a.command.type === 'startCombat')?.label).toContain('already paid');
		expect(req.actions.find((a) => a.command.type === 'drawMonsterCards')?.label).toContain('pay Fire Rune + Fire Rune');
	});

	it('charges only on fight, then lets the full hand swap or return without another battle action', () => {
		const state = plains(undefined, true);
		const fought = menu(state).find(({ cmd }) => cmd.type === 'startCombat')!;
		expect(fought.policyNext.players.Red!.plainsFight).toEqual(fought.next.players.Red!.plainsFight);
		const draws = menu(fought.next);
		expect(draws).toHaveLength(3);
		for (const { cmd } of draws) expect(cmd).not.toHaveProperty('costChoices');
		const req = ask(fought.next);
		const label = req.actions.find((a) => a.command.type === 'drawMonsterCards')!.label;
		expect(label).toContain('already paid');
		expect(label).not.toContain('covers one fight');
		const drawn = draws[0].next;
		expect(ask(drawn).facts?.join('\n')).toMatch(/revealed card 1: Moth[\s\S]*Held \(Barrier/);
		const [swap, back] = menu(drawn);
		expect(swap.cmd).toMatchObject({ replaceHandIndex: 0 });
		expect(back.cmd).toMatchObject({ returnToDeck: true });
		expect(commandMatches(swap.cmd, back.cmd)).toBe(false);
		expect(features(drawn, swap)).not.toEqual(features(drawn, back));
		expect(swap.next.players.Red!.monsterHand?.[0].name).toBe('Moth');
		expect(back.next.players.Red!.monsterHand?.[0].name).toBe('Held');
	});

	it('hides a drawn card and remaining deck order until committed; the Lurker is public', () => {
		const state = plains();
		const reverse = structuredClone(state);
		reverse.bags.monsters.contents.reverse();
		const [a, b] = [menu(state)[0], menu(reverse)[0]];
		expect(a.hasHiddenOutcome).toBe(true);
		expect(a.next.players.Red!.pendingMonsterDraw).not.toEqual(b.next.players.Red!.pendingMonsterDraw);
		expect(a.policyNext).toEqual(b.policyNext);
		expect(features(state, a)).toEqual(features(reverse, b));
		expect(features(state, a)[COMMAND_VOCAB.indexOf('flipSpirit')]).toBe(1);
		expect(features(state, a)).not.toEqual(features(state, menu(state)[1]));
		state.bags.monsters = { count: 0, contents: [] };
		const [permanent] = menu(state);
		expect(permanent.cmd).toMatchObject({ permanent: true, costChoices: [0, 1] });
		expect(permanent.hasHiddenOutcome).toBe(false);
		expect(commandMatches(a.cmd, permanent.cmd)).toBe(false);
		expect(destinationPreviewLines(state, 'Red', catalog).join('\n')).toContain('draw one here first (Abyss Lurker)');
	});

	it('expires unused credit, refuses insufficient funds and keeps the free Abyss autopilot intact', () => {
		const state = plains(['Fire'], true);
		state.players.Red!.plainsFight = { round: state.round - 1, draws: 1, fights: 1 };
		expect(menu(state)).toEqual([]);
		state.players.Red!.navigationDestination = 'Arcane Abyss';
		expect(legalActions(state, 'Red', catalog).some((cmd) => cmd.type === 'drawMonsterCards')).toBe(false);
		expect(agentLegalCommands(state, 'Red', catalog).commands).toContainEqual({ type: 'drawMonsterCards', difficulty: 1 });
	});
});
