import { DICE_TIER_ORDER } from '../../types';
import type { PrivatePlayerState } from '../../types';
import { FAIRY_DICE_TIER } from '../../rules';
import { runAction } from '../actions';
import { buildEffectContext } from '../context';
import type { EffectContext } from '../context';
import type { ClassAbility, ClassDecisions, ClassHandler, ClassModule } from './types';

/** The card of the Fairy text until 26 December 2026; kept so a card still open then resolves. */
export const FAIRY_AWAKEN_KIND = 'fairyAwaken';

/** Forest Fairy: how many attack dice of each player go up one step. */
export const FOREST_FAIRY_UPGRADES = 1;
/** Fire Fairy: how many Basic Attack Dice each player gains. */
export const FIRE_FAIRY_DICE = 1;
/** Water Fairy: how much Max Barrier each player gains. */
export const WATER_FAIRY_MAX_BARRIER = 1;

/**
 * The three Fairy spirits (Arcane, cost 7, one copy each). Michael, 26 December 2026 (BALANCE
 * thread), second and third message of that day on them: "actually change the abilities of the
 * fairies. it should be that when you encounter a player at your location, you may upgrade 1 dice,
 * grant 1 attack dice, 1 barrier etc for all the fairies", then: "there should be no you may, it
 * shoudln't be optional", then: "use the encounter location tag instead of just the word
 * encounter" (the [Encounter] phase tag stands in the sentence in place of the word).
 *
 *  - Forest Fairy: "When you [Encounter] a player at your location, upgrade 1 Attack Dice of all
 *    players in your location."
 *  - Fire Fairy:   "When you [Encounter] a player at your location, grant 1 Basic Attack Dice to
 *    all players in your location."
 *  - Water Fairy:  "When you [Encounter] a player at your location, grant 1 Max [Barrier] to all
 *    players in your location."
 *
 * How it is played: when the Location step of a round begins (after every attack on players of
 * that round) and at least one other player is at the owner's location, each awake Fairy of the
 * owner gives its gain to the owner and to every other player at the location; the owner first,
 * then the others in seat order. It is not a choice.
 *
 * READINGS, NOT HIS WORDS (Michael was shown them the same day and corrected only "you may"):
 *  - "encounter a player at your location": another player is at your location this round. Once
 *    a round for each Fairy, however many players are there (the same moment as the first Fairy
 *    Queen text of 23 December, "When you encounter another player").
 *  - the gain goes to all players in your location, the owner included. His first message of the
 *    day said so ("upgrade 3 weakest dice from all players in your location", "grant 3 basic
 *    attack dice to all players").
 *  - "upgrade 1 dice": the weakest attack die that can still go up moves one step (Basic to
 *    Enchanted, Enchanted to Exalted; never to Arcane), as for Wolf Rider and Fox Wanderer.
 *  - "1 attack dice": a Basic Attack Dice (his first message: "3 basic attack dice").
 *  - "1 barrier": 1 Max Barrier (his first message: "3 max barrier").
 *  - the usual limits hold for each player: at most 10 attack dice (an extra die may replace a
 *    weaker one) and Max Barrier 10 (at the limit the point restores 1 Barrier instead).
 *
 * History: until 26 December 2026 "When I awaken, gain 1 Enchanted Attack Dice or 1 Max
 * [Barrier] for every <Fire / Forest / Water> spirit you have." His first message of 26 December
 * ("forest fairy should upgrade 3 weakest dice from all players in your location in the awakening
 * phase. fire should grant 3 basic attack dice to all players, water should grant 3 max barrier.")
 * was built as a gain at the Fairy's awakening and replaced the same hour, before any release.
 *
 * Since 1 December 2026 there are three classes (Fire Fairy, Forest Fairy, Water Fairy), one for
 * each fairy spirit.
 */
export type FairyClassName = 'Forest Fairy' | 'Fire Fairy' | 'Water Fairy';

/** The attack dice a Forest Fairy upgrade moves: the weakest ones that can still go up. */
export function fairyUpgradeTargets(player: Pick<PrivatePlayerState, 'attackDice'>): PrivatePlayerState['attackDice'] {
	const top = DICE_TIER_ORDER.indexOf('exalted');
	return player.attackDice
		.map((die, index) => ({ die, index, rank: DICE_TIER_ORDER.indexOf(die.tier) }))
		.filter((d) => d.rank >= 0 && d.rank < top)
		.sort((a, b) => a.rank - b.rank || a.index - b.index)
		.slice(0, FOREST_FAIRY_UPGRADES)
		.map((d) => d.die);
}

/** What one Fairy gives to one player. `ctx.player` is that player. */
const FAIRY_GIFTS: Record<FairyClassName, (ctx: EffectContext) => void> = {
	'Forest Fairy'(ctx) {
		const targets = fairyUpgradeTargets(ctx.player);
		for (const die of targets) die.tier = DICE_TIER_ORDER[DICE_TIER_ORDER.indexOf(die.tier) + 1];
		ctx.log.push(
			targets.length > 0
				? `Upgraded ${targets.length} attack ${targets.length === 1 ? 'die' : 'dice'} by one step.`
				: 'No attack dice can be upgraded.'
		);
	},
	'Fire Fairy'(ctx) {
		runAction(ctx, { kind: 'gainAttackDice', tier: 'basic', amount: FIRE_FAIRY_DICE });
	},
	'Water Fairy'(ctx) {
		runAction(ctx, { kind: 'gainMaxBarrier', amount: WATER_FAIRY_MAX_BARRIER });
	}
};

const nameOf = (player: PrivatePlayerState) => player.displayName ?? player.playerColor;

/** The Location step begins: with another player at the owner's location, the owner and every
 *  other player there get the gain of the awake Fairy. Each of them reads it in its last action. */
const fairyEncounter = (className: FairyClassName): ClassHandler => (ctx) => {
	if (ctx.colocated.length === 0) return;
	for (const player of [ctx.player, ...ctx.colocated]) {
		const lines: string[] = [];
		const forPlayer =
			player === ctx.player
				? { ...ctx, log: lines }
				: buildEffectContext({
						state: ctx.state,
						seat: player.playerColor,
						player,
						trigger: ctx.trigger,
						log: lines,
						traitCount: 0,
						catalog: ctx.catalog
					});
		FAIRY_GIFTS[className](forPlayer);
		if (lines.length === 0) continue;
		const mine = player === ctx.player;
		for (const line of lines) ctx.log.push(`${className} — ${mine ? 'You' : nameOf(player)}: ${line}`);
		const told = lines.map((line) => (mine ? `${className}: ${line}` : `${className} of ${nameOf(ctx.player)} in your location: ${line}`));
		player.lastAction = player.lastAction
			? { ...player.lastAction, log: [...player.lastAction.log, ...told] }
			: { key: 'fairy_gift', label: mine ? className : `${className} (${nameOf(ctx.player)})`, log: told };
	}
};

export const decisions: ClassDecisions = {
	/** The card of the old text (a split of Enchanted Attack Dice and Max Barrier). No new card of
	 *  this kind is made since 26 December 2026; one still open in a running game resolves as it did. */
	[FAIRY_AWAKEN_KIND](ctx, optionId) {
		const match = /^split:(\d+):(\d+)$/.exec(optionId);
		if (!match) return;
		const total = Number(match[1]);
		const barrier = Math.min(Number(match[2]), total);
		if (barrier > 0) runAction(ctx, { kind: 'gainMaxBarrier', amount: barrier });
		if (total - barrier > 0) runAction(ctx, { kind: 'gainAttackDice', tier: FAIRY_DICE_TIER, amount: total - barrier });
	}
};

/** The class module of one Fairy class (abilities.ts registers the three names). */
export function fairyModule(className: FairyClassName): ClassModule {
	return { ability: [{ on: 'locationPhase', run: fairyEncounter(className) }] satisfies ClassAbility[], decisions };
}
