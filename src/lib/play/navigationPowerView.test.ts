import { describe, expect, it } from 'vitest';
import { navigationPowerAccess, navigationPowerChoice } from './navigationPowerView';
import type { SpectatorProjection } from './types';

function room(player: Record<string, unknown>, extra: Record<string, unknown> = {}): SpectatorProjection {
	return {
		status: 'active',
		phase: 'location',
		activeSeats: ['Red', 'Blue'],
		players: {
			Red: { mats: [], powerInventory: [], navigationDestination: 'Forest Region', ...player },
			Blue: { mats: [], navigationDestination: 'Forest Region' }
		},
		...extra
	} as unknown as SpectatorProjection;
}
const nothingOpen = { destination: null, flow: null };

describe('navigationPowerChoice', () => {
	it('no Power work: no screen', () => {
		expect(navigationPowerChoice(room({}), 'Red', nothingOpen)).toBeNull();
		expect(navigationPowerChoice(room({}), null, nothingOpen)).toBeNull(); // a spectator
		expect(navigationPowerChoice(room({}, { status: 'finished' }), 'Red', { destination: 'Water Region', flow: 'trade' })).toBeNull();
	});
	it('a draft, an offer and a trade offer each open their screen', () => {
		expect(navigationPowerChoice(room({ pendingPowerDrafts: [['a', 'b', 'c']] }), 'Red', nothingOpen)).toBe('draft');
		expect(navigationPowerChoice(room({ navigationPowerOffers: [{ id: 'o', powerId: 'a', options: [] }] }), 'Red', nothingOpen)).toBe('offer');
		expect(navigationPowerChoice(room({ pendingNavigationTrade: { id: 't', fromSeat: 'Blue', toSeat: 'Red' } }), 'Red', nothingOpen)).toBe('incomingTrade');
		// The trade I offered is not a choice for me: I wait.
		expect(navigationPowerChoice(room({ pendingNavigationTrade: { id: 't', fromSeat: 'Red', toSeat: 'Blue' } }), 'Red', nothingOpen)).toBeNull();
	});
	it('a Power that must be resolved comes before a draft and a trade offer', () => {
		const must = { navigationPowerOffers: [{ id: 'o', powerId: 'a', options: [], mandatory: true }] };
		expect(navigationPowerChoice(room({ ...must, pendingPowerDrafts: [['a']] }), 'Red', nothingOpen)).toBe('offer');
		expect(navigationPowerChoice(room({ ...must, pendingNavigationTrade: { id: 't', fromSeat: 'Blue', toSeat: 'Red' } }), 'Red', nothingOpen)).toBe('offer');
	});
	it('what the player opened shows when the game asks for nothing', () => {
		expect(navigationPowerChoice(room({}), 'Red', { destination: null, flow: 'acquire' })).toBe('acquire');
		expect(navigationPowerChoice(room({}), 'Red', { destination: null, flow: 'trade' })).toBe('trade');
		expect(navigationPowerChoice(room({}), 'Red', { destination: 'Water Region', flow: null })).toBe('destination');
		expect(navigationPowerChoice(room({ pendingPowerDrafts: [['a']] }), 'Red', { destination: 'Water Region', flow: 'trade' })).toBe('draft');
	});
});

describe('navigationPowerAccess', () => {
	const rune = { slotIndex: 0, hasRune: true, name: 'Flower', runeType: 'origin' };
	it('trade partners are the other players at the same location', () => {
		const access = navigationPowerAccess(room({ navigationPowerTradeEnabled: true }), 'Red');
		expect(access.tradeEnabled).toBe(true);
		expect(access.tradePartners).toEqual(['Blue']);
	});
	it('nothing can be started outside the Location step', () => {
		const access = navigationPowerAccess(room({ navigationPowerTradeEnabled: true, mats: [rune] }, { phase: 'cleanup' }), 'Red');
		expect(access.tradeEnabled).toBe(false);
		expect(access.canAcquire).toBe(false);
	});
});
