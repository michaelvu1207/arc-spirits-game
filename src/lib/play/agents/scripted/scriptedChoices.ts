/** Common decisions for the two offline sparring players. Consume the same
 * projected board and structured commands that the game gives the seat. */
import { CAPTAIN_KILL_KIND } from '../../effects/classes/captain';
import { RUNE_CHOICES, RUNE_CHOICE_KIND } from '../../effects/runeChoice';
import { MAX_BARRIER } from '../../effects/actions';
import { fairyUpgradeTargets } from '../../effects/classes/fairy';
import { PIXIA_GAIN_KIND, PIXIA_NAVIGATE_KIND } from '../../guardians';
import {
	monsterFightsLeft,
	monsterFightTradeAt,
	plainsFightCredit
} from '../../locationInteractions';
import { locationLabel } from '../../locations';
import {
	ALL_DESTINATIONS,
	MAX_ATTACK_DICE,
	RUNE_CARRY_LIMIT,
	type GameCommand,
	type PlayCatalog,
	type PlayerProjection,
	type SeatColor,
	type SpectatorProjection
} from '../../types';
import type { OfferedAction } from '../contract';
import { interactionsAt } from '../labels';

interface Board {
	me: PlayerProjection;
	view: SpectatorProjection;
	catalog: PlayCatalog;
}

/** Don't parse translated action labels or mistake a payment for a gain. */
export function locationChoice(
	s: Board,
	c: Extract<GameCommand, { type: 'resolveLocationInteraction' }>
) {
	const row = interactionsAt(s.catalog, s.me.navigationDestination ?? '').find(
		(r) => r.rowIndex === c.rowIndex
	);
	if (!row) return;
	const gain = row.gains[0];
	if (gain?.type === 'action') return { action: gain.action, cost: row.cost.length };
	const item =
		gain?.type === 'chooseRune'
			? gain.options[c.choices?.[0] ?? 0]
			: gain?.type === 'rune'
				? gain.rune
				: null;
	if (item?.type === 'augment') return { augment: item.name, cost: row.cost.length };
}

/** Each Great Plains payment buys a draw AND a fight. Restore before buying a
 * draw, and don't buy another while we still have a fight and no draw credit. */
export function deferPaidDraw(s: Board, actions: OfferedAction[]): boolean {
	if (!monsterFightTradeAt(s.catalog.locations, s.me.navigationDestination)) return false;
	const credit = plainsFightCredit(s.me, s.view.round);
	// A fight-first payment leaves a free draw, even with no battle actions.
	// Buying a new pair then would waste the fight, which expires this round.
	if (credit.draws > 0) return false;
	return (
		monsterFightsLeft(s.me, true, s.view.round) <= 0 ||
		credit.fights > 0 ||
		actions.some(
			({ command }) =>
				command.type === 'resolveLocationInteraction' &&
				locationChoice(s, command)?.action === 'rest'
		)
	);
}

/** Resolve the benefits the fixed builds can actually use, not a blanket decline. */
export function bonusChoice<T extends Board>(
	s: T,
	c: Extract<GameCommand, { type: 'resolveDecision' }>,
	canUseAugment: () => boolean,
	project: (partner: SeatColor) => T,
	value: (board: T, destination: string) => number
) {
	const kind = s.me.pendingDecisions?.find((d) => d.id === c.decisionId)?.kind;
	const id = c.optionId;
	if (kind === 'healerRestore' && id === 'yes' && s.me.barrier < s.me.maxBarrier)
		return { score: 20, why: 'repair broken Barrier before a fight' };
	if (kind === CAPTAIN_KILL_KIND && id === 'augment' && canUseAugment())
		return { score: 3, why: 'claim a build augment' };
	if (kind === CAPTAIN_KILL_KIND || kind === RUNE_CHOICE_KIND) {
		if (
			RUNE_CHOICES.some(([rune]) => rune === id) &&
			s.me.mats.filter((m) => m.hasRune).length < RUNE_CARRY_LIMIT
		)
			return { score: 2, why: 'claim a rune for trades' };
	}
	if (kind === PIXIA_GAIN_KIND) {
		// Take useful bonuses before fighting. At the cap, a Barrier token
		// repairs one broken token; a Basic die can't improve a full pool.
		const [weakest] = fairyUpgradeTargets(s.me);
		if (id === 'upgrade' && weakest)
			return { score: weakest.tier === 'enchanted' ? 23 : 20, why: 'upgrade the weakest die' };
		if (id === 'barrier' && s.me.barrier < MAX_BARRIER)
			return { score: 22, why: 'gain an intact Barrier token' };
		if (id === 'die' && s.me.attackDice.length < MAX_ATTACK_DICE)
			return { score: 21, why: 'gain a Basic die' };
		return { score: id === 'no' ? 0.5 : -1, why: 'no useful gain' };
	}
	if (kind === PIXIA_NAVIGATE_KIND) {
		// Predict from the partner's public build. Never inspect a secret destination.
		const partner = s.view.activeSeats.find((seat) => id === `with:${seat}`);
		if (!partner || !s.view.players[partner]) return { score: -1, why: 'unknown partner' };
		const other = project(partner);
		const [likely] = ALL_DESTINATIONS.map((dest) => ({ dest, score: value(other, dest) })).sort(
			(a, b) => b.score - a.score
		);
		return {
			score: value(s, likely.dest),
			why: `follow ${partner}: expect ${locationLabel(likely.dest)}`
		};
	}
}
