// Test runner only. Report measurements from this launched browser, not other
// browsers on the machine. Never serialize a whole CDP response: it can contain
// command lines and local profile paths.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { release } from 'node:os';

export function createReport(enabled) {
	if (!enabled) return () => {};
	mkdirSync('output', { recursive: true });
	const path = `output/web-resilience-${Date.now()}-${process.pid}.jsonl`;
	writeFileSync(path, '', { flag: 'wx' });
	console.log('Local diagnostic report:', path);
	const start = performance.now();
	const record = (event, details = {}) => {
		const ms = Math.round(performance.now() - start);
		// Write before continuing: a renderer or browser crash can prevent the
		// end-of-test summary from ever running.
		writeFileSync(path, JSON.stringify({ ms, event, ...details }) + '\n', { flag: 'a' });
	};
	record('host', { os: process.platform, release: release(), arch: process.arch });
	return record;
}

// Both commands report KiB. Only PID and working set leave the child process.
// Numeric ids come from the browser process, not the page. Missing processes
// are normal during navigation; never turn incomplete data into a false zero.
export function residentMemory(processInfo, platform = process.platform, run = spawnSync) {
	const targets = processInfo.filter(
		(p) => (p.type === 'renderer' || p.type === 'GPU') && Number.isSafeInteger(p.id) && p.id > 0
	);
	if (!targets.length) return {};
	const ids = targets.map((p) => p.id).join(',');
	const options = { encoding: 'utf8', timeout: 2500, windowsHide: true };
	const result =
		platform === 'win32'
			? run(
					'powershell.exe',
					[
						'-NoProfile',
						'-NonInteractive',
						'-Command',
						`Get-Process -Id ${ids} -ErrorAction SilentlyContinue | ForEach-Object { ` +
							`'{0} {1}' -f $_.Id, [math]::Floor($_.WorkingSet64 / 1KB) }`
					],
					options
				)
			: run('ps', ['-p', ids, '-o', 'pid=,rss='], options);
	if (result.error || !result.stdout) return {};
	const rows = new Map();
	for (const match of result.stdout.matchAll(/^[ \t]*(\d+)[ \t]+(\d+)[ \t]*\r?$/gm)) {
		rows.set(Number(match[1]), Number(match[2]));
	}
	function sum(type) {
		const processes = targets.filter((p) => p.type === type);
		if (!processes.length || processes.some((p) => !rows.has(p.id))) return null;
		return Math.round(processes.reduce((total, p) => total + rows.get(p.id), 0) / 1024);
	}
	return { rendererMiB: sum('renderer'), gpuProcessMiB: sum('GPU') };
}

// Don't let optional measurements block gameplay when the driver is wedged.
async function bounded(request) {
	let timer;
	try {
		return await Promise.race([
			request,
			new Promise((resolve) => {
				timer = setTimeout(resolve, 2500);
			})
		]);
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
	}
}

export async function chromiumProbe(browser, record) {
	const session = await bounded(browser.newBrowserCDPSession());
	const info = session && (await bounded(session.send('SystemInfo.getInfo')));
	record('graphics', {
		renderer: info?.gpu?.auxAttributes?.glRenderer ?? null,
		drivers: info?.gpu?.devices?.map((d) => d.driverVersion).filter(Boolean) ?? []
	});
	return async () => {
		const data = session && (await bounded(session.send('SystemInfo.getProcessInfo')));
		if (!data?.processInfo) return {};
		return residentMemory(data.processInfo);
	};
}
