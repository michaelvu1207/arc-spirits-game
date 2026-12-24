import { BOT_NAME_PREFIX } from './roomLifecycle';
import type { LobbySeatState } from './types';

/** A projected false is authoritative too: a human can use the legacy bot prefix. */
export function isBotSeat(
	seat: Pick<LobbySeatState, 'displayName' | 'isBot'> | undefined
): boolean {
	return seat?.isBot ?? seat?.displayName?.startsWith(BOT_NAME_PREFIX) ?? false;
}
