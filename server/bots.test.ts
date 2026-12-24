import { expect, test } from 'vitest';
import { botMemberIdAt, hasBotSeats, seatedBotSeats } from './bots';
import type { PublicGameState } from '../src/lib/play/types';

const state = {
	seats: {
		Red: { memberId: 'human', displayName: '🤖 Blue' },
		Blue: { memberId: 'bot', displayName: 'Nameless Spirit' }
	}
} as unknown as PublicGameState;

test('a display name cannot grant the room bot driver control of a human seat', () => {
	const bots = new Map([['bot', null]]);
	expect(seatedBotSeats(state, bots)).toEqual(['Blue']);
	expect(botMemberIdAt(state, 'Red', bots)).toBeNull();
	expect(botMemberIdAt(state, 'Blue', bots)).toBe('bot');
});

test('an empty or unavailable membership lookup never delegates a turn by name', () => {
	expect(hasBotSeats(state, new Map())).toBe(false);
});
