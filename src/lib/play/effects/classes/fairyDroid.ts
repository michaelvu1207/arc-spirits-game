import type { ClassAbility } from './types';

// Herder (Young Shepherd) — "You may place up to 3 [Spirit Augments] on each of your Beast spirits."
// (Worded so on 2026-12-21, Michael: "you may place up to 3 spirit augments (not holding) ... if the
// shepard is gone, the augments dont disappear". The limit is checked only when an augment is placed.)
// (Michael, 2026-12-15: "you may put up to three augments on beast spirits"; the spirit was Yak
// Herder until then, and let each Arcane spirit hold 2.) Capacity only, read by augments.ts
// `ownerAugmentCapacity`; a Beast spirit is a spirit whose own card has the Beast class.

export const ability: ClassAbility[] = [];
