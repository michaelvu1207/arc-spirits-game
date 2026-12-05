<script lang="ts">
	import { locationLabel } from '$lib/play/locations';
	import type { IconTip } from './locationIconTips';

	let { tip, accent = '#5cdfff' }: { tip: IconTip | null; accent?: string } = $props();

	// Rendered on <body> so no transformed ancestor (stage scaling, carousel 3D) can move
	// `position: fixed` away from the corner of the screen.
	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy: () => node.remove() };
	}
</script>

{#if tip}
	<div class="icon-tip" data-testid="location-icon-tip" role="status" style="--accent: {accent}" use:portal>
		<span class="game-eyebrow small eyebrow">{locationLabel(tip.place)}</span>
		<strong class="name">{tip.name}</strong>
		<p class="about">{tip.about}</p>
		{#if tip.row}<p class="row">{tip.row}</p>{/if}
	</div>
{/if}

<style>
	/* Hover explainer for a location icon. Fixed in the bottom-right corner, out of the
	   layout and transparent to the pointer, so it never shifts or blocks the board. */
	.icon-tip {
		position: fixed;
		right: 16px;
		bottom: 16px;
		z-index: 1500;
		width: min(340px, calc(100vw - 32px));
		box-sizing: border-box;
		padding: 10px 13px;
		border: 1px solid color-mix(in srgb, var(--accent) 40%, rgb(255 255 255 / 0.18));
		border-radius: 12px;
		background: linear-gradient(145deg, rgb(25 22 48 / 0.96), rgb(11 10 26 / 0.96));
		box-shadow: 0 16px 48px rgb(0 0 0 / 0.5);
		color: #f6f3ff;
		pointer-events: none;
		animation: tip-in 120ms var(--ease-out) both;
	}
	.eyebrow {
		--eyebrow: color-mix(in srgb, var(--accent) 75%, #fff);
		display: block;
	}
	.name {
		display: block;
		margin: 1px 0 4px;
		font-family: var(--font-display);
		font-size: 1rem;
		font-weight: 600;
		letter-spacing: 0.03em;
	}
	p {
		margin: 0;
		font-size: 0.8rem;
		line-height: 1.4;
		color: #d2cede;
	}
	.row {
		margin-top: 6px;
		padding-top: 6px;
		border-top: 1px solid rgb(255 255 255 / 0.12);
		color: #f6f3ff;
	}
	@keyframes tip-in {
		from {
			opacity: 0;
			transform: translateY(4px);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.icon-tip {
			animation: none;
		}
	}
</style>
