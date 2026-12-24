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
		await solo.tap();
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
		expect(attempts).toBe(1);
		expect(errors, `unexpected runtime errors:\n${errors.join('\n')}`).toHaveLength(0);
	});

	test('a visible rotate prompt wins even when WebKit still reports landscape', async ({ page }) => {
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

	test('splat quality setting toggles the background and persists', async ({ page }) => {
		// Do not overwrite the preference on reload: that would mask failed writes.
		await page.addInitScript(() => {
			if (!sessionStorage.getItem('seeded-splat-quality')) {
				localStorage.setItem('asp:splat-quality', '"off"::v1');
				sessionStorage.setItem('seeded-splat-quality', 'true');
			}
		});
		await page.goto('/play');
		await expect(page.getByTestId('play-home')).toHaveAttribute('data-hydrated', 'true');

		// The persistent /play layout owns the splat now; MenuShell is transparent.
		const splatCanvas = page.locator('.play-bg .splat-canvas');
		await expect(splatCanvas).toHaveCount(0);

		// Mount the renderer explicitly, proving the setting is live without paying
		// its multi-megabyte world decode during every unrelated platform test.
		await page.getByTestId('menu-settings').tap();
		await page.getByTestId('splat-quality-30').tap();
		await expect(splatCanvas).toHaveCount(1);

		// Open the graphics settings popover and switch the background Off.
		await expect(page.getByTestId('menu-settings-panel')).toBeVisible();
		await page.getByTestId('splat-quality-off').tap();
		await expect(page.getByTestId('splat-quality-off')).toHaveAttribute('aria-checked', 'true');

		// Off unmounts the WebGL background entirely (the gradient shell remains).
		await expect(splatCanvas).toHaveCount(0);

		// Choice persists across a reload (localStorage-backed store).
		await page.reload();
		await expect(page.getByTestId('play-home')).toHaveAttribute('data-hydrated', 'true');
		await expect(page.locator('.play-bg .splat-canvas')).toHaveCount(0);
		await page.getByTestId('menu-settings').tap();
		await expect(page.getByTestId('splat-quality-off')).toHaveAttribute('aria-checked', 'true');

		// Restore to 60 so the setting is demonstrably live (background comes back).
		await page.getByTestId('splat-quality-60').tap();
		await expect(page.locator('.play-bg .splat-canvas')).toHaveCount(1);
	});
});
