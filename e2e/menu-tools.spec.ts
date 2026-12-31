import { expect, test } from '@playwright/test';

test.describe('menu tools remain useful without live season data', () => {
	test.beforeEach(async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.addInitScript(() => localStorage.setItem('asp:splat-quality', '"off"::v1'));
	});

	test('menu destinations use distinct icons and render recoverable states', async ({ page }) => {
		await page.goto('/play');

		for (const testId of ['solo-play', 'play-open', 'play-versions']) {
			const destination = page.getByTestId(testId);
			await expect(destination).toBeVisible();
			await expect(destination.locator('svg')).toHaveCount(1);
		}

		// Only the local explorer still serves these separate tools. The
		// main game must never strand the player on one of its retired pages.
		if (process.env.PUBLIC_ARC_LOCAL_EXPLORER !== '1') {
			for (const path of ['/play/ranked', '/play/builder', '/play/champions']) {
				await expect(page.locator('a[href="' + path + '"]')).toHaveCount(0);
				expect((await page.request.get(path)).status()).toBe(404);
			}
			return;
		}
		const rankedResponse = await page.goto('/play/ranked');
		expect(rankedResponse?.status()).toBe(200);
		await expect(page.getByRole('heading', { name: /Ranked/ }).first()).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Leaderboard' })).toBeVisible();

		await page.goto('/play/builder');
		await expect(page.getByTestId('builder-root')).toHaveAttribute('data-restored', 'true');
		await expect(page.getByTestId('builder-bundled-roster')).toBeVisible();
		await expect(page.getByTestId('builder-catalog')).toBeVisible();
		await page.getByTitle('Hero Captain').press('Enter');
		await expect(page.getByTestId('builder-team-count')).toHaveText('1/7');

		await page.goto('/play/champions');
		await expect(page.getByRole('heading', { name: 'Ranked Ladder' })).toBeVisible();
		const hallState = page
			.getByTestId('hall-unavailable-state')
			.or(page.getByText('No ranked games yet'))
			.or(page.getByRole('heading', { name: 'Standings' }));
		await expect(hallState.first()).toBeVisible();
	});

	test('the menu shares gameplay controls and the profile opens the account route', async ({
		page
	}, testInfo) => {
		const expectFlatShape = async (selector: string) => {
			const style = await page
				.locator(selector)
				.first()
				.evaluate((element) => {
					const computed = getComputedStyle(element);
					return {
						borderRadius: computed.borderRadius,
						backgroundImage: computed.backgroundImage,
						clipPath: computed.clipPath
					};
				});
			expect(style.borderRadius).toBe('0px');
			expect(style.backgroundImage).toBe('none');
			expect(style.clipPath).not.toBe('none');
		};

		await page.goto('/play');
		await expect(page.getByRole('link', { name: /Solo Play/ })).toBeVisible();
		await expect(page.getByTestId('play-home')).toHaveAttribute('data-hydrated', 'true');
		await expect(page.getByTestId('solo-play')).toHaveClass(/game-btn amber/);
		await expect(page.getByTestId('play-open')).toHaveClass(/game-btn ghost/);
		await page.screenshot({ path: testInfo.outputPath('main-menu.png'), fullPage: true });

		const settings = page.getByTestId('menu-settings');
		await settings.press('Enter');
		await expect(page.getByTestId('menu-settings-panel')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(settings).toBeFocused();

		const trigger = page.getByTestId('profile-dock');
		await trigger.press('Enter');
		const profile = page.getByRole('dialog', { name: 'Your profile' });
		await expect(profile).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(profile).toHaveCount(0);
		await expect(trigger).toBeFocused();
		await trigger.click();
		await profile.getByRole('button', { name: /sign in \/ create account/i }).click();
		await expect(page).toHaveURL(/\/account$/);
		const accountSurface = page.locator('.card').first();
		await expect(accountSurface).toBeVisible();
		const accountTitle = page.getByRole('heading', { name: 'Account' });
		await expect(accountTitle).toBeVisible();
		expect(await accountTitle.evaluate((element) => getComputedStyle(element).textShadow)).toBe(
			'none'
		);
		const accountShellBox = await page.locator('.shell').boundingBox();
		const accountBackBox = await page.locator('.back').boundingBox();
		expect(accountShellBox).not.toBeNull();
		expect(accountBackBox).not.toBeNull();
		expect(accountShellBox!.width).toBeLessThanOrEqual(560);
		expect(accountBackBox!.width).toBeLessThan(160);
		expect(accountBackBox!.y).toBeLessThan(70);
		const accountStyle = await accountSurface.evaluate((element) => {
			const style = getComputedStyle(element);
			return {
				borderRadius: style.borderRadius,
				backgroundImage: style.backgroundImage,
				clipPath: style.clipPath
			};
		});
		expect(accountStyle.borderRadius).toBe('0px');
		expect(accountStyle.backgroundImage).toBe('none');
		expect(accountStyle.clipPath).not.toBe('none');
		await page.screenshot({ path: testInfo.outputPath('account-flat-title.png'), fullPage: true });

		await page.goto('/play/browse');
		await expect(page.locator('.create-btn')).toBeVisible();
		await expect(page.getByTestId('create-room')).toHaveClass(/game-btn amber/);
		if (process.env.PUBLIC_ARC_LOCAL_EXPLORER === '1') {
			await page.goto('/play/builder');
			await expect(page.getByTestId('builder-root')).toHaveAttribute('data-restored', 'true');
			await expectFlatShape('.panel');

			await page.goto('/play/ranked');
			await expect(page.locator('.card').first()).toBeVisible();
			await expectFlatShape('.card');
		}

		const manifest = await (await page.request.get('/manifest.json')).json();
		expect(manifest.orientation).toBe('landscape');
	});

	for (const viewport of [
		{ width: 852, height: 393 },
		{ width: 390, height: 844 },
		{ width: 568, height: 320 }
	]) {
		test(
			'primary actions fit ' + viewport.width + ' × ' + viewport.height,
			async ({ page }, testInfo) => {
				await page.setViewportSize(viewport);
				await page.goto('/game');
				await expect(page.getByTestId('play-home')).toHaveAttribute('data-hydrated', 'true');
				await expect(page.locator('.title-block')).toHaveCSS('opacity', '1');
				const logo = page.getByRole('heading', { name: /Arc Spirits/ });
				const solo = page.getByTestId('solo-play');
				const custom = page.getByTestId('play-open');
				for (const item of [
					logo,
					solo,
					custom,
					page.getByTestId('profile-dock'),
					page.getByTestId('menu-settings'),
					page.getByTestId('play-versions')
				]) {
					await expect(item).toBeInViewport({ ratio: 0.99 });
				}
				const title = await logo.boundingBox();
				const play = await solo.boundingBox();
				const join = await custom.boundingBox();
				expect(title!.y + title!.height).toBeLessThanOrEqual(play!.y + 0.5);
				expect(play!.y + play!.height).toBeLessThanOrEqual(join!.y);
				expect(join!.x).toBeCloseTo(play!.x, 0);
				expect(join!.width).toBeCloseTo(play!.width, 0);
				expect(play!.height).toBeGreaterThanOrEqual(44);
				expect(join!.height).toBeGreaterThanOrEqual(44);
				await page.screenshot({ path: testInfo.outputPath('phone-menu.png') });
				await custom.click();
				await expect(page.getByTestId('create-room')).toBeInViewport({ ratio: 0.99 });
				await expect(page.getByTestId('join-room-code')).toBeInViewport({ ratio: 0.99 });
				await expect(page.getByTestId('create-private-room')).toHaveCount(0);
			}
		);
	}
});

test.describe('local explorer card previews', () => {
	test.skip(process.env.PUBLIC_ARC_LOCAL_EXPLORER !== '1', 'The hosted game has no explorer.');
	test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

	test.beforeEach(async ({ page }) => {
		await page.route('**/explorer/balance.json', (route) =>
			route.fulfill({
				json: {
					class_texts: {
						classes: { 'Hero Captain': [{ count: '1', text: 'Recorded test ability' }] }
					},
					spirits: [
						{ spirit: 'Hero Captain', cls: 'Hero Captain', pool: 'Heroes', tier: 'A' },
						{ spirit: 'Ash Paladin', cls: 'Paladin', pool: 'Arcane Abyss', tier: 'B' }
					]
				}
			})
		);
	});

	test('one tap opens a Hero or class, a second tap or outside press closes it', async ({
		page
	}) => {
		await page.goto('/explorer/spirits/heroes');
		const hero = page.getByRole('button', { name: 'Show Hero Captain' });
		const ability = page.getByRole('button', { name: 'About Hero Captain' });
		const card = page.locator('.pop img');
		await hero.tap();
		await expect(card).toBeVisible({ timeout: 2000 });
		await expect(card).toHaveAttribute('src', /\/front\.png$/);
		await expect(hero).toHaveAttribute('aria-expanded', 'true');
		await hero.tap();
		await expect(card).toHaveCount(0);
		await hero.tap();
		await ability.tap();
		await expect(hero).toHaveAttribute('aria-expanded', 'false');
		await expect(ability).toHaveAttribute('aria-expanded', 'true');
		await expect(page.locator('.pop')).toContainText('Recorded test ability');
		await expect(page.locator('.pop')).toHaveCount(1);
		await page.getByRole('columnheader', { name: 'Spirit', exact: true }).tap();
		await expect(page.locator('.pop')).toHaveCount(0);
	});

	test('card preview supports focus, Escape, hover and both faces on a narrow screen', async ({
		page
	}) => {
		await page.goto('/explorer/spirits/arcane');
		const button = page.getByRole('button', { name: 'Show Ash Paladin' });
		await button.focus();
		const images = page.locator('.pop img');
		await expect(images).toHaveCount(2);
		for (const img of await images.all())
			await expect(img).toBeInViewport({ ratio: 0.99, timeout: 2000 });
		await page.keyboard.press('Escape');
		await expect(images).toHaveCount(0);
		await expect(button).toBeFocused();
		await button.hover();
		await expect(images).toHaveCount(2);
		await page.mouse.move(1, 1);
		await expect(images).toHaveCount(0);
	});
});
