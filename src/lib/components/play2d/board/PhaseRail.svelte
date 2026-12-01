<script lang="ts">
	/**
	 * The round and phase as a thin rail down the right edge. It is what a phone held sideways
	 * shows instead of the top bar's phase tracker (there is no room for a bar across the top);
	 * at every other size it is hidden.
	 *
	 * All six REAL engine phases, one node each, so the lit node and the label are the true
	 * phase (Benefits and Awakening do not read as "Cleanup"). Matches PhaseBar.
	 */
	import { GAME_PHASES, type GamePhase } from '$lib/play/types';
	import { PHASE_LABELS } from '$lib/play/viewV2';

	interface Props {
		round: number;
		phase: GamePhase;
	}
	let { round, phase }: Props = $props();

	const STEPS = GAME_PHASES.map((p) => ({ key: p, label: PHASE_LABELS[p] }));
	const index = $derived(Math.max(0, GAME_PHASES.indexOf(phase)));
	const label = $derived(STEPS[index]?.label ?? 'Navigation');
	const progressPct = $derived(STEPS.length <= 1 ? 100 : (index / (STEPS.length - 1)) * 100);
</script>

<div class="phase-rail" aria-label="Round {round}, {label}">
	<div class="phase-rail-inner">
		<span class="rail-round">Round {round}</span>
		<div class="rail-track" aria-hidden="true">
			<span class="rail-fill" style="height: {progressPct}%"></span>
			{#each STEPS as step, i (step.key)}
				<span class="rail-node" class:active={i === index}></span>
			{/each}
		</div>
		<span class="rail-phase">{label}</span>
	</div>
</div>

<style>
	.phase-rail {
		display: none;
	}
	@media (orientation: landscape) and (max-height: 520px) and (pointer: coarse) {
		.phase-rail {
			position: absolute;
			top: 0;
			right: 0;
			bottom: 0;
			z-index: 23;
			width: calc(var(--hud-safe-r) + var(--hud-rail-content-w));
			display: block;
			box-sizing: border-box;
			border-left: 1px solid rgba(255, 255, 255, 0.14);
			background: linear-gradient(180deg, rgba(10, 7, 20, 0.72), rgba(8, 5, 16, 0.42));
			backdrop-filter: blur(8px);
			-webkit-backdrop-filter: blur(8px);
			box-shadow: -16px 0 42px -30px rgba(0, 0, 0, 0.78);
			pointer-events: none;
		}
		.phase-rail-inner {
			width: var(--hud-rail-content-w);
			height: 100%;
			display: grid;
			grid-template-rows: minmax(54px, 0.8fr) minmax(74px, 1.6fr) minmax(64px, 0.9fr);
			justify-items: center;
			align-items: center;
			box-sizing: border-box;
			padding-block: max(6px, var(--hud-safe-t)) max(6px, var(--hud-safe-b));
		}
		.rail-round,
		.rail-phase {
			font-family: var(--font-display);
			font-size: 0.62rem;
			letter-spacing: 0.16em;
			text-transform: uppercase;
			color: rgba(255, 255, 255, 0.72);
			writing-mode: vertical-rl;
			text-orientation: mixed;
			line-height: 1;
			white-space: nowrap;
			text-shadow: 0 0 12px rgba(255, 255, 255, 0.12);
		}
		.rail-round {
			color: rgba(255, 255, 255, 0.85);
		}
		.rail-track {
			position: relative;
			width: 2px;
			height: 100%;
			min-height: 82px;
			border-radius: 999px;
			background: rgba(255, 255, 255, 0.14);
			overflow: visible;
		}
		.rail-fill {
			position: absolute;
			left: 0;
			top: 0;
			width: 100%;
			min-height: 8px;
			border-radius: inherit;
			background: linear-gradient(180deg, #fff, var(--brand-cyan, #5cdfff));
			box-shadow: 0 0 12px rgba(92, 223, 255, 0.55);
		}
		.rail-node {
			position: absolute;
			left: 50%;
			width: 7px;
			height: 7px;
			border: 1px solid rgba(255, 255, 255, 0.42);
			background: rgba(8, 5, 16, 0.86);
			transform: translate(-50%, -50%) rotate(45deg);
		}
		.rail-node:nth-child(2) {
			top: 0%;
		}
		.rail-node:nth-child(3) {
			top: 33.333%;
		}
		.rail-node:nth-child(4) {
			top: 66.667%;
		}
		.rail-node:nth-child(5) {
			top: 100%;
		}
		.rail-node.active {
			background: #fff;
			border-color: transparent;
			box-shadow: 0 0 12px rgba(255, 255, 255, 0.75);
		}
	}
</style>
