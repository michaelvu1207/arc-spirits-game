import { test, expect } from '@playwright/test';
import { testMonsterCard } from '../src/lib/play/testing/monsterCards';
import type { CombatState } from '../src/lib/play/types';
import faces from '../src/lib/components/play2d/pieces/monsterCardFaces.json' with { type: 'json' };

const fixtures = '/e2e/stage-fixtures.ts';

test.beforeEach(async ({ page }) => {
	await page.goto('/play');
	await expect(page.getByTestId('play-home')).toHaveAttribute('data-hydrated', 'true');
});

test('only a dismissed encounter stays closed on reload, scoped to its game and seat', async ({
	page
}) => {
	const render = async (game = 'first', seat = 'Red', combat = 'one') => {
		await expect(page.getByTestId('play-home')).toHaveAttribute('data-hydrated', 'true');
		await page.evaluate(
			async ({ fixtures, game, seat, combat }) => {
				await (await import(fixtures)).showEncounter(game, seat, combat);
			},
			{ fixtures, game, seat, combat }
		);
	};
	const encounter = page.getByTestId('combat-continue');
	await render();
	await expect(encounter).toBeVisible();
	// Losing the page before Continue must not silently consume the result.
	await page.reload();
	await render();
	await expect(encounter).toBeVisible();
	await encounter.click();
	await expect(encounter).toHaveCount(0);
	await page.reload();
	await render();
	await expect(page.getByTestId('stage-waiting')).toHaveCount(1);
	await expect(encounter).toHaveCount(0);
	for (const args of [
		['first', 'Blue', 'one'],
		['second', 'Red', 'one'],
		['first', 'Red', 'two']
	]) {
		await render(...args);
		await expect(encounter).toBeVisible();
	}
	// With storage denied, the player can still dismiss the result in this mount.
	await page.evaluate(() => {
		Object.defineProperty(window, 'sessionStorage', {
			get() {
				throw new DOMException('Blocked', 'SecurityError');
			}
		});
	});
	await render('blocked');
	await encounter.click();
	await expect(page.getByTestId('stage-waiting')).toHaveCount(1);
	await expect(encounter).toHaveCount(0);
});

test('a failed Mystic reroll does not turn a first strike into a tie', async ({ page }, info) => {
	const [id, face] = Object.entries(faces.cards).find(([, card]) => card.name === 'Moon Eater')!;
	const fight: CombatState = {
		id: 'stopped',
		kind: 'monster',
		step: 'resolved',
		killed: false,
		sides: [
			{
				seat: 'Red',
				initiative: 0,
				opponentInitiative: 1,
				rolled: false,
				damageDealt: 0,
				corrupted: true
			}
		],
		monster: testMonsterCard(null, {
			id,
			name: face.name,
			hp: 14,
			maxHp: face.barrier,
			damage: face.damage,
			difficulty: 3,
			rewardTrack: face.rewards
		}),
		monsterOutcome: {
			barrierBefore: 14,
			barrierLost: 0,
			reduction: 0,
			statusBefore: 'Corrupt',
			attackDice: 7,
			deflected: 0
		},
		log: [
			'You roll the initiative die: 9 (Corrupt is on sides 1 to 4 of 12) — does not show Corrupt.',
			'Mystic (2): the initiative dice that do not show the status are rolled again, once.',
			'You reroll the initiative die: 12 (Corrupt is on sides 1 to 4 of 12) — does not show Corrupt.',
			'You were corrupted before attacking, so you do not attack.'
		]
	};
	const group: CombatState = {
		id: 'group',
		kind: 'pvp',
		step: 'resolved',
		killed: false,
		log: [],
		monster: null,
		sides: [{ seat: 'Red', initiative: 1, rolled: true, damageDealt: 1 }]
	};
	const render = () =>
		page.evaluate(
			async ({ fixtures, fights }) => {
				await (await import(fixtures)).showFight(fights);
			},
			{ fixtures, fights: [group, fight] }
		);
	await render();
	const order = page.getByTestId('combat-initiative-dice');
	const damage = page.getByTestId('combat-damage');
	await expect(order).toContainText('Initiative 0–1 · Monster attacked first');
	await expect(order).toContainText('Mystic (2) reroll: 12 · miss');
	await expect(damage).toContainText('No attack');
	await expect(damage).toContainText('Monster Barrier 14 → 14');
	await expect(page.getByTestId('combat-overlay')).not.toContainText('at the same time');
	await page.getByTestId('combat-show-all').click();
	await page
		.getByTestId('combat-overlay')
		.screenshot({ path: info.outputPath('stopped.png'), animations: 'disabled' });
	fight.id = 'tie';
	Object.assign(fight.sides[0], {
		opponentInitiative: 0,
		rolled: true,
		damageDealt: 9,
		corrupted: false
	});
	Object.assign(fight.monsterOutcome!, { barrierLost: 9, reduction: 5, statusBefore: 'Fallen' });
	fight.monster!.hp = 5;
	fight.log = [
		'You and Moon Eater have the same initiative (0 against 0) — you attack at the same time.',
		'You roll 7 attack dice for 14 damage.',
		'Moon Eater: you are Fallen — you deal 5 less damage to it (14 becomes 9).'
	];
	await render();
	await expect(order).toContainText('Initiative 0–0 · Both attacked at the same time');
	await expect(damage).toContainText('9 attack damage');
	await expect(damage).toContainText('14 attack − 5 (Fallen)');
	await expect(damage).toContainText('Monster Barrier 14 → 5');
	// The original number is printed in the artwork. The live plate must fully
	// cover it or the monster will also appear to have its full 30 Barrier.
	const plate = page.getByTestId('monster-card-barrier-left');
	await expect(plate).toBeVisible();
	expect(
		await plate.evaluate((el: HTMLElement) => {
			// In card coordinates, not the rotating card's axis-aligned screen bounds.
			const print = el.parentElement!;
			return (
				el.offsetLeft <= print.offsetWidth * 0.17 &&
				el.offsetLeft + el.offsetWidth >= print.offsetWidth * 0.28 &&
				el.offsetTop <= print.offsetHeight * 0.13 &&
				el.offsetTop + el.offsetHeight >= print.offsetHeight * 0.175
			);
		})
	).toBe(true);
	await page.getByTestId('combat-show-all').click();
	await page
		.getByTestId('combat-overlay')
		.screenshot({ path: info.outputPath('tie.png'), animations: 'disabled' });
	fight.killed = true;
	fight.monster!.hp = 0;
	Object.assign(fight.monsterOutcome!, { barrierBefore: 5, barrierLost: 5 });
	await render();
	await expect(page.getByTestId('monster-card-barrier-left').locator('b')).toHaveText('0');
	await expect(damage).toContainText('Monster Barrier 5 → 0');
	await page
		.getByTestId('combat-overlay')
		.screenshot({ path: info.outputPath('defeated.png'), animations: 'disabled' });
});

test('Spirit World Heroes show front art on the card, aura and flight; Abyss stays face down', async ({
	page
}, info) => {
	const render = (abyss: boolean) =>
		page.evaluate(
			async ({ fixtures, abyss }) =>
				(await import(fixtures)).showHeroes(abyss) as Promise<string[]>,
			{ fixtures, abyss }
		);
	const fronts = await render(false);
	const cards = page.getByTestId('draw-card');
	expect(fronts.length).toBeGreaterThan(0);
	await expect(cards).toHaveCount(fronts.length);
	for (const [i, path] of fronts.entries()) {
		const card = cards.nth(i);
		await expect(card.locator('img')).toHaveAttribute('src', new RegExp(path + '$'));
		await expect(card).toHaveAttribute('style', new RegExp(path));
		await card.locator('img').evaluate((el: HTMLImageElement) => el.decode());
	}
	await page
		.getByTestId('draw-tray')
		.screenshot({ path: info.outputPath('heroes.png'), animations: 'disabled' });
	const flyer = await cards.first().evaluate(async (node) => {
		node.click();
		await Promise.resolve();
		return document.querySelector<HTMLImageElement>('.flyer img')?.src;
	});
	expect(flyer?.endsWith(fronts[0])).toBe(true);
	const backs = await render(true);
	for (const [i, path] of backs.entries()) {
		expect(path).not.toBe(fronts[i]);
		await expect(cards.nth(i).locator('img')).toHaveAttribute('src', new RegExp(path + '$'));
	}
});
