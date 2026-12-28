import { describe, expect, it } from 'vitest';
import { showsAugmentPlacement, stageMoment, STAGE_MOMENTS } from './stagePriority';

describe('showsAugmentPlacement', () => {
	const base = { phase: 'awakening', activeAction: null, unplacedAugments: 2, pendingDecisions: 0 };
	it('Awakening: a pending decision card comes before the augment screen', () => {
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
	const none = { startCutscene: false, destinationReveal: false, realmEnter: false };
	it('nothing wants the centre: the normal stage shows', () => {
		expect(stageMoment(none)).toBeNull();
	});
	it('the dive into the realm waits for the show and the reveal', () => {
		expect(stageMoment({ ...none, startCutscene: true, realmEnter: true })).toBe('startCutscene');
		expect(stageMoment({ ...none, destinationReveal: true, realmEnter: true })).toBe('destinationReveal');
		expect(stageMoment({ ...none, realmEnter: true })).toBe('realmEnter'); // the others are over
	});
	it('only one moment at a time, whatever asks', () => {
		const all = { startCutscene: true, destinationReveal: true, realmEnter: true };
		expect(stageMoment(all)).toBe(STAGE_MOMENTS[0]);
	});
});
