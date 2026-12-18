/**
 * Fairy — bespoke `awakening` handler.
 *
 * DB-intended behavior (source of truth):
 *   - When Awakened, gain 1 Enchanted Attack die for every spirit matching this
 *     Fairy's origin (a spirit counts if any of its origins overlaps the Fairy's).
 *   - No initiative: initiative is the die, no class gives a number.
 *
 * Per-awakening + origin-aware: the grant only fires when the spirit that just
 * awakened (`ctx.command.slotIndex`) is itself a Fairy. Enchanted dice land in the
 * attack-dice pool (flat cap of 10).
 *
 * UX channel: a "Gained N enchanted attack dice." log line plus the attackDice pool.
 */

import { describe, it, expect } from 'vitest';
import { fire, makePlayer, spirit, ctxFor } from './testHelpers';
import { fairyModule, decisions, FAIRY_AWAKEN_KIND } from './fairy';
// The old tests run at Max Barrier 10, where the Fairy has no choice and the dice come at once.

const ability = fairyModule('Forest Fairy').ability;

describe('Fairy', () => {
	it('hangs a single awakening handler', () => {
		expect(ability).toHaveLength(1);
		expect(ability[0].on).toBe('awakening');
		expect(typeof ability[0].run).toBe('function');
	});

	it('gains 1 enchanted die per origin-matching spirit on awakening, and no initiative', () => {
		// Fairy in slot 1 (origin Floral). Two other spirits share the Floral origin,
		// one does not. Matching count includes the Fairy itself = 3.
		const fairy = spirit(1, { 'Forest Fairy': 1 }, { origins: { Floral: 1 } });
		const ally1 = spirit(2, { Fighter: 1 }, { origins: { Floral: 1 } });
		const ally2 = spirit(3, { 'Hero Mintyheart': 1 }, { origins: { Floral: 1 } });
		const other = spirit(4, { Fighter: 1 }, { origins: { Tidal: 1 } });
		const { player } = fire({ 'Forest Fairy': 1 }, 'awakening', {
			player: { maxBarrier: 10, barrier: 10, spirits: [fairy, ally1, ally2, other] },
			command: { slotIndex: 1 }
		});
		expect(player.attackDice).toHaveLength(3);
		expect(player.attackDice.every((d) => d.tier === 'enchanted')).toBe(true);
		expect(player.initiative).toBe(0);
	});

	it('surfaces the dice as a log line (no silent no-op)', () => {
		const fairy = spirit(1, { 'Forest Fairy': 1 }, { origins: { Floral: 1 } });
		const ally = spirit(2, { Fighter: 1 }, { origins: { Floral: 1 } });
		const { log } = fire({ 'Forest Fairy': 1 }, 'awakening', {
			player: { maxBarrier: 10, barrier: 10, spirits: [fairy, ally] },
			command: { slotIndex: 1 }
		});
		expect(log.some((l) => l.includes('Gained 2 enchanted attack dice.'))).toBe(true);
		expect(log.some((l) => l.includes('initiative'))).toBe(false);
	});

	it('counts only spirits whose origin overlaps the Fairy', () => {
		// Fairy is Floral; only itself matches (the other two are Tidal/Lantern).
		const fairy = spirit(1, { 'Forest Fairy': 1 }, { origins: { Floral: 1 } });
		const t = spirit(2, { Fighter: 1 }, { origins: { Tidal: 1 } });
		const l = spirit(3, { 'Hero Mintyheart': 1 }, { origins: { Lantern: 1 } });
		const { player } = fire({ 'Forest Fairy': 1 }, 'awakening', {
			player: { maxBarrier: 10, barrier: 10, spirits: [fairy, t, l] },
			command: { slotIndex: 1 }
		});
		expect(player.attackDice).toHaveLength(1);
	});

	it('matches a multi-origin spirit if ANY of its origins overlap', () => {
		const fairy = spirit(1, { 'Forest Fairy': 1 }, { origins: { Floral: 1 } });
		const multi = spirit(2, { Fighter: 1 }, { origins: { Tidal: 1, Floral: 1 } });
		const { player } = fire({ 'Forest Fairy': 1 }, 'awakening', {
			player: { maxBarrier: 10, barrier: 10, spirits: [fairy, multi] },
			command: { slotIndex: 1 }
		});
		expect(player.attackDice).toHaveLength(2); // fairy + multi
	});

	it('a Fairy with no origin gives nothing (no dice, no initiative)', () => {
		const fairy = spirit(1, { 'Forest Fairy': 1 }, { origins: {} });
		const { player } = fire({ 'Forest Fairy': 1 }, 'awakening', {
			player: { maxBarrier: 10, barrier: 10, spirits: [fairy] },
			command: { slotIndex: 1 }
		});
		expect(player.attackDice).toHaveLength(0);
		expect(player.initiative).toBe(0);
	});

	it('does nothing when the awakened spirit (slotIndex) is not a Fairy', () => {
		const notFairy = spirit(1, { Fighter: 1 }, { origins: { Floral: 1 } });
		const fairyElsewhere = spirit(2, { 'Forest Fairy': 1 }, { origins: { Floral: 1 } });
		const { player, log } = fire({ 'Forest Fairy': 1 }, 'awakening', {
			player: { maxBarrier: 10, barrier: 10, spirits: [notFairy, fairyElsewhere] },
			command: { slotIndex: 1 }
		});
		expect(player.attackDice).toHaveLength(0);
		expect(player.initiative).toBe(0);
		expect(log.some((l) => l.includes('attack dice') || l.includes('initiative'))).toBe(false);
	});

	it('does nothing when no command.slotIndex is threaded', () => {
		const fairy = spirit(1, { 'Forest Fairy': 1 }, { origins: { Floral: 1 } });
		const { player } = fire({ 'Forest Fairy': 1 }, 'awakening', {
			player: { maxBarrier: 10, barrier: 10, spirits: [fairy] }
		});
		expect(player.attackDice).toHaveLength(0);
		expect(player.initiative).toBe(0);
	});

	it('caps the enchanted dice grant at the flat attack-dice cap of 10', () => {
		// 12 Floral spirits (Fairy + 11) would request 12 dice; the pool caps at 10.
		const spirits = [spirit(1, { 'Forest Fairy': 1 }, { origins: { Floral: 1 } })];
		for (let i = 2; i <= 12; i += 1) {
			spirits.push(spirit(i, { Fighter: 1 }, { origins: { Floral: 1 } }));
		}
		const { player } = fire({ 'Forest Fairy': 1 }, 'awakening', {
			player: { maxBarrier: 10, barrier: 10, spirits },
			command: { slotIndex: 1 }
		});
		expect(player.attackDice).toHaveLength(10);
	});

	it('handler unit test: mutates ctx.player directly via ctxFor', () => {
		const fairy = spirit(1, { 'Forest Fairy': 1 }, { origins: { Floral: 1 } });
		const ally = spirit(2, { Fighter: 1 }, { origins: { Floral: 1 } });
		const player = makePlayer({ maxBarrier: 10, barrier: 10, spirits: [fairy, ally] });
		const ctx = ctxFor(player, { trigger: 'awakening', command: { slotIndex: 1 } });
		ability[0].run!(ctx);
		expect(player.attackDice).toHaveLength(2);
		expect(player.attackDice.every((d) => d.tier === 'enchanted')).toBe(true);
		expect(player.initiative).toBe(0);
	});

	it('two fairies of different classes: awakening one gives its dice once', () => {
		// Fire Fairy, Forest Fairy and Water Fairy are three class names with the same rule
		// (1 December 2026). Each name has its own handler, and only the handler of the
		// awakened fairy's class answers.
		const forest = spirit(1, { 'Forest Fairy': 1 }, { origins: { Floral: 1 } });
		const water = spirit(2, { 'Water Fairy': 1 }, { origins: { Tidal: 1 } });
		const { player } = fire({ 'Forest Fairy': 1, 'Water Fairy': 1 }, 'awakening', {
			player: makePlayer({ maxBarrier: 10, barrier: 10, spirits: [forest, water], attackDice: [] }),
			command: { slotIndex: 1 }
		});
		expect(player.attackDice).toHaveLength(1);
	});

	it('below Max Barrier 10: a card offers every split of dice and Max Barrier (Michael, 2026-12-18)', () => {
		const fairy = spirit(1, { 'Forest Fairy': 1 }, { origins: { Floral: 1 } });
		const ally1 = spirit(2, { Fighter: 1 }, { origins: { Floral: 1 } });
		const ally2 = spirit(3, { Fighter: 1 }, { origins: { Floral: 1 } });
		const { player } = fire({ 'Forest Fairy': 1 }, 'awakening', {
			player: { maxBarrier: 4, barrier: 4, spirits: [fairy, ally1, ally2] },
			command: { slotIndex: 1 }
		});
		expect(player.attackDice).toHaveLength(0);
		const card = player.pendingDecisions.find((d) => d.kind === FAIRY_AWAKEN_KIND)!;
		expect(card.options.map((o) => o.id)).toEqual(['split:3:0', 'split:3:1', 'split:3:2', 'split:3:3']);
		expect(card.options[1].label).toBe('Gain 2 Enchanted Attack Dice and 1 Max Barrier');
		expect(card.expiryOptionId).toBe('split:3:0');
		const ctx = ctxFor(player);
		decisions[FAIRY_AWAKEN_KIND](ctx, 'split:3:2');
		expect(player.maxBarrier).toBe(6);
		expect(player.attackDice.map((d) => d.tier)).toEqual(['enchanted']);
	});

	it('the Max Barrier part never passes 10', () => {
		const fairy = spirit(1, { 'Forest Fairy': 1 }, { origins: { Floral: 1 } });
		const ally = spirit(2, { Fighter: 1 }, { origins: { Floral: 1 } });
		const ally2 = spirit(3, { Fighter: 1 }, { origins: { Floral: 1 } });
		const { player } = fire({ 'Forest Fairy': 1 }, 'awakening', {
			player: { maxBarrier: 9, barrier: 9, spirits: [fairy, ally, ally2] },
			command: { slotIndex: 1 }
		});
		const card = player.pendingDecisions.find((d) => d.kind === FAIRY_AWAKEN_KIND)!;
		expect(card.options.map((o) => o.id)).toEqual(['split:3:0', 'split:3:1']);
	});
});
