/** Local Vite fixture: real offers, owner projection and reducer, no live room or play store. */
import { mount } from 'svelte';
import { fromStore, writable } from 'svelte/store';
import GameBoard2D from '../src/lib/components/play2d/board/GameBoard2D.svelte';
import DecisionCards from '../src/lib/components/play2d/stage/DecisionCards.svelte';
import { offerDiceReplacement } from '../src/lib/play/diceReplacement';
import { makePlayer } from '../src/lib/play/effects/classes/testHelpers';
import { EMPTY_CATALOG } from '../src/lib/play/effects/context';
import {
	applyGameCommand,
	buildSessionProjection,
	createLobbyState
} from '../src/lib/play/runtime';
import type {
	DiceTier,
	GamePhase,
	PublicGameState,
	SpectatorProjection
} from '../src/lib/play/types';
import { getAssetState, loadAssets } from '../src/lib/stores/assetStore.svelte';

const member = { id: 'Red', role: 'player', seatColor: 'Red', displayName: 'Red' } as const;
const tiers: DiceTier[] = [
	'basic',
	'basic',
	'enchanted',
	'exalted',
	'arcane',
	'basic',
	'enchanted',
	'enchanted',
	'exalted',
	'arcane'
];
const room = fromStore(writable<SpectatorProjection>());
const moves: { optionId: string; selectedInstanceIds?: string[] }[] = [];
let state: PublicGameState;

export function result() {
	return { moves, dice: state.players.Red!.attackDice };
}

/** The same die can be upgraded while the owner is choosing. */
export function upgradeFirstDie() {
	const player = state.players.Red!;
	player.attackDice = player.attackDice.map((die, i) =>
		i === 0 ? { ...die, tier: 'enchanted' } : die
	);
	room.current = buildSessionProjection(state, member);
}

export async function showOffer(count: number, boardPhase?: GamePhase) {
	await loadAssets();
	const assets = getAssetState();
	const target = document.createElement('div');
	target.style.cssText =
		'position:fixed;inset:0;z-index:9990;display:grid;place-items:center;background:#10091c';
	document.body.append(target);
	state = createLobbyState({ roomCode: 'DICE', guardianNames: ['Myrtle'] });
	state.status = 'active';
	state.gameId = 'dice-replacement';
	state.round = 3;
	state.phase = boardPhase ?? 'location';
	state.revealedDestinations = true;
	state.activeSeats = ['Red'];
	const player = makePlayer({
		navigationDestination: 'Water Region',
		attackDice: tiers.map((tier, i) => ({ instanceId: 'die-' + (i + 1), tier }))
	});
	state.players.Red = player;
	offerDiceReplacement(state, player, 'arcane', count);
	offerDiceReplacement(state, player, 'enchanted', 2);
	room.current = buildSessionProjection(state, member);

	if (boardPhase) {
		mount(GameBoard2D, { target, props: { room: room.current, member, assets } });
		return;
	}
	mount(DecisionCards, {
		target,
		props: {
			get myPlayer() {
				return room.current.players.Red!;
			},
			assets,
			testidPrefix: 'decision',
			onResolve(decisionId: string, optionId: string, selectedInstanceIds?: string[]) {
				moves.push({ optionId, selectedInstanceIds });
				const result = applyGameCommand(
					state,
					{ ...member, memberId: member.id },
					{ type: 'resolveDecision', decisionId, optionId, selectedInstanceIds },
					EMPTY_CATALOG
				);
				if (!result.ok) throw new Error(result.error.message);
				state = result.state;
				room.current = buildSessionProjection(state, member);
			}
		}
	});
}
