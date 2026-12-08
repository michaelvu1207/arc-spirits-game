import { describe, expect, test } from 'vitest';
import { BASE_RUNES } from './baseRunes';
import { gainBaseRune } from './effects/runeChoice';
import { EMBERS_KIND, PETRA_KIND, embersCard } from './guardians';
import { attackAverage } from './combat';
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
const NAMES = ['Embers', 'Myrtle', 'Petra', 'Nox', 'Taron', 'Illumina'];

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
	test('every player starts with 1 Basic attack die', () => {
		for (const seat of state.activeSeats) expect(state.players[seat]!.attackDice.map((d) => d.tier)).toEqual(['basic']);
	});
	test('Myrtle starts with 8 Barrier of 8, Nox with 2 of 2; the others with 4 of 4', () => {
		expect([state.players.Red!.barrier, state.players.Red!.maxBarrier]).toEqual([8, 8]);
		expect([state.players.Blue!.barrier, state.players.Blue!.maxBarrier, state.players.Blue!.brokenBarrier]).toEqual([2, 2, 0]);
		expect([state.players.Orange!.barrier, state.players.Orange!.maxBarrier]).toEqual([4, 4]);
	});
	test('Nox starts Corrupt; the others Pure', () => {
		expect([state.players.Blue!.statusLevel, state.players.Blue!.statusToken]).toEqual([2, 'Corrupt']);
		expect(state.players.Red!.statusLevel).toBe(0);
		expect(state.players.Orange!.statusLevel).toBe(0);
	});
});

describe('Petra', () => {
	const withAugment = () => {
		let state = reveal(started('Petra', 'Taron', 'Myrtle'), (s) => {
			const red = s.players.Red!;
			red.spirits = [
				{ id: 's-0', name: 'Spirit 0', cost: 2, slotIndex: 1, classes: {}, origins: {}, isFaceDown: false },
				{ id: 's-1', name: 'Spirit 1', cost: 2, slotIndex: 2, classes: {}, origins: {}, isFaceDown: false }
			] as never;
			red.spiritAugmentAttachments = [
				{ runeId: 'aug-1', spiritId: 's-0', spiritSlotIndex: 1, name: 'Fighter Augment', className: 'Fighter' }
			] as never;
		});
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
	test('takes an augment off a spirit into the reserve, and may place it again with another class', () => {
		let state = withAugment();
		expect(card(state)!.options.map((o) => o.label)).toEqual([
			'Take the Fighter augment off Spirit 0 into your reserve',
			'No: leave my augments where they are'
		]);
		state = apply(state, RED, { type: 'resolveDecision', decisionId: card(state)!.id, optionId: card(state)!.options[0].id });
		expect(state.players.Red!.spiritAugmentAttachments).toHaveLength(0);
		expect(state.players.Red!.unplacedAugments).toEqual([{ runeId: 'aug-1', name: 'Spirit Augment' }]);
		expect(card(state)).toBeUndefined(); // nothing left to take
		state = apply(state, RED, {
			type: 'placeAugmentOnSpirit',
			augmentIndex: 0,
			augmentRuneId: 'aug-1',
			spiritSlotIndex: 2,
			className: 'Cultivator'
		});
		expect(state.players.Red!.spiritAugmentAttachments!.map((a) => [a.spiritSlotIndex, a.className])).toEqual([[2, 'Cultivator']]);
	});
	test('the reserve stays from round to round, at most 4; other players lose unplaced augments', () => {
		let state = withAugment();
		state.players.Red!.unplacedAugments = Array.from({ length: 5 }, (_, i) => ({ runeId: `r-${i}`, name: 'Spirit Augment' }));
		state.players.Blue!.unplacedAugments = [{ runeId: 'b-0', name: 'Spirit Augment' }];
		expect(card(apply(state, RED, { type: 'dismissManualPrompt', id: 'none' }))).toBeDefined();
		while (state.phase !== 'navigation') state = apply(state, RED, { type: 'forceAdvancePhase' });
		expect(state.round).toBe(2);
		expect(state.players.Red!.unplacedAugments).toHaveLength(4);
		expect(state.players.Blue!.unplacedAugments).toHaveLength(0);
	});
	test('a full reserve gets no card', () => {
		const state = reveal(started('Petra', 'Taron', 'Myrtle'), (s) => {
			const red = s.players.Red!;
			red.spirits = [{ id: 's-0', name: 'Spirit 0', cost: 2, slotIndex: 1, classes: {}, origins: {}, isFaceDown: false }] as never;
			red.spiritAugmentAttachments = [{ runeId: 'aug-1', spiritId: 's-0', spiritSlotIndex: 1, name: 'Fighter Augment', className: 'Fighter' }] as never;
			red.unplacedAugments = Array.from({ length: 4 }, (_, i) => ({ runeId: `r-${i}`, name: 'Spirit Augment' }));
		});
		expect(card(state)).toBeUndefined();
	});
	test('at the end of the game each reserve augment is 1 VP and can decide the winner', () => {
		let state = withAugment();
		state.players.Red!.unplacedAugments = Array.from({ length: 3 }, (_, i) => ({ runeId: `r-${i}`, name: 'Spirit Augment' }));
		state.players.Red!.victoryPoints = 28;
		state.players.Blue!.victoryPoints = 30;
		for (let i = 0; i < 12 && state.status === 'active'; i += 1) state = apply(state, RED, { type: 'forceAdvancePhase' });
		expect(state.status).toBe('finished');
		expect(state.players.Red!.victoryPoints).toBe(31);
		expect(state.players.Red!.petraReserveVp).toBe(3);
		expect(state.winnerSeat).toBe('Red');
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
		expect(card.options.map((o) => o.label)).toContain('Discard 2 Fire Runes and 1 Water Rune: deal 6 more damage this round');
		// Nobody without runes, and no other guardian, gets the card.
		expect(embersCard(state.players.Blue)).toBeUndefined();
	});
	test('discarded runes add 2 damage each to the combats of this round only', () => {
		let state = reveal(started('Embers', 'Taron', 'Myrtle'), fallenEmbers);
		state = answer(state, RED, `burn:${FIRE},${FIRE}`);
		expect(state.players.Red!.mats.filter((m) => m.hasRune).map((m) => m.name)).toEqual(['Water Rune']);
		expect(state.players.Red!.embersDamageThisRound).toBe(4);
		expect(embersCard(state.players.Red)).toBeUndefined();
		state = apply(state, RED, { type: 'initiatePvp' });
		expect(state.combats.at(-1)!.sides.find((x) => x.seat === 'Red')!.damageDealt).toBe(4);
		expect(state.players.Blue!.barrier).toBe(6);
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
		expect(state.combats[0].sides.find((x) => x.seat === 'Blue')!.damageDealt).toBe(2);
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

describe('Illumina', () => {
	const spirit = (i: number, origin: string, isFaceDown = false) =>
		({ id: `s-${i}`, name: `Spirit ${i}`, cost: 7, slotIndex: i + 1, classes: {}, origins: { [origin]: 1 }, isFaceDown });
	const damageWith = (spirits: unknown[]) => {
		const state = reveal(started('Illumina', 'Taron', 'Myrtle'), (s) => {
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
		const state = started('Illumina', 'Taron', 'Myrtle');
		const red = state.players.Red!;
		red.spirits = [spirit(0, 'Sun'), spirit(1, 'Moon')] as never;
		expect(attackAverage(red).parts).toContainEqual({ source: 'Illumina', amount: 2 });
	});
	test('unequal numbers, or none: no extra damage', () => {
		expect(damageWith([spirit(0, 'Sun'), spirit(1, 'Sun')])).toBe(0);
		expect(damageWith([spirit(0, 'Sun'), spirit(1, 'Moon'), spirit(2, 'Moon')])).toBe(0);
		expect(damageWith([spirit(0, 'Fire')])).toBe(0);
	});
});

describe('Taron', () => {
	/** Red is Taron; Blue is Evil with `blueBarrier`; Orange goes elsewhere unless `orangeToo`. */
	const meet = (opts: { blueBarrier: number; redStatus?: number; orangeToo?: boolean; blueDice?: number }) =>
		reveal(
			started('Taron', 'Myrtle', 'Embers'),
			(s) => {
				const red = s.players.Red!;
				red.statusLevel = opts.redStatus ?? 0;
				red.attackDice = exalted(4); // 4 to 8 damage
				red.maxBarrier = 10;
				red.barrier = 10;
				const blue = s.players.Blue!;
				blue.statusLevel = 3;
				blue.statusToken = 'Fallen';
				blue.maxBarrier = opts.blueBarrier;
				blue.barrier = opts.blueBarrier;
				blue.attackDice = exalted(opts.blueDice ?? 0);
				s.players.Orange!.attackDice = [];
			},
			{ Orange: opts.orangeToo ? 'Fire Region' : 'Forest Region' }
		);
	test('alone with a single Evil player, Taron may start a combat; 3 VP when they are corrupted', () => {
		let state = meet({ blueBarrier: 2 });
		expect(state.phase).toBe('encounter');
		expect([state.players.Red!.phaseReady, state.players.Blue!.phaseReady]).toEqual([false, false]);
		state = apply(state, RED, { type: 'initiatePvp' });
		expect(state.combats).toHaveLength(0); // the Evil player has not chosen yet
		state = apply(state, BLUE, { type: 'passEncounter' });
		expect(state.combats).toHaveLength(1);
		expect(state.combats[0].sides.find((x) => x.seat === 'Blue')!.corrupted).toBe(true);
		expect(state.players.Red!.victoryPoints).toBe(3);
		// Blue gets nothing for it (and, with no spirit to sacrifice here, pays 1 VP for its corruption).
		expect(state.players.Blue!.victoryPoints).toBe(-1);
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
	test('the Evil player attacks and Taron passes: an ordinary attack, no VP for Taron', () => {
		let state = meet({ blueBarrier: 2 });
		state = apply(state, BLUE, { type: 'initiatePvp' });
		state = apply(state, RED, { type: 'passEncounter' });
		expect(state.combats).toHaveLength(1);
		// 2 VP for the attack, less the 1 VP Blue pays for a corruption with no spirit to sacrifice.
		expect(state.players.Blue!.victoryPoints).toBe(1);
		expect(state.players.Red!.victoryPoints).toBe(0);
	});
	test('both choose combat: one combat, each gets its own VP', () => {
		let state = meet({ blueBarrier: 2 });
		state = apply(state, BLUE, { type: 'initiatePvp' });
		state = apply(state, RED, { type: 'initiatePvp' });
		expect(state.combats).toHaveLength(1);
		expect(state.players.Blue!.victoryPoints).toBe(1); // 2 for the attack, less 1 as above
		expect(state.players.Red!.victoryPoints).toBe(3);
	});
	test('the web game offers Taron the Evil player as the target, and only Taron chooses', () => {
		const state = meet({ blueBarrier: 2 });
		expect(computeEncounter(state, state.players.Red!, 'Red')).toEqual({ eligibleTargets: ['Blue'], votesPending: ['Red'], taronDuel: true });
		// The Evil player keeps the ordinary attack on Taron.
		expect(computeEncounter(state, state.players.Blue!, 'Blue')).toEqual({ eligibleTargets: ['Red'], votesPending: ['Blue'] });
	});
	test('with a third player at the location Taron cannot start a combat', () => {
		const state = meet({ blueBarrier: 2, orangeToo: true });
		const result = applyGameCommand(state, RED, { type: 'initiatePvp' }, CATALOG);
		expect(result.ok).toBe(false);
	});
	test('an Evil Taron may start a combat with the single Evil player too', () => {
		let state = meet({ blueBarrier: 2, redStatus: 2 });
		expect(state.phase).toBe('encounter');
		expect(state.players.Blue!.phaseReady).toBe(true); // only Taron chooses
		state = apply(state, RED, { type: 'initiatePvp' });
		expect(state.combats).toHaveLength(1);
		expect(state.players.Red!.victoryPoints).toBe(3);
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
	test('gains 4 VP for each player corrupted, and nothing for the attack itself', () => {
		const state = noxAttacks(2);
		expect(state.combats.at(-1)!.sides.filter((x) => x.corrupted)).toHaveLength(2);
		expect(state.players.Red!.victoryPoints).toBe(8);
	});
	test('gains no VP for an attack that corrupts nobody', () => {
		const state = noxAttacks(10);
		expect(state.combats.at(-1)!.sides.filter((x) => x.corrupted)).toHaveLength(0);
		expect(state.players.Red!.victoryPoints).toBe(0);
	});
});
