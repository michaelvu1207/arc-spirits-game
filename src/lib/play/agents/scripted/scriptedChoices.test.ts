/** Offline, with the current rule helpers, actual offers and a redacted seat projection. */
import { describe, expect, it } from 'vitest';
import { CAPTAIN_KILL_KIND } from '../../effects/classes/captain';
import {
	offerPixiaGain,
	offerPixiaNavigate,
	PIXIA_GAIN_KIND,
	PIXIA_NAVIGATE_KIND
} from '../../guardians';
import { monsterCardFromCatalog } from '../../runtime';
import type { DiceTier, GameCommand, SpectatorProjection } from '../../types';
import { loadCatalogSpec } from '../catalog';
import { offeredActions } from '../decision';
import { createAgentLobby } from '../setup';
import { seatProjection } from '../view';
import { beastSituation, chooseBeastAction } from './beastPolicy';
import { chooseFeAction, destinationValue, fightOutcome, killValue, situationOf } from './fePolicy';
import { deferPaidDraw, locationChoice } from './scriptedChoices';

const { catalog } = loadCatalogSpec('data');
const initial = createAgentLobby(catalog, 25, [
	{ seat: 'Red', guardian: 'Pixia' },
	{ seat: 'Blue', guardian: 'Myrtle' },
	{ seat: 'Orange', guardian: 'Pip' }
]);
function position() {
	const state = structuredClone(initial);
	for (const seat of state.activeSeats) {
		const p = state.players[seat]!;
		p.pendingDecisions = [];
		p.spirits = [];
		p.spiritAugmentAttachments = [];
		p.mats = [];
		p.attackDice = [];
		p.barrier = p.maxBarrier = 10;
	}
	return state;
}
const dice = (count: number, tier: DiceTier) =>
	Array.from({ length: count }, (_, i) => ({ instanceId: String(i), tier }));
function boardSpirit(name: string, slotIndex: number) {
	const sp = catalog.spirits.find((s) => s.name === name)!;
	return { ...sp, isFaceDown: false, slotIndex };
}
function decision(
	view: SpectatorProjection,
	kind: string,
	choose: typeof chooseFeAction | typeof chooseBeastAction
) {
	const card = view.players.Red!.pendingDecisions.find((d) => d.kind === kind)!;
	const cmds: GameCommand[] = card.options.map((o) => ({
		type: 'resolveDecision',
		decisionId: card.id,
		optionId: o.id
	}));
	const offered = offeredActions(cmds, view, 'Red', catalog);
	const result = choose(view, 'Red', offered, catalog);
	const cmd = offered.find((a) => a.id === result.id)!.command;
	if (cmd.type !== 'resolveDecision') throw Error('unexpected command');
	return cmd.optionId;
}

describe('scripted seats with current rules', () => {
	it.each([
		[1, 'basic', 10, 'die'],
		[10, 'basic', 10, 'upgrade'],
		[10, 'exalted', 9, 'barrier'],
		[10, 'exalted', 10, 'no']
	] as const)(
		'Pixia with %i %s dice and %i/10 Barrier chooses %s',
		(count, tier, barrier, choice) => {
			const state = position();
			state.phase = 'location';
			const p = state.players.Red!;
			p.attackDice = dice(count, tier);
			p.barrier = barrier;
			p.navigateWith = 'Blue';
			p.navigationDestination = 'Forest Region';
			offerPixiaGain(state, 'Red');
			const view = seatProjection(state, 'Red');
			for (const choose of [chooseFeAction, chooseBeastAction])
				expect(decision(view, PIXIA_GAIN_KIND, choose)).toBe(choice);
		}
	);

	it('Pixia prefers a partner with a reason to summon; their actual secret choices have no effect', () => {
		const state = position();
		const blue = state.players.Blue!;
		blue.spirits = [1, 2, 3].map((i) => boardSpirit('Thorn Ranger', i));
		blue.barrier = 1;
		offerPixiaNavigate(state, 'Red');
		for (const dest of ['Arcane Abyss', 'Water Region'] as const) {
			blue.pendingDestination = dest;
			const view = seatProjection(state, 'Red');
			expect(view.players.Blue!.pendingDestination).toBeNull();
			const sp = boardSpirit('Thorn Ranger', 1);
			view.bagSpirits.spiritWorld = [{ ...sp, count: 1 }];
			expect(decision(view, PIXIA_NAVIGATE_KIND, chooseFeAction)).toBe('with:Orange');
		}
	});

	it('takes a free Captain augment before passing when a host needs a class', () => {
		const state = position(),
			p = state.players.Red!;
		p.spirits = [boardSpirit('Hero Captain', 1)];
		p.pendingDecisions = [
			{
				id: 'kill',
				kind: CAPTAIN_KILL_KIND,
				source: 'class',
				prompt: 'Reward',
				options: [
					{ id: 'none', label: 'Nothing' },
					{ id: 'augment', label: 'Spirit Augment' }
				]
			}
		];
		const view = seatProjection(state, 'Red');
		for (const choose of [chooseFeAction, chooseBeastAction])
			expect(decision(view, CAPTAIN_KILL_KIND, choose)).toBe('augment');
	});

	it('rests before paying, uses the paid fight before a second purchase and expires credit by round', () => {
		const state = position(),
			p = state.players.Red!;
		state.phase = 'location';
		p.navigationDestination = 'Forest Region';
		p.mats = [1, 2, 3, 4].map((i) => ({
			slotIndex: i,
			hasRune: true,
			type: 'rune',
			id: 'Water',
			name: 'Water Rune'
		}));
		p.attackDice = dice(10, 'exalted');
		p.barrier = 2;
		const view = seatProjection(state, 'Red'),
			me = view.players.Red!;
		const rest: GameCommand = { type: 'resolveLocationInteraction', rowIndex: 0 };
		const draw: GameCommand = { type: 'drawMonsterCards', difficulty: 1, costChoices: [0, 1] };
		const end: GameCommand = { type: 'endLocationActions' };
		const pick = (
			commands: GameCommand[],
			choose: typeof chooseFeAction | typeof chooseBeastAction
		) => {
			const offers = offeredActions(commands, view, 'Red', catalog);
			const result = choose(view, 'Red', offers, catalog);
			return offers.find((a) => a.id === result.id)!.command.type;
		};
		for (const choose of [chooseFeAction, chooseBeastAction])
			expect(pick([draw, rest, end], choose)).toBe('resolveLocationInteraction');
		me.barrier = 10;
		me.plainsFight = { round: view.round, draws: 0, fights: 1 };
		me.monsterHand = [
			monsterCardFromCatalog(catalog.monsters!.find((m) => !m.permanent && m.stage === 1)!, catalog)
		];
		for (const choose of [chooseFeAction, chooseBeastAction])
			expect(pick([draw, { type: 'startCombat', handIndex: 0 }, end], choose)).toBe('startCombat');
		expect(deferPaidDraw({ me, view, catalog }, [])).toBe(true);
		me.plainsFight.round--;
		expect(deferPaidDraw({ me, view, catalog }, [])).toBe(false);
		me.plainsFight = { round: view.round, draws: 1, fights: 0 };
		expect(deferPaidDraw({ me, view, catalog }, offeredActions([rest], view, 'Red', catalog))).toBe(
			false
		);
	});

	it('uses the included draw after fighting but saves the next two runes without another battle action', () => {
		const view = seatProjection(position(), 'Red');
		const me = view.players.Red!;
		me.navigationDestination = 'Forest Region';
		me.actionsUsedThisRound = ['combat'];
		me.plainsFight = { round: view.round, draws: 1, fights: 0 };
		const board = { view, me, catalog };
		expect(deferPaidDraw(board, [])).toBe(false);
		me.plainsFight.draws = 0;
		expect(deferPaidDraw(board, [])).toBe(true);
		me.extraActions = { combat: 1 };
		expect(deferPaidDraw(board, [])).toBe(false);
		me.navigationDestination = 'Arcane Abyss';
		me.extraActions = {};
		expect(deferPaidDraw(board, [])).toBe(false);
	});

	it('funds a missing class with a third origin spirit, counting face-down origins and only useful trades', () => {
		const state = position(),
			p = state.players.Red!;
		p.spirits = [
			boardSpirit('Fire Fighter', 1),
			{ ...boardSpirit('Darkfire Spirit', 2), isFaceDown: true }
		];
		const view = seatProjection(state, 'Red'),
			me = view.players.Red!;
		const sp = boardSpirit('Ember Weaver', 3);
		view.bagSpirits.spiritWorld = [{ ...sp, count: 1 }];
		const score = (dest: string) => destinationValue(situationOf(view, 'Red', catalog), dest).value;
		expect(score('Water Region')).toBeGreaterThan(1);
		expect(score('Fire Region')).toBe(0);
		me.spirits.push(sp);
		expect(score('Fire Region')).toBeGreaterThan(0);
		view.bagSpirits.spiritWorld = [];
		me.spirits = [boardSpirit('Fire Fighter', 1)];
		me.navigationDestination = 'Water Region';
		me.mats = [{ slotIndex: 1, hasRune: true, type: 'rune', id: 'Water', name: 'Water Rune' }];
		const one = score('Water Region');
		expect(one).toBeGreaterThan(0);
		me.mats = Array.from({ length: 4 }, (_, i) => ({ ...me.mats[0], slotIndex: i + 1 }));
		expect(score('Water Region')).toBe(one);
		expect(
			locationChoice(
				{ me, view, catalog },
				{ type: 'resolveLocationInteraction', rowIndex: 1, choices: [0] }
			)
		).toMatchObject({ augment: 'Fighter', cost: 1 });
	});

	it('prices prior kills separately by difficulty and removes boss reduction only at an all-Evil table', () => {
		const state = position(),
			me = state.players.Red!;
		me.spirits = [boardSpirit('Dandelion', 1), boardSpirit('Frost Wolf', 2)];
		me.difficulty1Kills = 2;
		me.statusLevel = 2;
		const card = (d: number) =>
			monsterCardFromCatalog(
				catalog.monsters!.find((m) => !m.permanent && m.stage === d)!,
				catalog
			);
		const view = seatProjection(state, 'Red');
		const s = situationOf(view, 'Red', catalog),
			b = beastSituation(view, 'Red', catalog);
		expect(killValue(s, card(1))).toBe(0);
		expect(killValue(s, card(2))).toBeGreaterThan(0);
		expect(b.rules.deckTypes[1].every(({ card }) => card.vp === 0)).toBe(true);
		expect(b.rules.deckTypes[2].some(({ card }) => card.vp > 0)).toBe(true);
		const setup = { tiers: [], barrier: 10, reduction: 0, strikeFirst: false };
		expect(fightOutcome(s, card(3), setup).expectedDamage).toBe(0);
		for (const seat of view.activeSeats) view.players[seat]!.statusLevel = 2;
		expect(fightOutcome(situationOf(view, 'Red', catalog), card(3), setup).expectedDamage).toBe(2);
		expect(
			beastSituation(view, 'Red', catalog).rules.deckTypes[3].every(
				({ card }) => !card.statusReduction
			)
		).toBe(true);
	});
});
