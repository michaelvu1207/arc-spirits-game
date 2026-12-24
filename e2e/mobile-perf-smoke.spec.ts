import { test, expect } from '@playwright/test';

// Ranked search was retired. Exercise the current primary action at a real
// landscape-phone size, without bypassing pointer hit testing or asset startup.
test.use({ viewport: { width: 844, height: 390 }, hasTouch: true });

test.describe('mobile-perf smoke', () => {
	test('play landing loads clean, touch CSS applied, one tap starts Solo Play', async ({
		page
	}) => {
		await page.addInitScript(() => {
			localStorage.setItem('asp:splat-quality', '"off"::v1');
			localStorage.setItem('asp:visual-quality', '"off"::v1');
		});
		const errors: string[] = [];
		page.on('pageerror', (e) => errors.push(`pageerror: ${e}`));
		page.on('console', (m) => {
			if (m.type() === 'error' && !/favicon|manifest/i.test(m.text()))
				errors.push(`console: ${m.text()}`);
		});

		await page.goto('/play');
		await expect(page.getByTestId('play-home')).toHaveAttribute('data-hydrated', 'true');

		const solo = page.getByTestId('solo-play');
		await expect(solo).toBeVisible();

		// touch-action: manipulation reaches interactive controls (kills the ~300ms
		// double-tap delay) — proves the global layout.css rule shipped.
		const touchAction = await solo.evaluate((el) => getComputedStyle(el).touchAction);
		expect(touchAction).toBe('manipulation');

		let attempts = 0;
		page.on('request', (request) => {
			if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/play/solo') {
				attempts++;
			}
		});
		const created = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/play/solo' && r.request().method() === 'POST');
		await solo.tap();
		const { projection } = await (await created).json();
		expect(projection.activeSeats).toHaveLength(4);
		for (const seat of projection.activeSeats.slice(1)) {
			expect(projection.seats[seat]).toMatchObject({ isBot: true, isAi: true, displayName: 'Opus 5.6' });
		}
		await expect(page).toHaveURL(/\/play\/[a-z0-9]{6}\/?$/i, { timeout: 65_000 });
		await expect(page.getByTestId('main-stage')).toBeVisible();

		// Keep the same room across rotation, without exposing the covered board
		// to a physical keyboard or assistive switch.
		const room = page.url();
		const rotate = page.getByRole('alertdialog', { name: 'Rotate your device to play' });
		const settings = page.getByTestId('toggle-settings');
		await page.getByTestId('game-start-cutscene').waitFor({ state: 'hidden' });
		await settings.focus();
		await expect(settings).toBeFocused();
		await page.setViewportSize({ width: 390, height: 844 });
		await expect(rotate).toBeVisible();
		await page.keyboard.press('Enter');
		await expect(rotate).toBeFocused();
		await expect(page.getByTestId('settings-panel')).toHaveCount(0);
		await page.keyboard.press('Space');
		await page.setViewportSize({ width: 844, height: 390 });
		await expect(rotate).toBeHidden();
		await expect(page.getByTestId('settings-panel')).toBeHidden();
		await expect(page).toHaveURL(room);
		await settings.tap();
		await expect(page.getByTestId('settings-panel')).toBeVisible();
		// The game, not the menu, owns the renderer. Use a real Solo board
		// (no e2e flag) so mounting and disposal are both exercised.
		const canvas = page.locator('.splat-layer .splat-canvas');
		await expect(canvas).toHaveCount(0);
		await page.getByTestId('splat-quality-30').tap();
		await expect(canvas).toHaveCount(1);
		await page.getByTestId('splat-quality-off').tap();
		await expect(canvas).toHaveCount(0);
		expect(attempts).toBe(1);
		expect(errors, `unexpected runtime errors:\n${errors.join('\n')}`).toHaveLength(0);
	});

	test('a visible rotate prompt wins even when WebKit still reports landscape', async ({
		page
	}) => {
		await page.addInitScript(() => {
			localStorage.setItem('asp:splat-quality', '"off"::v1');
			// Hold back just the JS orientation signal. CSS and the browser's
			// actual focus and keyboard behavior must still drive this check.
			const query = window.matchMedia.bind(window);
			window.matchMedia = (q) =>
				query(q.includes('(orientation: portrait)') && q.includes('600px') ? '(width: 1px)' : q);
		});
		await page.goto('/play');
		await expect(page.getByTestId('play-home')).toHaveAttribute('data-hydrated', 'true');
		await page.getByTestId('solo-play').tap();
		await expect(page.getByTestId('main-stage')).toBeVisible({ timeout: 65_000 });
		await page.getByTestId('game-start-cutscene').waitFor({ state: 'hidden' });
		const settings = page.getByTestId('toggle-settings');
		await settings.focus();
		await expect(settings).toBeFocused();
		await page.setViewportSize({ width: 390, height: 844 });
		const rotate = page.getByRole('alertdialog', { name: 'Rotate your device to play' });
		await expect(rotate).toBeVisible();
		await page.keyboard.press('Enter');
		await expect(rotate).toBeFocused();
		await settings.evaluate((button) => (button as HTMLButtonElement).click());
		await expect(page.getByTestId('settings-panel')).toHaveCount(0);
		await page.setViewportSize({ width: 844, height: 390 });
		await expect(rotate).toBeHidden();
		await settings.focus();
		await page.keyboard.press('Enter');
		await expect(page.getByTestId('settings-panel')).toBeVisible();
	});

	test('the two title routes and room finder never load a 3D world, even with graphics enabled', async ({
		page
	}) => {
		const worlds: string[] = [];
		page.on('request', (req) => {
			if (new URL(req.url()).pathname.endsWith('.spz')) worlds.push(req.url());
		});

		await page.goto('/game');
		await expect(page.getByTestId('play-home')).toHaveAttribute('data-hydrated', 'true');
		await page.getByTestId('menu-settings').tap();
		await page.getByTestId('splat-quality-60').tap();
		await expect(page.getByTestId('splat-quality-60')).toHaveAttribute('aria-checked', 'true');
		await expect(page.locator('.splat-canvas')).toHaveCount(0);

		await page.goto('/play');
		await expect(page.getByTestId('play-home')).toHaveAttribute('data-hydrated', 'true');
		await page.getByTestId('menu-settings').tap();
		await expect(page.getByTestId('splat-quality-60')).toHaveAttribute('aria-checked', 'true');
		await page.getByTestId('splat-quality-30').tap();
		await page.keyboard.press('Escape');
		await page.getByTestId('play-open').tap();
		await expect(page.getByTestId('create-room')).toBeVisible();
		await page.getByTestId('menu-settings').tap();
		await expect(page.getByTestId('splat-quality-30')).toHaveAttribute('aria-checked', 'true');
		await page.getByTestId('splat-quality-off').tap();
		await page.reload();
		await expect(page.getByTestId('create-room')).toBeVisible();
		await page.getByTestId('menu-settings').tap();
		await expect(page.getByTestId('splat-quality-off')).toHaveAttribute('aria-checked', 'true');
		await expect(page.locator('.splat-canvas')).toHaveCount(0);
		expect(worlds).toEqual([]);
	});
});
