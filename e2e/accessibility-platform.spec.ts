import { test, expect, devices } from '@playwright/test';
import type { auth } from '../src/lib/auth/auth.svelte';

type TestWindow = Window & { __arcAuth?: typeof auth };

test.describe('platform accessibility contract', () => {
	test('mobile controls stay 44px, zoom remains enabled, and preferences survive reload', async ({ browser, browserName }) => {
		const pixel = devices['Pixel 5'];
		// Playwright's Firefox backend intentionally rejects Chromium/WebKit's
		// `isMobile` emulation flag. The portable pieces still exercise the same
		// viewport, density, touch input and UA without weakening the assertion.
		const mobileContext = browserName === 'firefox'
			? {
				viewport: pixel.viewport,
				deviceScaleFactor: pixel.deviceScaleFactor,
				hasTouch: pixel.hasTouch,
				userAgent: pixel.userAgent
			}
			: pixel;
		const context = await browser.newContext({
			...mobileContext,
			reducedMotion: 'reduce'
		});
		await context.addInitScript(() => {
			localStorage.setItem('asp:splat-quality', '"off"::v1');
			localStorage.setItem('asp:visual-quality', '"off"::v1');
		});
		const page = await context.newPage();
		await page.goto('/play');
		await expect(page.getByTestId('play-home')).toHaveAttribute('data-hydrated', 'true');

		const viewport = await page.locator('meta[name="viewport"]').getAttribute('content');
		expect(viewport).not.toContain('user-scalable=no');
		expect(viewport).not.toContain('maximum-scale=1');

		await page.getByTestId('menu-settings').tap();
		const panel = page.getByTestId('menu-settings-panel');
		await expect(panel).toBeVisible();
		const undersized = await panel.locator('button:visible, input:visible, [role="radio"]:visible').evaluateAll((nodes) =>
			nodes
				.map((node) => {
					const box = node.getBoundingClientRect();
					return { tag: node.tagName, testId: node.getAttribute('data-testid'), width: box.width, height: box.height };
				})
				.filter((box) => box.width < 44 || box.height < 44)
		);
		expect(undersized).toEqual([]);

		await page.getByTestId('text-scale-130').click();
		await page.getByTestId('locale-en-XA').click();
		await panel.locator('label').filter({ hasText: 'High contrast' }).locator('input').check();
		await expect(page.locator('html')).toHaveAttribute('data-text-scale', '130');
		await expect(page.locator('html')).toHaveAttribute('data-high-contrast', 'true');
		await expect(page.locator('html')).toHaveAttribute('lang', 'en-XA');
		expect(await panel.evaluate((el) => el.scrollHeight >= el.clientHeight)).toBe(true);

		await page.reload();
		await expect(page.locator('html')).toHaveAttribute('data-text-scale', '130');
		await expect(page.locator('html')).toHaveAttribute('data-high-contrast', 'true');
		await expect(page.locator('html')).toHaveAttribute('lang', 'en-XA');
		await context.close();
	});

	test('primary journey is keyboard operable', async ({ page, context }) => {
		await page.addInitScript(() => {
			localStorage.setItem('asp:splat-quality', '"off"::v1');
			localStorage.setItem('asp:visual-quality', '"off"::v1');
		});
		await page.goto('/play');
		await expect(page.getByTestId('play-home')).toHaveAttribute('data-hydrated', 'true');
		const solo = page.getByTestId('solo-play');
		await solo.focus();
		await expect(solo).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(page.getByTestId('main-stage')).toBeVisible({ timeout: 65_000 });
		await page.getByTestId('game-start-cutscene').waitFor({ state: 'hidden' });
		const settings = page.getByTestId('toggle-settings');
		await settings.focus();
		await page.keyboard.press('Enter');
		await expect(page.getByTestId('settings-panel')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByTestId('settings-panel')).toBeHidden();
		await expect(settings).toBeFocused();

		// Use this real board for the logout check: five new Solo games per
		// browser can exhaust the shared loopback server's eight/minute budget.
		await test.step('Sign out in a second tab and drop the Solo board to spectator', async () => {
			await expect(page.locator('.lb-row.me')).toBeVisible();
			const account = await context.newPage();
			await account.goto('/account?e2e=1');
			await expect(account.getByTestId('account-signed-in')).toBeVisible();
			await account.waitForFunction(() => (window as TestWindow).__arcAuth?.isInitialized);

			account.once('dialog', (dialog) => dialog.accept());
			await account.getByTestId('signout').focus();
			await Promise.all([
				page.waitForResponse(async (reply) => {
					if (!reply.ok() || !reply.url().endsWith('/view')) return false;
					const view = await reply.json().catch(() => null);
					return view?.member?.role === 'spectator' && view.member.seatColor === null;
				}),
				account.keyboard.press('Enter')
			]);
			await expect(account.getByTestId('auth-submit')).toBeVisible();
			await expect(page.locator('.lb-row').first()).toBeVisible();
			await expect(page.locator('.lb-row.me')).toHaveCount(0);
			await expect(page.getByTestId('pass-turn')).toHaveCount(0);
			expect(await page.evaluate(() => (window as TestWindow).__arcAuth?.isSignedIn)).toBe(false);
		});
	});
});
