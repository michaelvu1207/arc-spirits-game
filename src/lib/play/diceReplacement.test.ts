import { describe, expect, it } from 'vitest';
import { createAgentLobby } from './agents/setup';
import { loadFrozenCatalog } from './agents/catalog';
import { decisionPickerSpec } from './decisionPicker';
import { pendingDiceReplacement } from './diceReplacement';
import { runAction } from './effects/actions';
import { buildEffectContext } from './effects/context';
import { FAIRY_AWAKEN_KIND } from './effects/classes/fairy';
import { canApply } from './legality';
import { autoAdvanceResolution, enterCleanup, seatHasResolutionWork } from './phases';
import { botActorFor } from './server/botPolicy';
import {
	applyDeadlineAdvance,
	applyGameCommand,
	buildSessionProjection,
	deadlineBlockingSeats,
	ensureStateShape,
	refreshActiveChoiceDeadline,
	resolvePassedDeadline
} from './runtime';
import { computeAffordances } from './viewV2';
import {
	DEADLINE_MAX_EXTENSIONS,
	MAX_ATTACK_DICE,
	MAX_ROUNDS,
	type DiceTier,
	type GameCommand,
	type GamePhase,
	type PublicGameState,
	type SeatColor
} from './types';

const catalog = loadFrozenCatalog();
const start = createAgentLobby(catalog, 433, [
	{ seat: 'Red', guardian: 'Myrtle' },
	{ seat: 'Blue', guardian: 'Embers' }
]);
function table(n = 10, phase: GamePhase = 'location') {
	const state = structuredClone(start);
	state.phase = phase;
	state.round = 4;
	state.revealedDestinations = phase !== 'navigation';
	for (const seat of state.activeSeats) {
		const p = state.players[seat]!;
		p.pendingDecisions = [];
		p.spirits = [];
		p.phaseReady = false;
		p.selectedGuardian = 'Myrtle';
		p.navigationDestination = 'Forest Region';
		p.pendingDestination = 'Forest Region';
		p.statusLevel = 0;
		p.statusToken = 'Pure';
		p.attackDice = Array.from({ length: n }, (_, i) => ({
			instanceId: seat + i,
			tier: 'basic' as const
		}));
	}
	state.locationOccupancy = { 'Forest Region': ['Red', 'Blue'] };
	return state;
}
function gain(state: PublicGameState, tier: DiceTier = 'arcane', amount = 1) {
	const ctx = buildEffectContext({
		state,
		player: state.players.Red!,
		seat: 'Red',
		trigger: 'awakeningPhase',
		catalog,
		traitCount: 1,
		log: []
	});
	runAction(ctx, { kind: 'gainAttackDice', tier, amount });
}
function move(s: PublicGameState, c: GameCommand, seat: SeatColor = 'Red') {
	const r = applyGameCommand(s, botActorFor(s, seat), c, catalog);
	if (!r.ok) throw Error(r.error.code + ': ' + r.error.message);
	return r.state;
}
function choice(s: PublicGameState, ids?: string[]): GameCommand {
	return {
		type: 'resolveDecision',
		decisionId: pendingDiceReplacement(s.players.Red)!.id,
		optionId: ids ? 'replace' : 'keep',
		selectedInstanceIds: ids
	};
}
function wrong(s: PublicGameState, c: GameCommand, seat: SeatColor = 'Red') {
	const old = JSON.stringify(s),
		a = botActorFor(s, seat);
	expect(canApply(s, a, c, catalog)).not.toBe(true);
	expect(applyGameCommand(s, a, c, catalog).ok).toBe(false);
	expect(JSON.stringify(s)).toBe(old);
}

describe('attack-dice overflow', () => {
	it('fills the remaining slot first, offers only the excess, swaps in-place and persists on reconnect', () => {
		const s = table(9);
		gain(s, 'exalted', 3);
		const me = s.players.Red!;
		expect(me.attackDice).toHaveLength(MAX_ATTACK_DICE);
		const offer = pendingDiceReplacement(me)!;
		expect(offer.incomingDice).toEqual({ tier: 'exalted', count: 2 });
		expect(decisionPickerSpec(offer, me)).toMatchObject({ count: 2, minCount: 1 });
		const reloaded = ensureStateShape(JSON.parse(JSON.stringify(s)));
		const actor = botActorFor(reloaded, 'Red');
		expect(buildSessionProjection(reloaded, actor).players.Red!.pendingDecisions).toContainEqual(
			offer
		);
		const other = botActorFor(reloaded, 'Blue');
		expect(buildSessionProjection(reloaded, other).players.Red!.pendingDecisions).toEqual([]);
		const cmd = choice(reloaded, ['Red2', 'Red8']);
		const after = move(reloaded, cmd);
		const pool = after.players.Red!.attackDice;
		expect(pool.map((d) => d.tier)).toEqual([
			'basic',
			'basic',
			'exalted',
			'basic',
			'basic',
			'basic',
			'basic',
			'basic',
			'exalted',
			'exalted'
		]);
		expect(pool[9]).toEqual(me.attackDice[9]);
		expect(new Set(pool.map((d) => d.instanceId)).size).toBe(10);
		expect(pool[2].instanceId).not.toBe('Red2');
		expect(after).toEqual(move(reloaded, cmd));
		expect(pendingDiceReplacement(after.players.Red)).toBeUndefined();
		wrong(after, cmd);
	});
	it('does not spend random numbers on a declined replacement or ask to swap like for like', () => {
		const s = table();
		const rng = { ...s.rng };
		gain(s, 'basic', 5);
		expect(pendingDiceReplacement(s.players.Red)).toBeUndefined();
		gain(s, 'enchanted', 2);
		const result = move(s, choice(s));
		expect(result.players.Red!.attackDice).toEqual(s.players.Red!.attackDice);
		expect(result.rng).toEqual(rng);
		expect(pendingDiceReplacement(result.players.Red)).toBeUndefined();
	});
	it('rejects invalid, duplicate, same-tier, unowned and stale selections, including simultaneous spends', () => {
		const s = table();
		s.players.Red!.attackDice[2].tier = 'arcane';
		gain(s, 'arcane', 2);
		const cmd = choice(s, ['Red0']) as Extract<GameCommand, { type: 'resolveDecision' }>;
		for (const ids of [
			undefined,
			[],
			['Red0', 'Red0'],
			['Red0', 'Red1', 'Red3'],
			['Red2'],
			['Blue1'],
			['missing'],
			null,
			'Red0'
		]) {
			wrong(s, { ...cmd, selectedInstanceIds: ids as string[] });
		}
		wrong(s, { ...cmd, optionId: 'keep' });
		wrong(s, { ...cmd, optionId: 'other' });
		wrong(s, { ...cmd, decisionId: 'previous' });
		wrong(s, cmd, 'Blue');
		wrong(s, { type: 'discardAttackDie', instanceId: 'Red0' });
		wrong(s, { type: 'endLocationActions' });
		const next = move(s, cmd);
		expect(next.players.Red!.attackDice.filter((d) => d.tier === 'arcane')).toHaveLength(2);
		expect(pendingDiceReplacement(next.players.Red)).toBeUndefined();
	});
	it('groups simultaneous same-tier grants and limits selection to the first pending group', () => {
		const s = table();
		gain(s, 'exalted');
		gain(s, 'exalted', 2);
		gain(s, 'arcane');
		const [one, two] = s.players.Red!.pendingDecisions;
		expect(one.incomingDice?.count).toBe(3);
		expect(two.incomingDice?.count).toBe(1);
		wrong(s, { type: 'resolveDecision', decisionId: two.id, optionId: 'keep' });
		const after = move(s, choice(s, ['Red1', 'Red4']));
		expect(pendingDiceReplacement(after.players.Red)).toEqual(two);
		wrong(after, choice(s, ['Red1']));
		const final = move(after, choice(after, ['Red2']));
		expect(final.players.Red!.attackDice.filter((d) => d.tier === 'exalted')).toHaveLength(2);
		expect(final.players.Red!.attackDice[2].tier).toBe('arcane');
	});
	it('honors marks on dice that stay and never offers a temporary combat die', () => {
		const s = table(9);
		const p = s.players.Red!;
		p.attackDice.push({ tier: 'arcane', instanceId: 'temporary' });
		p.navigationPowerTemporaryDice = ['temporary'];
		p.sentinelDiscardIds = ['Red1', 'Red2'];
		gain(s, 'enchanted', 2);
		expect(p.attackDice).toHaveLength(11);
		expect(pendingDiceReplacement(p)?.incomingDice?.count).toBe(1);
		wrong(s, choice(s, ['temporary']));
		const result = move(s, choice(s, ['Red1']));
		expect(result.players.Red!.sentinelDiscardIds).toEqual(['Red2']);
	});
	it.each(['location', 'benefits', 'awakening', 'cleanup'] as const)(
		'blocks pass in %s, even when everyone else finishes',
		(phase) => {
			const s = table(10, phase);
			s.players.Blue!.phaseReady = true;
			gain(s, 'exalted');
			autoAdvanceResolution(s, catalog);
			expect(s.phase).toBe(phase);
			expect(s.players.Red!.phaseReady).toBe(false);
			expect(seatHasResolutionWork(s, 'Red')).toBe(true);
			const a = computeAffordances(s, 'Red', catalog);
			expect(a.canPass).toBe(false);
			expect(a.legalCommandTypes).toEqual(['resolveDecision']);
			expect(a.pendingWork[0]).toMatchObject({ kind: 'decision', pickerSpecs: [{ count: 1 }] });
			const pass = (
				{
					location: 'endLocationActions',
					benefits: 'commitBenefits',
					awakening: 'commitAwakening',
					cleanup: 'commitCleanup'
				} as const
			)[phase];
			wrong(s, { type: pass });
			expect(deadlineBlockingSeats(s)).toContain('Red');
			expect(refreshActiveChoiceDeadline(s, 'Red', 400)).toBe(true);
			expect(s.phaseDeadline).toBeGreaterThan(400);
			expect(resolvePassedDeadline(s, catalog, 102000, [])).toBe('extended');
			const old = s.players.Red!.attackDice;
			s.phaseDeadlineExtensions = DEADLINE_MAX_EXTENSIONS;
			expect(resolvePassedDeadline(s, catalog, 220000, [])).toBe('advanced');
			expect(pendingDiceReplacement(s.players.Red)).toBeUndefined();
			expect(s.players.Red!.attackDice).toEqual(old);
		}
	);
	it('holds a waiting attack until the defender decides, then resolves once without changing the past roll', () => {
		let s = table(10, 'navigation');
		s.players.Red!.spirits = [
			{
				slotIndex: 1,
				id: 'king',
				name: 'King',
				isFaceDown: false,
				classes: { 'Ocean King': 1 },
				origins: {},
				cost: 3
			}
		];
		s.players.Blue!.statusLevel = 2;
		s.players.Blue!.statusToken = 'Corrupt';
		s.players.Blue!.attackDice = [];
		for (const seat of s.activeSeats) s.navigation[seat] = { locked: true };
		applyDeadlineAdvance(s, catalog);
		expect(s.phase).toBe('encounter');
		// Ocean King gains 1 Arcane die at the reveal (2 until 2026-12-26).
		expect(pendingDiceReplacement(s.players.Red)?.incomingDice).toEqual({
			tier: 'arcane',
			count: 1
		});
		expect(s.players.Red!.phaseReady).toBe(false);
		s = move(s, { type: 'initiatePvp' }, 'Blue');
		expect(s.combats).toHaveLength(0);
		const end = move(s, choice(s, ['Red4']));
		expect(end.combats.filter((c) => c.kind === 'pvp')).toHaveLength(1);
		expect(end.phase).toBe('location');
		expect(end.players.Red!.attackDice.filter((d) => d.tier === 'arcane')).toHaveLength(1);
		const expired = structuredClone(s);
		applyDeadlineAdvance(expired, catalog);
		expect(expired.combats.filter((c) => c.kind === 'pvp')).toHaveLength(1);
		expect(expired.players.Red!.attackDice.filter((d) => d.tier === 'arcane')).toHaveLength(0);
	});
	it('new dice earned from an unanswered Fairy split at Cleanup survive the outgoing deadline', () => {
		const s = table(10, 'awakening');
		s.players.Red!.pendingDecisions.push({
			id: 'fairy',
			source: 'class',
			kind: FAIRY_AWAKEN_KIND,
			prompt: 'Fairy',
			options: [{ id: 'split:2:0', label: 'dice' }],
			expiryOptionId: 'split:2:0'
		});
		applyDeadlineAdvance(s, catalog);
		expect(s.phase).toBe('cleanup');
		expect(pendingDiceReplacement(s.players.Red)?.incomingDice).toEqual({
			tier: 'enchanted',
			count: 2
		});
		const after = move(s, choice(s, ['Red0', 'Red1']));
		expect(after.phase).toBe('navigation');
		expect(after.round).toBe(5);
	});
	it('a scoring-only bonus never leaves a choice after the round cap', () => {
		const s = table(10, 'awakening');
		s.round = MAX_ROUNDS;
		s.players.Red!.statusLevel = 2;
		s.players.Red!.statusToken = 'Corrupt';
		s.players.Red!.spirits = [
			{
				slotIndex: 1,
				id: 'mage',
				name: 'Sorcerer',
				isFaceDown: false,
				classes: { Sorcerer: 1 },
				origins: {},
				cost: 3
			}
		];
		enterCleanup(s, catalog);
		expect(s.status).toBe('finished');
		expect(pendingDiceReplacement(s.players.Red)).toBeUndefined();
	});
});
