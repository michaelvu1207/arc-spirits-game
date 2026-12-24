import { describe, expect, it, vi } from 'vitest';
import { chromiumProbe, residentMemory } from './web-resilience-probe.mjs';

const processes = [
	{ type: 'renderer', id: 101 },
	{ type: 'browser', id: 102 },
	{ type: 'GPU', id: 103 },
	{ type: 'renderer', id: 104 }
];

describe('web resilience diagnostics', () => {
	it('sums only this browser’s renderers and reports the GPU process separately', () => {
		const run = vi.fn(() => ({ stdout: '101 2048\r\n103 8192\r\n104 1024\r\n999 4096\r\n' }));
		const result = residentMemory([...processes, { type: 'GPU', id: '999' }], 'win32', run);
		expect(result).toEqual({ rendererMiB: 3, gpuProcessMiB: 8 });
		expect(run.mock.calls[0][0]).toBe('powershell.exe');
		expect(run.mock.calls[0][1].at(-1)).toContain('Get-Process -Id 101,103,104 -ErrorAction');
	});

	it('does not claim a drop to zero when a process disappears or sampling is blocked', () => {
		const run = () => ({ stdout: '  101   2048\n  103  2048\n' });
		expect(residentMemory(processes, 'darwin', run)).toEqual({
			rendererMiB: null,
			gpuProcessMiB: 2
		});
		expect(
			residentMemory(processes, 'win32', () => ({ error: new Error('not installed') }))
		).toEqual({});
	});

	it('keeps profile paths, launch arguments and device identifiers out of the report', async () => {
		const session = {
			send: vi
				.fn()
				.mockResolvedValueOnce({
					commandLine: 'private',
					gpu: {
						auxAttributes: { glRenderer: 'ANGLE D3D11' },
						devices: [{ deviceId: 123, driverVersion: 'test-version' }]
					}
				})
				.mockRejectedValueOnce(new Error('disconnected'))
		};
		const record = vi.fn();
		const memory = await chromiumProbe({ newBrowserCDPSession: async () => session }, record);
		expect(record.mock.calls).toEqual([
			['graphics', { renderer: 'ANGLE D3D11', drivers: ['test-version'] }]
		]);
		expect(await memory()).toEqual({});
	});
});
