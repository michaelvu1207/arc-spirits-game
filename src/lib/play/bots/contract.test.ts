import { describe, expect, test } from 'vitest';
import type { GameCommand, PublicGameState } from '../types';
import {
	BOT_CONTRACT_VERSION,
	DEFAULT_BOT_PROFILE_KEY,
	actionIdForCommand,
	aiBotProfile,
	aiModelId,
	aiModelKey,
	buildBotObservation,
	isAiBotProfile,
	commandForDecision,
	normalizeBotProfileKey
} from './contract';

describe('bot contract', () => {
	test('normalizes legacy heuristic profile names to the ML policy key', () => {
		expect(normalizeBotProfileKey('neural')).toBe(DEFAULT_BOT_PROFILE_KEY);
		expect(normalizeBotProfileKey('fast')).toBe(DEFAULT_BOT_PROFILE_KEY);
		expect(normalizeBotProfileKey('pvphunter')).toBe(DEFAULT_BOT_PROFILE_KEY);
		expect(normalizeBotProfileKey(null)).toBe(DEFAULT_BOT_PROFILE_KEY);
	});

	test('an AI seat keeps its model choice in its profile', () => {
		expect(aiBotProfile('fable')).toBe('ai:fable');
		expect(aiBotProfile('ai:OPUS')).toBe('ai:opus');
		// No choice, or a model the site does not offer: the worker's own default.
		expect(aiBotProfile(undefined)).toBe('ai');
		expect(aiBotProfile('haiku')).toBe('ai');
		expect(aiBotProfile('ai')).toBe('ai');
		for (const profile of ['ai', 'AI', 'ai:opus', 'ai:fable']) expect(isAiBotProfile(profile)).toBe(true);
		for (const profile of ['neural', 'aim', 'expert', null]) expect(isAiBotProfile(profile)).toBe(false);
		expect(aiModelKey('ai:fable')).toBe('fable');
		expect(aiModelId('ai:fable')).toBe('claude-fable-5-2');
		expect(aiModelId('ai:opus')).toBe('claude-opus-5-5');
		expect(aiModelId('ai')).toBeNull();
		// Paths that do not know about AI seats still fall back to the built-in policy.
		expect(normalizeBotProfileKey('ai:fable')).toBe(DEFAULT_BOT_PROFILE_KEY);
	});

	test('builds stable action ids from canonical command JSON', () => {
		const command = {
			optionId: 'rest',
			type: 'resolveDecision',
			decisionId: 'choice-1'
		} as GameCommand;

		expect(actionIdForCommand(command)).toBe(
			`${BOT_CONTRACT_VERSION}:{"decisionId":"choice-1","optionId":"rest","type":"resolveDecision"}`
		);
	});

	test('resolves a decision back to one of the advertised legal commands', () => {
		const command = { type: 'lockNavigation', destination: 'Mountain Region' } as GameCommand;
		const observation = buildBotObservation({} as PublicGameState, 'Red', [command]);

		expect(
			commandForDecision(observation, {
				contract: BOT_CONTRACT_VERSION,
				actionId: actionIdForCommand(command)
			})
		).toEqual(command);
	});
});
