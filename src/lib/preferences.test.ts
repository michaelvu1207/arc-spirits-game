import { afterEach, describe, expect, it, vi } from 'vitest';
import { readPreference, writePreference } from './preferences';
import { persistedState } from './persistedState.svelte';

const environment = vi.hoisted(() => ({ browser: true }));
vi.mock('$app/environment', () => environment);

afterEach(() => {
	environment.browser = true;
	vi.unstubAllGlobals();
});

describe('optional browser preferences', () => {
	it('keeps raw player names and versioned settings compatible', () => {
		const data = new Map<string, string>();
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => data.get(key) ?? null,
			setItem: (key: string, value: string) => data.set(key, value)
		});
		writePreference('arc-player-name', 'Leaf');
		expect(readPreference('arc-player-name')).toBe('Leaf');
		persistedState('asp:splat-quality', '60').value = 'off';
		expect(data.get('asp:splat-quality')).toBe('"off"::v1');
		expect(persistedState('asp:splat-quality', '60').value).toBe('off');
		expect(persistedState('asp:splat-quality', '30', { version: 2 }).value).toBe('30');
	});

	it('handles a denied storage getter before any storage method can run', () => {
		vi.stubGlobal('localStorage', undefined);
		Object.defineProperty(globalThis, 'localStorage', {
			configurable: true,
			get() {
				throw new DOMException('Access denied', 'SecurityError');
			}
		});
		expect(readPreference('arc-player-name')).toBeNull();
		expect(() => writePreference('arc-player-name', 'Leaf')).not.toThrow();
		const setting = persistedState('asp:splat-quality', '60');
		expect(setting.value).toBe('60');
		setting.value = 'off';
		expect(setting.value).toBe('off');
	});

	it('keeps in-memory updates after quota failure and ignores malformed settings', () => {
		vi.stubGlobal('localStorage', {
			getItem: () => 'not-json::v1',
			setItem: () => {
				throw new DOMException('Full', 'QuotaExceededError');
			}
		});
		const setting = persistedState('asp:music', 'on');
		expect(setting.value).toBe('on');
		setting.value = 'off';
		expect(setting.value).toBe('off');
		setting.reset();
		expect(setting.value).toBe('on');
	});

	it('never touches storage during server rendering', () => {
		environment.browser = false;
		const storage = { getItem: vi.fn(), setItem: vi.fn() };
		vi.stubGlobal('localStorage', storage);
		expect(readPreference('name')).toBeNull();
		writePreference('name', 'Leaf');
		expect(storage.getItem).not.toHaveBeenCalled();
		expect(storage.setItem).not.toHaveBeenCalled();
	});
});

describe('graphics recovery is tab-local', () => {
	it('survives reload without overwriting the preferred quality, until an explicit retry', async () => {
		vi.stubGlobal('document', { wasDiscarded: false });
		const data = new Map<string, string>();
		vi.stubGlobal('sessionStorage', {
			getItem: (key: string) => data.get(key) ?? null,
			setItem: (key: string, value: string) => data.set(key, value),
			removeItem: (key: string) => data.delete(key)
		});
		vi.resetModules();
		const first = await import('./stores/graphicsSettings.svelte');
		expect(first.getGraphicsSettings().safeGraphics).toBe(false);
		first.markGraphicsReset();
		expect(first.getGraphicsSettings().splatQuality).toBe('30');
		vi.resetModules();
		const second = await import('./stores/graphicsSettings.svelte');
		expect(second.getGraphicsSettings().safeGraphics).toBe(true);
		second.setSplatQuality('off');
		second.setSplatQuality('60');
		expect(second.getGraphicsSettings().safeGraphics).toBe(false);
		expect(data.size).toBe(0);
	});
	it('a discarded tab can reopen safely even with storage blocked', async () => {
		vi.resetModules();
		vi.stubGlobal('document', { wasDiscarded: true });
		vi.stubGlobal('sessionStorage', undefined);
		const graphics = await import('./stores/graphicsSettings.svelte');
		expect(graphics.getGraphicsSettings().safeGraphics).toBe(true);
		expect(() => graphics.markGraphicsReset()).not.toThrow();
		graphics.setSplatQuality('off');
		expect(graphics.getGraphicsSettings().safeGraphics).toBe(false);
	});
});
