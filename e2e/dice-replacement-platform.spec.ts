import { expect, test, type Page } from '@playwright/test';
import type { GamePhase } from '../src/lib/play/types';

const fixtures = '/e2e/dice-replacement-fixture.ts';

async function show(page: Page, count: number, boardPhase?: GamePhase) {
	await page.goto('/play');
	await expect(page.getByTestId('play-home')).toHaveAttribute('data-hydrated', 'true');
	await page.evaluate(
		async ({ fixtures, count, boardPhase }) =>
			(await import(fixtures)).showOffer(count, boardPhase),
		{ fixtures, count, boardPhase }
	);
	const offer = page.getByRole('region', { name: 'Replace attack dice' });
	await expect(offer).toHaveCount(1);
	await expect(
		offer.getByRole('group', { name: 'Your attack dice' }).getByRole('button')
	).toHaveCount(10);
	return offer;
}

function result(page: Page) {
	return page.evaluate(async (path) => (await import(path)).result(), fixtures);
}

test('one click swaps the chosen die; the next offer can be declined with the keyboard', async ({
	page
}) => {
	const offer = await show(page, 1);
	await expect(offer).toContainText('1 new Arcane die');
	await expect(offer).toHaveAccessibleDescription('1 new Arcane die Tap a die to replace it.');
	await expect(offer).not.toContainText('2 new Enchanted dice');
	await expect(offer.getByRole('button', { name: /^Replace$/i })).toHaveCount(0);
	const same = offer.getByRole('button', { name: 'Arcane die 5, already Arcane' });
	await expect(same).toBeDisabled();
	await expect(offer.locator('.offer img')).toHaveAttribute(
		'src',
		(await same.locator('img').getAttribute('src'))!
	);
	const second = offer.getByRole('button', { name: 'Replace Basic die 2 with Arcane' });
	await expect(second).not.toHaveAttribute('aria-pressed');
	await second.click();
	await expect(offer).toContainText('2 new Enchanted dice');
	const beforeKeep = await result(page);
	expect(beforeKeep.moves).toEqual([{ optionId: 'replace', selectedInstanceIds: ['die-2'] }]);
	expect(beforeKeep.dice).toHaveLength(10);
	expect(beforeKeep.dice).toContainEqual({ instanceId: 'die-1', tier: 'basic' });
	expect(beforeKeep.dice[1].tier).toBe('arcane');
	await offer.getByRole('button', { name: /Keep my dice/i }).press('Enter');
	await expect(offer).toHaveCount(0);
	const afterKeep = await result(page);
	expect(afterKeep.moves[1]).toEqual({ optionId: 'keep' });
	expect(afterKeep.dice).toEqual(beforeKeep.dice);
});

test('multiple picks respect the maximum and clear if an upgrade changes a selected die', async ({
	page
}) => {
	const offer = await show(page, 2);
	await expect(offer).toContainText('Choose up to 2 dice to replace');
	const commit = offer.getByRole('button', { name: /^Replace( \d+)?$/i });
	await expect(commit).toBeDisabled();
	const one = offer.getByTestId('replace-die-die-1');
	const two = offer.getByTestId('replace-die-die-2');
	const three = offer.getByTestId('replace-die-die-3');
	await one.press('Space');
	await two.press('Enter');
	await expect(one).toHaveAttribute('aria-pressed', 'true');
	await expect(commit).toHaveAccessibleName(/Replace 2/i);
	await expect(three).toBeDisabled();
	await page.evaluate(async (path) => (await import(path)).upgradeFirstDie(), fixtures);
	await expect(one).toHaveAccessibleName('Replace Enchanted die 1 with Arcane');
	await expect(commit).toBeDisabled();
	await expect(two).toHaveAttribute('aria-pressed', 'false');
	expect((await result(page)).moves).toEqual([]);
	await two.click();
	await three.click();
	await two.click();
	await expect(commit).toHaveAccessibleName(/Replace 1/i);
	await commit.click();
	await expect(offer).toContainText('2 new Enchanted dice');
	await expect(commit).toBeDisabled();
	expect((await result(page)).moves).toEqual([
		{ optionId: 'replace', selectedInstanceIds: ['die-3'] }
	]);
});

test.describe('touch', () => {
	test.use({ hasTouch: true, viewport: { width: 568, height: 320 } });

	test('two taps and one commit replace two dice; keeping ignores staged picks', async ({
		page
	}) => {
		const offer = await show(page, 2);
		await offer.getByTestId('replace-die-die-2').tap();
		await offer.getByTestId('replace-die-die-4').tap();
		await offer.getByRole('button', { name: /^Replace 2$/i }).tap();
		await expect(offer).toContainText('2 new Enchanted dice');
		await offer.getByTestId('replace-die-die-1').tap();
		await offer.getByRole('button', { name: /Keep my dice/i }).tap();
		await expect(offer).toHaveCount(0);
		expect((await result(page)).moves).toEqual([
			{ optionId: 'replace', selectedInstanceIds: ['die-2', 'die-4'] },
			{ optionId: 'keep' }
		]);
	});

	test('the board gives the dice sole ownership of the stage and ten usable targets', async ({
		page
	}, info) => {
		const offer = await show(page, 2, 'awakening');
		await expect(page.getByTestId('main-scene-instruction')).toHaveText(/Attack dice full/i);
		await expect(page.getByTestId('pass-turn')).toHaveCount(0);
		await expect(page.getByTestId('pass-blocked')).toHaveCount(0);
		await expect(page.getByTestId('awakening-actions')).toHaveCount(0);
		for (const [width, height] of [
			[568, 320],
			[844, 390],
			[1440, 900]
		]) {
			await page.setViewportSize({ width, height });
			await expect(offer).toBeInViewport({ ratio: 0.99 });
			await expect
				.poll(() =>
					offer.evaluate((el) => {
						const stage = el.closest('[data-testid="main-stage"]')!.getBoundingClientRect();
						return Array.from(el.querySelectorAll('button')).every((button) => {
							const box = button.getBoundingClientRect();
							return (
								box.width >= 44 &&
								box.height >= 44 &&
								box.left >= stage.left &&
								box.right <= stage.right &&
								box.top >= stage.top &&
								box.bottom <= stage.bottom
							);
						});
					})
				)
				.toBe(true);
			await page
				.getByTestId('main-stage')
				.screenshot({ path: info.outputPath(`dice-${width}.png`), animations: 'disabled' });
		}
	});

	test('a Benefits offer fits the shortest phone at 130% text', async ({ page }) => {
		const offer = await show(page, 2, 'benefits');
		await page.locator('html').evaluate((el) => el.setAttribute('data-text-scale', '130'));
		await expect
			.poll(() =>
				offer.evaluate(
					(el) => el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1
				)
			)
			.toBe(true);
		await offer.getByRole('button', { name: 'Replace Basic die 6 with Arcane' }).tap();
		await expect(offer.getByRole('button', { name: /^Replace 1$/i })).toBeEnabled();
		await expect(offer.getByRole('button', { name: /Keep my dice/i })).toBeInViewport({
			ratio: 0.99
		});
	});
});
