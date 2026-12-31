import { test, expect } from '@playwright/test';
import { testMonsterCard } from '../src/lib/play/testing/monsterCards';
import type { CombatState } from '../src/lib/play/types';
import faces from '../src/lib/components/play2d/pieces/monsterCardFaces.json' with { type: 'json' };

const fixtures = '/e2e/stage-fixtures.ts';

test.beforeEach(async ({ page }) => {
	await page.goto('/play');
	await expect(page.getByTestId('play-home')).toHaveAttribute('data-hydrated', 'true');
});

test('printed monster decks show personal kills, remaining cards and the current debuff', async ({
	page
}) => {
	await page.evaluate(async (path) => (await import(path)).showAbyssTable(true), fixtures);
	await page.getByTestId('abyss-draw-stack').click();
	const picker = page.getByRole('group', { name: 'Monster decks' });
	await expect(picker).toBeVisible();
	await expect(page.getByTestId('pass-blocked')).toHaveCount(0);
	await expect(page.getByTestId('pass-turn')).toHaveCount(0);
	for (const [i, numeral] of ['I', 'II', 'III'].entries()) {
		const deck = page.getByTestId('monster-difficulty-' + (i + 1));
		await expect(deck).toHaveAccessibleName(
			new RegExp('Difficulty ' + numeral + ' deck,.*Barrier')
		);
		const progress = deck.getByTestId('deck-progress-' + (i + 1));
		await expect(progress.locator(':scope > span')).toHaveText([
			['2 kills · 3 left', '1 kill · 7 left', '0 kills · 8 left'][i],
			['Only 1 Arcane Abyss Summon. No VP.', 'No debuff', 'Corrupt: You deal 2 less damage.'][i]
		]);
		await expect(deck).toHaveAccessibleName(i === 1 ? /No debuff/ : /Debuff active/);
		const back = deck.locator('.face.back img');
		await expect(back).toHaveAttribute(
			'src',
			'/monster-cards/difficulty-' + (i + 1) + '-back.webp?v=3'
		);
		await expect
			.poll(() => back.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]))
			.toEqual([660, 1140]);
	}
	await expect(picker.locator('.back-numeral')).toHaveCount(0);
	await expect(page.getByTestId('monster-permanent').locator('.deck-state')).toHaveCount(0);
	// At tablet widths a two-line phase bar replaces the compact round banner.
	// Neither may cover the deck instruction or the controls in a short window.
	for (const [width, height] of [[844, 390], [640, 360], [568, 320]]) {
		await page.setViewportSize({ width, height });
		await expect.poll(() => page.getByTestId('main-scene-instruction').evaluate((title) => {
			const header = document.querySelector('.nav-bar')!;
			const buttons = header.querySelector('.nav-controls')!.getBoundingClientRect();
			return title.getBoundingClientRect().top >= header.getBoundingClientRect().bottom - 1 &&
				Array.from(header.querySelectorAll('.phase-bar, .banner')).every((v) =>
					v.getBoundingClientRect().right <= buttons.left + 1
				);
		})).toBe(true);
	}
	for (const card of await picker.getByRole('button').all()) {
		await expect(card).toBeInViewport({ ratio: 0.99 });
		await card.click({ trial: true });
	}
	const cells = picker.locator('[data-testid^="deck-progress-"]');
	await expect
		.poll(() =>
			cells.evaluateAll((items) => {
				const boxes = items.map((el) => el.getBoundingClientRect());
				return (
					boxes.length === 3 &&
					boxes.every(
						(r, i) =>
							r.left >= 0 && r.right <= innerWidth && (i === 0 || r.left >= boxes[i - 1].right)
					)
				);
			})
		)
		.toBe(true);
	await page.getByTestId('abyss-back').click();
	await expect(page.getByTestId('abyss-draw-stack')).toBeVisible();
	await expect(page.getByTestId('pass-turn')).toBeEnabled();
});

for (const touch of [false, true]) {
	test.describe(`standings on ${touch ? 'touch' : 'desktop'}`, () => {
		test.use({ hasTouch: touch });
		test('the full boss name, rewards, ten Barrier pips and summon action fit', async ({
			page
		}) => {
			const [id, face] = Object.entries(faces.cards).find(
				([, card]) => card.name === 'Arcane Synthesizer'
			)!;
			const card = testMonsterCard(null, {
				id,
				name: face.name,
				difficulty: 3,
				hp: 13,
				maxHp: face.barrier,
				damage: face.damage,
				rewardTrack: face.rewards
			});
			await page.evaluate(
				async ({ fixtures, card }) =>
					(await import(fixtures)).showAbyssTable(false, undefined, card),
				{ fixtures, card }
			);
			const board = page.getByTestId('leaderboard');
			const summon = page.getByTestId('interaction-0');
			await expect(summon).toContainText('uses your battle action');
			await expect(board.locator('.boss-name')).toHaveText(face.name);
			await expect(board.locator('.bounty-ic')).toHaveCount(face.rewards.length);
			await expect(page.getByTestId('lb-row-Red').locator('.pot')).toHaveCount(10);
			await page.evaluate(() => document.fonts.ready.then(() => true));
			for (const [width, height] of touch
				? [
						[844, 390],
						[568, 320]
					]
				: [
						[1440, 900],
						[1024, 768]
					]) {
				await page.setViewportSize({ width, height });
				await expect(board).toBeVisible();
				for (const id of ['abyss-draw-stack', 'monster-hand-0']) {
					await expect(page.getByTestId(id).locator('.labels')).toBeInViewport({
						ratio: 0.98,
						timeout: 3000
					});
				}
				await expect(summon).toBeInViewport({ ratio: 0.99, timeout: 3000 });
				await expect
					.poll(
						() =>
							summon.evaluate((button) => {
								const stage = button.closest('.stage-cell')!.getBoundingClientRect();
								const box = button.getBoundingClientRect();
								return (
									box.width > 0 &&
									box.height >= 44 &&
									box.left >= stage.left - 1 &&
									box.right <= stage.right + 1 &&
									button.scrollWidth <= button.clientWidth + 1
								);
							}),
						{ timeout: 3000 }
					)
					.toBe(true);
				await expect
					.poll(
						() =>
							board.evaluate((el) => {
								const col = el.closest('.players-col')!.getBoundingClientRect();
								const parts = el.querySelectorAll<HTMLElement>(
									'.boss-name, .chip, .bounty-label, .bounty-ic, .pot, .pts, .atk, .av, .lives'
								);
								return Array.from(parts)
									.filter((part) => {
										const box = part.getBoundingClientRect();
										return (
											box.left < col.left - 1 ||
											box.right > col.right + 1 ||
											part.scrollWidth > part.clientWidth + 1
										);
									})
									.map((part) => part.classList[0]);
							}),
						{ timeout: 3000 }
					)
					.toEqual([]);
			}
		});
	});
}

test('the viewed Guardian ability stays beside status, including on a short phone', async ({
	page
}) => {
	await page.evaluate(async (path) => (await import(path)).showAbyssTable(), fixtures);
	for (const [seat, name, rule, status] of [
		['Red', 'Petra', 'Great Plains', 'Pure'],
		['Blue', 'Nox', 'steal 1 VP', 'Corrupt'],
		['Orange', 'Pip', 'You do not need to be Good to use the abilities of your Heroes', 'Pure']
	]) {
		await page.getByTestId('lb-row-' + seat).click();
		const ability = page.getByTestId('profile-ability');
		await expect(ability).toContainText(name);
		await expect(ability).toContainText(rule);
		await expect(page.getByTestId('profile-status')).toHaveText(status);
		for (const [width, height] of [
			[1440, 900],
			[844, 390],
			[568, 320]
		]) {
			await page.setViewportSize({ width, height });
			await expect
				.poll(() =>
					ability.evaluate((el) => {
						const a = el.getBoundingClientRect();
						const s = document
							.querySelector('[data-testid="profile-status"]')!
							.getBoundingClientRect();
						const frame = el.closest('[data-testid="composition-stage"]')!.getBoundingClientRect();
						const stats = el.closest('[data-testid="scout-combat-stats"]')!;
						return (
							a.left >= s.right &&
							a.top < s.bottom &&
							a.bottom > s.top &&
							a.right <= frame.right + 1 &&
							a.bottom <= frame.bottom + 1 &&
							s.left >= frame.left &&
							stats.scrollWidth <= stats.clientWidth + 1 &&
							el.scrollHeight <= el.clientHeight + 1
						);
					})
				)
				.toBe(true);
		}
	}
	await page.getByTestId('history-tab').click();
	await expect(page.getByTestId('profile-ability')).toHaveCount(0);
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
	const [id, face] = Object.entries(faces.cards).find(([, card]) => card.name === 'Arcane Synthesizer')!;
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
	await expect(order).toContainText('Mystic (2) reroll · miss');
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
		'You and Arcane Synthesizer have the same initiative (0 against 0) — you attack at the same time.',
		'You roll 7 attack dice for 14 damage.',
		'Arcane Synthesizer: you are Fallen — you deal 5 less damage to it (14 becomes 9).'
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
		// WebKit can abort decode() if the lazy image has a src attribute but
		// hasn't selected that resource yet. Wait for the expected file, not a
		// timer; a broken image or a fallback to different artwork must fail.
		const image = card.locator('img');
		await expect
			.poll(() =>
				image.evaluate((el: HTMLImageElement) =>
					el.complete && el.naturalWidth > 0 && el.naturalHeight > 0 ? el.currentSrc : ''
				)
			)
			.toMatch(new RegExp(path + '$'));
		await image.evaluate((el: HTMLImageElement) => el.decode());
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

test('Great Plains shows one price for separate actions and asks for the chosen runes', async ({
	page
}) => {
	await page.evaluate(
		async (path) => (await import(path)).showAbyssTable(true, { runes: 4 }),
		fixtures
	);
	const t = (key: string) => page.getByTestId(key);
	await expect(t('plains-trade')).toContainText('2 runes for both');
	await expect(t('plains-draw')).toBeEnabled();
	await expect(t('plains-fight')).toBeDisabled();
	await expect(t('plains-fight')).toContainText('Draw a monster first');
	await expect(t('interaction-0')).toBeVisible();
	await t('plains-draw').click();
	await expect(t('abyss-draw-stack')).toHaveCount(0);
	await expect(t('deck-progress-3')).toContainText('Corrupt: You deal 2 less damage.');
	await t('monster-difficulty-3').click();
	await expect(t('plains-payment')).toContainText('Corrupt: You deal 2 less damage.');
	await expect(t('pass-blocked')).toHaveCount(0);
	await expect(t('plains-confirm')).toHaveAccessibleName(/Pay 2 & draw/i);
	await expect(t('plains-confirm')).toBeDisabled();
	await t('plains-rune-2').press('Space');
	await t('plains-rune-0').click();
	await expect(t('plains-rune-3')).toBeDisabled();
	await expect(t('plains-confirm')).toBeEnabled();
	await t('plains-rune-2').click();
	await expect(t('plains-confirm')).toBeDisabled();
	await t('plains-rune-3').click();
	await expect(t('plains-confirm')).toBeEnabled();
	await page.keyboard.press('Escape');
	await expect(t('monster-difficulty-3')).toBeEnabled();
	await t('abyss-back').click();
	await expect(t('plains-draw')).toBeEnabled();
	await expect(t('pass-turn')).toBeEnabled();
});

test('Great Plains keeps each unused action paid on a restored board, even with no runes', async ({
	page
}) => {
	const t = (key: string) => page.getByTestId(key);
	await page.evaluate(
		async (path) =>
			(await import(path)).showAbyssTable(false, {
				runes: 0,
				hand: true,
				fights: 1
			}),
		fixtures
	);
	await expect(t('plains-draw')).toBeDisabled();
	await expect(t('plains-fight')).toContainText('Paid');
	await t('plains-fight').click();
	await expect(t('plains-confirm')).toBeEnabled();
	await expect(t('plains-confirm')).toHaveAccessibleName(/^Fight$/i);
	await expect(t('plains-payment')).toContainText('Already paid');
	await expect(page.locator('[data-testid^="plains-rune-"]')).toHaveCount(0);
	await page.evaluate(
		async (path) =>
			(await import(path)).showAbyssTable(false, {
				runes: 0,
				hand: true,
				draws: 1,
				spent: true
			}),
		fixtures
	);
	await expect(t('plains-fight')).toBeDisabled();
	await expect(t('plains-draw')).toContainText('Paid');
	await t('plains-draw').click();
	await expect(t('abyss-stage')).toContainText('Draw paid');
	await expect(t('monster-difficulty-1')).toBeEnabled();
	await expect(t('monster-permanent')).toBeDisabled();
});

test.describe('Great Plains touch targets', () => {
	test.use({ hasTouch: true, viewport: { width: 568, height: 320 } });
	test('exactly two runes are shown preselected, never silently spent', async ({ page }) => {
		await page.evaluate(
			async (path) =>
				(await import(path)).showAbyssTable(false, {
					runes: 2,
					hand: true
				}),
			fixtures
		);
		const t = (key: string) => page.getByTestId(key);
		await page.locator('html').evaluate((el) => el.setAttribute('data-text-scale', '130'));
		for (const name of ['plains-draw', 'plains-fight', 'interaction-0']) {
			await expect(t(name)).toBeInViewport({ ratio: 0.99 });
			await t(name).tap({ trial: true });
		}
		await t('plains-fight').tap();
		await expect(t('plains-confirm')).toHaveAccessibleName(/Pay 2 & fight/i);
		for (const name of ['plains-rune-0', 'plains-rune-1', 'plains-confirm', 'plains-back']) {
			await expect(t(name)).toBeInViewport({ ratio: 0.99 });
			await t(name).tap({ trial: true });
		}
		await expect(t('plains-rune-1')).toHaveAttribute('aria-pressed', 'true');
		await t('plains-rune-1').tap();
		await expect(t('plains-confirm')).toBeDisabled();
		await t('plains-back').tap();
		await t('plains-draw').tap();
		await t('monster-difficulty-1').tap();
		await expect(t('plains-confirm')).toBeEnabled();
		await expect(t('plains-rune-0')).toHaveAttribute('aria-pressed', 'true');
		await expect(t('plains-rune-1')).toHaveAttribute('aria-pressed', 'true');
	});
});

test.describe('combat on a short phone', () => {
	test.use({ hasTouch: true, viewport: { width: 568, height: 320 } });

	test('a swipe or wheel over the fight scrolls the log, not the world', async ({
		page,
		browserName
	}) => {
		await page.evaluate(async (path) => {
			await (await import(path)).showEncounter('scroll', 'Red', 'long', [
				'Red rolls the initiative die: 1 (Pure is on sides 1 to 8 of 12) — shows Pure, 1 initiative.',
				'Blue rolls the initiative die: 3 (Pure is on sides 1 to 8 of 12) — shows Pure, 1 initiative.',
				...Array(12).fill('Both sides attack.')
			]);
		}, fixtures);
		const panel = page.getByTestId('combat-overlay');
		const next = page.getByTestId('combat-continue');
		await page.getByTestId('combat-show-all').tap();
		await expect(panel.locator('.die-face')).toHaveCount(2);
		const bolts = panel.locator('.initiative-bolt');
		await expect(bolts).toHaveCount(4);
		for (const bolt of await bolts.all()) await expect(bolt).toBeInViewport({ ratio: 0.99 });
		await expect(panel).toContainText('shows your bolt: 1 initiative');
		await expect(panel).toHaveCSS('opacity', '1');
		const { x, y, distance } = await panel.evaluate((el) => {
			const r = el.getBoundingClientRect();
			return { x: r.x + r.width / 2, y: r.y + r.height * 0.8, distance: r.height / 2 };
		});
		// Programmatic scrolling would pass even if the board swallowed every input.
		if (browserName === 'chromium') {
			// A tap during a native fling can stop scrolling instead of clicking.
			// Observe the actual end of this gesture before testing the one-tap
			// dismissal below. Do not synthesize a click or retry the tap.
			const gesture = await panel.evaluateHandle((el) => {
				const state = { settled: false };
				el.addEventListener('scrollend', () => (state.settled = true), { once: true });
				return state;
			});
			const session = await page.context().newCDPSession(page);
			try {
				for (let i = 0; i <= 8; i++) {
					await session.send('Input.dispatchTouchEvent', {
						type: i === 0 ? 'touchStart' : 'touchMove',
						touchPoints: [{ x, y: y - (i * distance) / 8 }]
					});
				}
				await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
				await expect
					.poll(() => gesture.evaluate((g) => g.settled), { timeout: 3000 })
					.toBe(true);
			} finally {
				await session.detach();
				await gesture.dispose();
			}
		} else {
			await page.mouse.move(x, y);
			await page.mouse.wheel(0, distance);
		}
		await expect
			.poll(() => panel.evaluate((el) => el.scrollTop), { timeout: 3000 })
			.toBeGreaterThan(0);
		expect(await page.evaluate(() => window.scrollY)).toBe(0);
		await expect(next).toBeInViewport({ ratio: 0.99 });
		await next.tap();
		await expect(panel).toHaveCount(0);
		await expect(page.getByTestId('lb-row-Red')).toBeVisible();
	});
});
