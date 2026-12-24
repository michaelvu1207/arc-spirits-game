import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { applyGameCommand, buildSessionProjection, createLobbyState } from './runtime';
import { buildLocationInteractions } from './locationInteractions';
import { getPowerAutoCommand } from './navigationPowerProgress';
import { regionCatalog, upgradeRegionActionUses } from './regionRules';
import { normalizeRegionContent } from './regions';
import { computeLegalCommandTypes, computeLocationInteractions } from './viewV2';
import { canApply } from './legality';
import type { GameCommand, GameActor, PlayCatalog, PublicGameState } from './types';

const catalog = regionCatalog(
	JSON.parse(
		readFileSync(new URL('../../../ml/catalog.json', import.meta.url), 'utf8')
	) as PlayCatalog
);
const actor: GameActor = { memberId: 'host', role: 'host', displayName: 'Host', seatColor: 'Red' };
function run(state: PublicGameState, command: GameCommand) {
	const result = applyGameCommand(state, actor, command, catalog);
	if (!result.ok) throw new Error(`${command.type}: ${result.error.message}`);
	return result.state;
}
function setup(destination: string) {
	let state = createLobbyState({
		roomCode: 'REGION',
		guardianNames: catalog.guardians.map((g) => g.name)
	});
	state = run(state, { type: 'claimSeat', seatColor: 'Red' });
	state = run(state, { type: 'selectGuardian', guardianName: catalog.guardians[0].name });
	state = run(state, { type: 'startGame', seed: 21 });
	state.phase = 'location';
	const p = state.players.Red!;
	p.navigationDestination = destination;
	p.pendingPowerDrafts = [];
	p.powerInventory = ['thorn-ward'];
	p.actionsUsedThisRound = [];
	p.phaseReady = false;
	const rune = catalog.mats.find((m) => m.id === '356f3ad2-4cac-4b69-a3cc-7559f8891d8e')!;
	p.mats.push({
		slotIndex: 9,
		hasRune: true,
		type: 'rune',
		id: rune.id,
		originId: rune.originId!,
		name: rune.name
	});
	return state;
}
/** An older saved game in the middle of a Mountain "replace a Power" draft (the trade is gone since
 *  2026-12-05, but such a save must still finish). The save loads at the Forest Region, where the
 *  Mountain Region's players stand since it left the map (2026-12-05). */
function savedReplaceDraft() {
	const state = setup('Forest Region');
	const p = state.players.Red!;
	p.pendingPowerDrafts = [['battle-fury', 'ember-charge', 'tidal-tempo']];
	p.pendingPowerReplacement = true;
	p.actionsUsedThisRound = ['gain-power'];
	return state;
}

describe('region rules', () => {
	test('every region exposes the current action set', () => {
		// Since 2026-12-05 no action gives or replaces a Power, and the Mountain Region is off the
		// map: the Forest had one action (Rest); the same day it got the Monster Fight trade.
		const counts: Record<string, number> = {
			'Forest Region': 2,
			'Water Region': 2,
			'Fire Region': 2
		};
		expect(catalog.locations!.map((l) => l.name)).not.toContain('Mountain Region');
		for (const [name, count] of Object.entries(counts)) {
			const loc = catalog.locations!.find((l) => l.name === name)!;
			const rows = buildLocationInteractions(loc.rewardRows, name);
			expect(rows).toHaveLength(count);
			expect(rows.map((r) => r.rowIndex)).toEqual([0, 1].slice(0, count));
			expect(rows.some((r) => r.gains.some((g) => g.type === 'navigationPower'))).toBe(false);
		}
		const rows = (name: string) =>
			buildLocationInteractions(catalog.locations!.find((l) => l.name === name)!.rewardRows, name);
		expect(rows('Forest Region').map((r) => r.gains)).toEqual([[{ type: 'action', action: 'rest' }], [{ type: 'action', action: 'monsterFight' }]]);
		expect(rows('Forest Region')[1].cost.map((c) => c.match)).toEqual(['anyBasic', 'anyBasic']);
		expect(rows('Water Region')[0].gains).toMatchObject([
			{ type: 'action', action: 'spiritWorldSummon' }
		]);
		expect(rows('Water Region')[1].gains).toMatchObject([
			{
				type: 'chooseRune',
				options: [{ name: 'Fighter' }, { name: 'Cultivator' }, { name: 'Beast' }]
			}
		]);
		expect(rows('Fire Region').map((r) => r.gains)).toMatchObject([
			[{ type: 'action', action: 'cultivate' }],
			[{ type: 'chooseRune', options: [{ name: 'Cursed Spirit' }, { name: 'Elementalist' }, { name: 'Mystic' }] }]
		]);
	});
	test.each(['Forest Region'])(
		'%s rejects generic resolution of the monster trade without spending the Rune',
		(name) => {
			const state = setup(name);
			const command: GameCommand = {
				type: 'resolveLocationInteraction',
				rowIndex: 1,
				costChoices: [state.players.Red!.mats.length - 1]
			};
			expect(applyGameCommand(state, actor, command, catalog).ok).toBe(false);
			expect(state.players.Red!.mats.at(-1)!.hasRune).toBe(true);
			expect(state.players.Red!.powerInventory).toEqual(['thorn-ward']);
			const rows = computeLocationInteractions(state, state.players.Red!, catalog);
			expect(rows.map((i) => i.rowIndex)).toEqual([0, 1]);
			// Empty hand: the shared 2-rune payment can start a draw, not a fight.
			expect(rows[1]).toMatchObject({ affordable: true, plains: { draw: true, fight: false } });
		}
	);
	test.each(['Forest Region', 'Water Region', 'Fire Region'])(
		'%s cannot buy or replace Powers through the shortcut',
		(name) => {
			const state = setup(name);
			const command = { type: 'acquireNavigationPower', runeSlot: 9 } as const;
			expect(computeLegalCommandTypes(state, 'Red', catalog)).not.toContain(command.type);
			expect(canApply(state, actor, command, catalog)).toBe(false);
			expect(applyGameCommand(state, actor, command, catalog)).toMatchObject({
				ok: false,
				error: { code: 'no_interaction' }
			});
			expect(state.players.Red!.mats.at(-1)!.hasRune).toBe(true);
		}
	);
	test.each(['Forest Region', 'Water Region', 'Fire Region'])(
		'%s rejects removed row 2 without spending currency',
		(name) => {
			const state = setup(name);
			expect(
				applyGameCommand(state, actor, { type: 'resolveLocationInteraction', rowIndex: 2 }, catalog)
					.ok
			).toBe(false);
			expect(state.players.Red!.mats.at(-1)!.hasRune).toBe(true);
		}
	);
	test('a saved replace-a-Power draft still needs a held Power and replaces it atomically', () => {
		let state = savedReplaceDraft();
		const p = state.players.Red!;
		const powerId = p.pendingPowerDrafts![0][0];
		expect(canApply(state, actor, { type: 'chooseNavigationPower', powerId }, catalog)).toBe(false);
		expect(
			buildSessionProjection(state, { role: 'host', seatColor: 'Red', displayName: 'Host' }).players
				.Red!.pendingPowerReplacement
		).toBe(true);
		state = run(state, { type: 'chooseNavigationPower', powerId, replacePowerId: 'thorn-ward' });
		expect(state.players.Red!.powerInventory).toEqual([powerId]);
		expect(state.players.Red!.pendingPowerReplacement).toBe(false);
	});
	test('a saved replace-a-Power draft resolves at the deadline and preserves the hand size', () => {
		let state = savedReplaceDraft();
		expect(getPowerAutoCommand(state, 'Red')).toMatchObject({
			type: 'chooseNavigationPower',
			replacePowerId: 'thorn-ward'
		});
		state = run(state, { type: 'forceAdvancePhase' });
		expect(state.players.Red!.powerInventory).toHaveLength(1);
		expect(state.players.Red!.powerInventory).not.toContain('thorn-ward');
	});
	test('Forest cannot gain a Power without paying', () => {
		const state = setup('Forest Region');
		state.players.Red!.mats = [];
		expect(
			applyGameCommand(state, actor, { type: 'resolveLocationInteraction', rowIndex: 1 }, catalog)
				.ok
		).toBe(false);
		expect(state.players.Red!.powerInventory).toEqual(['thorn-ward']);
	});
	test('saved action use follows the surviving action and migrates only once', () => {
		const cases: [string, string[], string[]][] = [
			// From the oldest saves: the Forest Rest (Train from 2026-12-01, Rest again since 2026-12-05)
			// survives, the Power trades are dropped; a player at the Mountain moves to the Forest.
			['Forest Region', ['row:0', 'row:1', 'row:2'], ['row:0']],
			['Water Region', ['row:0', 'row:1', 'row:2'], ['row:0', 'row:1']],
			['Mountain Region', ['row:0', 'row:1', 'row:2'], []],
			['Fire Region', ['row:0', 'row:1', 'row:2'], ['row:1', 'row:0']]
		];
		const after = (region: string) => (region === 'Mountain Region' ? 'Forest Region' : region);
		for (const [region, old, expected] of cases) {
			const state = setup(region);
			delete state.regionActionsVersion;
			state.players.Red!.actionsUsedThisRound = old;
			upgradeRegionActionUses(state);
			expect(state.players.Red!.actionsUsedThisRound).toEqual(expected);
			expect(state.players.Red!.navigationDestination).toBe(after(region));
			upgradeRegionActionUses(state);
			expect(state.players.Red!.actionsUsedThisRound).toEqual(expected);
		}
		// Version 4 -> 6: Train and Rest keep row 0, the used Power trade (row 1) is dropped; then
		// the Mountain's Rest (row 0) becomes the Forest's Rest (row 0).
		const v4: [string, string[], string[]][] = [
			['Forest Region', ['row:0', 'row:1'], ['row:0']],
			['Water Region', ['row:0', 'row:1'], ['row:0', 'row:1']],
			['Mountain Region', ['row:1', 'row:0'], ['row:0']],
			['Fire Region', ['row:1', 'row:0'], ['row:1', 'row:0']]
		];
		for (const [region, old, expected] of v4) {
			const state = setup(region);
			state.regionActionsVersion = 4;
			state.players.Red!.actionsUsedThisRound = old;
			upgradeRegionActionUses(state);
			expect(state.players.Red!.actionsUsedThisRound).toEqual(expected);
			expect(state.players.Red!.navigationDestination).toBe(after(region));
			expect(state.regionActionsVersion).toBe(7);
		}
		// Version 5 -> 6: rows stay; only the Mountain's players move to the Forest.
		for (const [region, used] of [['Mountain Region', ['row:0']], ['Water Region', ['row:0', 'row:1']], ['Forest Region', []]] as const) {
			const state = setup(region);
			state.regionActionsVersion = 5;
			state.players.Red!.actionsUsedThisRound = [...used];
			upgradeRegionActionUses(state);
			expect(state.players.Red!.actionsUsedThisRound).toEqual(used);
			expect(state.players.Red!.navigationDestination).toBe(after(region));
		}
	});
	test('existing state and content convert names while preserving region occupancy', () => {
		const legacy = {
			locationOccupancy: { 'Cyber City': ['Red'] },
			players: {
				Red: {
					navigationDestination: 'Lantern Canyon',
					spirits: [{ origins: { 'Floral Patch': 1 } }]
				}
			}
		};
		expect(normalizeRegionContent(legacy)).toEqual({
			locationOccupancy: { 'Mountain Region': ['Red'] },
			players: {
				Red: {
					navigationDestination: 'Fire Region',
					spirits: [{ origins: { 'Forest Region': 1 } }]
				}
			}
		});
	});
});
