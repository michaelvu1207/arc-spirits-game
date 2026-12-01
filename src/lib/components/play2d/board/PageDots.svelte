<script lang="ts" module>
	/** The three pages of the board when it is paged: the trait list, the stage, the players. */
	export const TRAITS_PAGE = 0;
	export const STAGE_PAGE = 1;
	export const LEADER_PAGE = 2;
</script>

<script lang="ts">
	/**
	 * The page dots of the paged phone layout: Traits · Stage · Leaderboard.
	 *
	 * They are hidden at every size today. Active play no longer pages (an upright phone is
	 * asked to turn, and a phone on its side shows all three columns), so the last rule in the
	 * style block keeps them off. The markup and the look are kept for when paging returns.
	 */
	interface Props {
		activePage: number;
		onGo: (page: number) => void;
	}
	let { activePage, onGo }: Props = $props();
</script>

<div class="page-dots" role="tablist" aria-label="Pages">
	<button
		type="button"
		class="page-dot"
		class:active={activePage === TRAITS_PAGE}
		role="tab"
		aria-selected={activePage === TRAITS_PAGE}
		aria-label="Traits"
		onclick={() => onGo(TRAITS_PAGE)}
	>
		<span class="dot-mark"></span>
	</button>
	<button
		type="button"
		class="page-dot"
		class:active={activePage === STAGE_PAGE}
		role="tab"
		aria-selected={activePage === STAGE_PAGE}
		aria-label="Stage"
		onclick={() => onGo(STAGE_PAGE)}
	>
		<span class="dot-mark"></span>
	</button>
	<button
		type="button"
		class="page-dot"
		class:active={activePage === LEADER_PAGE}
		role="tab"
		aria-selected={activePage === LEADER_PAGE}
		aria-label="Leaderboard"
		onclick={() => onGo(LEADER_PAGE)}
	>
		<span class="dot-mark"></span>
	</button>
</div>

<style>
	.page-dots {
		display: none;
	}
	@media (max-width: 600px) {
		/* Page dots, pinned just under the pager. ≥44px tap targets. */
		.page-dots {
			flex: 0 0 auto;
			display: flex;
			gap: 4px;
			justify-content: center;
			align-items: center;
			padding-bottom: env(safe-area-inset-bottom);
		}
		.page-dot {
			display: grid;
			place-items: center;
			width: 44px;
			height: 44px;
			padding: 0;
			border: none;
			background: none;
			cursor: pointer;
		}
		.page-dot:focus-visible {
			outline: 2px solid #fff;
			outline-offset: 2px;
			border-radius: 10px;
		}
		.dot-mark {
			width: 8px;
			height: 8px;
			border-radius: 50%;
			background: rgba(255, 255, 255, 0.28);
			transition:
				background 160ms ease,
				transform 160ms ease;
		}
		.page-dot.active .dot-mark {
			background: var(--brand-magenta, #ff2bc7);
			transform: scale(1.6);
		}
		/* Active gameplay no longer pages between traits/stage/leaderboard. */
		.page-dots {
			display: none;
		}
	}
</style>
