/**
 * Captain — "If you are Good, when you defeat a Difficulty 1 or higher monster, you may gain 1
 * Spirit Augment or 1 rune of your choice." (Michael, 2026-12-15.) The permanent monster does not
 * count. Until that day: 1 more damage in combat for every other awake Hero.
 */

import { describe, it, expect } from 'vitest';
import { applyTrigger } from '../apply';
import { RUNE_CHOICES } from '../runeChoice';
import { ability, decisions, CAPTAIN_KILL_KIND } from './captain';
import { ctxFor, makePlayer, makeState, spirit } from './testHelpers';
import type { EffectCombatInfo } from '../context';

function kill(
	over: Partial<EffectCombatInfo> = {},
	playerOver: Parameters<typeof makePlayer>[0] = {},
	captains = 1
) {
	const spirits = Array.from({ length: captains }, (_, i) => spirit(i + 1, { 'Hero Captain': 1 }));
	const player = makePlayer({ spirits, ...playerOver });
	const state = makeState(player);
	const log: string[] = [];
	applyTrigger(state, 'Red', 'onMonsterKill', log, {
		combat: { dealt: 5, overkill: 0, killed: true, monsterDifficulty: 1, monsterPermanent: false, ...over }
	});
	const cards = (player.pendingDecisions ?? []).filter((d) => d.kind === CAPTAIN_KILL_KIND);
	return { player, state, log, cards };
}

describe('Hero Captain (a Spirit Augment or a rune after defeating a Difficulty 1+ monster)', () => {
	it('only fires on a defeated monster', () => {
		expect(ability.map((x) => x.on)).toEqual(['onMonsterKill']);
	});

	it.each([1, 2, 3] as const)('a defeated Difficulty %i card gives one card', (difficulty) => {
		const { cards, log } = kill({ monsterDifficulty: difficulty });
		expect(cards).toHaveLength(1);
		expect(cards[0].options.map((o) => o.id)).toEqual(['augment', ...RUNE_CHOICES.map(([id]) => id), 'none']);
		expect(cards[0].expiryOptionId).toBe('augment');
		expect(log.some((l) => l.includes('Hero Captain'))).toBe(true);
	});

	it('nothing for a fight the monster survives, or for the permanent monster', () => {
		expect(kill({ killed: false }).cards).toHaveLength(0);
		expect(kill({ monsterPermanent: true }).cards).toHaveLength(0);
	});

	it('nothing for a Corrupt or Fallen player', () => {
		expect(kill({}, { statusLevel: 1 }).cards).toHaveLength(1);
		expect(kill({}, { statusLevel: 2 }).cards).toHaveLength(0);
		expect(kill({}, { statusLevel: 3 }).cards).toHaveLength(0);
	});

	it('two awake Captains give two cards; a face-down Captain gives none', () => {
		expect(kill({}, {}, 2).cards).toHaveLength(2);
		const faceDown = kill({}, { spirits: [spirit(1, { 'Hero Captain': 1 }, { faceDown: true })] });
		expect(faceDown.cards).toHaveLength(0);
	});

	it('the Spirit Augment option puts one augment in the to-place pouch', () => {
		const { player } = kill();
		decisions[CAPTAIN_KILL_KIND](ctxFor(player), 'augment');
		expect(player.unplacedAugments ?? []).toHaveLength(1);
		expect(player.mats.filter((m) => m.hasRune)).toHaveLength(0);
	});

	it('a rune option puts that rune on the board', () => {
		const { player } = kill();
		const [runeId, runeName] = RUNE_CHOICES[2];
		const log: string[] = [];
		decisions[CAPTAIN_KILL_KIND]({ ...ctxFor(player), log }, runeId);
		expect(player.mats.filter((m) => m.hasRune).map((m) => m.name)).toEqual([runeName]);
		expect(player.unplacedAugments ?? []).toHaveLength(0);
		expect(log).toContain(`Hero Captain: gained ${runeName}.`);
	});

	it('"Nothing" gives nothing', () => {
		const { player } = kill();
		decisions[CAPTAIN_KILL_KIND](ctxFor(player), 'none');
		expect(player.unplacedAugments ?? []).toHaveLength(0);
		expect(player.mats.filter((m) => m.hasRune)).toHaveLength(0);
	});

	it('gives no damage in combat any more', () => {
		const spirits = [spirit(1, { 'Hero Captain': 1 }), spirit(2, { 'Hero Ivern': 1 }), spirit(3, { 'Hero Nyra': 1 })];
		const player = makePlayer({ spirits });
		const log: string[] = [];
		applyTrigger(makeState(player), 'Red', 'inCombat', log, {});
		expect(log.some((l) => l.includes('Hero Captain'))).toBe(false);
	});
});
