/**
 * How the web game SHOWS an initiative roll (display only; the engine rolls and decides).
 *
 * The engine's roll is nested (a 1 hits at every status) but the printed die is not: no side
 * shows all four statuses. So the side to draw depends on the roller's status: a roll that hits
 * becomes a printed side with that status, a roll that misses one without it, one to one.
 */
import type { INITIATIVE_ART } from './boardArt';
import { INITIATIVE_DIE_SIDES, INITIATIVE_HITS, MONSTER_INITIATIVE_HITS } from './rules';
import { STATUS_LADDER } from './types';

export type InitiativeBoltKind = keyof typeof INITIATIVE_ART;
export type StatusBoltKind = Exclude<InitiativeBoltKind, 'monster'>;

export interface InitiativeDieFace {
	/** The printed side, 1 to 12. */
	side: number;
	/** Its bolts in printed order; empty for a blank side. */
	bolts: InitiativeBoltKind[];
}

/** The bolts printed on sides 1 to 12 of the player die. Opposite sides (sum 13) are alike. */
export const PRINTED_INITIATIVE_SIDES: readonly (readonly StatusBoltKind[])[] = [
	['pure', 'tainted'],
	['pure', 'tainted'],
	['pure', 'corrupt'],
	['pure', 'fallen'],
	['tainted', 'corrupt'],
	[],
	[],
	['tainted', 'corrupt'],
	['pure', 'fallen'],
	['pure', 'corrupt'],
	['pure', 'tainted'],
	['pure', 'tainted']
];

const STATUS_BOLTS = STATUS_LADDER.map((name) => name.toLowerCase() as StatusBoltKind);

/** The bolt of a status name ("Pure"), or null when the name is not a status. */
export function statusBolt(name: string | null | undefined): StatusBoltKind | null {
	const kind = name?.toLowerCase() as StatusBoltKind;
	return STATUS_BOLTS.includes(kind) ? kind : null;
}

/** The printed side for a player's roll; null for a roll that is not on the die. */
export function playerDieFace(status: StatusBoltKind, roll: number): InitiativeDieFace | null {
	const hits = INITIATIVE_HITS[STATUS_BOLTS.indexOf(status)];
	const hit = roll <= hits;
	const sides = PRINTED_INITIATIVE_SIDES.map((bolts, i) => ({ side: i + 1, bolts: [...bolts] }));
	const candidates = sides.filter(({ bolts }) => bolts.includes(status) === hit);
	return candidates[hit ? roll - 1 : roll - hits - 1] ?? null;
}

/** The printed side for the monster's roll; null for a roll that is not on the die. */
export function monsterDieFace(roll: number): InitiativeDieFace | null {
	if (!Number.isInteger(roll) || roll < 1 || roll > INITIATIVE_DIE_SIDES) return null;
	return { side: roll, bolts: roll <= MONSTER_INITIATIVE_HITS ? ['monster'] : [] };
}

/** What a die face shows, in words: "Pure bolt, Tainted bolt" or "blank side". */
export function dieFaceLabel(face: InitiativeDieFace): string {
	return (
		face.bolts.map((kind) => `${kind[0].toUpperCase()}${kind.slice(1)} bolt`).join(', ') ||
		'blank side'
	);
}

export interface InitiativeRollLine {
	/** "You", a seat, or the monster's name. */
	who: string;
	monster: boolean;
	verb: string;
	/** "the" or "another". */
	article: string;
	roll: number;
	/** The roller's status when the die was rolled; null when the line does not name it. */
	status: StatusBoltKind | null;
	hit: boolean;
}

const PLAYER_ROLL =
	/^(\w+) (rolls?|rerolls?) (the|another) initiative die: (\d+) (?:\((\w+)\b)?.*— (gains the initiative|no initiative|hit, 1 initiative|miss|shows \w+, 1 initiative|does not show \w+)/;
const MONSTER_ROLL =
	/^(.+) rolls the monster initiative die: (\d+) .*— (1 initiative|no initiative)/;

/** Read an engine log line of an initiative die (older wordings too); null for any other line. */
export function parseInitiativeRoll(line: string): InitiativeRollLine | null {
	const monster = MONSTER_ROLL.exec(line);
	if (monster) {
		return {
			who: monster[1],
			monster: true,
			verb: 'rolls',
			article: 'the',
			roll: Number(monster[2]),
			status: null,
			hit: monster[3] === '1 initiative'
		};
	}
	const m = PLAYER_ROLL.exec(line);
	if (!m) return null;
	return {
		who: m[1],
		monster: false,
		verb: m[2],
		article: m[3],
		roll: Number(m[4]),
		status: statusBolt(m[5]),
		hit: /^(gains|hit|shows)/.test(m[6])
	};
}

/**
 * The side to draw for a roll that did or did not hit. Null when the status is unknown, or when
 * the die of today would say otherwise (games stored under older odds): better no picture than a
 * wrong one.
 */
export function rolledDieFace(
	die: Pick<InitiativeRollLine, 'monster' | 'roll' | 'status' | 'hit'>
): InitiativeDieFace | null {
	const wanted = die.monster ? 'monster' : die.status;
	if (!wanted) return null;
	const face = wanted === 'monster' ? monsterDieFace(die.roll) : playerDieFace(wanted, die.roll);
	return face && face.bolts.includes(wanted) === die.hit ? face : null;
}

/** A combat log line as the player reads it: initiative rolls name the bolt, not the number. */
export function displayCombatLine(line: string, mySeat: string | null = null): string {
	const roll = parseInitiativeRoll(line);
	if (!roll) return line;
	const die = roll.monster ? 'monster initiative die' : 'initiative die';
	const mine = roll.who === 'You' || roll.who === mySeat;
	const owner = roll.monster ? 'its' : mine ? 'your' : `${roll.who}'s`;
	const result = roll.hit ? `shows ${owner} bolt: 1 initiative` : 'no initiative';
	return `${roll.who} ${roll.verb} ${roll.article} ${die}: ${result}.`;
}
