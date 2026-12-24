import { expect, test } from '@playwright/test';
import type { auth } from '../src/lib/auth/auth.svelte';

type TestWindow = Window & { __arcAuth?: typeof auth };

test('two tabs starting play together share one verified guest and one local logout', async ({
	page,
	context
}) => {
	const tabs = [page, await context.newPage()];
	const errors: string[] = [];
	let signups = 0;
	let signouts = 0;
	context.on('request', (request) => {
		if (request.method() !== 'POST') return;
		const path = new URL(request.url()).pathname;
		if (path === '/auth/v1/signup') signups++;
		if (path === '/auth/v1/logout') signouts++;
	});
	for (const tab of tabs) {
		tab.on('pageerror', (error) => errors.push(error.name));
		const document = await tab.goto('/account?e2e=1');
		expect(document?.headers()['cache-control']).toContain('no-store');
		expect(document?.headers()['referrer-policy']).toBe('strict-origin');
		await tab.waitForFunction(() => (window as TestWindow).__arcAuth?.isInitialized);
	}
	// Release both tabs at once, not one after the other. The layout in the
	// second tab may start revalidating before its queued Web Lock is granted.
	await Promise.all(
		tabs.map((tab) =>
			tab.evaluate(async () => {
				const store = (window as TestWindow).__arcAuth!;
				await Promise.all([store.resolvePlayIdentity('Guest'), store.resolvePlayIdentity('Guest')]);
				if (!store.isSignedIn || store.pending) throw new Error('Unverified guest');
			})
		)
	);
	const identities = () =>
		Promise.all(tabs.map((tab) => tab.evaluate(() => (window as TestWindow).__arcAuth?.user?.id)));
	const [first, other] = await identities();
	expect(Boolean(first) && first === other).toBe(true);
	await tabs[1].reload();
	await expect(tabs[1].getByTestId('account-signed-in')).toBeVisible();
	expect((await identities()).every((id) => id === first)).toBe(true);
	await page.bringToFront();
	page.once('dialog', (dialog) => dialog.accept());
	await page.getByTestId('signout').click();
	await Promise.all(
		tabs.map((tab, i) =>
			expect(tab.getByTestId('auth-submit'), i ? 'receiving tab' : 'signing-out tab').toBeVisible()
		)
	);
	// A transient form isn't enough. The receiving tab must have finished
	// revalidation, and a full load must not bring the old guest back either.
	const signedOut = (tab: typeof page) =>
		tab.evaluate(() => {
			const store = (window as TestWindow).__arcAuth;
			return !!store?.isInitialized && !store.isSignedIn && !store.pending && !store.session;
		});
	expect(await Promise.all(tabs.map(signedOut))).toEqual([true, true]);
	await tabs[1].reload();
	await expect(tabs[1].getByTestId('auth-submit')).toBeVisible();
	await expect.poll(() => signedOut(tabs[1])).toBe(true);
	expect({ signups, signouts, errors }).toEqual({ signups: 1, signouts: 1, errors: [] });
});

test('signing out in a second tab drops an active Solo board to a spectator', async ({
	page,
	context
}) => {
	await page.addInitScript(() => {
		localStorage.setItem('asp:splat-quality', '"off"::v1');
		localStorage.setItem('asp:visual-quality', '"off"::v1');
	});
	await page.goto('/play?e2e=1');
	await expect(page.getByTestId('play-home')).toHaveAttribute('data-hydrated', 'true');
	await page.getByTestId('solo-play').click();
	await expect(page.locator('.lb-row.me')).toBeVisible({ timeout: 65_000 });
	const account = await context.newPage();
	await account.goto('/account?e2e=1');
	await expect(account.getByTestId('account-signed-in')).toBeVisible();
	await account.waitForFunction(() => (window as TestWindow).__arcAuth?.isInitialized);

	const spectator = page.waitForResponse(async (reply) => {
		if (!reply.ok() || !reply.url().endsWith('/view')) return false;
		const view = await reply.json().catch(() => null);
		return view?.member?.role === 'spectator' && view.member.seatColor === null;
	});
	account.once('dialog', (dialog) => dialog.accept());
	await account.getByTestId('signout').click();
	await expect(account.getByTestId('auth-submit')).toBeVisible();
	await spectator;
	await expect(page.locator('.lb-row').first()).toBeVisible();
	await expect(page.locator('.lb-row.me')).toHaveCount(0);
	await expect(page.getByTestId('pass-turn')).toHaveCount(0);
	expect(await page.evaluate(() => (window as TestWindow).__arcAuth?.isSignedIn)).toBe(false);
});
