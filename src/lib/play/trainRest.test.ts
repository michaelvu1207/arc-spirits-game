/**
 * Train and Rest (owner rule, 2026-12-01): "train does class benefits, rest just gives barrier from
 * player status". Train is a Forest Region action and fires Fighter's benefit (Basic Attack Dice by
 * Fighter count, the Spirit Augment at 5); Rest is a Mountain Region action and only restores
 * Barrier by status (Pure 4, Tainted 4, Corrupt 3, Fallen 2), never above Max Barrier.
 * Played through live game commands on the frozen catalog.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { applyGameCommand, createLobbyState } from './runtime';
import { buildLocationInteractions, meaningFor } from './locationInteractions';
import { powerIconUrl, regionCatalog, TRAIN_ICON } from './regionRules';
import { spirit } from './effects/classes/testHelpers';
import { interactionsAt } from './agents/labels';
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
/** A one-player game in the Location phase at `destination`, with `fighters` Fighter traits. */
function at(
	destination: string,
	opts: { fighters?: number; barrier?: number; maxBarrier?: number; statusLevel?: number } = {}
) {
	let state = createLobbyState({ roomCode: 'TRAIN', guardianNames: catalog.guardians.map((g) => g.name) });
	state = run(state, { type: 'claimSeat', seatColor: 'Red' });
	state = run(state, { type: 'selectGuardian', guardianName: catalog.guardians[0].name });
	state = run(state, { type: 'startGame', seed: 7 });
	state.phase = 'location';
	const p = state.players.Red!;
	p.navigationDestination = destination;
	p.pendingPowerDrafts = [];
	p.actionsUsedThisRound = [];
	p.phaseReady = false;
	p.spirits = opts.fighters ? [spirit(1, { Fighter: opts.fighters })] : [];
	p.spiritAugmentAttachments = [];
	p.attackDice = [];
	p.maxBarrier = opts.maxBarrier ?? 10;
	p.barrier = opts.barrier ?? 2;
	p.brokenBarrier = p.maxBarrier - p.barrier;
	p.statusLevel = opts.statusLevel ?? 0;
	return state;
}
const actionRow = (destination: string, action: string) =>
	buildLocationInteractions(catalog.locations!.find((l) => l.name === destination)!.rewardRows, destination).find(
		(i) => i.gains.some((g) => g.type === 'action' && g.action === action)
	);

describe('Train and Rest are separate actions', () => {
	test('the Forest Region offers Train and its Power trade, no Rest', () => {
		const rows = interactionsAt(catalog, 'Forest Region');
		expect(rows.map((r) => r.gains)).toMatchObject([
			[{ type: 'action', action: 'train' }],
			[{ type: 'navigationPower', replace: false }]
		]);
		expect(actionRow('Forest Region', 'rest')).toBeUndefined();
	});

	test('the Mountain Region offers Rest and its replace-a-Power trade, no Train', () => {
		const rows = interactionsAt(catalog, 'Mountain Region');
		expect(rows.map((r) => r.gains)).toMatchObject([
			[{ type: 'action', action: 'rest' }],
			[{ type: 'navigationPower', replace: true }]
		]);
		expect(actionRow('Mountain Region', 'train')).toBeUndefined();
		for (const region of ['Water Region', 'Fire Region', 'Arcane Abyss']) {
			expect(actionRow(region, 'rest')).toBeUndefined();
			expect(actionRow(region, 'train')).toBeUndefined();
		}
	});

	test('Train is a local icon with a bundled glyph', () => {
		expect(meaningFor(TRAIN_ICON)).toMatchObject({ kind: 'action', action: 'train', label: 'Train' });
		expect(powerIconUrl(TRAIN_ICON)).toBe('/icons/train.svg');
	});

	test('Rest at the Mountain restores Barrier by status and gives a Fighter no dice', () => {
		for (const [status, restored] of [[0, 4], [1, 4], [2, 3], [3, 2]] as const) {
			let state = at('Mountain Region', { fighters: 5, barrier: 2, statusLevel: status });
			state = run(state, { type: 'resolveLocationInteraction', rowIndex: actionRow('Mountain Region', 'rest')!.rowIndex });
			const p = state.players.Red!;
			expect(p.barrier).toBe(2 + restored);
			expect(p.attackDice).toHaveLength(0);
		}
		// Never above Max Barrier.
		let state = at('Mountain Region', { barrier: 5, maxBarrier: 6 });
		state = run(state, { type: 'resolveLocationInteraction', rowIndex: actionRow('Mountain Region', 'rest')!.rowIndex });
		expect(state.players.Red!.barrier).toBe(6);
	});

	test('Train at the Forest gives Fighter dice by count and restores no Barrier', () => {
		for (const [fighters, dice] of [[1, 0], [2, 1], [3, 2], [4, 3], [5, 5]] as const) {
			let state = at('Forest Region', { fighters, barrier: 2 });
			state = run(state, { type: 'resolveLocationInteraction', rowIndex: actionRow('Forest Region', 'train')!.rowIndex });
			const p = state.players.Red!;
			expect(p.attackDice).toHaveLength(dice);
			expect(p.attackDice.every((d) => d.tier === 'basic')).toBe(true);
			expect(p.barrier).toBe(2);
		}
	});
});
