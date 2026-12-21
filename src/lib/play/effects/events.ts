/**
 * The canonical game-event vocabulary — the single ordered timeline every class
 * ability hooks into. This is the foundation of the rules/events system
 * (see `docs/rules-events-refinement-plan.md`): an ability declares the event it
 * fires on, and the dispatcher (`applyTrigger`) runs it at exactly that beat.
 *
 * Phase 1 re-homes the event names here (previously inline in `registry.ts` as
 * `EffectTrigger`, kept as an alias) so the vocabulary lives in one place. Later
 * phases split the coarse events into the precise rulebook beats noted below and
 * thread typed payloads; the string values stay stable so nothing breaks meanwhile.
 */

export type GameEvent =
	// ── Navigation Phase ──────────────────────────────────────────────────────
	/** Destinations revealed + occupancy computed (Spellblade, Rune Traveler). */
	| 'onNavigate'
	// ── Encounter Phase ───────────────────────────────────────────────────────
	/** A player-vs-player interaction / pre-combat beat (Infiltrator dice swap). */
	| 'onPlayerInteraction'
	// ── Location Interaction Phase ────────────────────────────────────────────
	/** The Location Phase starts (after the Encounter Phase), once per player (Falconer). */
	| 'locationPhase'
	/**
	 * A spirit was summoned (Mystic redraw, Summoner, Smith).
	 * PLANNED SPLIT: carry `{ world: 'spiritWorld' | 'abyss' }` so the redraw scopes.
	 */
	| 'onSpiritSummon'
	/** A summon took the place of one of the player's spirits, with all 7 slots full (Hero Nyra). */
	| 'onSpiritSummonReplacement'
	/** A spirit leaves the player's tableau (Healer, Captain, Sharpshooter). */
	| 'onSpiritDiscard'
	/** The Cultivate action (Hero Nyra, Forest Queen; Cultivator moved to Rest on 2026-12-17). */
	| 'onCultivate'
	/** The Rest action (Forest Region): Fighter, Hero Mintyheart, Wolf Rider. (Train, its own
	 *  event `onTrain` from 2026-12-01, merged back into Rest on 2026-12-05.) */
	| 'onRest'
	/**
	 * A location interaction — e.g. a rune trade (Mage).
	 * PLANNED SPLIT: a dedicated trade event carrying `{ given: { kind }, gained }`.
	 */
	| 'onLocationInteraction'
	// ── Combat (shared framework) ─────────────────────────────────────────────
	/** Combat prep: fires for the attacker BEFORE rolling (combat-bonus / initiative classes). */
	| 'inCombat'
	/** In a combat, after the initiative is known and before the attack roll (Hero Ivern, Shadow
	 *  Fighter: more damage with at least 1 initiative). `player.initiative` holds the number. */
	| 'onInitiative'
	/** Inside `takeDamage`, BEFORE damage applies (Guardian, Bastion, Aquamaiden, Firekeeper). */
	| 'onTakeDamage'
	/** A combat killed its target (Battle Adept). */
	| 'onMonsterKill'
	/** A player attacked in a combat between players and a player of the other side was corrupted
	 *  in it (Assassin). Fires once for each corrupted player. */
	| 'onPlayerCorrupt'
	// ── Awakening & Cleanup Phase ─────────────────────────────────────────────
	/** A single spirit awakens (Fairy, Huntress, Firekeeper, Herder). */
	| 'awakening'
	/** A player's corruption status changed (carries old/new); sets the round's threshold flags. */
	| 'onStatusChange'
	/**
	 * The Awakening Phase, folded into cleanup. Fires once per active player at
	 * `enterCleanup`, BEFORE `findWinner` — status-driven grants (Cursed Spirit,
	 * Abyss Harbinger) and VP win-cons (Dawn Sovereign, Queen/Guardian).
	 */
	| 'awakeningPhase';

/**
 * The events in rough rulebook order (navigation → encounter → location → combat →
 * awakening/cleanup). Cross-cutting `onStatusChange` sits with combat where it
 * usually fires. Useful for ordering/validation and as the authoritative reference.
 */
export const EVENT_TIMELINE: readonly GameEvent[] = [
	'onNavigate',
	'onPlayerInteraction',
	'locationPhase',
	'onSpiritSummon',
	'onSpiritSummonReplacement',
	'onSpiritDiscard',
	'onCultivate',
	'onRest',
	'onLocationInteraction',
	'inCombat',
	'onInitiative',
	'onTakeDamage',
	'onStatusChange',
	'onMonsterKill',
	'onPlayerCorrupt',
	'awakening',
	'awakeningPhase'
];
