import type { GameCommand, PublicGameState, SeatColor } from '../types';

export const BOT_CONTRACT_VERSION = 'arc-bot-v1';
export const ML_BOT_PROFILE_KEY = 'neural';
/** Champion net + Gumbel root search at the strategic nodes (nav/encounter). */
export const EXPERT_BOT_PROFILE_KEY = 'expert';
export const DEFAULT_BOT_PROFILE_KEY = ML_BOT_PROFILE_KEY;

export const BOT_PROFILE_KEYS = [ML_BOT_PROFILE_KEY, EXPERT_BOT_PROFILE_KEY] as const;

/**
 * An "AI player" seat: a bot member (is_bot) whose decisions come from Claude through the
 * laptop AI worker (/api/ai/*, src/lib/play/server/aiPlayers.ts). Stored in bot_profile like
 * the other keys, but deliberately NOT in BOT_PROFILE_KEYS: every path that does not know about
 * AI seats (the bot-fill difficulty, the WebSocket room server) normalizes it to the neural
 * policy, so an AI seat can never be left without a player.
 */
export const AI_BOT_PROFILE_KEY = 'ai';

/**
 * The Claude models the host can choose for an AI seat. The choice is kept in the seat's
 * bot_profile as `ai:<key>` ("ai:opus", "ai:fable"); a bare `ai` leaves the model to the
 * worker (its ARC_AI_MODEL). `model` is the id the worker sends to the model proxy.
 */
export const AI_MODELS = [
	{ key: 'opus', label: 'Opus', model: 'claude-opus-5-5' },
	{ key: 'fable', label: 'Fable', model: 'claude-fable-5-2' }
] as const;
export type AiModelKey = (typeof AI_MODELS)[number]['key'];
export const DEFAULT_AI_MODEL_KEY: AiModelKey = 'opus';

export function isAiBotProfile(value: unknown): boolean {
	if (typeof value !== 'string') return false;
	const key = value.toLowerCase();
	return key === AI_BOT_PROFILE_KEY || key.startsWith(`${AI_BOT_PROFILE_KEY}:`);
}

/** The model key in "opus" / "ai:opus", or null when none (or an unknown one) is named. */
export function aiModelKey(value: unknown): AiModelKey | null {
	if (typeof value !== 'string') return null;
	const key = value.toLowerCase().replace(/^ai:/, '');
	return AI_MODELS.find((m) => m.key === key)?.key ?? null;
}

/** The bot_profile of an AI seat with this model choice: "ai:opus", or "ai" without one. */
export function aiBotProfile(model?: unknown): string {
	const key = aiModelKey(model);
	return key ? `${AI_BOT_PROFILE_KEY}:${key}` : AI_BOT_PROFILE_KEY;
}

/** The proxy model id of an AI seat's bot_profile, or null (the worker's own default). */
export function aiModelId(profile: unknown): string | null {
	const key = aiModelKey(profile);
	return key ? AI_MODELS.find((m) => m.key === key)!.model : null;
}

export type BotProfileKey = (typeof BOT_PROFILE_KEYS)[number];
export type BotActionId = `${typeof BOT_CONTRACT_VERSION}:${string}`;

export interface BotLegalActionV1 {
	actionId: BotActionId;
	command: GameCommand;
}

export interface BotObservationV1 {
	contract: typeof BOT_CONTRACT_VERSION;
	seat: SeatColor;
	state: PublicGameState;
	legalActions: BotLegalActionV1[];
}

export interface BotDecisionV1 {
	contract: typeof BOT_CONTRACT_VERSION;
	actionId: BotActionId;
}

export function isBotProfileKey(value: unknown): value is BotProfileKey {
	return typeof value === 'string' && BOT_PROFILE_KEYS.includes(value as BotProfileKey);
}

export function normalizeBotProfileKey(value: unknown): BotProfileKey {
	const key = typeof value === 'string' ? value.toLowerCase() : '';
	return isBotProfileKey(key) ? key : DEFAULT_BOT_PROFILE_KEY;
}

export function actionIdForCommand(command: GameCommand): BotActionId {
	return `${BOT_CONTRACT_VERSION}:${stableJson(command)}`;
}

export function legalActionForCommand(command: GameCommand): BotLegalActionV1 {
	return {
		actionId: actionIdForCommand(command),
		command
	};
}

export function buildBotObservation(
	state: PublicGameState,
	seat: SeatColor,
	commands: GameCommand[]
): BotObservationV1 {
	return {
		contract: BOT_CONTRACT_VERSION,
		seat,
		state,
		legalActions: commands.map(legalActionForCommand)
	};
}

export function commandForDecision(
	observation: BotObservationV1,
	decision: BotDecisionV1
): GameCommand | null {
	if (decision.contract !== BOT_CONTRACT_VERSION) return null;
	return (
		observation.legalActions.find((action) => action.actionId === decision.actionId)?.command ??
		null
	);
}

function stableJson(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
	if (value && typeof value === 'object') {
		const record = value as Record<string, unknown>;
		return `{${Object.keys(record)
			.sort()
			.map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`)
			.join(',')}}`;
	}
	return JSON.stringify(value);
}
