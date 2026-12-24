/**
 * npm run test:web-resilience -- --browser=msedge --cycles=18
 * A real production build, two ephemeral emulator guests, NO live project.
 * ?e2e is for account setup only. On the actual board it would mask the leak.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { chromium, firefox, webkit } from '@playwright/test';
import { PgrestEmu } from '../server/pgrestEmu.ts';
import { blobFile, currentArtSet } from './local-game/webArt.mjs';
import { chromiumProbe, createReport } from './web-resilience-probe.mjs';

const { values } = parseArgs({
	options: {
		browser: { type: 'string', default: 'chromium' },
		cycles: { type: 'string', default: '18' },
		graphics: { type: 'string', default: 'auto' },
		report: { type: 'boolean', default: false },
		headed: { type: 'boolean', default: false }
	}
});
const channel = values.browser;
const count = Number(values.cycles);
assert(['chromium', 'chrome', 'msedge', 'webkit', 'firefox'].includes(channel));
assert(Number.isSafeInteger(count) && count > 0, 'Use a positive number of cycles');
assert(['auto', 'software', 'off', 'hardware'].includes(values.graphics));
const engine = channel === 'webkit' ? webkit : channel === 'firefox' ? firefox : chromium;
if (values.graphics === 'software') assert.equal(engine, chromium, 'SwiftShader requires Chromium');
const cache = resolve('.art-cache');
const art = currentArtSet(cache);
assert(art, 'Run npm run art:fetch first to get the current published web art');
const record = createReport(values.report);
const prefix = '/storage/v1/object/public/game_assets/art/' + art.id + '/';
const files = new Map(
	art.files.map(([path, hash, type]) => [path, [blobFile(cache, hash, type), type]])
);
const host = '127.0.0.1';
const store = new PgrestEmu({ rpc: true });
const server = createServer((request, response) => {
	if (!request.url.startsWith(prefix)) return store.handle(request, response);
	const file = files.get(decodeURIComponent(request.url.split('?')[0].slice(prefix.length)));
	if (!file || !existsSync(file[0])) {
		response.writeHead(404);
		response.end();
		return;
	}
	response.writeHead(200, { 'content-type': file[1], 'cache-control': 'public, max-age=86400' });
	createReadStream(file[0])
		.on('error', () => response.destroy())
		.pipe(response);
});
async function listen(http) {
	http.listen(0, host);
	await once(http, 'listening');
	return http.address().port;
}

async function signIn(page, name) {
	await page.goto('/account?e2e=1', { waitUntil: 'domcontentloaded' });
	await page.waitForFunction(() => window.__arcAuth?.isInitialized);
	await page.evaluate((n) => window.__arcAuth.resolvePlayIdentity(n), name);
	await page.waitForFunction(() => window.__arcAuth?.isSignedIn);
}

// Both cases use the real production UI and the local two-player game. Holding
// the reply (rather than sleeping on the server) makes the pending state
// deterministic, even on slower machines.
async function checkDelayedUnlock(page, path, view, revision) {
	const endpoint = '**' + path + '/commands';
	const choose = page.getByTestId('location-Water Region').first();
	const change = page.getByTestId('exit-confirmed').first();
	for (const reject of [true, false]) {
		const held = Promise.withResolvers();
		let attempts = 0;
		const handler = async (route) => {
			attempts++;
			assert.equal(route.request().postDataJSON().command.type, 'unlockNavigation');
			await held.promise;
			if (reject) {
				await route.fulfill({ status: 409, json: { message: 'Test conflict' } });
			} else {
				await route.continue();
			}
		};
		await page.route(endpoint, handler);
		record('holding-unlock', { reject });
		// If an earlier assertion fails, page teardown rejects any pending
		// wait. Don't let that secondary error obscure the failing assertion.
		const response = page
			.waitForResponse((r) => new URL(r.url()).pathname === path + '/commands')
			.catch(() => null);
		try {
			await change.click();
			await choose.waitFor({ timeout: 3000 });
			assert.equal(await choose.isEnabled(), false, 'Map must await server confirmation');
			await choose.dispatchEvent('click');
			await page.waitForTimeout(1600);
			assert.equal(attempts, 1, 'Repeated input sent another move while changing destination');
			assert.equal(await choose.isEnabled(), false);
		} finally {
			held.resolve();
		}
		assert.equal((await response)?.status(), reject ? 409 : 200);
		await page.unroute(endpoint, handler);
		if (reject) await change.waitFor();
		else await page.waitForSelector('[data-testid="location-Water Region"]:enabled');
		assert.equal((await view()).projection.revision, revision + (reject ? 0 : 1));
		record('unlock-settled', { reject, attempts });
	}
}

async function checkCompactNavigation(page) {
	record('compact-navigation');
	const guide = page.getByRole('button', { name: 'End guide', exact: true }).first();
	if (await guide.isVisible()) await guide.click();
	await page.setViewportSize({ width: 844, height: 390 });
	const carousel = page.getByTestId('nav-carousel');
	// Use actual hit testing: dispatchEvent would miss the transparent slide
	// intercepting taps over cards that recede into the 3D carousel.
	await carousel.getByTestId('location-Water Region').click();
	const change = page.getByTestId('exit-confirmed');
	await change.waitFor();
	const inside = await change.evaluate((button) => {
		const panel = button.closest('[data-testid="confirmed-destination"]').getBoundingClientRect();
		const box = button.getBoundingClientRect();
		return (
			box.top >= Math.max(0, panel.top) &&
			box.bottom <= Math.min(innerHeight, panel.bottom) &&
			box.left >= Math.max(0, panel.left) &&
			box.right <= Math.min(innerWidth, panel.right)
		);
	});
	assert(inside, 'Change selection is clipped on a short landscape screen');
	await change.click();
	await page.waitForSelector('[data-testid="location-Water Region"]:enabled');
}

// A real five-second all-locked window, with the reveal delayed by going offline. The UI
// must not offer a new move at 0:00 or optimistically switch back to the map.
async function checkNavigationExpiry(page, path) {
	const change = page.getByTestId('exit-confirmed');
	const choose = page.getByTestId('location-Water Region').first();
	let sends = 0;
	const countMove = (r) => {
		if (new URL(r.url()).pathname === path + '/commands') sends++;
	};
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.reload({ waitUntil: 'domcontentloaded' });
	await choose.waitFor();
	page.on('request', countMove);
	try {
		await choose.dispatchEvent('click');
		await change.waitFor();
		const timers = page.getByTestId('nav-timer-secs');
		assert.equal(await timers.count(), 2);
		record('navigation-grace');
		// A suspended tab can deliver a click before its first clock tick.
		await change.evaluate((button) => {
			const now = Date.now;
			try {
				Date.now = () => now() + 10_000;
				button.click();
			} finally {
				Date.now = now;
			}
		});
		assert.equal(await change.count(), 1, 'Stale click reopened the map');
		await page.context().setOffline(true);
		await page.waitForFunction(
			() => {
				const times = [...document.querySelectorAll('[data-testid=nav-timer-secs]')];
				return times.length === 2 && times.every((t) => ['0:00', '0s'].includes(t.textContent));
			},
			null,
			{ timeout: 8_000 }
		);
		assert.equal(await change.count(), 0);
		assert.equal(await choose.count(), 0);
		await page.setViewportSize({ width: 844, height: 390 });
		await page.getByTestId('confirmed-destination').waitFor();
		assert.equal(await change.count(), 0);
		assert.equal(sends, 1, 'Expired change sent another command');
	} finally {
		await page.context().setOffline(false);
		page.off('request', countMove);
	}
	await page.waitForSelector('[data-testid=main-stage]:not([data-phase=navigation])');
	record('expired-navigation', { sends });
}

async function game(browser, baseURL, memory) {
	const options = { baseURL, viewport: { width: 1920, height: 1080 }, serviceWorkers: 'block' };
	// Start contexts sequentially: some WebKit builds can stall in CFNetwork
	// before a page exists. Report startup separately from a game timeout.
	async function openPlayer() {
		let timer;
		const context = await browser.newContext(options);
		try {
			return await Promise.race([
				context.newPage(),
				new Promise((_, reject) => {
					timer = setTimeout(
						() => reject(new Error('Browser page startup timed out before navigation')),
						30_000
					);
				})
			]);
		} finally {
			clearTimeout(timer);
		}
	}
	record('opening-players');
	const page = await openPlayer();
	const errors = [];
	page.on('crash', () => {
		record('page-crash', { player: 'host' });
		errors.push('page crash');
	});
	const guest = await openPlayer();
	guest.on('crash', () => {
		record('page-crash', { player: 'guest' });
		errors.push('guest page crash');
	});
	const first = page.context();
	const second = guest.context();
	page.setDefaultTimeout(20_000);
	page.on('pageerror', (err) => errors.push(err.name + ': ' + err.message.slice(0, 120)));
	const post = async (user, path, data = {}) => {
		const response = await user.request.post('/api/play/sessions' + path, {
			headers: { origin: baseURL },
			data: { cmdId: crypto.randomUUID(), ...data }
		});
		assert(response.ok(), 'Emulator ' + path + ' returned ' + response.status());
		return response.json();
	};
	record('sign-in');
	await Promise.all([signIn(page, 'Host'), signIn(guest, 'Guest')]);
	record('setting-up-room');
	const { projection } = await post(page, '', { displayName: 'Host' });
	const room = '/' + projection.roomCode;
	const guardians = projection.guardianPool.filter((g) => !['Pixia', 'Eclipse'].includes(g));
	await post(guest, room + '/join', { displayName: 'Guest' });
	for (const [user, seatColor, guardianName] of [
		[page, 'Red', guardians[0]],
		[guest, 'Blue', guardians[1]]
	]) {
		await post(user, room + '/claim-seat', { seatColor });
		await post(user, room + '/commands', { command: { type: 'selectGuardian', guardianName } });
	}
	await post(page, room + '/commands', {
		command: { type: 'setNavigationTimer', durationMs: null }
	});
	await post(page, room + '/start');
	const list = await page.request.get('/api/play/sessions');
	assert.equal(list.status(), 200);
	const { rooms } = await list.json();
	assert.equal(rooms.length, 1);
	assert.equal(rooms[0].roomCode, projection.roomCode);
	assert.equal(rooms[0].occupiedSeats, 2);
	const guestState = await second.storageState();
	await second.close();
	await page.bringToFront();

	let workers = 0;
	page.on('worker', (w) => {
		workers++;
		w.once('close', () => workers--);
	});
	await page.addInitScript((off) => {
		if (off) localStorage.setItem('asp:splat-quality', '"off"::v1');
		// No references to detached canvases/contexts. Count only the world
		// canvas, not the small spirit that intentionally retires on game start.
		const original = HTMLCanvasElement.prototype.getContext;
		const seen = new WeakSet();
		const state = (window.backgroundProbe = { created: 0, lost: 0 });
		HTMLCanvasElement.prototype.getContext = function (...args) {
			const ctx = original.apply(this, args);
			if (args[0] === 'webgl2' && ctx && this.matches('canvas.splat-canvas') && !seen.has(ctx)) {
				seen.add(ctx);
				state.created++;
				this.addEventListener('webglcontextlost', () => state.lost++);
			}
			return ctx;
		};
	}, values.graphics === 'off');
	record('opening-board');
	await page.goto('/play' + room, { waitUntil: 'domcontentloaded' });
	const choose = page.getByTestId('location-Water Region').first();
	const change = page.getByTestId('exit-confirmed').first();
	const deadline = Date.now() + 30000;
	while (Date.now() < deadline) {
		const skip = page.getByTestId('game-start-cutscene');
		const opening = page.locator('.ability-card button:not([disabled])').first();
		if (await skip.isVisible()) await skip.dispatchEvent('click', { timeout: 400 }).catch(() => {});
		else if ((await choose.isVisible()) && (await choose.isEnabled())) break;
		else if (await opening.isVisible())
			await opening.dispatchEvent('click', { timeout: 400 }).catch(() => {});
		await page.waitForTimeout(200);
	}
	assert((await choose.isVisible()) && (await choose.isEnabled()), 'Board did not open');
	await page.keyboard.press('Backquote');
	assert.equal(
		await page.locator('.splat-layer.fly').count(),
		0,
		'Authoring camera captured input'
	);
	const world = page.locator('canvas.splat-canvas.visible');
	const poster = page.locator('img.splat-canvas.visible');
	if (values.graphics !== 'off') await world.or(poster).first().waitFor();
	record('board-ready', { animated: await world.count(), stills: await poster.count() });
	if (values.graphics === 'hardware')
		assert(await world.count(), 'Expected an animated hardware world');
	if (values.graphics === 'software')
		assert(await poster.count(), 'Software rendering should use a still');
	const settings = page.getByTestId('toggle-settings');
	await settings.click();
	await page.getByTestId('settings-panel').waitFor();
	await page.keyboard.press('Escape');
	await page.getByTestId('settings-panel').waitFor({ state: 'hidden' });
	assert(await settings.evaluate((button) => document.activeElement === button));
	const initial = await page.evaluate(() => window.backgroundProbe);
	assert(initial.created <= (values.graphics === 'off' ? 0 : 1), 'Duplicate initial world');
	const sample = async (label, measure = false) => {
		const result = await page.evaluate(() => ({
			...window.backgroundProbe,
			liveWorlds: document.querySelectorAll('canvas.splat-canvas').length,
			stills: document.querySelectorAll('img.splat-canvas.visible').length,
			surfacePixels: [...document.querySelectorAll('canvas.splat-canvas')].reduce(
				(s, c) => s + c.width * c.height,
				0
			),
			heapMiB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null
		}));
		const sample = { label, ...result, workers };
		record('sample', sample);
		console.log(JSON.stringify(sample));
		if (memory && measure) record('resident-memory', { label, ...(await memory()) });
		assert.equal(result.created, initial.created, 'A new world context was created mid-game');
		if (values.graphics === 'hardware') {
			assert.equal(result.lost, 0, 'Unexpected context loss before the forced reset');
			assert.equal(result.liveWorlds, 1, 'Animated background fell back during the soak');
		}
		assert(result.liveWorlds <= (values.graphics === 'off' ? 0 : 1), 'An extra world was mounted');
		assert(result.surfacePixels <= 1152 * 648, 'Exceeded the background pixel budget');
		assert(workers <= 4, 'Unbounded worker growth');
		assert.deepEqual(errors, []);
	};
	await sample('ready', true);
	const destinations = ['Water Region', 'Forest Region', 'Fire Region', 'Arcane Abyss'];
	for (let i = 1; i <= count; i++) {
		// Unlocking keeps the last scene alive. Vary the destination to also
		// exercise decoder, texture, and worker handoff between different worlds.
		const destination = destinations[(i - 1) % destinations.length];
		record('locking', { cycle: i, destination });
		await page
			.getByTestId('location-' + destination)
			.first()
			.dispatchEvent('click');
		await change.waitFor();
		// Long enough for a real decode/worker startup, not a mount/unmount in the same task.
		await page.waitForTimeout(1200);
		await sample('lock ' + i, i === 1 || i % 5 === 0 || i === count);
		record('unlocking', { cycle: i });
		await change.dispatchEvent('click');
		await choose.waitFor();
		// The map appears immediately, but remains locked until the server replies.
		await page.waitForFunction(() =>
			document.querySelector('[data-testid="location-Water Region"]')?.matches(':enabled')
		);
		await page.waitForTimeout(220);
	}
	await sample('after unlock', true);
	let forcedLoss = false;
	if (await world.count()) {
		record('forcing-context-loss');
		const forced = await world.first().evaluate((canvas) => {
			const loss = canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context');
			loss?.loseContext();
			return !!loss;
		});
		if (forced) {
			forcedLoss = true;
			await poster.waitFor();
			assert(await poster.evaluate((img) => img.decode().then(() => img.naturalWidth > 0)));
			console.log('Forced context loss: still image decoded');
		}
	}
	const path = '/api/play/sessions' + room;
	const view = async () => {
		const r = await page.request.get(path + '/view');
		assert.equal(r.status(), 200);
		return r.json();
	};
	const before = await view();
	assert.equal(before.member.seatColor, 'Red');
	let sends = 0;
	await page.route('**' + path + '/commands', async (route) => {
		sends++;
		const result = await route.fetch();
		assert.equal(result.status(), 200);
		// Simulate a lost acknowledgement AFTER a successful durable write.
		await route.abort('connectionreset');
	});
	const full = () =>
		page.waitForResponse((r) => r.url() === baseURL + path + '/view' && r.status() === 200);
	const catchup = full();
	record('dropping-committed-reply');
	await choose.dispatchEvent('click');
	await catchup;
	await change.waitFor();
	assert.equal((await view()).projection.revision, before.projection.revision + 1);
	const banner = page.locator('.connection-banner');
	record('disconnecting');
	await first.setOffline(true);
	await banner.waitFor();
	const online = full();
	record('reconnecting');
	await first.setOffline(false);
	await online;
	await banner.waitFor({ state: 'hidden' });
	record('reloading');
	await page.reload({ waitUntil: 'domcontentloaded' });
	await change.waitFor();
	assert.equal(
		await change.evaluate((el) => !!el.closest('[inert]')),
		false,
		'Reload covered the current destination with the opening cutscene'
	);
	if (forcedLoss) {
		await poster.waitFor();
		assert.equal(await page.evaluate(() => window.backgroundProbe.created), 0);
		await settings.click();
		await page.getByTestId('graphics-recovery').waitFor();
		await settings.click();
		await page.getByTestId('settings-panel').waitFor({ state: 'hidden' });
		console.log('Reset survived reload: no WebGL retry loop');
	}
	const restored = await view();
	assert.equal(restored.member.id, before.member.id);
	assert.equal(restored.projection.revision, before.projection.revision + 1);
	assert.equal(sends, 1, 'An ambiguous command was automatically replayed');
	await page.unroute('**' + path + '/commands');
	await checkDelayedUnlock(page, path, view, restored.projection.revision);
	await checkCompactNavigation(page);
	// Restore only the emulator guest's request context after memory sampling.
	const other = await browser.newContext({ baseURL, storageState: guestState });
	try {
		await post(other, room + '/commands', {
			command: { type: 'lockNavigation', destination: 'Forest Region' }
		});
	} finally {
		await other.close();
	}
	await checkNavigationExpiry(page, path);
	assert.deepEqual(errors, []);
	record('passed', { forcedLoss, sends });
	console.log(
		'PASS: one commit after lost reply, offline recovery, same seat after reload, delayed unlock and rollback, compact navigation, expired navigation'
	);
}

let app, browser;
let closing = false;
try {
	record('build', { channel, graphics: values.graphics, cycles: count, headed: values.headed });
	const storagePort = await listen(server);
	const reservation = createServer();
	const port = await listen(reservation);
	const baseURL = 'http://' + host + ':' + port;
	Object.assign(process.env, {
		NODE_ENV: 'production',
		ARC_RESILIENCE_PREVIEW: '1',
		ARC_SVELTEKIT_OUT_DIR: '.svelte-kit-local-resilience',
		PUBLIC_SUPABASE_URL: baseURL,
		PUBLIC_ART_SUPABASE_URL: baseURL,
		PUBLIC_SUPABASE_ANON_KEY: 'local-emu',
		SUPABASE_SERVICE_ROLE_KEY: 'local-emu',
		PUBLIC_API_BASE_URL: '',
		PUBLIC_WS_SERVER_URL: '',
		ARC_E2E_STORE_PROXY: 'http://' + host + ':' + storagePort
	});
	try {
		const build = spawnSync(process.execPath, ['scripts/build-with-retry.mjs'], {
			stdio: 'inherit'
		});
		assert.equal(build.status, 0, 'Production build failed');
	} finally {
		reservation.close();
	}
	const { preview } = await import('vite');
	app = await preview({ preview: { port, host, strictPort: true, open: false } });
	record('launching');
	browser = await engine.launch({
		headless: !values.headed,
		channel: engine === chromium ? channel : undefined,
		args:
			values.graphics === 'software'
				? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']
				: []
	});
	console.log(channel, browser.version(), values.graphics);
	browser.on('disconnected', () => {
		if (!closing) record('browser-disconnected');
	});
	record('browser', { version: browser.version() });
	const memory = values.report && engine === chromium ? await chromiumProbe(browser, record) : null;
	await game(browser, baseURL, memory);
} catch (error) {
	// Keep paths, request bodies, credentials and page text out of the report.
	record('failed', { timeout: error?.name === 'TimeoutError' });
	throw error;
} finally {
	closing = true;
	await browser?.close();
	await app?.close();
	server.closeAllConnections();
	server.close();
}
