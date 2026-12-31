<script lang="ts">
	/**
	 * The three columns of the board over the scene: the seat column on the left, the stage in
	 * the middle (with the pass control in a footer under it), the players on the right.
	 *
	 * The frame only lays them out; the board says what goes in each (`left`, `stage`, `foot`,
	 * `right`). The stage cell clips strictly, so nothing in it can spill outside the frame.
	 * The columns float over the full-screen scene: the gaps between them let pointer input
	 * fall through to it, and only real controls take it.
	 *
	 * Paging. On a narrow phone the columns were once three full-width swipe pages with page
	 * dots. Active play no longer pages (an upright phone is asked to turn, and a phone on its
	 * side shows all three columns), so the last rules of the phone block put the grid back and
	 * the page stays on the stage. The paging code is kept whole for when it returns: the board
	 * can ask for the stage (`showStage`) and read which side page is up (`sidePage`).
	 */
	import type { Snippet } from 'svelte';
	import { browser } from '$app/environment';
	import PageDots, { LEADER_PAGE, STAGE_PAGE, TRAITS_PAGE } from './PageDots.svelte';

	interface Props {
		left: Snippet;
		stage: Snippet;
		/** Under the stage: the pass control. */
		foot: Snippet;
		right: Snippet;
		/** On small screens, give card and dice choices room for full-sized targets. */
		focus?: 'choice' | 'abyss' | 'profile' | 'combat' | null;
		/** The stage cell's element (the board measures the realm dive from it). */
		stageCell?: HTMLDivElement | null;
		/** On a paged phone: the side page shown instead of the stage, if any. */
		sidePage?: 'traits' | 'players' | null;
	}
	let {
		left,
		stage,
		foot,
		right,
		focus = null,
		stageCell = $bindable(null),
		sidePage = $bindable(null)
	}: Props = $props();

	// Use definite sizing,
	// min-width:0, scroll-snap, and a rAF-throttled scroll handler tracking the active page.
	let isMobile = $state(false);
	let pagerEl = $state<HTMLDivElement | null>(null);
	let activePage = $state(STAGE_PAGE);
	let didInitPager = false;
	let pagerRaf = 0;

	$effect(() => {
		if (!browser) return;
		const mql = window.matchMedia('(max-width: 600px)');
		const sync = () => (isMobile = mql.matches);
		sync();
		mql.addEventListener('change', sync);
		return () => mql.removeEventListener('change', sync);
	});

	// Default page = STAGE (the middle). Jump there the first time the pager lays
	// out on mobile so the board — not the trait list — is shown first.
	$effect(() => {
		if (!isMobile || !pagerEl || didInitPager) return;
		didInitPager = true;
		activePage = STAGE_PAGE;
		pagerEl.scrollLeft = STAGE_PAGE * pagerEl.clientWidth;
	});

	function onPagerScroll() {
		if (pagerRaf || !pagerEl) return;
		pagerRaf = requestAnimationFrame(() => {
			pagerRaf = 0;
			const el = pagerEl;
			if (!el) return;
			const idx = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
			if (idx !== activePage && idx >= 0 && idx <= LEADER_PAGE) activePage = idx;
		});
	}

	function goToPage(i: number) {
		if (!isMobile || !pagerEl) return;
		pagerEl.scrollTo({ left: i * pagerEl.clientWidth, behavior: 'smooth' });
	}
	/** Bring the stage page forward (a player's board was opened, a choice opened in the centre). */
	export function showStage() {
		goToPage(STAGE_PAGE);
	}
	$effect(() => {
		sidePage = !isMobile
			? null
			: activePage === TRAITS_PAGE
				? 'traits'
				: activePage === LEADER_PAGE
					? 'players'
					: null;
	});
</script>

<!-- Trait list · stage · players. A grid; on a paged phone, a row of swipe pages. -->
<div class="pager" data-focus={focus} bind:this={pagerEl} onscroll={onPagerScroll}>
	<div class="trait-col">
		{@render left()}
	</div>
	<div class="stage-cell" bind:this={stageCell}>
		<div class="stage-main">
			{@render stage()}
		</div>
		<div class="stage-foot">
			{@render foot()}
		</div>
	</div>
	<div class="players-col">
		{@render right()}
	</div>
</div>
<PageDots {activePage} onGo={goToPage} />

<style>
	/* ── HUD body: floating trait list · stage · players over the full scene. ── */
	.pager {
		position: absolute;
		inset: 0;
		z-index: 2;
		min-height: 0;
		display: grid;
		grid-template-columns: var(--left-w, 336px) minmax(0, 1fr) var(--right-w, 280px);
		gap: 12px;
		/* Extra horizontal inset gives the columns' glow/aura bleed somewhere to land before
		   the frame's overflow:hidden clips it. */
		padding: 60px 18px 8px;
		align-items: stretch;
		box-sizing: border-box;
		overflow: hidden;
		overscroll-behavior: none;
		pointer-events: none;
	}
	/* Right HUD scrolls vertically over the live world (no panel chrome). The trait
	   column does NOT scroll as a whole: its rune row stays pinned and only the
	   TraitTracker beneath it owns vertical scrolling. */
	.players-col {
		min-height: 0;
		overflow-y: auto;
		overflow-x: clip;
		overflow-clip-margin: 22px;
		overscroll-behavior: contain;
		-webkit-overflow-scrolling: touch;
		touch-action: pan-y;
		scrollbar-width: none;
		pointer-events: none;
	}
	.players-col::-webkit-scrollbar {
		width: 0;
		height: 0;
	}
	.trait-col {
		min-height: 0;
		display: flex;
		flex-direction: column;
		/* Hug the content to the left so the trait list (and slot row) size to their own
		   width instead of stretching across the column. */
		align-items: flex-start;
		overflow: visible;
		pointer-events: none;
	}

	/* Leaderboard: vertically centred on the right side of the board. The column is
	   a flex track; margin-block:auto on the single child centres it when there's
	   spare height, yet collapses to 0 so the column still scrolls from the top if
	   the roster ever outgrows the viewport. */
	.players-col {
		display: flex;
		flex-direction: column;
	}
	.players-col > :global(.leaderboard) {
		margin-block: auto;
		pointer-events: auto;
	}

	/* ── Stage cell: the center region. Strictly clips so its content can NEVER
	   spill outside the frame (the grid max-content blowout trap). ── */
	.stage-cell {
		min-width: 0;
		min-height: 0;
		overflow: hidden;
		overscroll-behavior: none;
		touch-action: none;
		display: flex;
		flex-direction: column;
		pointer-events: none;
	}
	.stage-main {
		position: relative;
		flex: 1 1 auto;
		min-height: 0;
		overflow: hidden;
		overscroll-behavior: none;
		touch-action: none;
		display: flex;
		align-items: center;
		justify-content: center;
		pointer-events: none;
	}
	.stage-main :global(.board) {
		width: 100%;
		pointer-events: auto;
	}
	/* The stage lets gestures pass through its gaps to the world. A scroll
	   region is a control too, including the text and gaps between its buttons. */
	.stage-main :global([data-scrolls]) {
		pointer-events: auto;
		touch-action: pan-y;
		overscroll-behavior-y: contain;
	}
	.stage-main :global(button),
	.stage-main :global(a),
	.stage-main :global(input),
	.stage-main :global(select),
	.stage-main :global(textarea),
	.stage-main :global([role='button']),
	.stage-main :global([role='tab']),
	.stage-main :global(.stage-card) {
		pointer-events: auto;
	}
	/* Pass-turn footer — never stretches; sits centered under the stage. */
	.stage-foot {
		flex: 0 0 auto;
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: 0;
		padding-top: 6px;
		pointer-events: none;
	}
	.stage-foot > :global(*) {
		pointer-events: auto;
	}

	/* ──────────────────────────────────────────────────────────────────────────
	   PHONE LAYOUT (≤600px). The desktop 3-track grid becomes a horizontal swipe
	   pager of three full-width pages — Traits · Stage · Leaderboard — under the
	   pinned nav bar. Page dots track / drive the active page.
	   ────────────────────────────────────────────────────────────────────────── */
	@media (max-width: 600px) {
		/* The pager turns into a snap-scrolling row of three full-width pages. */
		.pager {
			display: flex;
			gap: 0;
			padding: 0;
			overflow-x: auto;
			overflow-y: hidden;
			scroll-snap-type: x mandatory;
			-webkit-overflow-scrolling: touch;
			overscroll-behavior-x: contain;
			scrollbar-width: none;
		}
		.pager::-webkit-scrollbar {
			display: none;
		}
		/* Each column is one full-width page; the stage clips, the others scroll. */
		.trait-col,
		.stage-cell,
		.players-col {
			flex: 0 0 100%;
			min-width: 0;
			min-height: 0;
			scroll-snap-align: start;
			scroll-snap-stop: always;
			box-sizing: border-box;
		}
		.trait-col,
		.players-col {
			-webkit-overflow-scrolling: touch;
			padding: 12px 12px calc(12px + env(safe-area-inset-bottom));
		}
		.players-col {
			overflow-y: auto;
		}
		.trait-col {
			overflow: visible;
		}
		/* On a phone the trait page is full-width — keep the cards full-width too rather
		   than shrink-wrapped (the desktop behaviour). */
		.trait-col {
			align-items: stretch;
		}
		/* Stage page keeps clipping; its main scrolls internally if needed. */
		.stage-cell {
			overflow-y: hidden;
			padding: 8px 10px calc(8px + env(safe-area-inset-bottom));
		}
		.stage-main {
			overflow-y: auto;
			-webkit-overflow-scrolling: touch;
		}

		/* Active gameplay no longer pages between traits/stage/leaderboard; portrait
		   remains rotate-gated, and landscape keeps all HUD regions visible. */
		.pager {
			display: grid;
			grid-template-columns: var(--left-w, 336px) minmax(0, 1fr) var(--right-w, 280px);
			gap: var(--hud-gap, 8px);
			padding: 60px 12px calc(8px + env(safe-area-inset-bottom));
			overflow: hidden;
			scroll-snap-type: none;
		}
		.trait-col,
		.stage-cell,
		.players-col {
			flex: initial;
			scroll-snap-align: none;
			scroll-snap-stop: normal;
		}
		.trait-col {
			align-items: flex-start;
		}
	}

	@media (orientation: landscape) and (max-height: 520px) and (pointer: coarse) {
		.pager {
			grid-template-columns: var(--left-w) minmax(0, 1fr) var(--right-w);
			gap: var(--hud-gap);
			padding: var(--hud-pad-y) calc(var(--hud-safe-r) + var(--hud-rail-content-w) + var(--hud-gap))
				calc(var(--hud-pad-y) + var(--hud-safe-b)) var(--hud-pad-x);
			overflow: hidden;
		}
		.stage-cell {
			padding: 0;
		}
		.stage-main {
			overflow: hidden;
			overscroll-behavior: none;
			touch-action: none;
		}
		.trait-col {
			min-width: 0;
			padding: 0;
			overflow-clip-margin: 0 22px 22px 0;
		}
		.players-col {
			min-width: 0;
			/* Keep even a scrolled six-seat list below the top-bar buttons.
			   Don't inherit the old single-page phone gutters on either side. */
			margin-top: calc(44px + 2 * var(--hud-gap));
			padding: 0 2px 0 0;
		}
		.stage-foot {
			padding-top: 2px;
		}
	}
	/* Deck and dice choices have their own controls. On small screens
	   don’t squeeze four printed cards between the two side columns. */
	@media (orientation: landscape) and (max-width: 960px) {
		.pager[data-focus='choice'] {
			grid-template-columns: minmax(0, 1fr);
		}
		.pager[data-focus='choice'] .trait-col,
		.pager[data-focus='choice'] .players-col {
			display: none;
		}
	}
	/* On short, narrow devices the two dice and the log need the centre.
	   Restore the columns as soon as Continue dismisses the report. */
	@media (orientation: landscape) and (max-width: 820px) {
		.pager[data-focus='combat'] {
			grid-template-columns: minmax(0, 1fr);
		}
		.pager[data-focus='combat'] :is(.trait-col, .players-col) {
			display: none;
		}
	}
	/* Keep the player list: it is how you switch or close a profile. */
	@media (orientation: landscape) and (max-width: 760px) {
		.pager[data-focus='profile'] {
			grid-template-columns: minmax(0, 1fr) var(--right-w);
		}
		.pager[data-focus='profile'] .trait-col {
			display: none;
		}
	}
	@media (orientation: landscape) and (max-height: 520px) and (pointer: fine) {
		/* The second grid row starts at the measured bottom of the phase bar.
		   Keep the pager absolute so the content can never enlarge the shell. */
		.pager {
			grid-area: 2 / 1;
			padding-top: 0;
		}
		.pager:is([data-focus='choice'], [data-focus='abyss'], [data-focus='combat']) {
			--stage-instruction-top: 0.1rem;
			--stage-instruction-height: 1.6rem;
			--stage-title-size: 1.15rem;
			--stage-view-gap: 0.25rem;
			padding-bottom: 0.25rem;
		}
		.pager:is([data-focus='choice'], [data-focus='abyss'], [data-focus='combat']) .stage-cell {
			padding-block: 0;
		}
	}
	@media (max-width: 820px) and (orientation: landscape) and (pointer: fine) {
		.pager[data-focus='abyss'] {
			grid-template-columns: minmax(0, 1fr);
		}
		.pager[data-focus='abyss'] .trait-col,
		.pager[data-focus='abyss'] .players-col {
			display: none;
		}
	}
</style>
