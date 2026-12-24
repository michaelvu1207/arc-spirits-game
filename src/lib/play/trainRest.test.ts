/**
 * Rest, the Forest Region's one action (2026-12-05: Train and Rest merged back into one Rest, and
 * the Mountain Region left the map). Rest restores Barrier by status (Pure 4, Tainted 3 since 2026-12-23, Corrupt 3,
 * Fallen 2), never above Max Barrier, then fires `onRest`: Fighter's Basic Attack Dice (and the
 * Spirit Augment at 5), Hero Mintyheart's restore at 10 Max Barrier, Wolf Rider's card.
 * Played through live game commands on the frozen catalog.
 *
 * Also here: the Mountain Region is no destination any more, and a saved game at the Mountain
 * Region loads at the Forest with its used Rest carried over.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { applyGameCommand, createLobbyState, ensureStateShape } from './runtime';
import { buildLocationInteractions, meaningFor, SPIRIT_WORLD_REPEAT } from './locationInteractions';
import { powerIconUrl, REGION_ACTIONS_VERSION, REST_ICON, regionCatalog, TRAIN_ICON } from './regionRules';
import { spirit } from './effects/classes/testHelpers';
import { interactionsAt } from './agents/labels';
import { canApply } from './legality';
import { legalActions } from './ml/actions';
import { agentLegalCommands } from './agents/actionSurface';
import { legalDestinations, planBotPhaseActions, profileFor } from './server/botPolicy';
import { EVENT_TIMELINE } from './effects/events';
import { ALL_DESTINATIONS, SPIRIT_WORLD_LOCATIONS, SPIRIT_WORLD_ONLY } from './types';
import type { GameActor, GameCommand, PlayCatalog, PublicGameState } from './types';

const catalog = regionCatalog(
	JSON.parse(readFileSync(new URL('../../../ml/catalog.json', import.meta.url), 'utf8')) as PlayCatalog
);
const actor: GameActor = { memberId: 'host', role: 'host', displayName: 'Host', seatColor: 'Red' };
function run(state: PublicGameState, command: GameCommand) {
	const result = applyGameCommand(state, actor, command, catalog);
	if (!result.ok) throw new Error(`${command.type}: ${result.error.message}`);
	return result.state;
}
function started(): PublicGameState {
	let state = createLobbyState({ roomCode: 'REST', guardianNames: catalog.guardians.map((g) => g.name) });
	state = run(state, { type: 'claimSeat', seatColor: 'Red' });
	state = run(state, { type: 'selectGuardian', guardianName: catalog.guardians[0].name });
	return run(state, { type: 'startGame', seed: 7 });
}
/** A one-player game in the Location phase at `destination`, with the given classes. */
function at(
	destination: string,
	opts: { classes?: Record<string, number>; barrier?: number; maxBarrier?: number; statusLevel?: number } = {}
) {
	const state = started();
	state.phase = 'location';
	const p = state.players.Red!;
	p.navigationDestination = destination;
	p.pendingPowerDrafts = [];
	p.actionsUsedThisRound = [];
	p.phaseReady = false;
	p.pendingDecisions = [];
	p.spirits = opts.classes ? [spirit(1, opts.classes)] : [];
	p.spiritAugmentAttachments = [];
	p.unplacedAugments = [];
	p.attackDice = [];
	p.maxBarrier = opts.maxBarrier ?? 10;
	p.barrier = opts.barrier ?? 2;
	p.brokenBarrier = p.maxBarrier - p.barrier;
	p.statusLevel = opts.statusLevel ?? 0;
	return state;
}
const actionRow = (destination: string, action: string) =>
	buildLocationInteractions(catalog.locations!.find((l) => l.name === destination)?.rewardRows, destination).find(
		(i) => i.gains.some((g) => g.type === 'action' && g.action === action)
	);
const restRow = () => actionRow('Forest Region', 'rest')!.rowIndex;

describe('Rest is the Forest Region action', () => {
	test('the Forest Region offers Rest (and the Monster Fight trade); no other location offers Rest', () => {
		const rows = interactionsAt(catalog, 'Forest Region');
		expect(rows.map((r) => r.gains)).toEqual([[{ type: 'action', action: 'rest' }], [{ type: 'action', action: 'monsterFight' }]]);
		expect(rows[0].rowIndex).toBe(0);
		for (const region of ['Water Region', 'Fire Region', 'Arcane Abyss'])
			expect(actionRow(region, 'rest')).toBeUndefined();
	});

	test('the Train action and the onTrain event are gone; the old Train icon reads as Rest', () => {
		expect(meaningFor(REST_ICON)).toMatchObject({ kind: 'action', action: 'rest', label: 'Rest' });
		expect(meaningFor(TRAIN_ICON)).toMatchObject({ kind: 'action', action: 'rest', label: 'Rest' });
		expect(powerIconUrl(REST_ICON)).toBe('/icons/rest.svg?v=2');
		expect(powerIconUrl(TRAIN_ICON)).toBe('/icons/rest.svg?v=2');
		expect(EVENT_TIMELINE as readonly string[]).not.toContain('onTrain');
		// Old reward rows that still carry the Train icon resolve to Rest.
		const legacy = buildLocationInteractions([{ type: 'gain', gain_icon_ids: [TRAIN_ICON] }]);
		expect(legacy.map((r) => r.gains)).toEqual([[{ type: 'action', action: 'rest' }]]);
	});

	test('Rest restores Barrier by status, never above Max Barrier', () => {
		for (const [status, restored] of [[0, 4], [1, 3], [2, 3], [3, 2]] as const) {
			let state = at('Forest Region', { barrier: 2, statusLevel: status });
			state = run(state, { type: 'resolveLocationInteraction', rowIndex: restRow() });
			expect(state.players.Red!.barrier).toBe(2 + restored);
			expect(state.players.Red!.brokenBarrier).toBe(10 - 2 - restored);
		}
		let state = at('Forest Region', { barrier: 5, maxBarrier: 6 });
		state = run(state, { type: 'resolveLocationInteraction', rowIndex: restRow() });
		expect(state.players.Red!.barrier).toBe(6);
	});

	test('Rest gives Fighter dice by count (and the Spirit Augment at 5)', () => {
		for (const [fighters, dice] of [[1, 0], [2, 1], [3, 2], [4, 3], [5, 5]] as const) {
			let state = at('Forest Region', { classes: { Fighter: fighters }, barrier: 2 });
			state = run(state, { type: 'resolveLocationInteraction', rowIndex: restRow() });
			const p = state.players.Red!;
			expect(p.attackDice).toHaveLength(dice);
			expect(p.attackDice.every((d) => d.tier === 'basic')).toBe(true);
			expect(p.barrier).toBe(6);
			expect((p.unplacedAugments ?? []).length).toBe(fighters === 5 ? 1 : 0);
		}
	});

	test('one Rest does it all: Barrier by status, then Fighter dice, Hero Mintyheart and Wolf Rider', () => {
		let state = at('Forest Region', {
			classes: { Fighter: 5, 'Hero Mintyheart': 1, 'Wolf Rider': 1 },
			barrier: 2,
			maxBarrier: 10,
			statusLevel: 1 // Tainted: restores 3 since 2026-12-23 (Good, so Hero Mintyheart works)
		});
		state = run(state, { type: 'resolveLocationInteraction', rowIndex: restRow() });
		const p = state.players.Red!;
		expect(p.barrier).toBe(5);
		expect(p.attackDice).toHaveLength(5);
		expect((p.unplacedAugments ?? []).length).toBe(1);
		expect(p.pendingDecisions.map((d) => d.kind).sort()).toEqual(['healerRestore', 'riderRest']);
		expect(p.actionsUsedThisRound).toContain('row:0');
		// Order: the Barrier first, then the class benefits in the class registry's order.
		const log = p.lastAction?.log ?? [];
		const restored = log.indexOf('Restored 3 barrier.');
		const fighter = log.findIndex((line) => line.startsWith('Fighter:'));
		expect(restored).toBeGreaterThanOrEqual(0);
		expect(fighter).toBeGreaterThan(restored);
		// Hero Mintyheart's card restores 3 more.
		const card = p.pendingDecisions.find((d) => d.kind === 'healerRestore')!;
		state = run(state, { type: 'resolveDecision', decisionId: card.id, optionId: 'yes' } as GameCommand);
		expect(state.players.Red!.barrier).toBe(8);
		// The one gain action works once per round.
		expect(
			applyGameCommand(state, actor, { type: 'resolveLocationInteraction', rowIndex: restRow() }, catalog).ok
		).toBe(false);
	});
});

describe('the Mountain Region is no destination', () => {
	const mountain = { type: 'lockNavigation', destination: 'Mountain Region' } as unknown as GameCommand;

	test('the destination lists hold three regions and the Arcane Abyss', () => {
		expect([...ALL_DESTINATIONS]).toEqual(['Forest Region', 'Water Region', 'Fire Region', 'Arcane Abyss']);
		expect([...SPIRIT_WORLD_ONLY]).toEqual(['Forest Region', 'Water Region', 'Fire Region']);
		expect(SPIRIT_WORLD_LOCATIONS as readonly string[]).not.toContain('Mountain Region');
		expect((catalog.locations ?? []).map((l) => l.name)).not.toContain('Mountain Region');
	});

	test('no player, bot or agent can lock or select it', () => {
		const state = started();
		expect(state.phase).toBe('navigation');
		expect(canApply(state, actor, mountain, catalog)).toBe(false);
		expect(applyGameCommand(state, actor, mountain, catalog).ok).toBe(false);
		expect(
			applyGameCommand(
				state,
				actor,
				{ type: 'selectNavigationDestination', destination: 'Mountain Region' },
				catalog
			).ok
		).toBe(false);
		const destinations = (cmds: GameCommand[]) =>
			cmds.flatMap((c) => (c.type === 'lockNavigation' ? [c.destination as string] : []));
		expect(destinations(legalActions(state, 'Red', catalog)).sort()).toEqual(
			['Arcane Abyss', 'Fire Region', 'Forest Region', 'Water Region']
		);
		expect(destinations(agentLegalCommands(state, 'Red', catalog).commands)).not.toContain('Mountain Region');
		expect(legalDestinations(state, 'Red', catalog)).not.toContain('Mountain Region');
		for (const profile of ['random', 'medium'])
			for (let seed = 1; seed <= 40; seed++) {
				let n = seed;
				const next = () => (n = (n * 16807) % 2147483647) / 2147483647;
				const rng = { int: (max: number) => Math.floor(next() * max), chance: () => next() < 0.5 };
				const picks = destinations(planBotPhaseActions(state, 'Red', catalog, rng, profileFor(profile)));
				expect(picks).not.toContain('Mountain Region');
			}
	});
});

describe('a saved game at the Mountain Region', () => {
	test('loads at the Forest Region with its used Rest carried over (row:0 -> row:0)', () => {
		const state = at('Forest Region');
		const p = state.players.Red!;
		state.regionActionsVersion = 5;
		p.navigationDestination = 'Mountain Region';
		p.pendingDestination = 'Mountain Region' as never;
		p.previousDestination = 'Mountain Region';
		p.actionsUsedThisRound = ['row:0', 'combat'];
		state.locationOccupancy = { 'Mountain Region': ['Red'] } as never;

		ensureStateShape(state);
		expect(state.regionActionsVersion).toBe(REGION_ACTIONS_VERSION);
		expect(REGION_ACTIONS_VERSION).toBe(7);
		expect(p.navigationDestination).toBe('Forest Region');
		expect(p.pendingDestination).toBe('Forest Region');
		expect(p.previousDestination).toBe('Forest Region');
		expect(p.actionsUsedThisRound).toEqual(['row:0', 'combat']);
		expect(state.locationOccupancy).toEqual({ 'Forest Region': ['Red'] });
		// The Rest it already took at the Mountain counts as the Forest's Rest.
		expect(
			applyGameCommand(state, actor, { type: 'resolveLocationInteraction', rowIndex: 0 }, catalog).ok
		).toBe(false);
		// Migrates once.
		ensureStateShape(state);
		expect(p.actionsUsedThisRound).toEqual(['row:0', 'combat']);
	});

	test('an unused Mountain Rest becomes an unused Forest Rest, and older saves migrate too', () => {
		const state = at('Forest Region', { barrier: 2 });
		state.regionActionsVersion = 4; // Mountain row 1 was the replace trade, row 0 Rest
		state.players.Red!.navigationDestination = 'Mountain Region';
		state.players.Red!.actionsUsedThisRound = ['row:1'];
		ensureStateShape(state);
		expect(state.players.Red!.navigationDestination).toBe('Forest Region');
		expect(state.players.Red!.actionsUsedThisRound).toEqual([]);
		const next = run(state, { type: 'resolveLocationInteraction', rowIndex: 0 });
		expect(next.players.Red!.barrier).toBe(6);
	});

	test('a pending Mountain choice saved during Navigation reveals at the Forest', () => {
		const state = started();
		state.regionActionsVersion = 5;
		state.players.Red!.pendingDestination = 'Mountain Region' as never;
		state.navigation = { Red: { locked: true } };
		ensureStateShape(state);
		expect(state.players.Red!.pendingDestination).toBe('Forest Region');
		const next = run(state, { type: 'forceAdvancePhase' });
		expect(next.players.Red!.navigationDestination).toBe('Forest Region');
		expect(next.locationOccupancy['Forest Region']).toEqual(['Red']);
	});
});

describe('Star Traveler at the Great Plains (Michael, 2026-12-05: "star traveler cannot double actions in the arcane abyss btw")', () => {
	test('Rest twice in one visit with Star Traveler, never a third time; once without it', () => {
		const state = at('Forest Region', { barrier: 1, maxBarrier: 10 });
		state.players.Red!.extraActions = { [SPIRIT_WORLD_REPEAT]: 1 };
		let next = run(state, { type: 'resolveLocationInteraction', rowIndex: restRow() });
		next = run(next, { type: 'resolveLocationInteraction', rowIndex: restRow() });
		expect(next.players.Red!.barrier).toBe(9);
		expect(canApply(next, actor, { type: 'resolveLocationInteraction', rowIndex: restRow() }, catalog)).toBe(false);
		const plain = run(at('Forest Region', { barrier: 1 }), { type: 'resolveLocationInteraction', rowIndex: restRow() });
		expect(canApply(plain, actor, { type: 'resolveLocationInteraction', rowIndex: restRow() }, catalog)).toBe(false);
	});
});
