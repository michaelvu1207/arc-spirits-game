/**
 * Old stored games. Navigation Powers were removed (28 December 2026); a stored state may still
 * carry their fields, a `gain-power` reward hex or a Power icon in a location row. It must load.
 */
import { describe, expect, it } from 'vitest';
import { loadFrozenCatalog } from './agents/catalog';
import { createAgentLobby } from './agents/setup';
import { buildLocationInteractions } from './locationInteractions';
import { buildMonsterRewards } from './monsterRewards';
import { applyDeadlineAdvance, applyGameCommand, buildSessionProjection, ensureStateShape } from './runtime';
import { botActorFor } from './server/botPolicy';
import { applySpiritWorldReward } from './spiritWorldRewards';
import type { GameCommand, PublicGameState } from './types';

const catalog = loadFrozenCatalog();
const FIELDS = /navigationPower|powerInventory|PowerDraft|PowerReplacement|NavigationTrade/i;

/** A running game as it was stored in the middle of a Power choice. */
function storedMidChoice(): PublicGameState {
	const guardians = catalog.guardians.slice(0, 2).map((g) => g.name);
	const state = createAgentLobby(catalog, 5, [
		{ seat: 'Red', guardian: guardians[0] },
		{ seat: 'Blue', guardian: guardians[1] }
	]);
	Object.assign(state.players.Red!, {
		powerInventory: ['thorn-ward'],
		pendingPowerDrafts: [['battle-fury', 'battle-guard', 'soul-ward']],
		pendingPowerReplacement: true,
		pendingNavigationPower: 'thorn-ward',
		navigationPower: 'battle-fury',
		navigationPowerCombatEnabled: true,
		navigationPowerOffers: [
			{ id: 'o', powerId: 'stone-shelter', kind: 'give-rune', prompt: '', mandatory: true, options: [{ id: '1', label: 'Give' }] }
		],
		pendingNavigationTrade: { id: 't', fromSeat: 'Blue', toSeat: 'Red' }
	});
	return JSON.parse(JSON.stringify(state));
}

describe('old stored games with Navigation Powers', () => {
	it('loading drops the Power fields, and no view shows them', () => {
		const state = ensureStateShape(storedMidChoice());
		expect(JSON.stringify(state)).not.toMatch(FIELDS);
		const watcher = buildSessionProjection(storedMidChoice(), { role: 'spectator', seatColor: null, displayName: null });
		expect(JSON.stringify(watcher)).not.toMatch(FIELDS);
	});

	it('a game stored in the middle of a Power choice goes on without it', () => {
		let state = storedMidChoice();
		for (const seat of ['Red', 'Blue'] as const) {
			for (const card of state.players[seat]!.pendingDecisions) {
				const answer: GameCommand = { type: 'resolveDecision', decisionId: card.id, optionId: card.options[0].id };
				const answered = applyGameCommand(state, botActorFor(state, seat), answer, catalog);
				if (!answered.ok) throw new Error(answered.error.message);
				state = answered.state;
			}
			const locked = applyGameCommand(state, botActorFor(state, seat), { type: 'lockNavigation', destination: 'Forest Region' }, catalog);
			if (!locked.ok) throw new Error(locked.error.message);
			state = locked.state;
		}
		applyDeadlineAdvance(state, catalog);
		expect(state.revealedDestinations).toBe(true);
	});

	it('a Power command of an old client is refused, not thrown', () => {
		const state = storedMidChoice();
		const old = { type: 'chooseNavigationPower', powerId: 'battle-fury' } as unknown as GameCommand;
		expect(applyGameCommand(state, botActorFor(state, 'Red'), old, catalog)).toMatchObject({ ok: false, error: { code: 'unsupported_command' } });
	});

	it('a Power icon in a location row or a reward track gives nothing', () => {
		const rows = [
			{ type: 'gain' as const, gain_icon_ids: ['navigation-power'] },
			{ type: 'gain' as const, gain_icon_ids: ['rest', 'replace-navigation-power'] }
		];
		expect(buildLocationInteractions(rows).map((i) => [i.rowIndex, i.gains])).toEqual([[1, [{ type: 'action', action: 'rest' }]]]);
		expect(buildMonsterRewards(['navigation-power'])).toEqual([]);
	});

	it('a gain-power reward hex does nothing', () => {
		const player = ensureStateShape(storedMidChoice()).players.Red!;
		const before = JSON.stringify(player);
		applySpiritWorldReward(player, 'gain-power');
		expect(JSON.stringify(player)).toBe(before);
	});
});
