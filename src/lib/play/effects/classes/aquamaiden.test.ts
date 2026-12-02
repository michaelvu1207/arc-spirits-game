import { describe, expect, it } from 'vitest';
import { fire, spirit } from './testHelpers';

describe('Shorekeeper', () => {
	it('reduces incoming damage by each awakened Water Region spirit', () => {
		const { player } = fire({ 'Shorekeeper': 1 }, 'onTakeDamage', {
			player: {
				spirits: [
					spirit(1, { 'Shorekeeper': 1 }, { origins: { 'Water Region': 1 } }),
					spirit(2, {}, { origins: { 'Water Region': 1 } })
				]
			}
		});
		expect(player.damageReduction).toBe(2);
	});
});
