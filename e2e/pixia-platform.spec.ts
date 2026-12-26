import { expect, test, type Page } from '@playwright/test';
import type { SpectatorProjection } from '../src/lib/play/types';
import { apiPost, ensureGuestIdentity, getRoomView, runRoomCommand } from './helpers';

async function view(page: Page) {
	return (await getRoomView(page)).projection as unknown as SpectatorProjection;
}

async function opening(pages: Page[]) {
	const names = ['Fern', 'Cove', 'Wren'];
	const colors = ['Red', 'Blue', 'Orange'];
	const guardians = ['Pixia', 'Myrtle', 'Taron'];
	await Promise.all(pages.map(async (page, i) => {
		await page.goto('/play?e2e=1');
		await ensureGuestIdentity(page, names[i]);
	}));
	const rooms = '/api/play/sessions';
	const { projection } = await apiPost(pages[0], rooms, { displayName: names[0] });
	const room = `${rooms}/${projection.roomCode}`;
	for (const [i, page] of pages.entries()) {
		if (i) await apiPost(page, room + '/join', { displayName: names[i] });
		await apiPost(page, room + '/claim-seat', { seatColor: colors[i] });
		await apiPost(page, room + '/commands', {
			command: { type: 'selectGuardian', guardianName: guardians[i] }
		});
	}
	await apiPost(pages[0], room + '/commands', {
		command: { type: 'setNavigationTimer', durationMs: null }
	});
	await apiPost(pages[0], room + '/start');
	await Promise.all(pages.map(async (page) => {
		await page.goto(`/play/${projection.roomCode}?e2e=1`);
		await expect(page.getByTestId('main-stage')).toBeVisible();
	}));
}

test('Pixia privately follows, reconnects, changes player and takes only her own bonus', async ({
	browser, browserName
}) => {
	test.setTimeout(150_000);
	const blue = await browser.newPage();
	const orange = await browser.newPage();
	const pixia = await browser.newPage({
		viewport: { width: 568, height: 320 },
		hasTouch: true,
		isMobile: browserName !== 'firefox',
		reducedMotion: 'reduce'
	});
	const errors: string[] = [];
	const players = [pixia, blue, orange];
	for (const p of players) p.on('pageerror', (err) => errors.push(err.message));
	try {
		// Intercept before SvelteKit captures fetch. WebKit can bypass route()
		// for a request already owned by the service worker. Reject only the
		// first follow request, never a rune, reload, retry, or other command.
		let decline!: () => void;
		let rejectedOnce = false;
		await pixia.exposeFunction('rejectFirstFollow', async () => {
			if (rejectedOnce) return false;
			rejectedOnce = true;
			return new Promise<boolean>((resolve) => { decline = () => resolve(true); });
		});
		await pixia.addInitScript(() => {
			const request = window.fetch.bind(window);
			window.fetch = async (input, init) => {
				const path = new URL(input instanceof Request ? input.url : String(input), location.href).pathname;
				if (path.endsWith('/commands') && typeof init?.body === 'string' &&
					JSON.parse(init.body)?.command?.optionId?.startsWith('with:')) {
					const hook = window as unknown as { rejectFirstFollow(): Promise<boolean> };
					if (await hook.rejectFirstFollow()) {
						return Response.json({ message: 'Choice refused' }, { status: 409 });
					}
				}
				return request(input, init);
			};
		});
		await opening(players);
		const dial = pixia.getByTestId('realm-compass');
		const picker = pixia.getByTestId('player-navigation');
		const following = pixia.getByTestId('following-player');
		const change = pixia.getByRole('button', { name: 'Change player' });
		const pickBlue = pixia.getByRole('button', { name: /Follow Cove.*Myrtle.*Blue/ });
		const pickOrange = pixia.getByRole('button', { name: /Follow Wren.*Taron.*Orange/ });
		const start = await view(pixia);
		const rune = start.players.Red?.pendingDecisions?.find((d) => d.kind === 'runeOfChoice');
		if (rune) {
			await expect(picker).toHaveCount(0);
			await pixia.getByTestId(`decision-${rune.id}-${rune.options[0].id}`).tap();
		}
		await expect(pickBlue).toBeVisible();
		await expect(picker.getByRole('button')).toHaveCount(2);
		await expect(dial).toHaveCount(0);
		for (const pick of [pickBlue, pickOrange]) await expect(pick).toBeInViewport({ ratio: 0.99 });
		// A server rejection must roll back the local portrait even if no new
		// room revision ever arrives. The next tap is a real command.
		await pickBlue.tap();
		await expect.poll(() => rejectedOnce).toBe(true);
		try {
			await expect(following).toContainText('Cove');
			await expect(change).toBeDisabled();
			await expect(dial).toHaveCount(0);
		} finally {
			decline();
		}
		await expect(pickBlue).toBeEnabled();
		expect((await view(pixia)).players.Red?.navigateWith).toBeNull();
		await expect(dial).toHaveCount(0);
		await pickBlue.tap();
		await expect(following).toContainText('Cove');
		await expect(change).toBeEnabled();
		await expect(dial).toHaveCount(0);
		const owner = await view(pixia);
		expect(owner.players.Red?.navigateWith).toBe('Blue');
		expect(owner.players.Red?.pendingDestination).toBeNull();
		const other = await view(blue);
		expect(other.navigation.Red.locked).toBe(true);
		expect(other.players.Red?.navigateWith).toBeNull();
		expect(other.players.Red?.pendingDecisions).toEqual([]);
		expect(other.players.Red?.lastAction).toBeNull();
		await expect(blue.getByTestId('player-navigation')).toHaveCount(0);

		// Reload the owner at a different size. No pending card remains after a lock.
		await pixia.setViewportSize({ width: 1280, height: 800 });
		await pixia.reload();
		await expect(following).toContainText('Myrtle');
		await expect(dial).toHaveCount(0);
		await change.click();
		await expect(pickOrange).toBeEnabled();
		expect((await view(pixia)).navigation.Red.locked).toBe(false);
		await pickOrange.press('Enter');
		await expect(change).toBeEnabled();
		await expect(following).toContainText('Wren');
		expect((await view(orange)).players.Red?.navigateWith).toBeNull();

		for (const [p, destination] of [[blue, 'Forest Region'], [orange, 'Water Region']] as const) {
			const seat = p === blue ? 'Blue' : 'Orange';
			const choice = (await view(p)).players[seat]?.pendingDecisions?.find((d) => d.kind === 'runeOfChoice');
			if (choice) await runRoomCommand(p, {
				type: 'resolveDecision', decisionId: choice.id, optionId: choice.options[0].id
			});
			await expect(p.getByTestId('realm-compass')).toBeVisible();
			await p.getByTestId('location-' + destination).click();
		}
		const gain = pixia.getByTestId('pixia-gain');
		await expect(gain).toBeVisible({ timeout: 40_000 });
		await pixia.setViewportSize({ width: 568, height: 320 });
		await expect(gain.getByRole('button', { name: 'Skip' })).toBeInViewport();
		await expect(pixia.getByTestId('pass-turn')).not.toBeVisible();
		const before = await view(pixia);
		expect(before.players.Red?.navigationDestination).toBe('Water Region');
		expect((await view(blue)).players.Red?.navigateWith).toBe('Orange');
		expect((await view(orange)).players.Orange?.pendingDecisions?.some((d) => d.kind === 'pixiaGain')).toBe(false);
		await gain.getByRole('button', { name: /Max Barrier/i }).click();
		await expect(gain).toHaveCount(0);
		const after = await view(pixia);
		expect(after.players.Red!.maxBarrier).toBe(before.players.Red!.maxBarrier + 1);
		expect(after.players.Orange!.maxBarrier).toBe(before.players.Orange!.maxBarrier);
		await expect(dial).toHaveCount(0);
		expect(errors).toEqual([]);
	} finally {
		await Promise.all(players.map((p) => p.close()));
	}
});
