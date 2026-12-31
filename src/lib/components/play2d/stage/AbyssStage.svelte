<script lang="ts" module>
	export type AbyssView = 'home' | 'decks' | 'reveal';

	/** A location action of the Abyss itself (the free Arcane Abyss Summon), shown as a
	 *  ghost button on the home view. */
	export interface AbyssAction {
		key: string;
		label: string;
		icon: string | null;
		disabled?: boolean;
		testid?: string;
		/** Small text after the label ("uses your battle action"). */
		note?: string;
	}

	/** How a monster draw works in this game. */
	export interface AbyssDrawRules {
		/** Cards one draw reveals: 1 (keep it or put it back), or 2 (keep one). */
		reveals: 1 | 2;
		/** The revealed card may go back on top of its deck, a kept card may take the place of a
		 *  held one, and a full hand may still draw. */
		canReturn: boolean;
		/** Draws of this visit: 1 (Star Traveler gives none here). */
		total?: number;
		/** Draws left in this visit. */
		left?: number;
		/** The player who draws from the decks before this one, while this one has to wait. */
		waitsOn: string | null;
	}
	/** Battle actions: a fight uses one; the Arcane Abyss Summon action may use one too. */
	export interface AbyssBattleActions {
		left: number;
		total: number;
		/** The Arcane Abyss Summon action uses a battle action. */
		summonUsesOne: boolean;
		/** The player took the Arcane Abyss Summon action this round. */
		summonTaken: boolean;
	}
	export interface KeepOptions {
		/** Put the revealed card back on top of its deck. */
		returnToDeck?: boolean;
		/** Keep the revealed card and put this held card back on top of its deck. */
		replaceHandIndex?: number;
	}
</script>

<script lang="ts">
	/**
	 * The Arcane Abyss location, in the spirit-draw style: tarot cards floating on the
	 * scene, a subtitle, and one row of ghost buttons. MainStage renders the title.
	 *
	 *  home   — the three decks as a stack of card backs (tap to draw) beside the
	 *           player's hand of monster cards (tap one to fight it).
	 *  decks  — the three decks fan out; tap one to draw from it.
	 *  reveal — the chosen deck slides left, two cards fly out of it and flip face
	 *           up; tap one to keep it. The kept card flies into the hand, the other
	 *           flips back under the deck, and the view returns home.
	 *           When a draw reveals ONE card (`draw.reveals === 1`): keep it, put it
	 *           back on top of its deck, or keep it and put a held card back instead.
	 *
	 * What the player may do (cards a draw reveals, battle actions left, whose turn it
	 * is to draw) comes from the game's rules through the `draw` and `battle` props;
	 * without them the screen plays the rules before 2026-11-22.
	 *
	 * Continuity between views is one crossfade: a deck or card keeps its key from
	 * view to view, so it moves to its new place instead of popping.
	 */
	import { crossfade, fade, type TransitionConfig } from 'svelte/transition';
	import { flip } from 'svelte/animate';
	import { cubicOut } from 'svelte/easing';
	import type { MonsterDeckSummary, MonsterDrawState, MonsterState } from '$lib/play/types';
	import { DIFFICULTY_2_ENRAGED_KILLS, MONSTER_HAND_LIMIT, difficulty3DamageReduction } from '$lib/play/rules';
	import { MONSTER_DECK_NAMES } from '$lib/play/runtime';
	import { buildMonsterRewards, rewardChoiceOf } from '$lib/play/monsterRewards';
	import StageFrame from './frame/StageFrame.svelte';
	import InitiativeBolt from '../pieces/InitiativeBolt.svelte';
	import { statusBolt } from '$lib/play/initiativeDieFace';
	import MonsterCard from '../pieces/MonsterCard.svelte';
	import type { monsterDeckProgress } from './abyssSurface';
	import {
		MONSTER_DIFFICULTY_COLOR,
		MONSTER_NUMERAL,
		rangeText,
		vpText,
		type MonsterDifficulty
	} from '../helpers';

	interface Props {
		hand: MonsterState[];
		pending: MonsterDrawState | null | undefined;
		/** Difficulty decks with cards-left counts (room projection). */
		decks: MonsterDeckSummary[];
		deckProgress: ReturnType<typeof monsterDeckProgress>;
		/** The permanent monster (one card; it goes straight to the hand), if any. */
		permanent?: MonsterState | null;
		/** Who holds the permanent monster now (a name to show), or null while it is in the pool. */
		permanentHeldBy?: string | null;
		/** The player already drew a monster card this visit. */
		drawUsed: boolean;
		/** Battle actions this round (a fight uses one). */
		battle: AbyssBattleActions;
		/** How a draw works in this game. */
		draw?: AbyssDrawRules;
		/** The initiative die: sides that give this player the initiative. */
		initiative: { hits: number; sides: number };
		/** The player's Barrier, for the "it will likely corrupt you" warning. */
		barrier: number;
		/** The Abyss's own location actions (free Arcane Abyss Summon). */
		actions?: AbyssAction[];
		busy?: boolean;
		onDraw: (difficulty: MonsterDifficulty, permanent?: boolean) => void | Promise<unknown>;
		onKeep: (index: number, options?: KeepOptions) => void | Promise<unknown>;
		onFight: (handIndex: number) => void;
		onAction?: (key: string) => void;
		/** The current view, so the host can title the stage and park its pass control. */
		onViewChange?: (view: AbyssView) => void;
		/** Great Plains opens directly on the decks. Back returns to its action menu. */
		plains?: { paid: boolean; back: () => void };
	}

	let {
		hand,
		pending,
		decks,
		deckProgress,
		permanent = null,
		permanentHeldBy = null,
		drawUsed,
		battle,
		draw: drawRules = { reveals: 2, canReturn: false, waitsOn: null },
		initiative,
		barrier,
		actions = [],
		busy = false,
		onDraw,
		onKeep,
		onFight,
		onAction,
		onViewChange,
		plains
	}: Props = $props();

	const HAND_LIMIT = MONSTER_HAND_LIMIT;
	const DIFFICULTIES = [1, 2, 3] as const;

	function reducedMotion(): boolean {
		return (
			typeof window !== 'undefined' &&
			!!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
		);
	}

	// ── View state ───────────────────────────────────────────────────────────
	/** The deck picker is open. */
	let picking = $state(false);
	/** The deck the player tapped (set before the server answers, so the motion starts at once). */
	let chosen = $state<MonsterDifficulty | null>(null);
	/** The revealed card the player tapped to keep (set before the server answers). */
	let keeping = $state<number | null>(null);
	/** The kept card and the crossfade key it hands over to its new hand slot. Plain
	 *  variables: the outro reads them after the reveal has already been reset. */
	let keptIndex: number | null = null;
	let keptKey: string | null = null;
	/** Offset from the unkept card to the deck, so it slides back under it. */
	let returnShift = $state<{ x: number; y: number } | null>(null);
	/** The revealed cards finished their flight and turn face up. */
	let revealed = $state(false);
	let deckSlot = $state<HTMLElement | null>(null);

	const revealCards = $derived(pending?.cards ?? []);
	const hasReveal = $derived(revealCards.length > 0);
	const revealDeck = $derived<MonsterDifficulty | null>(
		hasReveal ? (revealCards[0].difficulty ?? 1) : chosen
	);
	// Once a keep is in flight, the view goes home in the SAME update that empties the
	// reveal and adds the card to the hand — that is what lets the card fly across.
	const view = $derived<AbyssView>(
		hasReveal || (chosen !== null && keeping === null)
			? 'reveal'
			: (plains || picking) && keeping === null
				? 'decks'
				: 'home'
	);

	$effect(() => {
		onViewChange?.(view);
	});
	$effect(() => () => onViewChange?.('home'));

	// The reveal closed (kept, or resolved for the player at a deadline): reset.
	let hadReveal = false;
	$effect(() => {
		if (hasReveal) {
			hadReveal = true;
			return;
		}
		if (!hadReveal) return;
		hadReveal = false;
		picking = false;
		chosen = null;
		keeping = null;
		returnShift = null;
	});

	// Flip the revealed cards face up once they have flown out of the deck. Keyed on the
	// card ids, not the object: every poll hands us a fresh `pending`.
	const revealKey = $derived(revealCards.map((c) => c.id).join('|'));
	$effect(() => {
		if (!revealKey) {
			revealed = false;
			return;
		}
		if (reducedMotion()) {
			revealed = true;
			return;
		}
		const timer = setTimeout(() => (revealed = true), 360);
		return () => clearTimeout(timer);
	});

	// ── Data ─────────────────────────────────────────────────────────────────
	function deckOf(difficulty: MonsterDifficulty): MonsterDeckSummary {
		return (
			decks.find((d) => d.difficulty === difficulty) ?? {
				difficulty,
				total: 0,
				count: 0,
				barrierMin: 0,
				barrierMax: 0,
				vpValues: [],
				summonMin: 0,
				summonMax: 0,
				extraRewards: []
			}
		);
	}
	function cardsLeft(difficulty: MonsterDifficulty): number {
		const deck = deckOf(difficulty);
		return deck.count ?? deck.total;
	}
	function rewardsLine(deck: MonsterDeckSummary): string {
		const summons =
			deck.summonMax > 0
				? `${rangeText(deck.summonMin, deck.summonMax)} Summon${deck.summonMax === 1 ? '' : 's'}`
				: null;
		const extras = deck.extraRewards.length ? deck.extraRewards.join(' + ') : null;
		return [summons, extras].filter(Boolean).join(' + ');
	}
	function deckAria(deck: MonsterDeckSummary): string {
		const rewards = rewardsLine(deck);
		const { kills, debuff } = deckProgress[deck.difficulty];
		const effect = debuff ? `Debuff active: ${debuff}` : 'No debuff.';
		return `Difficulty ${MONSTER_NUMERAL[deck.difficulty]} deck, ${MONSTER_DECK_NAMES[deck.difficulty]}. You have ${kills} ${kills === 1 ? 'kill' : 'kills'}. ${effect} ${cardsLeft(deck.difficulty)} cards left. ${vpText(deck.vpValues, ' or ')} Victory Points, Barrier ${rangeText(deck.barrierMin, deck.barrierMax)}${rewards ? `, ${rewards}` : ''}. ${deckAbility(deck.difficulty)}.`;
	}

	/** Speak the printed ability in the deck button’s accessible name (shown on the deck back:
	 *  Michael, 20 December 2026: "put the ability descriptions of the monsters on the back side as well"). */
	function deckAbility(difficulty: MonsterDifficulty): string {
		if (difficulty === 3) {
			const card = { statusDamageReduction: true, difficulty: 3 };
			return `Corrupt players deal ${difficulty3DamageReduction(2, card)} less damage to it, Fallen players ${difficulty3DamageReduction(3, card)} less. Not while every player is Evil`;
		}
		return `If you have defeated ${DIFFICULTY_2_ENRAGED_KILLS} or more Difficulty ${difficulty} monsters, this monster rewards only an Arcane Abyss Summon (no VP)`;
	}

	const anyCardsLeft = $derived(DIFFICULTIES.some((d) => cardsLeft(d) > 0));
	const handFull = $derived(hand.length >= HAND_LIMIT);
	const fightsLeft = $derived(Math.max(0, battle.left));
	/** Another player draws from the decks first (the permanent monster needs no turn). */
	const waitsOn = $derived(drawUsed ? null : drawRules.waitsOn);
	/** A deck may be drawn from: a full hand too, when the drawn card can take a held card's place. */
	const deckDrawOpen = $derived(anyCardsLeft && !waitsOn && (!handFull || drawRules.canReturn));
	const permanentOpen = $derived(!!permanent && !handFull && !permanentHeldBy);
	const drawBlocked = $derived(
		drawUsed
			? 'Drawn this visit'
			: deckDrawOpen || permanentOpen
				? null
				: handFull
					? 'You hold a monster card · defeat it first'
					: waitsOn
						? `${waitsOn} draws first`
						: 'All decks are empty'
	);

	/** Stable crossfade key per hand card (ids can repeat, so count earlier copies). */
	function handKey(cards: MonsterState[], index: number): string {
		const id = cards[index].id;
		const copy = cards.slice(0, index).filter((c) => c.id === id).length;
		return `card-${id}#${copy}`;
	}
	const slots = $derived(
		Array.from({ length: HAND_LIMIT }, (_, i) => {
			const card = hand[i] ?? null;
			return { index: i, card, key: card ? handKey(hand, i) : `empty-${i}` };
		})
	);

	function fightWarning(card: MonsterState): string | null {
		if (card.damage < barrier) return null;
		return `It deals ${card.damage} and you have ${barrier} Barrier. Each of your initiative dice hits on ${initiative.hits} of ${initiative.sides} sides. On a tie (even 0–0), both attack. Only a monster that attacks first and corrupts you stops your attack.`;
	}

	/** One card is revealed and it may be kept, put back, or swapped for a held card. */
	const oneCard = $derived(drawRules.canReturn && revealCards.length === 1);
	const actionWord = (n: number) => `${n} battle action${n === 1 ? '' : 's'}`;

	const subtitle = $derived.by(() => {
		if (view === 'decks') {
			// The backs already carry their difficulty, stats and rules. Only live
			// restrictions need a message, once for the table rather than per card.
			if (waitsOn) return `${waitsOn} draws first`;
			if (handFull && !drawRules.canReturn) return 'Hand full';
			return null;
		}
		if (view === 'reveal' && revealDeck) {
			const deck = `Deck ${MONSTER_NUMERAL[revealDeck]}`;
			if (!hasReveal) return `Drawing from ${deck}…`;
			if (oneCard)
				return handFull
					? `The top card of ${deck} · Your hand is full: swap it for one of your cards, or put it back`
					: `The top card of ${deck} · Keep it, or put it back on top of the deck`;
			return revealCards.length > 1
				? `Two cards from ${deck} · Tap one to add it to your hand`
				: `The last card of ${deck} · Tap it to add it to your hand`;
		}
		if (battle.summonUsesOne) {
			if (fightsLeft <= 0) return 'No battle action left this round';
			const summonOpen = actions.some((a) => !a.disabled);
			return `${actionWord(fightsLeft)} left · ${summonOpen ? 'Fight a card or take the Arcane Abyss Summon' : 'Fight a card from your hand'}`;
		}
		return 'Draw a monster card, or fight one from your hand';
	});

	// ── Actions ──────────────────────────────────────────────────────────────
	function openDecks() {
		if (busy || drawBlocked) return;
		picking = true;
	}
	function back() {
		if (busy || chosen !== null || hasReveal) return;
		if (plains) return plains.back();
		picking = false;
	}
	async function draw(difficulty: MonsterDifficulty) {
		if (busy || chosen !== null || cardsLeft(difficulty) === 0 || !deckDrawOpen) return;
		keptIndex = null;
		keptKey = null;
		chosen = difficulty;
		await onDraw(difficulty);
		// Rejected (no reveal came back): return to the deck picker.
		if (!pending?.cards.length) chosen = null;
	}
	/** Take the permanent monster (one card): it goes straight into the hand (no reveal). */
	let takingPermanent = $state(false);
	async function takePermanent() {
		if (busy || chosen !== null || takingPermanent || !permanent || handFull || permanentHeldBy) return;
		takingPermanent = true;
		const before = hand.length;
		try {
			await onDraw(1, true);
		} finally {
			takingPermanent = false;
		}
		// Taken: back to the hand. Rejected: stay on the picker.
		if (hand.length > before) picking = false;
	}
	function permanentRewards(card: MonsterState): string {
		const rewards = buildMonsterRewards(card.rewardTrack);
		const vp = rewards.reduce((n, r) => n + (r.effect.type === 'vp' ? r.effect.amount : 0), 0);
		const summons = rewards.filter(
			(r) => r.effect.type === 'action' && r.effect.action === 'abyssSummon'
		).length;
		const gains = [vp ? `${vp} VP` : '', summons ? `${summons === 1 ? '' : `${summons} `}Abyss Summon${summons === 1 ? '' : 's'}` : '']
			.filter(Boolean)
			// The Lurker gives one of its rewards, the player's choice: "or", never "+".
			.join(rewardChoiceOf(card) ? ' or ' : ' + ');
		return `Barrier ${card.maxHp} · ${card.damage} damage${gains ? ` · ${gains}` : ''}`;
	}
	/** Slide a revealed card (the one not kept) back under the deck. */
	function slideBack(from: Element | null | undefined) {
		if (!deckSlot || !from) return;
		const box = from.getBoundingClientRect();
		const to = deckSlot.getBoundingClientRect();
		returnShift = {
			x: to.left + to.width / 2 - (box.left + box.width / 2),
			y: to.top + to.height / 2 - (box.top + box.height / 2)
		};
	}
	/** Undo the optimistic motion when the server refused the choice (the reveal is still open). */
	function settleKeep() {
		if (!pending?.cards.length) return;
		keeping = null;
		keptIndex = null;
		keptKey = null;
		returnShift = null;
	}
	async function keep(index: number, event: MouseEvent) {
		if (busy || keeping !== null) return;
		const card = revealCards[index];
		if (!card) return;
		// A full hand cannot take the card: it needs a swap (the cards beside it) or goes back.
		if (handFull) return;
		keptIndex = index;
		keptKey = `card-${card.id}#${hand.filter((c) => c.id === card.id).length}`;
		const other = revealCards.length > 1 ? 1 - index : null;
		if (other !== null) {
			const row = (event.currentTarget as HTMLElement).parentElement;
			slideBack(row?.querySelector<HTMLElement>(`[data-reveal-index="${other}"]`));
		}
		keeping = index;
		await onKeep(index);
		settleKeep();
	}
	/** One-card draw: keep the revealed card and put the held card at `handIndex` back on its deck. */
	async function swapFor(handIndex: number) {
		if (busy || keeping !== null || !oneCard) return;
		const card = revealCards[0];
		const old = hand[handIndex];
		if (!card || !old) return;
		keptIndex = 0;
		// The hand after the swap: the old card is gone, the new one is last.
		keptKey = `card-${card.id}#${hand.filter((c, i) => i !== handIndex && c.id === card.id).length}`;
		keeping = 0;
		await onKeep(0, { replaceHandIndex: handIndex });
		settleKeep();
	}
	let revealRow = $state<HTMLElement | null>(null);
	/** One-card draw: put the revealed card back on top of its deck. It was the draw of this visit. */
	async function putBack() {
		if (busy || keeping !== null || !oneCard) return;
		keptIndex = null;
		keptKey = null;
		slideBack(revealRow?.querySelector<HTMLElement>('[data-reveal-index="0"]'));
		// No index is kept: the card flips face down and slides under the deck.
		keeping = -1;
		await onKeep(0, { returnToDeck: true });
		settleKeep();
	}
	/** What a held card loses when it goes back on its deck. */
	function swapNote(card: MonsterState): string {
		if (card.permanent) return 'Leaves your hand';
		const dealt = Math.max(0, card.maxHp - card.hp);
		return dealt > 0 ? `Back on its deck · the ${dealt} damage is lost` : 'Back on top of its deck';
	}

	// ── Motion ───────────────────────────────────────────────────────────────
	const DURATION = 340;
	function settle(node: Element, intro: boolean): TransitionConfig {
		if (reducedMotion()) return { duration: 0 };
		const base = getComputedStyle(node).transform;
		const start = base === 'none' ? '' : base;
		return {
			duration: intro ? 320 : 200,
			easing: cubicOut,
			css: (t) => `opacity: ${t}; transform: ${start} scale(${0.9 + 0.1 * t});`
		};
	}
	const [send, receive] = crossfade({
		duration: () => (reducedMotion() ? 0 : DURATION),
		easing: cubicOut,
		fallback: (node, _params, intro) => settle(node, intro)
	});

	/** Labels fade with their view while the cards themselves fly between views. */
	function label(
		_node: Element,
		{ intro = false, delay = 120 }: { intro?: boolean; delay?: number } = {}
	): TransitionConfig {
		if (reducedMotion()) return { duration: 0 };
		return intro
			? { delay, duration: 220, css: (t) => `opacity: ${t}` }
			: { duration: 120, css: (t) => `opacity: ${t}` };
	}

	/** The revealed cards fly out of the deck slot, one after the other. */
	function flyFromDeck(node: HTMLElement, { index }: { index: number }): TransitionConfig {
		if (reducedMotion() || !deckSlot) return { duration: 0 };
		const from = deckSlot.getBoundingClientRect();
		const to = node.getBoundingClientRect();
		const dx = from.left + from.width / 2 - (to.left + to.width / 2);
		const dy = from.top + from.height / 2 - (to.top + to.height / 2);
		const scale = to.width ? from.width / to.width : 1;
		return {
			delay: 30 + index * 90,
			duration: 400,
			easing: cubicOut,
			css: (t, u) =>
				`transform: translate(${dx * u}px, ${dy * u}px) scale(${scale + (1 - scale) * t}) rotate(${-8 * u}deg); opacity: ${Math.min(1, t * 4)};`
		};
	}
	/** Leaving the reveal: the kept card hands over to the hand, the other one fades. */
	function leaveReveal(
		node: HTMLElement,
		{ index }: { index: number }
	): TransitionConfig | (() => TransitionConfig) {
		if (index === keptIndex && keptKey) return send(node, { key: keptKey });
		return fade(node, { duration: reducedMotion() ? 0 : 180 });
	}
</script>

{#snippet deckStats(d: MonsterDifficulty)}
	{@const left = cardsLeft(d)}
	{@const progress = deckProgress[d]}
	<span class="deck-state progress" data-testid="deck-progress-{d}" in:label|global={{ intro: true }} out:label|global>
		<span><b>{progress.kills} {progress.kills === 1 ? 'kill' : 'kills'}</b> · {left === 0 ? 'Empty' : `${left} left`}</span>
		<span class="effect" class:active={!!progress.debuff}>
			<InitiativeBolt kind={statusBolt(progress.debuff?.split(':')[0])} />
			{progress.debuff ?? 'No debuff'}
		</span>
	</span>
{/snippet}

<StageFrame
	accent={revealDeck ? MONSTER_DIFFICULTY_COLOR[revealDeck] : 'var(--brand-magenta, #ff2bc7)'}
	testid="abyss-stage"
	onEscape={view === 'decks' ? back : null}
>
	<div class="abyss" data-view={view}>
		{#if subtitle}<p class="sub" aria-live="polite">{subtitle}</p>{/if}
		<div class="scene">
			{#if view === 'home'}
				<div class="row home">
					<button
						type="button"
						class="obj stack"
						class:blocked={!!drawBlocked}
						data-testid="abyss-draw-stack"
						disabled={busy || !!drawBlocked}
						aria-label={drawBlocked
							? `Monster decks: ${drawBlocked}`
							: 'Monster decks: tap to draw a monster card'}
						onclick={openDecks}
					>
						<span class="floater" style="--i: 0">
							<span class="pile">
								{#each DIFFICULTIES as d (d)}
									<span
										class="pile-card p{d}"
										class:spent={cardsLeft(d) === 0}
										in:receive|global={{ key: `deck-${d}` }}
										out:send|global={{ key: `deck-${d}` }}
									>
										<MonsterCard difficulty={d} faceUp={false} />
									</span>
								{/each}
							</span>
						</span>
						<span class="labels" in:label|global={{ intro: true }} out:label|global>
							<span class="name">Monster decks</span>
							{#if drawBlocked}
								<span class="cta">{drawBlocked}</span>
							{:else if waitsOn}
								<span class="cta wait" data-testid="abyss-draw-wait"
									>{waitsOn} draws first<span class="cta-soft"
										>{permanent ? `or take ${permanent.name}` : ''}</span
									></span
								>
							{:else}
								<span class="cta"
									>Tap to draw<span class="cta-soft"
										>{(drawRules.total ?? 1) > 1
											? `${drawRules.left ?? 0} of ${drawRules.total} draws left`
											: handFull
												? 'swap one of your cards'
												: '1 per visit'}</span
									></span
								>
							{/if}
						</span>
					</button>
					<span class="spacer" aria-hidden="true"></span>
					{#each slots as slot (slot.key)}
						<div
							class="slot"
							animate:flip={{ duration: reducedMotion() ? 0 : 320 }}
							in:receive|global={{ key: slot.key }}
							out:send|global={{ key: slot.key }}
						>
							{#if slot.card}
								{@const warning = fightWarning(slot.card)}
								<button
									type="button"
									class="obj hand"
									class:spent={fightsLeft <= 0}
									data-testid="monster-hand-{slot.index}"
									disabled={busy || fightsLeft <= 0}
									title={warning ?? undefined}
									onclick={() => onFight(slot.index)}
								>
									<span class="floater" style="--i: {slot.index + 1}">
										<MonsterCard card={slot.card} />
									</span>
									<span class="labels" in:label|global={{ intro: true }} out:label|global>
										<span class="cta">
											{#if fightsLeft <= 0}
												{battle.summonTaken ? 'No battle action left' : 'Fought this round'}
											{:else if battle.total > 1}
												Tap to fight · {fightsLeft} left
											{:else}
												Tap to fight
											{/if}
										</span>
										{#if warning && fightsLeft > 0}
											<span class="warn">⚠ Likely corrupts you</span>
										{/if}
									</span>
								</button>
							{:else}
								<div class="obj empty" aria-hidden={slot.index !== hand.length}>
									<span class="outline"><span class="plus" aria-hidden="true">+</span></span>
									<span class="cta muted">
										{slot.index === hand.length ? `Hand ${hand.length} / ${HAND_LIMIT}` : ''}
									</span>
								</div>
							{/if}
						</div>
					{/each}
				</div>
			{:else if view === 'decks'}
				<div class="row decks" class:four={!!permanent} role="group" aria-label="Monster decks">
					{#each DIFFICULTIES as d (d)}
						{@const deck = deckOf(d)}
						{@const left = cardsLeft(d)}
						<button
							type="button"
							class="obj deck"
							style="--c: {MONSTER_DIFFICULTY_COLOR[d]}"
							data-testid="monster-difficulty-{d}"
							disabled={busy || left === 0 || !deckDrawOpen}
							aria-label={deckAria(deck)}
							onclick={() => draw(d)}
						>
							<span class="floater" style="--i: {d - 1}">
								<span
									class="deck-card"
									in:receive|global={{ key: `deck-${d}` }}
									out:send|global={{ key: `deck-${d}` }}
								>
									<MonsterCard difficulty={d} faceUp={false} />
								</span>
							</span>
							{@render deckStats(d)}
						</button>
					{/each}
					{#if permanent}
						<!-- The permanent monster: face up, ONE card, goes straight to the hand; while a
						     player holds it nobody else can take it. -->
						<button
							type="button"
							class="obj deck permanent"
							style="--c: var(--brand-amber, #ffba3d)"
							data-testid="monster-permanent"
							class:taken={!!permanentHeldBy}
							disabled={busy || takingPermanent || handFull || !!permanentHeldBy}
							aria-label={permanentHeldBy
								? `${permanent.name} is in ${permanentHeldBy === 'your' ? 'your' : `${permanentHeldBy}'s`} hand. It comes back when it is defeated.`
								: `${permanent.name}: ${permanentRewards(permanent)}. Tap to add it to your hand.`}
							onclick={takePermanent}
						>
							<span class="floater" style="--i: 3">
								<span class="deck-card"><MonsterCard card={permanent} /></span>
							</span>
							{#if permanentHeldBy || handFull}
								<span class="deck-state" data-testid="monster-permanent-state">
									{permanentHeldBy
										? `In ${permanentHeldBy === 'your' ? 'your' : `${permanentHeldBy}'s`} hand`
										: 'Hand full'}
								</span>
							{/if}
						</button>
					{/if}
				</div>
			{:else if revealDeck}
				{@const d = revealDeck}
				<div
					class="row reveal"
					class:swaps={oneCard && hand.length > 0}
					style="--c: {MONSTER_DIFFICULTY_COLOR[d]}"
					bind:this={revealRow}
				>
					<div class="deck-slot" bind:this={deckSlot}>
						<span
							class="deck-card"
							in:receive|global={{ key: `deck-${d}` }}
							out:send|global={{ key: `deck-${d}` }}
						>
							<MonsterCard difficulty={d} faceUp={false} />
						</span>
						{@render deckStats(d)}
					</div>
					<span
						class="trail"
						aria-hidden="true"
						in:label|global={{ intro: true }}
						out:label|global
					></span>
					<div class="picks" class:waiting={!hasReveal} class:single={drawRules.reveals === 1}>
						{#each revealCards as card, idx (idx + ':' + card.id)}
							<button
								type="button"
								class="obj pick"
								class:chosen={keeping === idx}
								class:returning={keeping !== null && keeping !== idx}
								style={keeping !== null && keeping !== idx && returnShift
									? `--rx: ${returnShift.x}px; --ry: ${returnShift.y}px`
									: undefined}
								data-reveal-index={idx}
								data-testid="monster-card-keep-{idx}"
								disabled={busy || keeping !== null || handFull}
								onclick={(event) => keep(idx, event)}
								in:flyFromDeck|global={{ index: idx }}
								out:leaveReveal|global={{ index: idx }}
							>
								<span class="floater" style="--i: {idx + 1}">
									<MonsterCard {card} faceUp={revealed && (keeping === null || keeping === idx)} />
								</span>
								<span class="cta" in:label|global={{ intro: true, delay: 620 + idx * 140 }}
									>{keeping === idx
										? 'Added to your hand'
										: keeping === -1
											? 'Back on the deck'
											: handFull
												? 'Hand full'
												: 'Tap to keep'}</span
								>
							</button>
						{/each}
					</div>
					{#if oneCard && hand.length > 0 && keeping === null}
						<!-- Keep the revealed card and put one of the held cards back on its deck. -->
						<div
							class="swap"
							role="group"
							aria-label="Swap for one of your cards"
							in:label|global={{ intro: true, delay: 760 }}
							out:label|global
						>
							<span class="swap-title">{handFull ? 'Swap it for' : 'Or swap it for'}</span>
							<div class="swap-cards">
								{#each hand as held, i (handKey(hand, i))}
									<button
										type="button"
										class="obj held"
										data-testid="monster-swap-{i}"
										disabled={busy}
										title={`Keep the new card and put ${held.name} back. ${swapNote(held)}.`}
										onclick={() => swapFor(i)}
									>
										<span class="floater" style="--i: {i + 2}"><MonsterCard card={held} /></span>
										<span class="cta">Swap out</span>
										<span class="swap-note">{swapNote(held)}</span>
									</button>
								{/each}
							</div>
						</div>
					{/if}
				</div>
			{/if}
		</div>
	</div>

	{#snippet bar()}
		<div class="ghosts">
			{#if view === 'decks'}
				{#if plains}
					<span class="price-note">{plains.paid ? 'Draw paid' : 'Choose a deck, then pay 2 runes'}</span>
				{/if}
				<button type="button" class="game-btn ghost ghost" data-testid="abyss-back" disabled={busy} onclick={back}>Back</button>
			{:else if view === 'reveal' && oneCard}
				<button
					type="button"
					class="game-btn ghost ghost"
					data-testid="monster-card-return"
					disabled={busy || keeping !== null || !revealed}
					onclick={putBack}>Put it back</button
				>
			{:else if view === 'home'}
				{#each actions as action (action.key)}
					<button
						type="button"
						class="game-btn ghost ghost"
						data-testid={action.testid}
						disabled={busy || action.disabled}
						onclick={() => onAction?.(action.key)}
					>
						<span class="action-label">
							{#if action.icon}<img src={action.icon} alt="" />{/if}{action.label}
						</span>
						{#if action.note}<span class="ghost-note">{action.note}</span>{/if}
					</button>
				{/each}
			{/if}
		</div>
	{/snippet}
</StageFrame>

<style>
	/* The whole rack column is the scene; card sizes come from its box (cqw / cqh). */
	.abyss {
		--gap: clamp(0.6rem, 2.2cqw, 1.6rem);
		container-type: size;
		flex: 1 1 auto;
		align-self: stretch;
		min-height: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: clamp(0.3rem, 1.6cqh, 0.9rem);
	}
	.sub {
		flex: none;
		margin: 0;
		font-family: var(--font-display);
		font-size: 1rem;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		text-align: center;
		color: var(--brand-cyan, #5cdfff);
		text-shadow: 0 2px 10px rgba(0, 0, 0, 0.7);
	}
	/* Views share one grid cell, so the outgoing and incoming views overlap while
	   their cards fly between them. */
	.scene {
		flex: 1 1 auto;
		min-height: 0;
		width: 100%;
		box-sizing: border-box;
		/* Room for the floating bob and the fanned pile's corners under the subtitle. */
		padding-top: 0.75rem;
		display: grid;
		place-items: center;
		perspective: 1200px;
	}
	.scene > :global(*) {
		grid-area: 1 / 1;
	}
	.row {
		display: flex;
		align-items: flex-start;
		justify-content: center;
		gap: var(--gap);
		max-width: 100%;
	}

	/* ── Floating objects: no panel, just the card and a label on the backdrop ── */
	.obj {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.3rem;
		width: var(--w);
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		text-align: center;
		cursor: pointer;
	}
	.obj:disabled {
		cursor: not-allowed;
	}
	.obj:focus-visible {
		outline: 2px solid var(--brand-cyan, #5cdfff);
		outline-offset: 6px;
		border-radius: 8px;
	}
	.floater {
		display: block;
		width: 100%;
		transform-style: preserve-3d;
		filter: drop-shadow(0 14px 18px rgba(0, 0, 0, 0.5));
		animation: float3d calc(5.5s + var(--i) * 0.5s) ease-in-out calc(var(--i) * -1.3s) infinite;
		transition:
			filter 180ms ease,
			scale 220ms cubic-bezier(0.2, 0.8, 0.2, 1);
	}
	@media (hover: hover) and (pointer: fine) {
		.obj:not(:disabled):hover .floater {
			filter: drop-shadow(0 18px 24px rgba(0, 0, 0, 0.55))
				drop-shadow(0 0 18px color-mix(in srgb, var(--c, var(--brand-magenta, #ff2bc7)) 55%, transparent));
		}
		/* A face-up card grows under the pointer, so the printed name and rewards read. */
		.obj.hand:not(:disabled):hover,
		.obj.pick:not(:disabled):hover {
			z-index: 4;
		}
		.obj.hand:not(:disabled):hover .floater,
		.obj.pick:not(:disabled):hover .floater {
			scale: 1.25;
		}
	}
	.obj:disabled .floater {
		animation-play-state: paused;
	}
	.name {
		font-family: var(--font-display);
		font-size: 0.95rem;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		line-height: 1.1;
		color: #fff;
		text-shadow: 0 2px 8px #000;
	}
	.cta {
		font-size: 0.68rem;
		font-weight: 800;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		line-height: 1.2;
		color: var(--brand-cyan, #5cdfff);
		text-shadow: 0 1px 6px #000;
	}
	.labels {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.2rem;
	}
	.cta-soft {
		display: block;
		color: rgba(235, 230, 247, 0.6);
		letter-spacing: 0.08em;
	}
	.cta.muted {
		color: rgba(235, 230, 247, 0.55);
		min-height: 1.2em;
	}
	.warn {
		text-wrap: balance;
		margin-top: -0.15rem;
		font-size: 0.62rem;
		font-weight: 800;
		letter-spacing: 0.04em;
		line-height: 1.2;
		color: #ff8a6b;
		text-shadow: 0 1px 6px #000;
	}

	/* ── Home: the deck stack + the hand ── */
	.row.home {
		/* Caps sized so the printed cards' names and numbers read on desktop. */
		--w: min(calc((100cqw - 4 * var(--gap) - 1.5rem) / 4.4), calc((100cqh - 6.2rem) * 0.6), 12.5rem);
	}
	.spacer {
		width: clamp(0.25rem, 2cqw, 1.5rem);
	}
	/* The fanned pile is wider than one card: the stack column makes room for it. */
	.obj.stack {
		width: calc(var(--w) * 1.32);
	}
	.stack .floater {
		width: var(--w);
	}
	.pile {
		position: relative;
		display: block;
		width: 100%;
		aspect-ratio: 3 / 5;
	}
	.pile-card {
		position: absolute;
		inset: 0;
		display: block;
	}
	.pile-card.p1 {
		transform: translateX(-16%) rotate(-8deg);
	}
	.pile-card.p2 {
		z-index: 1;
	}
	.pile-card.p3 {
		transform: translateX(16%) rotate(8deg);
		z-index: 2;
	}
	.pile-card.spent {
		filter: grayscale(0.8) brightness(0.55);
	}
	.stack .name {
		margin-top: 0.15rem;
	}
	.stack.blocked .pile {
		filter: grayscale(0.65) brightness(0.6);
	}
	.stack.blocked .cta {
		color: var(--brand-amber-soft, #ffd56a);
	}
	.slot {
		display: flex;
	}
	.hand.spent .floater {
		filter: grayscale(0.4) brightness(0.75) drop-shadow(0 14px 18px rgba(0, 0, 0, 0.5));
	}
	.hand.spent .cta {
		color: rgba(235, 230, 247, 0.6);
	}
	.empty {
		cursor: default;
	}
	.outline {
		display: grid;
		place-items: center;
		width: 100%;
		aspect-ratio: 3 / 5;
		box-sizing: border-box;
		border-radius: calc(var(--w) * 0.06);
		border: 1px dashed rgba(255, 255, 255, 0.2);
		background: rgba(255, 255, 255, 0.015);
	}
	.plus {
		font-family: var(--font-display);
		font-size: calc(var(--w) * 0.3);
		line-height: 1;
		color: rgba(255, 255, 255, 0.22);
	}

	/* Give the printed backs the room previously taken by duplicate captions. */
	.row.decks {
		--columns: 3;
		--deck-gap: clamp(0.4rem, 3cqw, 2rem);
		--column: calc((98cqw - (var(--columns) - 1) * var(--deck-gap)) / var(--columns));
		--w: min(var(--column), max(32px, (100cqh - var(--deck-reserve, 78px)) * 0.57), 15rem);
		gap: var(--deck-gap);
	}
	.row.decks .deck {
		width: min(var(--column), max(var(--w), 10rem));
	}
	.row.decks .floater {
		width: var(--w);
	}
	.row.decks.four {
		--columns: 4;
	}
	/* The card height can shrink much faster than the available width.
	   Give its action and warning room without growing the card itself. */
	@container (height < 245px) {
		.home .stack,
		.home .hand {
			min-width: min(40cqw, 7.5rem);
		}
		.home .hand .floater {
			width: var(--w);
		}
		.stack .name {
			display: none;
		}
	}
	.abyss:has(.sub) .row.decks {
		--deck-reserve: 106px;
	}
	.deck-card {
		display: block;
		width: 100%;
	}
	.deck-state {
		font-size: clamp(0.7rem, 1.65cqw, 0.875rem);
		line-height: 1.25;
		color: rgba(245, 240, 255, 0.82);
		text-shadow: 0 1px 5px #000;
		text-wrap: balance;
		overflow-wrap: anywhere;
	}
	.progress {
		display: grid;
		gap: 0.14em;
		width: 100%;
		font-size: clamp(0.66rem, 2cqh, 0.92rem);
		font-variant-numeric: tabular-nums;
		text-align: center;
	}
	.progress b {
		color: #fff;
	}
	@container (height < 260px) {
		.progress {
			font-size: clamp(10px, 2.4cqw, 12px);
			line-height: 1.15;
		}
	}
	.deck-slot .progress {
		width: max(100%, min(28cqw, 9rem));
	}
	.effect {
		color: #c3bed3;
	}
	.effect.active {
		font-weight: 700;
		color: #ffba88;
	}
	.deck:disabled .floater {
		filter: grayscale(0.8) brightness(0.55);
	}

	/* ── Reveal: the chosen deck on the left, two cards flown out of it ── */
	.row.reveal {
		--w: min(calc((100cqw - 3 * var(--gap) - 2rem) / 2.95), calc((100cqh - 5.2rem) * 0.6), 16rem);
		align-items: center;
	}
	.deck-slot {
		position: relative;
		z-index: 2;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.3rem;
		width: calc(var(--w) * 0.72);
	}
	.deck-slot .deck-card {
		transform: rotate(-4deg);
	}
	.trail {
		align-self: center;
		width: clamp(1rem, 5cqw, 3.5rem);
		margin-bottom: 1.4rem;
		border-top: 2px dashed color-mix(in srgb, var(--c) 45%, transparent);
	}
	.picks {
		display: flex;
		gap: var(--gap);
		min-width: calc(var(--w) * 2 + var(--gap));
		justify-content: center;
	}
	/* One card revealed: the pick column is one card wide. */
	.picks.single {
		min-width: var(--w);
	}
	.row.reveal.swaps {
		--w: min(calc((100cqw - 4 * var(--gap) - 2rem) / 4.1), calc((100cqh - 5.2rem) * 0.6), 15rem);
	}
	/* The held cards a kept card may take the place of. */
	.swap {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.35rem;
		margin-left: clamp(0.25rem, 2cqw, 1.25rem);
		padding-left: clamp(0.5rem, 2cqw, 1.25rem);
		border-left: 1px dashed rgba(255, 255, 255, 0.18);
	}
	.swap-title {
		font-family: var(--font-display);
		font-size: 0.8rem;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--color-parchment, #ebe6f7);
		text-shadow: 0 1px 6px #000;
	}
	.swap-cards {
		display: flex;
		gap: calc(var(--gap) * 0.6);
	}
	.obj.held {
		width: calc(var(--w) * 0.5);
		gap: 0.15rem;
	}
	.swap-note {
		font-size: 0.56rem;
		line-height: 1.2;
		letter-spacing: 0.02em;
		color: rgba(235, 230, 247, 0.7);
		text-shadow: 0 1px 6px #000;
		text-wrap: balance;
	}
	.cta.wait {
		color: var(--brand-amber-soft, #ffd56a);
	}
	/* Keep the icon with the summon label. In a narrow stage its battle cost
	   goes on the next line instead of being clipped by the side columns. */
	.ghosts .ghost {
		max-width: 100%;
		white-space: normal;
		flex-wrap: wrap;
		align-content: center;
		row-gap: 0.12rem;
	}
	.action-label {
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
	}
	.ghost-note {
		font-size: 0.62rem;
		letter-spacing: 0.04em;
		text-transform: none;
		color: rgba(235, 230, 247, 0.65);
	}
	.pick {
		z-index: 1;
		transition: transform 380ms var(--ease-out);
	}
	.pick.chosen {
		z-index: 3;
		transform: translateY(-4px) scale(1.03);
	}
	.pick.chosen .floater {
		filter: drop-shadow(0 18px 24px rgba(0, 0, 0, 0.55))
			drop-shadow(0 0 22px color-mix(in srgb, var(--c) 70%, transparent));
	}
	.pick.chosen .cta {
		color: #fff;
	}
	/* The card not kept flips back and slides under the deck. */
	.pick.returning {
		z-index: 0;
		transform: translate(var(--rx, 0px), var(--ry, 0px)) scale(0.72) rotate(-4deg);
	}
	.pick.returning .cta {
		visibility: hidden;
	}

	/* ── Ghost buttons (spirit-draw style) ── */
	.ghosts {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0.6rem;
		min-height: 0;
	}
	.price-note {
		color: #ffe4ae;
		font-size: clamp(12px, 1.8vh, 16px);
	}
	.ghost img {
		width: 1.3em;
		height: 1.3em;
		object-fit: contain;
	}

	@keyframes float3d {
		0% {
			transform: translate3d(0, 0, 0) rotateZ(0deg) rotateY(-7deg) rotateX(3deg);
		}
		25% {
			transform: translate3d(5px, -7px, 0) rotateZ(1.2deg) rotateY(6deg) rotateX(-2deg);
		}
		50% {
			transform: translate3d(0, -11px, 0) rotateZ(0deg) rotateY(8deg) rotateX(-3deg);
		}
		75% {
			transform: translate3d(-5px, -6px, 0) rotateZ(-1.2deg) rotateY(2deg) rotateX(2deg);
		}
		100% {
			transform: translate3d(0, 0, 0) rotateZ(0deg) rotateY(-7deg) rotateX(3deg);
		}
	}

	/* ── Short landscape: compact controls leave room for the cards. ── */
	@media (orientation: landscape) and (max-height: 520px) {
		.abyss {
			gap: 0.3rem;
		}
		.scene {
			padding-top: 0.55rem;
		}
		.sub {
			font-size: 0.68rem;
			line-height: 1.05;
		}
		.row.home {
			--w: min(calc((100cqw - 4 * var(--gap) - 1rem) / 4.4), calc((100cqh - 4.6rem) * 0.6), 9rem);
		}
		.row.reveal {
			--w: min(calc((100cqw - 3 * var(--gap) - 1.5rem) / 2.95), calc((100cqh - 4.2rem) * 0.6), 9.5rem);
		}
		.row.reveal.swaps {
			--w: min(calc((100cqw - 4 * var(--gap) - 1.5rem) / 4.1), calc((100cqh - 4.2rem) * 0.6), 9.5rem);
		}
		.swap-title {
			font-size: 0.62rem;
		}
		.swap-note {
			font-size: 0.5rem;
		}
		.obj {
			gap: 0.18rem;
		}
		.name {
			font-size: 0.68rem;
		}
		.cta {
			font-size: 0.54rem;
			letter-spacing: 0.06em;
		}
		.warn {
			font-size: 0.52rem;
		}

	}

	@media (prefers-reduced-motion: reduce) {
		.floater {
			animation: none;
		}
		.pick {
			transition: none;
		}
	}
</style>
