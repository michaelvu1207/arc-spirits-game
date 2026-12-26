import { describe, expect, it } from 'vitest';
import { applyTrigger } from '../apply';
import { resetCombatFlags, takeDamage } from '../../combat';
import { PALADIN_DAMAGE_CAP } from '../../rules';
import { loadLocalDesignCatalog } from '../../agents/catalog';
import { buildRulesBrief } from '../../agents/rulesBrief';
import { runAction } from '../actions';
import { ctxFor, makePlayer, spirit, makeState } from './testHelpers';

describe('Ash Paladin', () => {
	it('restores matching barriers without changing initiative when max barrier grows', () => {
		const player = makePlayer({
			barrier: 2,
			maxBarrier: 4,
			spirits: [spirit(1, { 'Ash Paladin': 1 })]
		});
		const ctx = ctxFor(player, { trigger: 'onCultivate' });
		runAction(ctx, { kind: 'gainMaxBarrier', amount: 2 });
		expect(player).toMatchObject({ maxBarrier: 6, barrier: 4, brokenBarrier: 2, initiative: 0 });
	});
});

// At 10 Max Barrier each Max Barrier that cannot be gained restores 1 Barrier instead (2026-12-24).
it.each([[1,4,2,5,3,0],[2,9,3,10,5,0],[2,10,3,10,5,0],[4,4,1,8,5,0]])('restores actual gain %s at max %s', (amount,maxBarrier,barrier,maxAfter,barrierAfter,initiative) => {
 const player=makePlayer({maxBarrier,barrier,spirits:[spirit(1,{'Ash Paladin':1})]});
 runAction(ctxFor(player,{trigger:'onCultivate'}),{kind:'gainMaxBarrier',amount});
 expect(player).toMatchObject({maxBarrier:maxAfter,barrier:barrierAfter,brokenBarrier:maxAfter-barrierAfter,initiative});
});
it('does not restore for a face-down class', () => {
 const unit=spirit(1,{'Ash Paladin':1}); unit.isFaceDown=true;
 const player=makePlayer({maxBarrier:4,barrier:2,spirits:[unit]});
 runAction(ctxFor(player,{trigger:'onCultivate'}),{kind:'gainMaxBarrier',amount:2});
 expect(player).toMatchObject({maxBarrier:6,barrier:4,initiative:0});
});

it('gains 2 Arcane Attack Dice at its own awakening, no Initiative Die, and nothing in combat', () => {
 const player=makePlayer({maxBarrier:10,barrier:3,spirits:[spirit(1,{'Ash Paladin':1}),spirit(2,{'Fighter':1})]});
 const state=makeState(player);
 const log: string[] = [];
 applyTrigger(state,'Red','awakening',log,{command:{type:'awakenSpirit',slotIndex:2} as never});
 expect(player.attackDice).toEqual([]); // another spirit awakened
 applyTrigger(state,'Red','awakening',log,{command:{type:'awakenSpirit',slotIndex:1} as never});
 // Michael, 2026-12-24: "remove the initiative dice from ash paladi".
 expect(player.extraInitiativeDice ?? 0).toBe(0);
 expect(log.join(' / ')).not.toContain('Initiative Die');
 // Michael, 2026-11-29: "the paladin should also grant 2 arcane attack dice".
 expect(player.attackDice.map((d)=>d.tier)).toEqual(['arcane','arcane']);
 for(let fight=0;fight<2;fight++) {
  resetCombatFlags(player);
  const fightLog: string[] = [];
  applyTrigger(state,'Red','inCombat',fightLog);
  expect(player.extraInitiativeDice ?? 0).toBe(0);
  expect(player.attackDice).toHaveLength(2); // not gained again
  expect(player.initiative).toBe(0);
  expect(fightLog.some((l)=>l.includes('Ash Paladin'))).toBe(false);
 }
 // The dice stay when Ash Paladin leaves the board.
 player.spirits = player.spirits.filter((s)=>s.slotIndex!==1);
 resetCombatFlags(player);
 expect(player.attackDice.map((d)=>d.tier)).toEqual(['arcane','arcane']);
});

// Michael, 2026-12-26: "add an ability to ash paladin. incombat, after all damage reduction is
// applied, you may cap incoming damage to 6."
describe('Ash Paladin: in combat, after all damage reduction, incoming damage is capped at 6', () => {
	const paladin = (faceDown = false) => spirit(1, { 'Ash Paladin': 1 }, { name: 'Ash Paladin', faceDown });
	/** One hit of `amount` from a monster on a player with Barrier 10 of 10 and these spirits. */
	const hit = (amount: number, spirits = [paladin()], patch: Record<string, unknown> = {}) => {
		const player = makePlayer({ maxBarrier: 10, barrier: 10, spirits, ...patch });
		const state = makeState(player);
		resetCombatFlags(player);
		const log: string[] = [];
		applyTrigger(state, 'Red', 'inCombat', log); // the combat starts: combat-wide reductions (Old Master)
		const result = takeDamage(player, amount, { state, seat: 'Red', vsMonster: true }, log);
		return { player, log, result };
	};

	it('the number, the card text and the rules text', () => {
		expect(PALADIN_DAMAGE_CAP).toBe(6);
		const brief = buildRulesBrief(loadLocalDesignCatalog('data'));
		expect(brief).toContain('- Ash Paladin: (1) When I awaken, gain 2 Arcane Attack Dice. In [Combat], after all damage reduction is applied, you may cap incoming damage to 6.');
		expect(brief).toContain('- Ash Paladin, how "you may cap incoming damage to 6" is played');
	});
	it('a hit of more than 6 does 6; a hit of 6 or less is unchanged', () => {
		expect(hit(9).result.barrierLost).toBe(6);
		expect(hit(40).player.barrier).toBe(4);
		expect(hit(40).log).toContain('Incoming damage capped at 6 (it was 40).');
		for (const amount of [1, 5, 6]) {
			const { result, log } = hit(amount);
			expect(result.barrierLost).toBe(amount);
			expect(log.some((l) => l.includes('capped'))).toBe(false);
		}
	});
	it('without her, or with her face-down, the hit is not capped', () => {
		expect(hit(9, [spirit(1, { Fighter: 1 })]).result.barrierLost).toBe(9);
		expect(hit(9, [paladin(true)]).result.barrierLost).toBe(9);
	});
	it('after the reductions: Old Master takes 1 off first, then the cap', () => {
		const both = [paladin(), spirit(2, { 'Old Master': 1 })];
		expect(hit(8, both).result.barrierLost).toBe(6); // 8 - 1 = 7, capped at 6
		expect(hit(7, both).result.barrierLost).toBe(6); // 7 - 1 = 6, no cap needed
		expect(hit(7, both).log.some((l) => l.includes('capped'))).toBe(false);
		expect(hit(6, both).result.barrierLost).toBe(5); // the cap never adds damage
	});
	it('after a halving too: 20 is halved to 10, then capped at 6', () => {
		const { player, result } = hit(20, [paladin()], {});
		expect(result.barrierLost).toBe(6);
		const halved = makePlayer({ maxBarrier: 10, barrier: 10, spirits: [paladin()] });
		resetCombatFlags(halved);
		halved.halveIncoming = true;
		expect(takeDamage(halved, 20, { state: makeState(halved), seat: 'Red', vsMonster: true }, []).barrierLost).toBe(6);
		halved.barrier = 10;
		halved.halveIncoming = true;
		expect(takeDamage(halved, 10, { state: makeState(halved), seat: 'Red', vsMonster: true }, []).barrierLost).toBe(5); // 5 after the halving
		expect(player.barrier).toBe(4);
	});
	it('a capped hit that empties the Barrier still corrupts; with 7 Barrier it does not', () => {
		expect(hit(30, [paladin()], { barrier: 6 }).result.corrupted).toBe(true);
		const safe = hit(30, [paladin()], { barrier: 7 });
		expect(safe.result.corrupted).toBe(false);
		expect(safe.player.barrier).toBe(1);
	});
	it('each hit is capped on its own, also in an attack by a player', () => {
		const player = makePlayer({ maxBarrier: 10, barrier: 10, spirits: [paladin()] });
		const foe = makePlayer({ playerColor: 'Blue' });
		const state = makeState(player, { Blue: foe });
		resetCombatFlags(player);
		expect(takeDamage(player, 9, { state, seat: 'Red', opponent: 'Blue' }, []).barrierLost).toBe(6);
		expect(player.incomingDamageCap).toBeUndefined(); // cleared after the hit
		player.barrier = 10;
		expect(takeDamage(player, 3, { state, seat: 'Red', opponent: 'Blue' }, []).barrierLost).toBe(3);
	});
});
