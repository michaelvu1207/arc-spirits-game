import { nextId } from './rng';
import {
	MAX_ATTACK_DICE,
	type DiceTier,
	type PendingDecision,
	type PrivatePlayerState,
	type PublicGameState
} from './types';

export const DICE_REPLACEMENT_KIND = 'replaceAttackDice';
type Pool = Pick<PrivatePlayerState, 'attackDice' | 'navigationPowerTemporaryDice'>;
type Pending = Pick<PrivatePlayerState, 'pendingDecisions'>;

export function pendingDiceReplacement(player?: Pending | null): PendingDecision | undefined {
	return player?.pendingDecisions?.find((d) => d.kind === DICE_REPLACEMENT_KIND && d.incomingDice);
}

/** Borrowed combat bonuses never occupy a permanent slot. Identical dice are interchangeable. */
export function replaceableDice(player: Pool, tier: DiceTier) {
	return player.attackDice.filter(
		(d) => d.tier !== tier && !player.navigationPowerTemporaryDice?.includes(d.instanceId)
	);
}

export function permanentDiceCount(player: Pool): number {
	if (!player.navigationPowerTemporaryDice?.length) return player.attackDice.length;
	return player.attackDice.filter(
		(d) => !player.navigationPowerTemporaryDice?.includes(d.instanceId)
	).length;
}

function describe(offer: PendingDecision) {
	const { tier, count } = offer.incomingDice!;
	offer.prompt = `Attack dice full (${MAX_ATTACK_DICE}). Gained ${count} ${tier} ${count === 1 ? 'die' : 'dice'}. Choose dice to replace or keep your pool.`;
}

/** One choice per incoming tier, not one per die. Merely opening a choice must
 * not change the next draw or roll, so its id does not consume the game's RNG. */
export function offerDiceReplacement(
	state: PublicGameState,
	player: PrivatePlayerState,
	tier: DiceTier,
	overflow: number
): boolean {
	if (state.status !== 'active' || overflow <= 0 || !replaceableDice(player, tier).length)
		return false;
	const queue = (player.pendingDecisions ??= []);
	const same = queue.find((d) => d.kind === DICE_REPLACEMENT_KIND && d.incomingDice?.tier === tier);
	if (same?.incomingDice) {
		same.incomingDice.count += overflow;
		describe(same);
	} else {
		const offer: PendingDecision = {
			id: `dice-${player.playerColor}-${state.round}-${state.revision}-${tier}-${queue.length}`,
			source: 'class',
			kind: DICE_REPLACEMENT_KIND,
			sourceLabel: 'Attack dice',
			incomingDice: { tier, count: overflow },
			prompt: '',
			options: [
				{ id: 'keep', label: 'Keep my dice' },
				{ id: 'replace', label: `Replace with ${tier} dice` }
			]
		};
		describe(offer);
		queue.push(offer);
	}
	player.phaseReady = false;
	return true;
}

/** An unanswered offer keeps the existing pool; never swap on the player's behalf. */
export function keepPendingDice(player: PrivatePlayerState) {
	if (pendingDiceReplacement(player)) {
		player.pendingDecisions = player.pendingDecisions.filter(
			(d) => d.kind !== DICE_REPLACEMENT_KIND
		);
	}
}

/** A swap is neither a discard-cost payment nor a second gain. Replace in place:
 * the player stays at ten even for effects that check the number of dice. */
export function replaceAttackDice(
	state: PublicGameState,
	player: PrivatePlayerState,
	tier: DiceTier,
	ids: string[]
) {
	const removed = new Set(ids);
	for (let i = 0; i < player.attackDice.length; i++) {
		if (removed.has(player.attackDice[i].instanceId)) {
			player.attackDice[i] = { instanceId: nextId(state.rng, 'die'), tier };
		}
	}
	if (player.sentinelDiscardIds?.length) {
		player.sentinelDiscardIds = player.sentinelDiscardIds.filter((id) => !removed.has(id));
	}
}

/** Another gain or upgrade in the same engine step may have made a queued swap moot. */
export function refreshDiceReplacements(player: PrivatePlayerState) {
	if (!pendingDiceReplacement(player)) return;
	player.pendingDecisions = player.pendingDecisions.filter(
		(d) =>
			d.kind !== DICE_REPLACEMENT_KIND ||
			(d.incomingDice && replaceableDice(player, d.incomingDice.tier).length > 0)
	);
	if (pendingDiceReplacement(player)) player.phaseReady = false;
}
