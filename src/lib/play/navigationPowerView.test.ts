import { describe, expect, it } from 'vitest';
import { navigationPowerChoice } from './navigationPowerView';
import type { SpectatorProjection } from './types';

function room(
	player: Record<string, unknown>,
	extra: Record<string, unknown> = {}
): SpectatorProjection {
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

describe('navigationPowerChoice', () => {
	it('no Power work: no screen', () => {
		expect(navigationPowerChoice(room({}), 'Red')).toBeNull();
		expect(navigationPowerChoice(room({}), null)).toBeNull(); // a spectator
		expect(
			navigationPowerChoice(
				room({ pendingPowerDrafts: [['thorn-ward']] }, { status: 'finished' }),
				'Red'
			)
		).toBeNull();
	});
	it('a draft, an offer and a trade offer each open their screen', () => {
		expect(navigationPowerChoice(room({ pendingPowerDrafts: [['a', 'b', 'c']] }), 'Red')).toBe(
			'draft'
		);
		expect(
			navigationPowerChoice(
				room({ navigationPowerOffers: [{ id: 'o', powerId: 'a', options: [] }] }),
				'Red'
			)
		).toBe('offer');
		expect(
			navigationPowerChoice(
				room({ pendingNavigationTrade: { id: 't', fromSeat: 'Blue', toSeat: 'Red' } }),
				'Red'
			)
		).toBe('incomingTrade');
		// The trade I offered is not a choice for me: I wait.
		expect(
			navigationPowerChoice(
				room({ pendingNavigationTrade: { id: 't', fromSeat: 'Red', toSeat: 'Blue' } }),
				'Red'
			)
		).toBeNull();
	});
	it('a Power that must be resolved comes before a draft and a trade offer', () => {
		const must = {
			navigationPowerOffers: [{ id: 'o', powerId: 'a', options: [], mandatory: true }]
		};
		expect(navigationPowerChoice(room({ ...must, pendingPowerDrafts: [['a']] }), 'Red')).toBe(
			'offer'
		);
		expect(
			navigationPowerChoice(
				room({ ...must, pendingNavigationTrade: { id: 't', fromSeat: 'Blue', toSeat: 'Red' } }),
				'Red'
			)
		).toBe('offer');
	});
	it('an optional offer also precedes the trade response it temporarily blocks', () => {
		const old = room({
			navigationPowerOffers: [{ id: 'o', powerId: 'a', options: [{ id: 'decline' }] }],
			pendingNavigationTrade: { id: 't', fromSeat: 'Blue', toSeat: 'Red' }
		});
		expect(navigationPowerChoice(old, 'Red')).toBe('offer');
	});

	it.each(['Forest Region', 'Mountain Region', 'Water Region', 'Fire Region', 'Arcane Abyss'])(
		'never opens a purchase, play or trade at %s, even with runes and legacy inventory',
		(navigationDestination) => {
			const old = {
				navigationDestination,
				mats: [{ slotIndex: 0, hasRune: true, name: 'Forest Rune', type: 'rune' }],
				powerInventory: ['thorn-ward'],
				navigationPowerTradeEnabled: true,
				pendingNavigationPower: 'thorn-ward'
			};
			expect(navigationPowerChoice(room(old), 'Red')).toBeNull();
			expect(navigationPowerChoice(room(old, { phase: 'navigation' }), 'Red')).toBeNull();
		}
	);
});
