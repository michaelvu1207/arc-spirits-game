import { describe, expect, test } from 'vitest';
import { isBotSeat } from './isBotSeat';

describe('seat labels', () => {
	test('only a missing isBot flag falls back to the legacy name prefix', () => {
		expect(isBotSeat({ displayName: '🤖 Alice', isBot: false })).toBe(false);
		expect(isBotSeat({ displayName: 'Alice', isBot: true })).toBe(true);
		expect(isBotSeat({ displayName: '🤖 Legacy' })).toBe(true);
		expect(isBotSeat({ displayName: null })).toBe(false);
		expect(isBotSeat(undefined)).toBe(false);
	});

});
