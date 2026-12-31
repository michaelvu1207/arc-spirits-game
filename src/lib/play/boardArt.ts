// The service worker and the board must use the same cache keys. Keep this
// module independent of the game engine, Svelte and browser globals.
export const ACTION_ART = {
	rest: '/icons/rest.svg?v=3',
	cultivate: '/icons/cultivate.svg?v=3',
	spiritSummon: '/icons/spirit-world-summon.svg?v=3',
	abyssSummon: '/icons/arcane-abyss-summon.svg?v=3',
	draw: '/icons/draw-monster-card.svg?v=3',
	fight: '/icons/fight-monster.svg?v=3'
} as const;

export const MONSTER_BACK_ART = {
	1: '/monster-cards/difficulty-1-back.webp?v=3',
	2: '/monster-cards/difficulty-2-back.webp?v=3',
	3: '/monster-cards/difficulty-3-back.webp?v=3'
} as const;
