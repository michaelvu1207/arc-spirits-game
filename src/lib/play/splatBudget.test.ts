import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { DEFAULT_SPLAT, SPLAT_BY_DESTINATION } from './locations';
import { softwareRenderer, splatBufferSize, splatPoster } from './splatBudget';

describe('decorative graphics budget', () => {
	it('keeps normal desktop and high-DPR phone scales and bounds large monitors', () => {
		expect(splatBufferSize(1920, 1080, false, 2)).toEqual({ width: 1152, height: 648 });
		expect(splatBufferSize(390, 840, true, 3)).toEqual({ width: 156, height: 336 });
		for (const [w, h] of [
			[1280, 720],
			[3840, 2160],
			[8192, 8192],
			[5120, 1440],
			[340, 16000],
			[1, 1]
		]) {
			const { width, height } = splatBufferSize(w, h, false, 1);
			expect(width * height).toBeLessThanOrEqual(1152 * 648);
			expect(Math.max(width, height)).toBeLessThanOrEqual(2048);
			expect(Math.min(width, height)).toBeGreaterThan(0);
		}
	});
	it('every playable scene has a real fallback, not a second scene', () => {
		for (const url of [DEFAULT_SPLAT, ...Object.values(SPLAT_BY_DESTINATION)]) {
			const still = splatPoster(url);
			expect(still).toMatch(/\.webp$/);
			expect(existsSync('static' + still)).toBe(true);
		}
		expect(splatPoster(null)).toBeNull();
		expect(splatPoster('/dev/new.spz')).toBeNull();
	});
	it.each([
		['ANGLE (Google, Vulkan SwiftShader Device)', true],
		['Microsoft Basic Render Driver', true],
		['llvmpipe', true],
		['ANGLE (Intel, Direct3D11)', false],
		['Apple M5 Pro', false],
		['', false]
	] as const)('recognizes software rendering without blocking hardware: %s', (name, soft) => {
		const gl = {
			getExtension: () => (name ? { UNMASKED_RENDERER_WEBGL: 1 } : null),
			getParameter: () => name
		};
		expect(softwareRenderer(gl as unknown as WebGL2RenderingContext)).toBe(soft);
	});
});
