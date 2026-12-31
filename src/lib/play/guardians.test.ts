import { describe, expect, test } from 'vitest';
import { BASE_RUNES } from './baseRunes';
import { gainBaseRune } from './effects/runeChoice';
import { EMBERS_KIND, PETRA_KIND, PIXIA_GAIN_KIND, PIXIA_NAVIGATE_KIND, embersCard, guardianAbilityText, guardianStart, offerPetraTake, playableGuardians, startsWithRune } from './guardians';
import { pickGuardians } from './agents/setup';
import { pixiaBotCommand } from './server/botPolicy';
import { applyCultivate, awakenedClassCounts } from './effects/apply';
import { makePlayer, makeState, spirit as unitSpirit } from './effects/classes/testHelpers';
import { attackAverage, takeDamage } from './combat';
import { applyGameCommand, createLobbyState } from './runtime';
import { computeEncounter } from './viewV2';
import type { AttackDie, GameActor, GameCommand, PlayCatalog, PublicGameState } from './types';

// Guardian abilities (Michael, 7 December 2026): every player starts with 1 Basic attack die;
// Embers discards runes at the reveal for damage; Myrtle starts with 8 Barrier; Petra keeps a reserve of
// Spirit Augments; Nox starts Corrupt and gains 4 VP for each player corrupted, nothing else for an attack.
const HOST: GameActor = { memberId: 'm-host', displayName: 'Host', role: 'host', seatColor: null };
const G2: GameActor = { memberId: 'm-g2', displayName: 'G2', role: 'player', seatColor: null };
const G3: GameActor = { memberId: 'm-g3', displayName: 'G3', role: 'player', seatColor: null };
const RED: GameActor = { ...HOST, seatColor: 'Red' };
const BLUE: GameActor = { ...G2, seatColor: 'Blue' };
const ORANGE: GameActor = { ...G3, seatColor: 'Orange' };
const NAMES = ['Embers', 'Myrtle', 'Petra', 'Nox', 'Taron', 'Illumina', 'Pip', 'Pixia', 'Eclipse'];

const CATALOG: PlayCatalog = {
	guardians: NAMES.map((name, i) => ({ id: `g-${i}`, name, originId: null })),
	mats: [],
	classes: [],
	dice: [{ id: 'basic_attack', name: 'Basic Attack', diceType: 'attack' }],
	spirits: Array.from({ length: 6 }, (_, i) => ({ id: `s-${i}`, name: `Spirit ${i}`, cost: 2, classes: {}, origins: {} }))
};
const FIRE = Object.entries(BASE_RUNES).find(([, r]) => r.name === 'Fire Rune')![0];
const WATER = Object.entries(BASE_RUNES).find(([, r]) => r.name === 'Water Rune')![0];

function apply(state: PublicGameState, actor: GameActor, command: GameCommand): PublicGameState {
	const result = applyGameCommand(state, actor, command, CATALOG);
	if (!result.ok) throw new Error(`${command.type}: ${result.error.message}`);
	return result.state;
}
function started(red: string, blue: string, orange: string): PublicGameState {
	let state = createLobbyState({ roomCode: 'GRD1', guardianNames: NAMES });
	state = apply(state, HOST, { type: 'claimSeat', seatColor: 'Red' });
	state = apply(state, G2, { type: 'claimSeat', seatColor: 'Blue' });
	state = apply(state, G3, { type: 'claimSeat', seatColor: 'Orange' });
	state = apply(state, RED, { type: 'selectGuardian', guardianName: red });
	state = apply(state, BLUE, { type: 'selectGuardian', guardianName: blue });
	state = apply(state, ORANGE, { type: 'selectGuardian', guardianName: orange });
	return apply(state, RED, { type: 'startGame', seed: 7 });
}
const exalted = (n: number): AttackDie[] =>
	Array.from({ length: n }, (_, i) => ({ instanceId: `x${i}`, tier: 'exalted' as const }));

/** Everyone to the Fire Region; bare boards (no spirits, no cards, no runes); then the reveal. */
function reveal(state: PublicGameState, setup: (s: PublicGameState) => void, dest: Record<string, string> = {}): PublicGameState {
	for (const [actor, seat] of [[RED, 'Red'], [BLUE, 'Blue'], [ORANGE, 'Orange']] as const)
		state = apply(state, actor, { type: 'lockNavigation', destination: (dest[seat] ?? 'Fire Region') as never });
	for (const seat of state.activeSeats) {
		const p = state.players[seat]!;
		p.spirits = [];
		p.pendingDecisions = [];
		p.mats = [];
	}
	setup(state);
	return apply(state, RED, { type: 'forceAdvancePhase' });
}
const answer = (state: PublicGameState, actor: GameActor, optionId: string) =>
	apply(state, actor, { type: 'resolveDecision', decisionId: embersCard(state.players[actor.seatColor!])!.id, optionId });

describe('the start of the game', () => {
	const state = started('Myrtle', 'Nox', 'Taron');
	test('every player starts with 1 Basic attack die, Nox with none', () => {
		for (const seat of state.activeSeats)
			expect(state.players[seat]!.attackDice.map((d) => d.tier)).toEqual(
				state.players[seat]!.selectedGuardian === 'Nox' ? [] : ['basic']
			);
		expect(state.activeSeats.map((seat) => state.players[seat]!.selectedGuardian)).toContain('Nox');
	});
	test('Myrtle starts with 6 Barrier of 6; Nox and the others with 4 of 4 (Nox had 2 of 2 until 30 December 2026)', () => {
		expect([state.players.Red!.barrier, state.players.Red!.maxBarrier]).toEqual([6, 6]);
		expect([state.players.Blue!.barrier, state.players.Blue!.maxBarrier, state.players.Blue!.brokenBarrier]).toEqual([4, 4, 0]);
		expect([state.players.Orange!.barrier, state.players.Orange!.maxBarrier]).toEqual([4, 4]);
	});
	test('Nox starts Corrupt; the others Pure', () => {
		expect([state.players.Blue!.statusLevel, state.players.Blue!.statusToken]).toEqual([2, 'Corrupt']);
		expect(state.players.Red!.statusLevel).toBe(0);
		expect(state.players.Orange!.statusLevel).toBe(0);
	});
	// Michael, 27 December 2026: "decrease her starting barrier to 1, and have her start with 0 attack dice".
	test('Illumina starts with 1 Barrier of 1 and no Basic attack die, Pure', () => {
		const s = started('Illumina', 'Taron', 'Petra');
		const illumina = s.players.Red!;
		expect(illumina.selectedGuardian).toBe('Illumina');
		expect([illumina.barrier, illumina.maxBarrier, illumina.brokenBarrier]).toEqual([1, 1, 0]);
		expect(illumina.attackDice).toEqual([]);
		expect(illumina.statusLevel).toBe(0);
		expect([s.players.Blue!.barrier, s.players.Blue!.maxBarrier]).toEqual([4, 4]);
		expect(s.players.Blue!.attackDice.map((d) => d.tier)).toEqual(['basic']);
		expect(guardianStart('Illumina')).toEqual({ barrier: 1, status: 'Pure', basicDice: 0 });
		expect(guardianStart('Taron')).toEqual({ barrier: 4, status: 'Pure', basicDice: 1 });
	});
	// Michael, 27 December 2026: "pip can start off with 4 basic attack dice. eclipse should not have a starting rune".
	test('Pip starts with 4 Basic attack dice', () => {
		const s = started('Pip', 'Taron', 'Petra');
		expect(s.players.Red!.attackDice.map((d) => d.tier)).toEqual(['basic', 'basic', 'basic', 'basic']);
		expect(new Set(s.players.Red!.attackDice.map((d) => d.instanceId)).size).toBe(4);
		expect([s.players.Red!.barrier, s.players.Red!.maxBarrier]).toEqual([4, 4]);
		expect(s.players.Blue!.attackDice.map((d) => d.tier)).toEqual(['basic']);
		expect(guardianStart('Pip')).toEqual({ barrier: 4, status: 'Pure', basicDice: 4 });
	});
	test('Eclipse starts with no rune and no rune card; the others get theirs', () => {
		const s = started('Eclipse', 'Pip', 'Petra');
		const eclipse = s.players.Red!;
		expect(eclipse.selectedGuardian).toBe('Eclipse');
		expect(eclipse.mats.filter((m) => m.hasRune)).toEqual([]);
		expect(eclipse.pendingDecisions.filter((d) => d.kind === 'runeOfChoice')).toEqual([]);
		// These test mats have no rune of their own, so every other guardian chooses its starting rune.
		expect(s.players.Blue!.pendingDecisions.filter((d) => d.kind === 'runeOfChoice')).toHaveLength(1);
		expect(s.players.Orange!.pendingDecisions.filter((d) => d.kind === 'runeOfChoice')).toHaveLength(1);
		expect([eclipse.barrier, eclipse.maxBarrier, eclipse.attackDice.length]).toEqual([4, 4, 1]);
	});
	// Michael, 28 December 2026: "remove the starting rune from nox".
	test('Nox starts with no rune and no rune card; the others get theirs', () => {
		const s = started('Nox', 'Pip', 'Petra');
		const nox = s.players.Red!;
		expect(nox.selectedGuardian).toBe('Nox');
		expect(nox.mats.filter((m) => m.hasRune)).toEqual([]);
		expect(nox.pendingDecisions.filter((d) => d.kind === 'runeOfChoice')).toEqual([]);
		expect(s.players.Blue!.pendingDecisions.filter((d) => d.kind === 'runeOfChoice')).toHaveLength(1);
		expect(s.players.Orange!.pendingDecisions.filter((d) => d.kind === 'runeOfChoice')).toHaveLength(1);
		// The rest of Nox's start: Corrupt, Barrier 4 of 4 (Michael, 30 December 2026: "put Nox's max barrier back to 4"), no dice.
		expect([nox.barrier, nox.maxBarrier, nox.attackDice.length, nox.statusToken]).toEqual([4, 4, 0, 'Corrupt']);
		expect(startsWithRune('Nox')).toBe(false);
		expect(startsWithRune('Eclipse')).toBe(false);
		expect(['Embers', 'Myrtle', 'Petra', 'Taron', 'Illumina', 'Pip', 'Pixia'].filter((n) => !startsWithRune(n))).toEqual([]);
		expect(guardianAbilityText('Nox')).toBe('Start Corrupt with no Basic attack dice and no rune. Gain 1 VP when you attack and steal 1 VP from each player you corrupt, in place of the usual VP for attacks.');
	});
});

describe('Petra', () => {
	const withAugment = (where = 'Forest Region') => {
		let state = reveal(started('Petra', 'Taron', 'Myrtle'), (s) => {
			const red = s.players.Red!;
			red.spirits = [
				{ id: 's-0', name: 'Spirit 0', cost: 2, slotIndex: 1, classes: {}, origins: {}, isFaceDown: false },
				{ id: 's-1', name: 'Spirit 1', cost: 2, slotIndex: 2, classes: {}, origins: {}, isFaceDown: false }
			] as never;
			red.spiritAugmentAttachments = [
				{ runeId: 'aug-1', spiritId: 's-0', spiritSlotIndex: 1, name: 'Fighter Augment', className: 'Fighter' }
			] as never;
		}, { Red: where });
		expect(state.phase).toBe('location');
		return state;
	};
	const card = (s: PublicGameState) => s.players.Red!.pendingDecisions.find((d) => d.kind === PETRA_KIND);
	test('deals no extra damage (the +1 was replaced)', () => {
		const state = reveal(started('Petra', 'Taron', 'Myrtle'), (s) => {
			s.players.Red!.statusLevel = 3;
			s.players.Red!.attackDice = [];
			for (const seat of ['Blue', 'Orange'] as const) s.players[seat]!.attackDice = [];
		});
		const after = apply(state, RED, { type: 'initiatePvp' });
		expect(after.combats.at(-1)!.sides.find((x) => x.seat === 'Red')!.damageDealt).toBe(0);
	});
	test('at the Great Plains: takes an augment off a spirit into her hand, and may place it again with another class', () => {
		let state = withAugment();
		expect(card(state)!.options.map((o) => o.label)).toEqual([
			'Take the Fighter augment off Spirit 0 into your hand',
			'No: leave my augments where they are'
		]);
		state = apply(state, RED, { type: 'resolveDecision', decisionId: card(state)!.id, optionId: card(state)!.options[0].id });
		expect(state.players.Red!.spiritAugmentAttachments).toHaveLength(0);
		expect(state.players.Red!.unplacedAugments).toEqual([{ runeId: 'aug-1', name: 'Spirit Augment' }]);
		expect(state.players.Red!.petraRearrangedRound).toBe(state.round);
		expect(card(state)).toBeUndefined(); // nothing left to take
		state = apply(state, RED, {
			type: 'placeAugmentOnSpirit',
			augmentIndex: 0,
			augmentRuneId: 'aug-1',
			spiritSlotIndex: 2,
			className: 'Cultivator'
		});
		expect(state.players.Red!.spiritAugmentAttachments!.map((a) => [a.spiritSlotIndex, a.className])).toEqual([[2, 'Cultivator']]);
		// Placed again, it can come off again the same visit: there is no limit.
		expect(card(state) ?? card(apply(state, RED, { type: 'dismissManualPrompt', id: 'none' }))).toBeDefined();
	});
	test('no card away from the Great Plains', () => {
		expect(card(withAugment('Fire Region'))).toBeUndefined();
	});
	test('a location action first closes the card; augments taken first block the location actions', () => {
		// A location action was made: no card.
		const acted = withAugment();
		acted.players.Red!.actionsUsedThisRound.push('row:0');
		offerPetraTake(acted, 'Red');
		expect(card(acted)).toBeUndefined();
		// Augments taken: the location's rows are refused for the round.
		let state = withAugment();
		state = apply(state, RED, { type: 'resolveDecision', decisionId: card(state)!.id, optionId: card(state)!.options[0].id });
		const refused = applyGameCommand(state, RED, { type: 'resolveLocationInteraction', rowIndex: 0 } as never, CATALOG);
		expect(refused.ok).toBe(false);
		expect(refused.ok ? '' : refused.error.code).toBe('petra_rearranging');
	});
	test('her hand stays from round to round, without a limit; other players lose unplaced augments', () => {
		let state = withAugment();
		state.players.Red!.unplacedAugments = Array.from({ length: 5 }, (_, i) => ({ runeId: `r-${i}`, name: 'Spirit Augment' }));
		state.players.Blue!.unplacedAugments = [{ runeId: 'b-0', name: 'Spirit Augment' }];
		while (state.phase !== 'navigation') state = apply(state, RED, { type: 'forceAdvancePhase' });
		expect(state.round).toBe(2);
		expect(state.players.Red!.unplacedAugments).toHaveLength(5);
		expect(state.players.Blue!.unplacedAugments).toHaveLength(0);
	});
	test('augments in her hand are worth no VP at the end of the game', () => {
		let state = withAugment();
		state.players.Red!.unplacedAugments = Array.from({ length: 3 }, (_, i) => ({ runeId: `r-${i}`, name: 'Spirit Augment' }));
		state.players.Red!.victoryPoints = 28;
		state.players.Blue!.victoryPoints = 30;
		for (let i = 0; i < 12 && state.status === 'active'; i += 1) state = apply(state, RED, { type: 'forceAdvancePhase' });
		expect(state.status).toBe('finished');
		expect(state.players.Red!.victoryPoints).toBe(28);
		expect(state.winnerSeat).toBe('Blue');
	});
	test('the reserve does not count toward the VP that ends the game', () => {
		let state = withAugment();
		state.players.Red!.unplacedAugments = Array.from({ length: 4 }, (_, i) => ({ runeId: `r-${i}`, name: 'Spirit Augment' }));
		state.players.Red!.victoryPoints = 28;
		while (state.phase !== 'navigation') state = apply(state, RED, { type: 'forceAdvancePhase' });
		expect(state.status).toBe('active');
		expect(state.players.Red!.victoryPoints).toBe(28);
	});
});

describe('Embers', () => {
	const fallenEmbers = (s: PublicGameState) => {
		const red = s.players.Red!;
		red.statusLevel = 3;
		red.statusToken = 'Fallen';
		red.attackDice = [];
		gainBaseRune(red, FIRE);
		gainBaseRune(red, FIRE);
		gainBaseRune(red, WATER);
		for (const seat of ['Blue', 'Orange'] as const) {
			s.players[seat]!.maxBarrier = 10;
			s.players[seat]!.barrier = 10;
			s.players[seat]!.attackDice = [];
		}
	};
	test('the reveal gives a card with every set of up to 4 held runes, and "No"', () => {
		const state = reveal(started('Embers', 'Taron', 'Myrtle'), fallenEmbers);
		const card = embersCard(state.players.Red)!;
		expect(card.kind).toBe(EMBERS_KIND);
		// Fire 0-2 × Water 0-1, less the empty set, plus "No".
		expect(card.options).toHaveLength(6);
		expect(card.options.at(-1)!.id).toBe('no');
		expect(card.options.map((o) => o.label)).toContain('Discard 2 Fire Runes and 1 Water Rune: deal 9 more damage this round');
		// Nobody without runes, and no other guardian, gets the card.
		expect(embersCard(state.players.Blue)).toBeUndefined();
	});
	test('discarded runes add 3 damage each to the combats of this round only', () => {
		let state = reveal(started('Embers', 'Taron', 'Myrtle'), fallenEmbers);
		state = answer(state, RED, `burn:${FIRE},${FIRE}`);
		expect(state.players.Red!.mats.filter((m) => m.hasRune).map((m) => m.name)).toEqual(['Water Rune']);
		expect(state.players.Red!.embersDamageThisRound).toBe(6);
		expect(embersCard(state.players.Red)).toBeUndefined();
		state = apply(state, RED, { type: 'initiatePvp' });
		expect(state.combats.at(-1)!.sides.find((x) => x.seat === 'Red')!.damageDealt).toBe(6);
		expect(state.players.Blue!.barrier).toBe(4);
		// The next round starts without it.
		while (state.phase !== 'navigation') state = apply(state, RED, { type: 'forceAdvancePhase' });
		expect(state.players.Red!.embersDamageThisRound).toBe(0);
	});
	test('voting before answering skips the card: no rune is discarded', () => {
		let state = reveal(started('Embers', 'Taron', 'Myrtle'), fallenEmbers);
		state = apply(state, RED, { type: 'initiatePvp' });
		expect(embersCard(state.players.Red)).toBeUndefined();
		expect(state.players.Red!.mats.filter((m) => m.hasRune)).toHaveLength(3);
		expect(state.combats.at(-1)!.sides.find((x) => x.seat === 'Red')!.damageDealt).toBe(0);
	});
	test('an attack on a Good Embers player waits for the card', () => {
		let state = reveal(started('Taron', 'Embers', 'Myrtle'), (s) => {
			const red = s.players.Red!;
			red.statusLevel = 3;
			red.statusToken = 'Fallen';
			red.attackDice = [];
			red.maxBarrier = 10;
			red.barrier = 10;
			s.players.Blue!.attackDice = [];
			gainBaseRune(s.players.Blue!, FIRE);
			s.players.Orange!.attackDice = [];
		});
		expect(state.players.Blue!.phaseReady).toBe(false);
		state = apply(state, RED, { type: 'initiatePvp' });
		expect(state.combats).toHaveLength(0);
		expect(state.phase).toBe('encounter');
		state = answer(state, BLUE, `burn:${FIRE}`);
		expect(state.combats).toHaveLength(1);
		expect(state.combats[0].sides.find((x) => x.seat === 'Blue')!.damageDealt).toBe(3);
		expect(state.phase).toBe('location');
	});
	test('at the location, another action skips the card; with nobody to fight the round goes on', () => {
		let state = reveal(started('Embers', 'Taron', 'Myrtle'), (s) => gainBaseRune(s.players.Red!, FIRE));
		expect(state.phase).toBe('location');
		expect(embersCard(state.players.Red)).toBeDefined();
		state = apply(state, RED, { type: 'endLocationActions' });
		expect(embersCard(state.players.Red)).toBeUndefined();
		expect(state.players.Red!.mats.filter((m) => m.hasRune)).toHaveLength(1);
	});
});

describe('Taron: Sun and Moon spirits (Illumina\'s ability until 26 December 2026, then Eclipse\'s)', () => {
	// Michael, 26 December 2026: "swap eclipse's ability with taron".
	const spirit = (i: number, origin: string, isFaceDown = false) =>
		({ id: `s-${i}`, name: `Spirit ${i}`, cost: 7, slotIndex: i + 1, classes: {}, origins: { [origin]: 1 }, isFaceDown });
	const damageWith = (spirits: unknown[]) => {
		const state = reveal(started('Taron', 'Embers', 'Myrtle'), (s) => {
			const red = s.players.Red!;
			red.statusLevel = 3;
			red.attackDice = [];
			red.spirits = spirits as never;
			for (const seat of ['Blue', 'Orange'] as const) {
				s.players[seat]!.maxBarrier = 10;
				s.players[seat]!.barrier = 10;
				s.players[seat]!.attackDice = [];
			}
		});
		return apply(state, RED, { type: 'initiatePvp' }).combats.at(-1)!.sides.find((x) => x.seat === 'Red')!.damageDealt;
	};
	test('as many Sun as Moon spirits: 1 more damage for each of them', () => {
		expect(damageWith([spirit(0, 'Sun'), spirit(1, 'Moon')])).toBe(2);
		expect(damageWith([spirit(0, 'Sun'), spirit(1, 'Sun'), spirit(2, 'Moon'), spirit(3, 'Moon', true), spirit(4, 'Fire')])).toBe(4);
	});
	test('the average attack shown to the player includes it', () => {
		const state = started('Taron', 'Embers', 'Myrtle');
		const red = state.players.Red!;
		red.spirits = [spirit(0, 'Sun'), spirit(1, 'Moon')] as never;
		expect(attackAverage(red).parts).toContainEqual({ source: 'Taron', amount: 2 });
	});
	test('unequal numbers, or none: no extra damage', () => {
		expect(damageWith([spirit(0, 'Sun'), spirit(1, 'Sun')])).toBe(0);
		expect(damageWith([spirit(0, 'Sun'), spirit(1, 'Moon'), spirit(2, 'Moon')])).toBe(0);
		expect(damageWith([spirit(0, 'Fire')])).toBe(0);
	});
});

describe('Illumina: a Sun Rune at a Spirit World Summon', () => {
	// Michael, 26 December 2026 (Figma thread): "try illumina but her ability is just gain a sun rune when you do a
	// spirit world summon".
	const sunRunes = (state: PublicGameState, seat: 'Red' | 'Blue') => state.players[seat]!.mats.filter((m) => m.hasRune && m.name === 'Sun Rune').length;
	/** Red and Blue go to `where`; then Red does the first location action there. */
	const afterFirstAction = (red: string, where: string) => {
		const state = reveal(started(red, 'Taron', 'Myrtle'), () => {}, { Red: where, Blue: where });
		const before = sunRunes(state, 'Red');
		const after = apply(state, RED, { type: 'resolveLocationInteraction', rowIndex: 0, choices: [] } as never);
		return { before, after };
	};
	test('the Spirit Sanctuary action gives her 1 Sun Rune', () => {
		const { before, after } = afterFirstAction('Illumina', 'Water Region');
		expect(sunRunes(after, 'Red')).toBe(before + 1);
		expect(after.players.Red!.lastAction?.log.join(' ')).toContain('Illumina: gained 1 Sun Rune for this Spirit World Summon.');
	});
	test('another guardian gets nothing for the same summon', () => {
		const { before, after } = afterFirstAction('Embers', 'Water Region');
		expect(sunRunes(after, 'Red')).toBe(before);
	});
	test('a Cultivate gives her no Sun Rune any more', () => {
		const forest = Array.from({ length: 5 }, (_, i) => ({ ...unitSpirit(i + 1, {}), origins: { 'Forest Region': 1 } }));
		const p = makePlayer({ selectedGuardian: 'Illumina', spirits: forest as never });
		applyCultivate(makeState(p), 'Red', []);
		expect(p.mats.filter((m) => m.hasRune).map((m) => m.name)).toEqual(['Forest Rune']);
	});
	test('the mat texts', () => {
		expect(guardianAbilityText('Illumina')).toBe('Start with 1 Barrier, Max Barrier 1 and no Basic attack dice. When you do a Spirit World Summon, gain 1 Sun Rune.');
		expect(guardianAbilityText('Illumina A')).toBeNull();
		expect(guardianAbilityText('Illumina B')).toBeNull();
		expect(guardianAbilityText('Taron')).toBe('While you have as many Sun spirits as Moon spirits, deal 1 more damage for each of them.');
		expect(guardianAbilityText('Eclipse')).toBe('Start with no rune. When you are alone with one player who is more corrupt than you, you may start a combat with them. If you corrupt them, gain 1 VP.');
		expect(playableGuardians(NAMES)).toContain('Eclipse');
	});
});

describe('Pip: his Heroes do not need him to be Good', () => {
	// Michael, 26 December 2026 (Figma thread): "for pip, just have it such that heroes do not need to be good for
	// him to use them". This replaced "Deal 1 more damage for every unique Hero you have" of the same day.
	const hero = (i: number, name: string) =>
		({ id: `h-${i}`, name, cost: 1, slotIndex: i + 1, classes: { [name]: 1 }, origins: {}, isFaceDown: false });
	const counts = (guardian: string, statusLevel: number) =>
		awakenedClassCounts(makePlayer({
			selectedGuardian: guardian,
			statusLevel,
			spirits: [hero(0, 'Hero Mintyheart'), hero(1, 'Hero Zarek'), { ...unitSpirit(3, { Fighter: 1 }) }] as never
		}));
	test('a Corrupt or Fallen Pip keeps the class counts of his awake Heroes', () => {
		for (const status of [0, 1, 2, 3])
			expect(counts('Pip', status)).toMatchObject({ 'Hero Mintyheart': 1, 'Hero Zarek': 1, Fighter: 1 });
	});
	test('every other guardian loses them while Evil, as before', () => {
		expect(counts('Embers', 1)).toMatchObject({ 'Hero Mintyheart': 1, 'Hero Zarek': 1 });
		for (const status of [2, 3]) {
			expect(counts('Embers', status)['Hero Zarek']).toBeUndefined();
			expect(counts('Embers', status)['Hero Mintyheart']).toBeUndefined();
			expect(counts('Embers', status).Fighter).toBe(1);
		}
	});
	test('a Fallen Pip with 10 attack dice deals Hero Zarek\'s 2 more damage; a Fallen Embers does not', () => {
		const dice = Array.from({ length: 10 }, (_, i) => ({ id: `d-${i}`, tier: 'basic' })) as never;
		const zarek = (guardian: string) =>
			attackAverage(makePlayer({ selectedGuardian: guardian, statusLevel: 3, attackDice: dice, spirits: [hero(0, 'Hero Zarek')] as never })).parts
				.find((p) => p.source === 'Hero Zarek')?.amount ?? 0;
		expect(zarek('Pip')).toBe(2);
		expect(zarek('Embers')).toBe(0);
	});
	test('Pip has no damage of his own any more', () => {
		const state = started('Pip', 'Taron', 'Myrtle');
		const red = state.players.Red!;
		red.spirits = [hero(0, 'Hero Mintyheart'), hero(1, 'Hero Captain')] as never;
		expect(attackAverage(red).parts.find((p) => p.source === 'Pip')).toBeUndefined();
		expect(guardianAbilityText('Pip')).toBe('Start with 4 Basic attack dice. You do not need to be Good to use the abilities of your Heroes.');
	});
});

describe('Pixia', () => {
	// Michael, 26 December 2026 (Figma thread): "pixia no longer has a spirit world navigator. Instead, she chooses a
	// player to navigate with. When she navigates with someone, she can grant herself and her teammate 1 basic attack
	// dice or 1 max barrier, or 1 dice upgrade in the encounter phase."; then "pixia only grants herself stuff actually."
	const card = (state: PublicGameState, kind: string, seat: 'Red' | 'Blue' | 'Orange' = 'Red') =>
		state.players[seat]!.pendingDecisions.find((d) => d.kind === kind);
	const pick = (state: PublicGameState, kind: string, optionId: string) =>
		apply(state, RED, { type: 'resolveDecision', decisionId: card(state, kind)!.id, optionId });
	/** Red is Pixia. Blue goes to the Water Region, Orange to the Fire Region; then the reveal. */
	const revealed = (withSeat: 'Blue' | 'Orange' | null) => {
		let state = started('Pixia', 'Taron', 'Myrtle');
		if (withSeat) state = pick(state, PIXIA_NAVIGATE_KIND, `with:${withSeat}`);
		state = apply(state, BLUE, { type: 'lockNavigation', destination: 'Water Region' as never });
		state = apply(state, ORANGE, { type: 'lockNavigation', destination: 'Fire Region' as never });
		return apply(state, RED, { type: 'forceAdvancePhase' });
	};
	test('she can be chosen and has her mat text', () => {
		expect(playableGuardians(NAMES)).toContain('Pixia');
		expect(guardianAbilityText('Pixia')).toBe(
			'Instead of using a Realm Navigator, choose a player to navigate with. In [Encounter], you may gain 1 Basic Attack Dice, 1 Barrier token or 1 dice upgrade.'
		);
	});
	test('Navigation: a card with every other player; she cannot set a destination', () => {
		const state = started('Pixia', 'Taron', 'Myrtle');
		expect(card(state, PIXIA_NAVIGATE_KIND)!.options.map((o) => o.id)).toEqual(['with:Blue', 'with:Orange']);
		expect(card(state, PIXIA_NAVIGATE_KIND, 'Blue')).toBeUndefined();
		const refused = applyGameCommand(state, RED, { type: 'lockNavigation', destination: 'Fire Region' as never }, CATALOG);
		expect(refused.ok).toBe(false);
		if (!refused.ok) expect(refused.error.code).toBe('no_navigator');
	});
	test('her choice locks her; she goes where that player goes', () => {
		const chosen = pick(started('Pixia', 'Taron', 'Myrtle'), PIXIA_NAVIGATE_KIND, 'with:Blue');
		expect(chosen.navigation.Red).toEqual({ locked: true });
		expect(chosen.players.Red!.navigateWith).toBe('Blue');
		expect(card(chosen, PIXIA_NAVIGATE_KIND)).toBeUndefined();
		const state = revealed('Blue');
		expect(state.players.Red!.navigationDestination).toBe('Water Region');
		expect(state.locationOccupancy['Water Region']).toEqual(expect.arrayContaining(['Red', 'Blue']));
		expect(revealed('Orange').players.Red!.navigationDestination).toBe('Fire Region');
	});
	test('taking the choice back brings the card again', () => {
		let state = pick(started('Pixia', 'Taron', 'Myrtle'), PIXIA_NAVIGATE_KIND, 'with:Blue');
		state = apply(state, RED, { type: 'unlockNavigation' });
		expect(state.players.Red!.navigateWith ?? null).toBeNull();
		expect(state.navigation.Red).toEqual({ locked: false });
		expect(card(state, PIXIA_NAVIGATE_KIND)).toBeDefined();
	});
	test('out of time: a player at random, and she goes where that player goes', () => {
		const state = revealed(null);
		const partner = state.players.Red!.navigateWith!;
		expect(['Blue', 'Orange']).toContain(partner);
		expect(state.players.Red!.navigationDestination).toBe(state.players[partner]!.navigationDestination);
		expect(card(state, PIXIA_NAVIGATE_KIND)).toBeUndefined();
	});
	test('when the Location step begins she may gain 1 Basic Attack Dice, 1 Barrier token or 1 dice upgrade; only she gains', () => {
		const state = revealed('Blue');
		expect(state.phase).toBe('location');
		expect(card(state, PIXIA_GAIN_KIND)!.options.map((o) => o.id)).toEqual(['die', 'barrier', 'upgrade', 'no']);
		expect(card(state, PIXIA_GAIN_KIND, 'Blue')).toBeUndefined();
		const blue = JSON.stringify([state.players.Blue!.attackDice, state.players.Blue!.maxBarrier]);
		const die = pick(state, PIXIA_GAIN_KIND, 'die');
		expect(die.players.Red!.attackDice.map((d) => d.tier)).toEqual(['basic', 'basic']);
		const barrier = pick(state, PIXIA_GAIN_KIND, 'barrier');
		expect([barrier.players.Red!.barrier, barrier.players.Red!.maxBarrier]).toEqual([5, 5]);
		const upgrade = pick(state, PIXIA_GAIN_KIND, 'upgrade');
		expect(upgrade.players.Red!.attackDice.map((d) => d.tier)).toEqual(['enchanted']);
		const no = pick(state, PIXIA_GAIN_KIND, 'no');
		expect(no.players.Red!.attackDice.map((d) => d.tier)).toEqual(['basic']);
		for (const after of [die, barrier, upgrade, no]) {
			expect(JSON.stringify([after.players.Blue!.attackDice, after.players.Blue!.maxBarrier])).toBe(blue);
			expect(card(after, PIXIA_GAIN_KIND)).toBeUndefined();
		}
	});
	test('the card comes every round', () => {
		let state = pick(revealed('Blue'), PIXIA_GAIN_KIND, 'die');
		for (let i = 0; i < 12 && !(state.phase === 'navigation' && state.round === 2); i += 1)
			state = apply(state, RED, { type: 'forceAdvancePhase' });
		expect(state.round).toBe(2);
		expect(state.players.Red!.navigateWith ?? null).toBeNull();
		expect(card(state, PIXIA_NAVIGATE_KIND)).toBeDefined();
	});
	test('a scripted Pixia navigates with the player who has the most VP and takes the die', () => {
		const state = started('Pixia', 'Taron', 'Myrtle');
		state.players.Orange!.victoryPoints = 5;
		expect(pixiaBotCommand(state, 'Red')).toMatchObject({ type: 'resolveDecision', optionId: 'with:Orange' });
		expect(pixiaBotCommand(state, 'Blue')).toBeNull();
		expect(pixiaBotCommand(revealed('Blue'), 'Red')).toMatchObject({ type: 'resolveDecision', optionId: 'die' });
	});
	test('tests only: ARC_TEST_INCLUDE_GUARDIANS puts guardians in every game', () => {
		const before = Array.from({ length: 20 }, (_, seed) => pickGuardians(CATALOG, seed, 4));
		process.env.ARC_TEST_INCLUDE_GUARDIANS = 'Pip, Pixia';
		try {
			for (let seed = 0; seed < 20; seed += 1) {
				const dealt = pickGuardians(CATALOG, seed, 4);
				expect(new Set(dealt).size).toBe(4);
				expect(dealt).toEqual(expect.arrayContaining(['Pip', 'Pixia']));
			}
		} finally {
			delete process.env.ARC_TEST_INCLUDE_GUARDIANS;
		}
		expect(Array.from({ length: 20 }, (_, seed) => pickGuardians(CATALOG, seed, 4))).toEqual(before);
	});
});

describe('Eclipse: a combat with a more corrupt player (Eclipse\'s ability until 26 December 2026)', () => {
	/** Red is Eclipse; Blue is Evil with `blueBarrier`; Orange goes elsewhere unless `orangeToo`. */
	const meet = (opts: { blueBarrier: number; redStatus?: number; blueStatus?: number; orangeToo?: boolean; blueDice?: number }) =>
		reveal(
			started('Eclipse', 'Myrtle', 'Embers'),
			(s) => {
				const red = s.players.Red!;
				red.statusLevel = opts.redStatus ?? 0;
				red.attackDice = exalted(4); // 4 to 8 damage
				red.maxBarrier = 10;
				red.barrier = 10;
				const blue = s.players.Blue!;
				blue.statusLevel = opts.blueStatus ?? 3;
				blue.statusToken = (['Pure', 'Tainted', 'Corrupt', 'Fallen'] as const)[opts.blueStatus ?? 3];
				blue.maxBarrier = opts.blueBarrier;
				blue.barrier = opts.blueBarrier;
				blue.attackDice = exalted(opts.blueDice ?? 0);
				s.players.Orange!.attackDice = [];
			},
			{ Orange: opts.orangeToo ? 'Fire Region' : 'Forest Region' }
		);
	test('alone with a single Evil player, Eclipse may start a combat; 1 VP when they are corrupted', () => {
		let state = meet({ blueBarrier: 2 });
		expect(state.phase).toBe('encounter');
		expect([state.players.Red!.phaseReady, state.players.Blue!.phaseReady]).toEqual([false, false]);
		state = apply(state, RED, { type: 'initiatePvp' });
		expect(state.combats).toHaveLength(0); // the Evil player has not chosen yet
		state = apply(state, BLUE, { type: 'passEncounter' });
		expect(state.combats).toHaveLength(1);
		expect(state.combats[0].sides.find((x) => x.seat === 'Blue')!.corrupted).toBe(true);
		expect(state.players.Red!.victoryPoints).toBe(1);
		// Blue gets nothing for it (and, Fallen with no spirit to sacrifice here, pays 4 VP for its corruption).
		expect(state.players.Blue!.victoryPoints).toBe(-4);
		expect(state.phase).toBe('location');
	});
	test('no VP when the Evil player is not corrupted', () => {
		let state = meet({ blueBarrier: 10 });
		state = apply(state, RED, { type: 'initiatePvp' });
		state = apply(state, BLUE, { type: 'passEncounter' });
		expect(state.combats).toHaveLength(1);
		expect(state.players.Red!.victoryPoints).toBe(0);
	});
	test('both pass: no combat', () => {
		let state = meet({ blueBarrier: 2 });
		state = apply(state, RED, { type: 'passEncounter' });
		state = apply(state, BLUE, { type: 'passEncounter' });
		expect(state.combats).toHaveLength(0);
		expect(state.phase).toBe('location');
	});
	test('the Evil player attacks and Eclipse passes: an ordinary attack, no VP for Eclipse', () => {
		let state = meet({ blueBarrier: 2 });
		state = apply(state, BLUE, { type: 'initiatePvp' });
		state = apply(state, RED, { type: 'passEncounter' });
		expect(state.combats).toHaveLength(1);
		// 3 VP for the attack (Blue is Fallen; 2026-12-23, evening), less the 4 VP a Fallen Blue pays for a corruption with no spirit to sacrifice.
		expect(state.players.Blue!.victoryPoints).toBe(-1);
		expect(state.players.Red!.victoryPoints).toBe(0);
	});
	test('both choose combat: one combat, each gets its own VP', () => {
		let state = meet({ blueBarrier: 2 });
		state = apply(state, BLUE, { type: 'initiatePvp' });
		state = apply(state, RED, { type: 'initiatePvp' });
		expect(state.combats).toHaveLength(1);
		expect(state.players.Blue!.victoryPoints).toBe(-1); // 3 for the attack (Fallen), less 4 as above
		expect(state.players.Red!.victoryPoints).toBe(1);
	});
	test('the web game offers Eclipse the Evil player as the target, and only Eclipse chooses', () => {
		const state = meet({ blueBarrier: 2 });
		expect(computeEncounter(state, state.players.Red!, 'Red')).toEqual({ eligibleTargets: ['Blue'], votesPending: ['Red'], eclipseDuel: true });
		// The Evil player keeps the ordinary attack on Eclipse.
		expect(computeEncounter(state, state.players.Blue!, 'Blue')).toEqual({ eligibleTargets: ['Red'], votesPending: ['Blue'] });
	});
	test('with a third player at the location Eclipse cannot start a combat', () => {
		const state = meet({ blueBarrier: 2, orangeToo: true });
		const result = applyGameCommand(state, RED, { type: 'initiatePvp' }, CATALOG);
		expect(result.ok).toBe(false);
	});
	test('Eclipse fights only a more corrupt player: not one of her own status or a less corrupt one', () => {
		for (const redStatus of [3]) expect(meet({ blueBarrier: 2, redStatus }).phase).not.toBe('encounter');
		// A Pure Eclipse may fight a Tainted player (not Evil).
		const tainted = meet({ blueBarrier: 2, blueStatus: 1 });
		expect(tainted.phase).toBe('encounter');
		const after = apply(tainted, RED, { type: 'initiatePvp' });
		expect(after.combats).toHaveLength(1);
		expect(after.players.Red!.victoryPoints).toBe(1);
		// A Tainted Eclipse cannot fight a Tainted player.
		expect(meet({ blueBarrier: 2, blueStatus: 1, redStatus: 1 }).phase).not.toBe('encounter');
	});
	test('a Corrupt Eclipse may start a combat with the single Fallen player too', () => {
		let state = meet({ blueBarrier: 2, redStatus: 2 });
		expect(state.phase).toBe('encounter');
		expect(state.players.Blue!.phaseReady).toBe(true); // only Eclipse chooses
		state = apply(state, RED, { type: 'initiatePvp' });
		expect(state.combats).toHaveLength(1);
		expect(state.players.Red!.victoryPoints).toBe(1);
	});
});

// Michael, 30 December 2026, on his Input page ("Nox's first corruption: discard 1 spirit or 3?"):
// "3 spirits, as on the token". The discard is read from the status token, not from a count.
describe('Nox pays what its status token says: 3 spirits at its first corruption, 4 after that', () => {
	test('a started Nox: 3 owed the first time (Corrupt), then Fallen and 4; a Pure player 1', () => {
		const s = started('Nox', 'Pip', 'Petra');
		const nox = s.players.Red!;
		expect([nox.statusToken, nox.corruptionCount ?? 0, nox.spirits.length]).toEqual(['Corrupt', 0, 4]);
		expect(takeDamage(nox, nox.barrier).corrupted).toBe(true);
		expect([nox.statusToken, nox.corruptionCount, nox.pendingCorruptionDiscard?.count]).toEqual(['Fallen', 1, 3]);
		// The next one, Fallen: 4 owed. It holds 4 spirits here, so all 4 are paid in spirits and no VP is lost.
		nox.pendingCorruptionDiscard = null;
		nox.victoryPoints = 10;
		expect(takeDamage(nox, nox.barrier).corrupted).toBe(true);
		const owed = (nox.pendingCorruptionDiscard as { count: number } | null)?.count;
		expect([nox.statusToken, nox.corruptionCount, owed, nox.victoryPoints]).toEqual(['Fallen', 2, 4, 10]);
		const pip = s.players.Blue!;
		expect(takeDamage(pip, pip.barrier).corrupted).toBe(true);
		expect([pip.statusToken, pip.pendingCorruptionDiscard?.count]).toEqual(['Tainted', 1]);
	});
});

describe('Nox', () => {
	const noxAttacks = (victimBarrier: number) => {
		let state = reveal(started('Nox', 'Taron', 'Myrtle'), (s) => {
			s.players.Red!.attackDice = exalted(4); // 4 to 8 damage
			for (const seat of ['Blue', 'Orange'] as const) {
				s.players[seat]!.maxBarrier = victimBarrier;
				s.players[seat]!.barrier = victimBarrier;
				s.players[seat]!.attackDice = [];
			}
		});
		expect(state.phase).toBe('encounter');
		state = apply(state, RED, { type: 'initiatePvp' });
		return state;
	};
	test('gains 1 VP for the attack and steals 1 VP from each player corrupted', () => {
		const state = noxAttacks(2);
		expect(state.combats.at(-1)!.sides.filter((x) => x.corrupted)).toHaveLength(2);
		expect(state.players.Red!.victoryPoints).toBe(3);
		for (const side of state.combats.at(-1)!.sides.filter((x) => x.corrupted))
			expect(state.players[side.seat]!.victoryPoints).toBe(-1);
	});
	test('gains only the 1 VP for an attack that corrupts nobody', () => {
		const state = noxAttacks(10);
		expect(state.combats.at(-1)!.sides.filter((x) => x.corrupted)).toHaveLength(0);
		expect(state.players.Red!.victoryPoints).toBe(1);
	});
});
