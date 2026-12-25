/**
 * Location display names (owner rename, 2026-12-05): the three Spirit World LOCATIONS are shown
 * as Great Plains / Spirit Sanctuary / Mystical Forest, while the internal identifiers
 * ('Forest Region' / 'Water Region' / 'Fire Region') and the ORIGIN names stay as they are.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LOCATION_LABEL, locationLabel } from './locations';
import { ALL_DESTINATIONS, type PlayCatalog, type PlaySpirit, type PrivatePlayerState, type PublicGameState, type SeatColor } from './types';
import { createRng } from './rng';
import { buildEffectContext } from './effects/context';
import { checkAwakenCondition } from './effects/awaken';
import { AWAKEN_SPIRIT_IDS, recordTravelingTraderProgress } from './effects/awakenHandlers';
import { ability as stormKing } from './effects/classes/deepSeaHunter';
import { destinationSummaries, labelFor, spiritLine } from './agents/labels';
import { buildRulesBrief } from './agents/rulesBrief';
import { loadLocalDesignCatalog } from './agents/catalog';

const OLD_NAMES = /\b(Forest|Water|Fire) Region\b/;
// Wording of 2026-12-24 (Michael: "his interactions should be do no location actions at the Spirit Sanctuary").
const NEW_TRADER_TEXT = 'Do no location actions at the Spirit Sanctuary.';
const DECEMBER_TRADER_TEXT = 'Go to the Spirit Sanctuary; do no interactions.';
const OLD_TRADER_TEXT = 'Go to the Water Region; do no interactions.';
const OLDEST_TRADER_TEXT = 'Navigate to the Water Region and do no location interactions.';

describe('location labels', () => {
	it('shows the three renamed locations; the Arcane Abyss keeps its name', () => {
		expect(LOCATION_LABEL).toEqual({
			'Forest Region': 'Great Plains',
			'Water Region': 'Spirit Sanctuary',
			'Fire Region': 'Mystical Forest',
			'Arcane Abyss': 'Arcane Abyss'
		});
		expect(Object.keys(LOCATION_LABEL).sort()).toEqual([...ALL_DESTINATIONS].sort());
		expect(locationLabel('Water Region')).toBe('Spirit Sanctuary');
		expect(locationLabel('Arcane Abyss')).toBe('Arcane Abyss');
	});

	it('returns anything else unchanged (retired location, other origins, unknown text)', () => {
		for (const name of ['Mountain Region', 'Sun', 'Moon', 'Forest', 'none', '?', ''])
			expect(locationLabel(name)).toBe(name);
	});

	it('an origin shown on a spirit keeps its name (agent spirit line)', () => {
		const line = spiritLine({ name: 'Vine Fox', cost: 3, classes: { Beast: 1 }, origins: { 'Forest Region': 1 } });
		expect(line).toBe('Vine Fox (cost 3, Forest Region; Beast)');
	});

	it('the choices an agent makes name the new locations', () => {
		const state = { players: {} } as Parameters<typeof labelFor>[1];
		const label = (destination: (typeof ALL_DESTINATIONS)[number]) =>
			labelFor({ type: 'lockNavigation', destination }, state, 'Red', { guardians: [], spirits: [], mats: [], classes: [], dice: [], monsters: [] } as PlayCatalog);
		expect(label('Forest Region')).toBe('Go to Great Plains');
		expect(label('Water Region')).toBe('Go to Spirit Sanctuary');
		expect(label('Fire Region')).toBe('Go to Mystical Forest');
		expect(label('Arcane Abyss')).toMatch(/^Go to Arcane Abyss /);
	});

	it('Ocean King offers the new names and keeps the internal ids', () => {
		const choose = stormKing.flatMap((a) => a.breakpoints ?? []).flatMap((b) => b.actions)[0] as {
			options: { id: string; label: string }[];
		};
		expect(choose.options).toEqual([
			{ id: 'keep', label: 'Keep my destination' },
			{ id: 'Forest Region', label: 'Move to Great Plains' },
			{ id: 'Water Region', label: 'Move to Spirit Sanctuary' },
			{ id: 'Fire Region', label: 'Move to Mystical Forest' },
			{ id: 'Arcane Abyss', label: 'Move to Arcane Abyss' }
		]);
	});
});

describe('Traveling Trader awaken condition', () => {
	const trader = (): PlaySpirit => ({
		slotIndex: 1,
		id: AWAKEN_SPIRIT_IDS.travelingTrader,
		name: 'Traveling Trader',
		cost: 7,
		classes: {},
		origins: { 'Water Region': 1 },
		isFaceDown: true
	});
	const check = (text: string, destination: string, used: string[] = []) => {
		const spirit = trader();
		const player = {
			playerColor: 'Red',
			spirits: [spirit],
			mats: [],
			navigationDestination: destination,
			actionsUsedThisRound: used,
			awakenProgress: {}
		} as unknown as PrivatePlayerState;
		recordTravelingTraderProgress(player);
		const catalog = {
			guardians: [],
			spirits: [{ id: spirit.id, name: spirit.name, cost: 7, classes: {}, origins: {}, awaken: { kind: 'text', text } }],
			mats: [],
			classes: [],
			dice: [],
			monsters: []
		} as unknown as PlayCatalog;
		const state = { rng: createRng(1), players: { Red: player }, activeSeats: ['Red'] as SeatColor[] } as unknown as PublicGameState;
		const ctx = buildEffectContext({ state, seat: 'Red', player, trigger: 'awakening', log: [], traitCount: 0, catalog });
		return checkAwakenCondition(ctx, { spirit }).ok;
	};

	it('the data names the Spirit Sanctuary', () => {
		const raw = readFileSync(join(process.cwd(), 'data', 'hex_spirits.json'), 'utf8');
		expect(raw).toContain(`"${NEW_TRADER_TEXT}"`);
		expect(raw).not.toContain(OLD_TRADER_TEXT);
		const catalog = loadLocalDesignCatalog(join(process.cwd(), 'data'));
		const spirit = catalog.spirits.find((s) => s.id === AWAKEN_SPIRIT_IDS.travelingTrader);
		expect(spirit?.awaken).toEqual({ kind: 'text', text: NEW_TRADER_TEXT });
	});

	it.each([NEW_TRADER_TEXT, DECEMBER_TRADER_TEXT, OLD_TRADER_TEXT, OLDEST_TRADER_TEXT])('"%s" resolves to the internal Water Region', (text) => {
		expect(check(text, 'Water Region')).toBe(true);
		expect(check(text, 'Water Region', ['row:0'])).toBe(false);
		expect(check(text, 'Fire Region')).toBe(false);
	});
});

describe('rules brief', () => {
	const brief = buildRulesBrief(loadLocalDesignCatalog(join(process.cwd(), 'data')));
	const lines = brief.split('\n');

	it('names the three locations by their new names', () => {
		for (const name of ['Great Plains', 'Spirit Sanctuary', 'Mystical Forest']) expect(brief).toContain(name);
		expect(brief).toContain('Rest (a Great Plains action)');
		const locations = lines.slice(lines.indexOf('## Locations and their actions') + 1);
		const section = locations.slice(0, locations.indexOf(''));
		expect(section.map((l) => l.split(':')[0])).toEqual([
			'- Great Plains',
			'- Spirit Sanctuary',
			'- Mystical Forest',
			'- Arcane Abyss'
		]);
		expect(destinationSummaries({ guardians: [], spirits: [], mats: [], classes: [], dice: [], monsters: [] } as PlayCatalog)[0]).toMatch(/^Great Plains: /);
	});

	it('uses "Forest/Water/Fire Region" only as ORIGIN names', () => {
		const withOld = lines.filter((l) => OLD_NAMES.test(l));
		expect(withOld.length).toBeGreaterThan(0);
		for (const line of withOld) {
			if (line.startsWith('- Origin names (') || line.startsWith('- Origins count every spirit')) continue;
			// A spirit line: "- name; cost; origin(s); classes; awaken". The origin field is the only
			// place an old name may stand.
			const fields = line.slice(2).split('; ');
			expect(fields.length, line).toBeGreaterThanOrEqual(5);
			expect(OLD_NAMES.test([...fields.slice(0, 2), ...fields.slice(3)].join('; ')), line).toBe(false);
		}
		const traderLine = lines.find((l) => l.startsWith('- Traveling Trader;'));
		expect(traderLine).toContain('; Water Region;');
		expect(traderLine).toContain(NEW_TRADER_TEXT);
	});
});
