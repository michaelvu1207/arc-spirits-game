import { describe, expect, it } from 'vitest';
import { applyTrigger } from '../apply';
import { resetCombatFlags } from '../../combat';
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
