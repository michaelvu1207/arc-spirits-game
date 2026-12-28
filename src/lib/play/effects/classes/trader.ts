import { nextId } from '../../rng';
import type { PrivatePlayerState } from '../../types';
import { barrierTokens, runAction } from '../actions';
import type { ClassAbility, ClassDecisions } from './types';

// Trader (was Wayfinder; same class id) — "In the Awakening Phase, you may discard 1 Rune to gain
// 2 Max Barrier or 3 Basic Attack Dice." (Michael, 2026-11-28: "for the trader, change their
// ability such that you can pay 1 rune to gain 2 max barrier" "or 3 basic attack dice". The old
// text, paying runes as runes of any type, is gone.)
// Third choice since 2026-12-24: "... or restore 4 Barrier." (Michael: "traveling trader should be
// able to also trade 1 rune to restore 4 barriers".) Still 1 rune and one choice each round.
//  - One card each round, made when the Awakening Phase effects fire (the Benefits step), when
//    the player holds a rune.
//  - An unanswered card is dropped at Cleanup: nothing is discarded.

export const TRADER_KIND = 'traderExchange';
export const TRADER_MAX_BARRIER = 2;
export const TRADER_BASIC_DICE = 3;
export const TRADER_RESTORE = 4;

type Slot = PrivatePlayerState['mats'][number];
/** A held rune (an origin rune or the Any Rune), not an augment. */
const isRune = (slot: Slot): boolean =>
	slot.hasRune && !slot.classId && slot.type !== 'augment' && (slot.type === 'rune' || !!slot.originId);

export const ability: ClassAbility[] = [
	{
		on: 'awakeningPhase',
		run(ctx) {
			const { player, state } = ctx;
			if (state.phase === 'cleanup') return; // the final-scoring pass of a finished game
			if ((player.pendingDecisions ?? []).some((d) => d.kind === TRADER_KIND)) return;
			const names = [...new Set(player.mats.filter(isRune).map((slot) => slot.name ?? 'Rune'))];
			if (names.length === 0) return;
			player.pendingDecisions = player.pendingDecisions ?? [];
			player.pendingDecisions.push({
				id: nextId(state.rng, 'dec'),
				source: 'class',
				kind: TRADER_KIND,
				sourceLabel: 'Traveling Trader',
				prompt: `In the Awakening Phase, you may discard 1 Rune to gain ${barrierTokens(TRADER_MAX_BARRIER)} or ${TRADER_BASIC_DICE} Basic Attack Dice, or restore ${TRADER_RESTORE} Barrier.`,
				options: [
					{ id: 'keep', label: 'Keep my runes' },
					...names.flatMap((name) => [
						{ id: `barrier|${name}`, label: `Discard 1 ${name}: gain ${barrierTokens(TRADER_MAX_BARRIER)}` },
						{ id: `dice|${name}`, label: `Discard 1 ${name}: gain ${TRADER_BASIC_DICE} Basic Attack Dice` },
						{ id: `restore|${name}`, label: `Discard 1 ${name}: restore ${TRADER_RESTORE} Barrier` }
					])
				]
			});
			ctx.log.push('Decision: discard 1 Rune for Max Barrier, Basic Attack Dice or restored Barrier.');
		}
	}
];

export const decisions: ClassDecisions = {
	traderExchange(ctx, optionId) {
		const at = optionId.indexOf('|');
		if (at < 0) return; // keep
		const what = optionId.slice(0, at);
		const name = optionId.slice(at + 1);
		if (what !== 'barrier' && what !== 'dice' && what !== 'restore') return;
		const slot = ctx.player.mats.find((s) => isRune(s) && (s.name ?? 'Rune') === name);
		if (!slot) {
			ctx.log.push(`Traveling Trader: no ${name} to discard.`);
			return;
		}
		slot.hasRune = false;
		ctx.log.push(`Traveling Trader: discarded 1 ${name}.`);
		if (what === 'barrier') runAction(ctx, { kind: 'gainMaxBarrier', amount: TRADER_MAX_BARRIER });
		else if (what === 'restore') runAction(ctx, { kind: 'restoreBarrier', amount: TRADER_RESTORE });
		else runAction(ctx, { kind: 'gainAttackDice', tier: 'basic', amount: TRADER_BASIC_DICE });
	}
};
