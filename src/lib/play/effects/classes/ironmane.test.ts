import { describe, it, expect } from 'vitest';
import { ability } from './ironmane';
import { fire, makePlayer } from './testHelpers';

/**
 * Monster Hunter (Hero Ironmane) — "While you have the fewest Victory Points, you have 1 extra
 * battle action each round." (Michael, 2026-11-28: "for hero ironmane, their ability only applies
 * if they have the least victory points".)
 *
 * An `onNavigate` handler: when no other player has fewer Victory Points, it grants
 * `extraAction combat +1`. The runtime reads `combatAllowance = 1 + extraActions.combat`, and
 * `phases.ts` clears `extraActions` each round and fires `onNavigate` again, so the condition is
 * checked once a round and the allowance never goes above +1.
 */
const other = (victoryPoints: number) => makePlayer({ playerColor: 'Blue', victoryPoints });

describe('Monster Hunter: 1 extra battle action only with the fewest Victory Points', () => {
	it('alone in the game: the extra battle action (nobody has fewer)', () => {
		const { player, log } = fire({ 'Monster Hunter': 1 }, 'onNavigate');
		expect(player.extraActions.combat).toBe(1);
		expect(log.some((l) => /extra combat action/i.test(l))).toBe(true);
	});

	it('fewest Victory Points: the extra battle action', () => {
		const { player } = fire({ 'Monster Hunter': 1 }, 'onNavigate', {
			player: { victoryPoints: 3 },
			extra: { Blue: other(4) }
		});
		expect(player.extraActions.combat).toBe(1);
	});

	it('a tie for the fewest counts', () => {
		const { player } = fire({ 'Monster Hunter': 1 }, 'onNavigate', {
			player: { victoryPoints: 3 },
			extra: { Blue: other(3), Green: makePlayer({ playerColor: 'Green', victoryPoints: 9 }) }
		});
		expect(player.extraActions.combat).toBe(1);
	});

	it('another player has fewer: no extra battle action, and the log says why', () => {
		const { player, log } = fire({ 'Monster Hunter': 1 }, 'onNavigate', {
			player: { victoryPoints: 3 },
			extra: { Blue: other(2) }
		});
		expect(player.extraActions.combat ?? 0).toBe(0);
		expect(log).toContain(
			'Monster Hunter: another player has fewer Victory Points — no extra battle action this round.'
		);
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
