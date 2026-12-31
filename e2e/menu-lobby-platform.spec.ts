import { test, expect, type Page } from '@playwright/test';

const destinations = [
	['Arcane Abyss', 'Arcane Abyss'],
	['Forest Region', 'Great Plains'],
	['Water Region', 'Spirit Sanctuary'],
	['Fire Region', 'Mystical Forest']
] as const;

async function openLobby(page: Page) {
	await page.addInitScript(() => {
		localStorage.setItem('asp:splat-quality', '"off"::v1');
		localStorage.setItem('asp:visual-quality', '"off"::v1');
	});
	await page.goto('/game');
	await expect(page.getByTestId('play-home')).toHaveAttribute('data-hydrated', 'true');
	await page.getByTestId('play-open').click();
	await expect(page.getByRole('heading', { name: 'Custom Lobby' })).toBeVisible();
}

test('the nine-Guardian picker distinguishes starting runes and the Eclipse and Taron abilities', async ({ page }) => {
	await page.goto('/play');
	await expect(page.getByTestId('play-home')).toHaveAttribute('data-hydrated', 'true');
	await page.evaluate(async (file) => (await import(file)).showCurrentGuardians(), '/e2e/stage-fixtures.ts');
	const picker = page.getByTestId('guardian-picker');
	await expect(picker.getByRole('option')).toHaveCount(9);
	await expect(picker.getByRole('option', { name: 'Illumina B' })).toHaveCount(0);
	const rune = picker.locator('.stat .rune');
	const ability = picker.getByTestId('guardian-ability');
	await picker.getByRole('option', { name: 'Illumina', exact: true }).click();
	await expect(rune).toHaveText('Sun');
	await expect(ability).toContainText('Spirit World Summon, gain 1 Sun Rune');
	await picker.getByRole('option', { name: 'Pip', exact: true }).click();
	await expect(rune).toHaveText('Your choice');
	await picker.getByRole('option', { name: 'Taron', exact: true }).click();
	await expect(rune).toHaveText('Water');
	await expect(ability).toContainText('as many Sun spirits as Moon spirits');
	await picker.getByRole('option', { name: 'Nox', exact: true }).click();
	await expect(rune).toHaveText('None');
	await expect(ability).toContainText('Start Corrupt');
	await picker.getByRole('option', { name: 'Eclipse' }).click();
	await expect(picker.getByText('Guardian of the Eclipse', { exact: true })).toBeVisible();
	await expect(rune).toHaveText('None');
	await expect(ability).toContainText('alone with one player who is more corrupt than you');
	await expect(ability).toContainText('If you corrupt them, gain 1 VP');
	const portrait = picker.getByRole('img', { name: 'Eclipse', exact: true });
	await expect.poll(() => portrait.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
	await page.setViewportSize({ width: 844, height: 390 });
	await expect(portrait).toBeInViewport({ ratio: 0.98 });
	await picker.getByRole('button', { name: 'Confirm Eclipse' }).click();
	await expect(page.locator('[data-chosen="Eclipse"]')).toHaveCount(1);
});

async function enterNavigation(page: Page) {
	// Both players are entering a new game. The stage can mount just before
	// Starting Spirits; checking for its absence then would race the opening.
	const opening = page.getByTestId('game-start-cutscene');
	await opening.click({ timeout: 65_000 });
	await expect(opening).toHaveCount(0);
	await expect(page.getByTestId('main-stage')).toBeVisible();
	const guide = page.getByRole('button', { name: 'End guide', exact: true }).first();
	if (await guide.isVisible()) await guide.click();
	const rune = page.getByRole('button', { name: /fire rune/i }).first();
	const wheel = page.getByTestId('realm-compass');
	await expect(wheel.or(rune).first()).toBeVisible();
	if (await rune.isVisible()) await rune.click();
	await checkDial(page);
}

async function checkDial(page: Page) {
	const wheel = page.getByTestId('realm-compass');
	await expect(wheel).toBeVisible();
	await expect(wheel.getByRole('button')).toHaveCount(4);
	for (const [key, name] of destinations) {
		await expect(wheel.getByTestId('location-' + key)).toHaveAccessibleName(name);
	}
	// Every visible mark comes from a gameplay row inside its own button,
	// never a flattened screenshot, a decorative icon, or a separate key.
	await expect(wheel.locator('textPath')).toHaveText(destinations.map(([, label]) => label));
	await expect(wheel.locator('[data-tip] img')).toHaveCount(18);
	const plains = wheel.getByTestId('realm-actions-east');
	await expect(plains.locator('[data-tip*="|cost|"] img')).toHaveCount(2);
	await expect(plains.locator('img[src*="draw-monster-card"]')).toHaveCount(1);
	await expect(plains.locator('img[src*="fight-monster"]')).toHaveCount(1);
	const icons = await wheel
		.locator('[data-tip] img')
		.evaluateAll((images) => images.map((image) => image.getAttribute('src')));
	for (const art of [
		'rest',
		'cultivate',
		'fight-monster',
		'draw-monster-card',
		'spirit-world-summon',
		'arcane-abyss-summon'
	]) {
		expect(icons).toContain('/icons/' + art + '.svg?v=3');
	}
	await expect(wheel.locator('[data-tip*="|arrow|"]')).toHaveCount(3);
	expect(
		await wheel.locator('[data-tip]').evaluateAll((marks) =>
			marks
				.filter((el) => {
					const box = el.getBoundingClientRect();
					const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
					return (
						hit?.closest('[data-tip]') !== el ||
						!el
							.getAttribute('data-tip')
							?.startsWith(
								el.closest('button')?.getAttribute('data-testid')?.slice('location-'.length) + '|'
							)
					);
				})
				.map((el) => el.getAttribute('data-tip'))
		)
	).toEqual([]);

	// Count real hit targets, not just DOM nodes. Sample both the live action area
	// and the outer engraved name; neither a neighbour nor the hub can win.
	expect(
		await wheel.evaluate((el) => {
			const r = el.getBoundingClientRect();
			const target = (x: number, y: number) =>
				document
					.elementFromPoint(r.x + r.width * x, r.y + r.height * y)
					?.closest('button')
					?.getAttribute('aria-label') ?? null;
			return [
				target(0.5, 0.5),
				...[0.25, 0.43].flatMap((offset) => [
					target(0.5, 0.5 - offset),
					target(0.5 + offset, 0.5),
					target(0.5, 0.5 + offset),
					target(0.5 - offset, 0.5)
				])
			];
		})
	).toEqual([
		null,
		...destinations.map(([, name]) => name),
		...destinations.map(([, name]) => name)
	]);
}

async function resizeDial(page: Page, width: number, height: number) {
	await page.setViewportSize({ width, height });
	// Firefox can acknowledge the viewport before it lays out the document.
	// Inspect the first layout at the new size, without waiting for the dial.
	const fit = await page.waitForFunction(
		({ width, height }) => {
			const root = document.documentElement;
			if (root.clientWidth !== width || root.clientHeight !== height) return false;
			const game = document.querySelector('.game-viewport')!.getBoundingClientRect();
			const cell = document
				.querySelector('[data-testid="realm-navigator"]')!
				.getBoundingClientRect();
			const dial = document.querySelector('[data-testid="realm-compass"]')!.getBoundingClientRect();
			const expected = Math.min(cell.width, cell.height, 880);
			return [
				game.width - width,
				game.height - height,
				dial.width - expected,
				dial.height - expected
			];
		},
		{ width, height }
	);
	expect(await fit.jsonValue()).toEqual(Array(4).fill(expect.closeTo(0, 0)));
	await checkDial(page);
}

test('two players can host, join by code, choose Guardians and meet on the four-way dial', async ({
	page: host,
	browser,
	browserName
}) => {
	test.setTimeout(180_000);
	const guest = await browser.newPage({
		viewport: { width: 844, height: 390 },
		hasTouch: true,
		isMobile: browserName !== 'firefox',
		reducedMotion: 'reduce'
	});
	const runtimeErrors: string[] = [];
	for (const player of [host, guest]) player.on('pageerror', (e) => runtimeErrors.push(e.message));
	try {
		await host.setViewportSize({ width: 1440, height: 900 });
		await Promise.all([openLobby(host), openLobby(guest)]);
		const create = host.getByTestId('create-room');
		await create.click();
		await expect(host.getByTestId('player-name')).toBeFocused();
		await expect(host.getByRole('alert')).toContainText('Enter a name');
		await host.getByTestId('player-name').fill('Host');
		await host.getByRole('button', { name: 'No limit', exact: true }).click();
		await host.getByRole('checkbox', { name: /show invite link/i }).check();
		await create.click();
		const code = await host.getByTestId('room-code').innerText();
		await expect(host.getByLabel('Invite link', { exact: true })).toHaveValue(
			new URL('/play/' + code, host.url()).href
		);
		await host.keyboard.press('Escape');
		await expect(host.getByTestId('invite-hint')).toHaveCount(0);
		await expect(host.getByTestId('nav-timer')).toHaveValue('none');
		await expect(host.getByTestId('start-game')).toBeDisabled();
		await host.getByTestId('lobby-chat-tab').click();
		await expect(host.getByTestId('game-chat')).toBeVisible();
		await host.getByTestId('chat-close').click();
		await host.getByTestId('take-seat').click();
		const selected = host.getByTestId('guardian-picker').getByRole('option', { selected: true });
		await expect(selected).toBeFocused();
		const original = await selected.getAttribute('value');
		await host.keyboard.press('ArrowRight');
		await expect(selected).toBeFocused();
		await expect(selected).not.toHaveAttribute('value', original!);
		await host.getByTestId('guardian-tile').filter({ hasText: 'Myrtle' }).click();

		const join = guest.getByTestId('join-room');
		await guest.getByTestId('join-room-code').fill(code.slice(1));
		await expect(join).toBeDisabled();
		await guest.getByTestId('join-room-code').fill(code.toLowerCase());
		await join.tap();
		await expect(guest.getByTestId('player-name')).toBeFocused();
		await guest.getByTestId('player-name').fill('Guest');
		await join.tap();
		await expect(guest.getByTestId('room-code')).toHaveText(code);
		await expect(guest.getByTestId('nav-timer-readonly')).toContainText('No limit');
		await guest.getByTestId('take-seat').tap();
		await guest.getByTestId('guardian-tile').filter({ hasText: 'Embers' }).tap();
		await guest.getByTestId('guardian-confirm').tap();
		// Another player changed the room. The host's preview must not reset.
		await expect(host.getByTestId('guardian-tile').filter({ hasText: 'Embers' })).toBeDisabled();
		await expect(host.getByTestId('guardian-confirm')).toHaveText('Confirm Myrtle');
		await host.getByTestId('guardian-confirm').click();
		await expect(host.getByTestId('lobby')).toContainText('2 / 6');
		await expect(host.getByTestId('start-game')).toBeEnabled();
		await host.getByTestId('start-game').click();
		await Promise.all([enterNavigation(host), enterNavigation(guest)]);

		// The short phone keeps all four sectors visible. Neither the old
		// swipe-page padding nor a long trait name may intrude on the dial.
		await resizeDial(guest, 568, 320);
		const bounds = await guest.evaluate(() => {
			const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
			const wheel = rect('[data-testid="realm-compass"]');
			const seats = rect('.leaderboard');
			return {
				left: wheel.left - rect('.trait-center').right,
				right: seats.left - wheel.right,
				above: seats.top - rect('.nav-controls').bottom
			};
		});
		for (const clearance of Object.values(bounds)) expect(clearance).toBeGreaterThanOrEqual(0);
		await resizeDial(guest, 844, 390);

		await host.getByTestId('realm-actions-west').locator('[data-tip*="|arrow|"]').hover();
		await expect(host.getByTestId('location-icon-tip')).toContainText('Pay any 1 basic rune');
		await host.getByTestId('realm-actions-north').locator('[data-tip]').first().hover();
		await expect(host.getByTestId('location-icon-tip')).toContainText('Draw a monster card');
		for (const [image, title] of [
			['draw-monster-card', 'Draw Monster'],
			['fight-monster', 'Fight Monster']
		]) {
			await host.getByTestId('realm-actions-east').locator(`img[src*="${image}"]`).hover();
			await expect(host.getByTestId('location-icon-tip')).toContainText(title);
			await expect(host.getByTestId('location-icon-tip')).toContainText('Pay 2 basic runes once');
		}
		await host.getByTestId('location-Forest Region').click();
		await expect(host.getByTestId('confirmed-destination').locator('img')).toHaveCount(5);
		await host.getByTestId('exit-confirmed').click();
		await host.getByTestId('location-Arcane Abyss').click();
		await expect(host.getByTestId('confirmed-destination')).toContainText('fight or summon');
		await host.getByTestId('exit-confirmed').click();
		await expect(host.getByTestId('location-Forest Region')).toBeEnabled();

		// A direct tap on the Sanctuary action must lock the same destination as the rim.
		await guest.getByTestId('realm-actions-south').locator('[data-tip]').first().tap();
		await expect(guest.getByTestId('confirmed-destination')).toContainText('Spirit Sanctuary');
		await guest.getByTestId('exit-confirmed').tap();
		await expect(guest.getByTestId('location-Fire Region')).toBeEnabled();
		await host.getByTestId('location-Forest Region').press('ArrowLeft');
		await expect(host.getByTestId('location-Fire Region')).toBeFocused();
		await host.keyboard.press('Enter');
		await expect(host.getByTestId('confirmed-destination')).toContainText('Mystical Forest');
		await guest.getByTestId('location-Fire Region').tap();
		await Promise.all(
			[host, guest].map(async (p) => {
				const panel = p.getByTestId('destination-reveal-grid');
				await expect(panel).toBeVisible({ timeout: 35_000 });
				await expect(panel.locator('[data-destination="Fire Region"]')).toHaveCount(2);
				if (p === guest)
					await expect(p.getByTestId('destination-reveal-roster')).toContainText('Mystical Forest');
				else await expect(panel).toContainText('2 meet');
				await expect(panel).toBeHidden();
			})
		);
		await expect(host.getByTestId('interaction-grid')).toBeVisible();
		expect(runtimeErrors).toEqual([]);
	} finally {
		await guest.close();
	}
});

test('invite-only setup prefetches one link per guest and handles blocked clipboard access', async ({
	page
}) => {
	// This deployment has no social endpoints. Stub only those two responses
	// before Kit captures fetch: WebKit can bypass Playwright route interception
	// after client navigation. Creation, listing, authentication and the timer
	// still use the real local store.
	let issued = 0;
	await page.exposeFunction('issueTestInvite', () => '/invite/demo-' + ++issued);
	await page.addInitScript(() => {
		const realFetch = window.fetch.bind(window);
		window.fetch = async (input, init) => {
			const url = new URL(input instanceof Request ? input.url : String(input), location.href);
			if (url.origin === location.origin) {
				if (url.pathname === '/api/play/config') {
					return Response.json({ invitations: true, aiPlayers: false });
				}
				if (url.pathname === '/api/play/social/invites') {
					const fixture = window as unknown as { issueTestInvite(): Promise<string> };
					return Response.json({ url: await fixture.issueTestInvite() });
				}
			}
			return realFetch(input, init);
		};
		let first = true;
		Object.defineProperty(navigator, 'clipboard', {
			value: {
				async writeText() {
					if (first) {
						first = false;
						throw new DOMException('Unavailable', 'NotAllowedError');
					}
				}
			}
		});
	});
	await page.setViewportSize({ width: 390, height: 844 });
	await openLobby(page);
	await expect(page.getByTestId('create-private-room')).toBeVisible();
	await page.getByTestId('player-name').fill('Private host');
	await page.getByTestId('create-private-room').check();
	await page.getByRole('combobox', { name: /Navigation timer/ }).selectOption({ label: '3:00' });
	await page.getByTestId('create-room').click();
	await expect(page.getByTestId('nav-timer')).toHaveValue('180000');
	await expect(page.getByTestId('lobby')).toContainText('Private room');
	const code = await page.getByTestId('room-code').innerText();
	const list = await (await page.request.get('/api/play/sessions')).json();
	expect(list.rooms.some((entry: { roomCode: string }) => entry.roomCode === code)).toBe(false);
	await page.getByRole('button', { name: 'Copy link', exact: true }).click();
	const modal = page.getByRole('dialog', { name: 'Invite players' });
	await expect(modal.getByRole('textbox')).toHaveValue(/\/invite\/demo-1$/);
	await modal.getByRole('button', { name: 'Copy', exact: true }).click();
	await expect(modal.getByRole('textbox')).toHaveValue(/\/invite\/demo-2$/);
	expect(issued).toBe(2);
	await modal.getByRole('button', { name: 'Done' }).click();
	await page.getByTestId('leave-room').click();
	await expect(page.getByTestId('create-room')).toBeVisible();
});

test('Opus 5.6 is the only opponent from setup through lobby, even with a stale model preference', async ({
	page
}) => {
	await page.addInitScript(() => localStorage.setItem('arc-ai-model', 'fable'));
	await page.setViewportSize({ width: 844, height: 390 });
	await openLobby(page);
	await page.getByTestId('player-name').fill('Host');
	await page.getByRole('button', { name: 'More AI opponents' }).click();
	await page.getByTestId('create-room').click();
	await expect(page.getByTestId('lobby')).toBeVisible();
	await expect(page.getByText('Opus 5.6', { exact: true })).toHaveCount(1);
	await expect(page.getByTestId('ai-model')).toHaveCount(0);
	await expect(page.getByTestId('add-bot')).toHaveCount(0);
	await page.getByRole('button', { name: '+ Add Opus 5.6' }).click();
	await expect(page.getByText('Opus 5.6', { exact: true })).toHaveCount(2);
	await page.getByRole('button', { name: 'Remove Opus 5.6' }).first().click();
	await expect(page.getByText('Opus 5.6', { exact: true })).toHaveCount(1);
	await page.getByTestId('leave-room').click();
	await expect(page.getByTestId('create-room')).toBeVisible();
});
