/** Vite-only Playwright fixtures. No test route, live room or changes to the play store. */
import { mount, unmount } from 'svelte';
import CombatOverlay from '../src/lib/components/play2d/stage/CombatOverlay.svelte';
import DrawTray from '../src/lib/components/play2d/stage/DrawTray.svelte';
import SummonFxLayer from '../src/lib/components/play2d/board/SummonFxLayer.svelte';
import { spiritImageMap } from '../src/lib/components/play2d/helpers';
import { getAssetState, loadAssets } from '../src/lib/stores/assetStore.svelte';
import { makePlayer } from '../src/lib/play/effects/classes/testHelpers';
import { BASE_RUNES } from '../src/lib/play/baseRunes';
import type { CombatState, MonsterState, SeatColor } from '../src/lib/play/types';

let dispose = () => {};

async function stage(width: number) {
	dispose();
	await loadAssets();
	const target = document.createElement('div');
	target.style.cssText = `position:fixed;inset:0;z-index:9990;display:grid;place-items:center;background:#10091c;grid-template-columns:min(${width}px,100%);grid-template-rows:minmax(0,1fr)`;
	document.body.append(target);
	return target;
}

/** The checked-in ML training catalog predates the live roster. Use the same
 * current artwork registry and playability filter as a new room. */
export async function showCurrentGuardians() {
	const { GUARDIAN_NAMES } = await import('../src/lib/play/guardianArt');
	const { playableGuardians } = await import('../src/lib/play/guardians');
	const { default: GuardianPicker } = await import('../src/lib/components/play2d/shell/GuardianPicker.svelte');
	const target = await stage(1440);
	const view = mount(GuardianPicker, {
		target,
		props: {
			open: true,
			guardians: playableGuardians([...GUARDIAN_NAMES]),
			onPick: (name: string) => { target.dataset.chosen = name; },
			onClose: () => {}
		}
	});
	dispose = () => {
		void unmount(view);
		target.remove();
	};
}

export async function showFight(combats: CombatState[]) {
	const target = await stage(560);
	const view = mount(CombatOverlay, { target, props: { combats, mySeat: 'Red' } });
	dispose = () => {
		void unmount(view);
		target.remove();
	};
}

/** A real player board at the Abyss, including both extremes of the status strip. */
export async function showAbyssTable(
	corrupt = false,
	plains?: {
		runes: number;
		hand?: boolean;
		draws?: number;
		fights?: number;
		spent?: boolean;
	},
	damagedBoss?: MonsterState
) {
	const { createLobbyState, buildSessionProjection } = await import('../src/lib/play/runtime');
	const { testMonsterCard } = await import('../src/lib/play/testing/monsterCards');
	const { default: GameBoard2D } =
		await import('../src/lib/components/play2d/board/GameBoard2D.svelte');
	const target = await stage(1440);
	const state = createLobbyState({ roomCode: 'DECKS', guardianNames: ['Petra', 'Nox', 'Pip'] });
	state.status = 'active';
	state.gameId = 'deck-print-check';
	state.round = 3;
	state.phase = 'location';
	state.revealedDestinations = true;
	state.activeSeats = ['Red', 'Blue', 'Orange'];
	state.players.Red = makePlayer({
		selectedGuardian: 'Petra',
		statusLevel: corrupt ? 2 : 0,
		statusToken: corrupt ? 'Corrupt' : 'Pure',
		difficulty1Kills: 2,
		difficulty2Kills: 1,
		difficulty3Kills: 0,
		navigationDestination: plains ? 'Forest Region' : 'Arcane Abyss',
		...(damagedBoss
			? { monsterHand: [damagedBoss], barrier: 10, maxBarrier: 10, victoryPoints: 28 }
			: {}),
		...(plains
			? {
					mats: Object.entries(BASE_RUNES)
						.slice(0, plains.runes)
						.map(([id, rune], i) => ({
							...rune,
							id,
							slotIndex: i + 1,
							type: 'rune' as const,
							hasRune: true
						})),
					monsterHand: plains.hand
						? [testMonsterCard(null, { name: 'Plains Beast', difficulty: 1 })]
						: [],
					actionsUsedThisRound: plains.spent ? ['combat'] : [],
					plainsFight: { round: state.round, draws: plains.draws ?? 0, fights: plains.fights ?? 0 }
				}
			: {}),
		attackDice: Array.from({ length: 10 }, (_, i) => ({ instanceId: 'die-' + i, tier: 'basic' })),
		phaseReady: false
	});
	state.players.Blue = makePlayer({
		playerColor: 'Blue',
		selectedGuardian: 'Nox',
		statusLevel: 2,
		statusToken: 'Corrupt',
		navigationDestination: 'Water Region'
	});
	state.players.Orange = makePlayer({ playerColor: 'Orange', selectedGuardian: 'Pip' });
	const member = {
		id: 'Red',
		role: 'player' as const,
		seatColor: 'Red' as const,
		displayName: 'Red'
	};
	const room = buildSessionProjection(state, member);
	room.monsterDecks = ([1, 2, 3] as const).map((difficulty, i) => ({
		difficulty,
		total: 8,
		count: [3, 7, 8][i],
		barrierMin: [2, 6, 30][i],
		barrierMax: [3, 7, 30][i],
		vpValues: [
			[2, 3],
			[4, 5],
			[8, 9]
		][i],
		summonMin: 0,
		summonMax: 1,
		extraRewards: []
	}));
	room.permanentMonster = testMonsterCard(null, {
		id: '8e51a0ab-5694-5ae9-b49c-18df94ba0e07',
		name: 'Abyss Lurker',
		permanent: true,
		hp: 1,
		maxHp: 1,
		damage: 3,
		rewardTrack: ['70792514-aa43-4526-a7a4-0f1e4ca55d71', '12ff8ffe-20cb-4a86-a493-5e4ff8b9dc3e']
	});
	const view = mount(GameBoard2D, { target, props: { room, member, assets: getAssetState() } });
	dispose = () => {
		void unmount(view);
		target.remove();
	};
}

/** Rebuild the real board with the same resolved encounter a reconnect would deliver. */
export async function showEncounter(
	gameId: string,
	seatColor: SeatColor,
	id: string,
	log: string[] = ['Both sides attack.']
) {
	const { installScrollLock } = await import('../src/lib/play/touchSurface');
	const { createLobbyState, buildSessionProjection } = await import('../src/lib/play/runtime');
	const { default: GameBoard2D } =
		await import('../src/lib/components/play2d/board/GameBoard2D.svelte');
	const target = await stage(1280);
	const state = createLobbyState({ roomCode: 'RELOAD', guardianNames: [] });
	state.status = 'active';
	state.gameId = gameId;
	state.round = 3;
	state.phase = 'location';
	state.revealedDestinations = true;
	state.activeSeats = ['Red', 'Blue'];
	for (const playerColor of state.activeSeats) {
		state.players[playerColor] = makePlayer({
			playerColor,
			navigationDestination: 'Water Region',
			phaseReady: true
		});
	}
	state.combats = [
		{
			id,
			kind: 'pvp',
			step: 'resolved',
			killed: false,
			monster: null,
			sides: state.activeSeats.map((seat) => ({
				seat,
				initiative: 1,
				rolled: true,
				damageDealt: 1
			})),
			log
		}
	];
	const member = { id: seatColor, role: 'player' as const, seatColor, displayName: seatColor };
	const room = buildSessionProjection(state, member);
	const view = mount(GameBoard2D, { target, props: { room, member, assets: getAssetState() } });
	const unlock = installScrollLock();
	dispose = () => {
		unlock();
		void unmount(view);
		target.remove();
	};
}

export async function showHeroes(abyss: boolean) {
	const target = await stage(1100);
	const assets = getAssetState().spiritAssets;
	const heroes = [...assets.values()].filter((spirit) => spirit.name.startsWith('Hero '));
	const sourceBag = abyss ? 'Arcane Abyss Bag' : 'Spirit World Bag';
	const player = makePlayer({
		handDraws: heroes.map(({ id, name }) => ({ id, guid: id, name, sourceBag })),
		pendingDraw: { sourceBag, drawCount: heroes.length, summonLimit: 2, summonedCount: 0 }
	});
	const fx = mount(SummonFxLayer, { target });
	const tray = mount(DrawTray, {
		target,
		props: {
			player,
			spiritImages: spiritImageMap(assets),
			fit: { width: 1080, height: 670 },
			onSummon: async () => {}
		}
	});
	dispose = () => {
		void unmount(tray);
		void unmount(fx);
		target.remove();
	};
	return heroes.map(({ game_print_image_path, back_side_export }) =>
		abyss ? back_side_export : game_print_image_path
	);
}
