import { describe, it, expect } from 'vitest';
import { ability } from './ironmane';
import { fire, makePlayer } from './testHelpers';

/**
 * Monster Hunter (Hero Ironmane) — "When you use a Power, you have 1 extra battle action this
 * round." (Michael, 2026-11-29: "rework monster hunter such that if you use a power this turn, then
 * you can attack again".)
 *
 * An `onNavigate` handler: when the owner's Power of the round is in `navigationPower`, it grants
 * `extraAction combat +1`. The runtime reads `combatAllowance = 1 + extraActions.combat`, and
 * `phases.ts` clears `extraActions` each round and fires `onNavigate` again, so the condition is
 * checked once a round and the allowance never goes above +1.
 */
const other = (victoryPoints: number) => makePlayer({ playerColor: 'Blue', victoryPoints });

describe('Monster Hunter: 1 extra battle action in a round when its owner uses a Power', () => {
	it('a Power used this round: the extra battle action', () => {
		const { player, log } = fire({ 'Monster Hunter': 1 }, 'onNavigate', {
			player: { navigationPower: 'ember-charge-2' } as never
		});
		expect(player.extraActions.combat).toBe(1);
		expect(log.some((l) => /extra combat action/i.test(l))).toBe(true);
	});

	it('no Power this round: no extra battle action, and the log says why', () => {
		const { player, log } = fire({ 'Monster Hunter': 1 }, 'onNavigate');
		expect(player.extraActions.combat ?? 0).toBe(0);
		expect(log).toContain('Monster Hunter: no Power used this round — no extra battle action.');
	});

	it('Victory Points no longer matter', () => {
		const most = fire({ 'Monster Hunter': 1 }, 'onNavigate', {
			player: { victoryPoints: 9, navigationPower: 'ember-charge-2' } as never,
			extra: { Blue: other(2) }
		});
		expect(most.player.extraActions.combat).toBe(1);
		const fewest = fire({ 'Monster Hunter': 1 }, 'onNavigate', {
			player: { victoryPoints: 1 },
			extra: { Blue: other(8) }
		});
		expect(fewest.player.extraActions.combat ?? 0).toBe(0);
	});

	it('does not grant the allowance on an unrelated trigger', () => {
		const { player } = fire({ 'Monster Hunter': 1 }, 'onTakeDamage');
		expect(player.extraActions.combat ?? 0).toBe(0);
	});

	it('is one onNavigate handler', () => {
		expect(ability).toHaveLength(1);
		expect(ability[0].on).toBe('onNavigate');
		expect(ability[0].run).toBeDefined();
	});
});
