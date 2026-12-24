// One live opponent contract, shared by the game server, clients and the standalone worker.
// Do not route web games through the policy keys used by the offline self-play lab.
export const LIVE_AI_MODEL = 'claude-opus-5-6';
export const LIVE_AI_PROFILE = 'ai:opus';
export const LIVE_AI_LABEL = 'Opus 5.6';
