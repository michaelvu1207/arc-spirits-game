import { describe, expect, it } from 'vitest';
import { showsAugmentPlacement, stageMoment, STAGE_MOMENTS } from './stagePriority';

describe('showsAugmentPlacement', () => {
	const base = { phase: 'awakening', activeAction: null, unplacedAugments: 2, pendingDecisions: 0 };
	it('Awakening: a pending decision card (a relic tool) comes before the augment screen', () => {
		expect(showsAugmentPlacement({ ...base, pendingDecisions: 1 })).toBe(false);
		expect(showsAugmentPlacement(base)).toBe(true); // the card is answered: place the augments
	});
	it('other steps keep the old order (augments first)', () => {
		for (const phase of ['location', 'encounter', 'benefits', 'cleanup']) {
			expect(showsAugmentPlacement({ ...base, phase, pendingDecisions: 1 })).toBe(true);
		}
	});
	it('no augments, or in combat: no augment screen', () => {
		expect(showsAugmentPlacement({ ...base, unplacedAugments: 0 })).toBe(false);
		expect(showsAugmentPlacement({ ...base, activeAction: 'combat' })).toBe(false);
	});
});

describe('stageMoment', () => {
	const none = { startCutscene: false, destinationReveal: false, realmEnter: false, powerChoice: false };
	it('nothing wants the centre: the normal stage shows', () => {
		expect(stageMoment(none)).toBeNull();
	});
	it('game start: the Power choice waits for the starting-spirits show', () => {
		expect(stageMoment({ ...none, startCutscene: true, powerChoice: true })).toBe('startCutscene');
		expect(stageMoment({ ...none, powerChoice: true })).toBe('powerChoice'); // the show is over
	});
	it('a Power choice waits for the reveal and the dive into the realm', () => {
		expect(stageMoment({ ...none, destinationReveal: true, powerChoice: true })).toBe('destinationReveal');
		expect(stageMoment({ ...none, realmEnter: true, powerChoice: true })).toBe('realmEnter');
	});
	it('only one moment at a time, whatever asks', () => {
		const all = { startCutscene: true, destinationReveal: true, realmEnter: true, powerChoice: true };
		expect(stageMoment(all)).toBe(STAGE_MOMENTS[0]);
	});
});
