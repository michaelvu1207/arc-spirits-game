<script lang="ts" module>
	/** Where the dive opens and how far it must grow, in viewport pixels. */
	export interface PortalGeometry {
		cx: number;
		cy: number;
		/** Radius of the window at the start (about the "Going to" circle). */
		hole0: number;
		/** Radius at which the window has passed the farthest corner of the screen. */
		coverR: number;
	}

	/**
	 * Measure the dive from the stage cell. The board calls this the instant the enter beat
	 * begins (the cell is still mounted under the reveal), so the portal opens from the right
	 * spot with no first-frame jump from a stale origin.
	 */
	export function measurePortal(stageCell: HTMLElement | null): PortalGeometry {
		const vw = window.innerWidth;
		const vh = window.innerHeight;
		// Fall back to the viewport centre if the stage cell isn't measurable yet, so the
		// dive always blooms from a sane origin instead of a zero-radius (all-dark) window.
		const r = stageCell?.getBoundingClientRect();
		const cx = r ? r.left + r.width / 2 : vw / 2;
		const cy = r ? r.top + r.height / 2 : vh / 2;
		// Start ≈ the confirm circle's disc; grow until the circle clears the farthest
		// viewport corner (so it fully covers the screen before handing off to the realm).
		const span = r ? Math.min(r.width, r.height) : Math.min(vw, vh);
		const hole0 = Math.max(70, span * 0.28);
		const coverR = Math.hypot(Math.max(cx, vw - cx), Math.max(cy, vh - cy)) + 12;
		return { cx, cy, hole0, coverR };
	}
</script>

<script lang="ts">
	import { locationLabel } from '$lib/play/locations';

	/**
	 * "Entering the realm": the dive that follows the destination reveal.
	 *
	 * A world-filled circle grows from the navigator's centre (where the "Going to" circle sat)
	 * out past the screen edges, so the picked world swallows the view: "jumping into the
	 * hole". A dark veil pulls back through a growing round window onto the splat, which
	 * sharpens and dollies in beneath it, and the realm's name rides above. When the dive ends
	 * it hands back to the board (`onDone`); the board's own timer and the splat's "zoom
	 * settled" still guarantee the hand-over if the animation event is missed.
	 */
	interface Props {
		realm: string;
		accent: string;
		portal: PortalGeometry;
		onDone: () => void;
	}
	let { realm, accent, portal, onDone }: Props = $props();
</script>

<div
	class="portal-dive"
	style="--accent: {accent}; --cx: {portal.cx}px; --cy: {portal.cy}px; --hole0: {portal.hole0}px; --coverR: {portal.coverR}px; --dive: {portal.coverR /
		Math.max(1, portal.hole0)};"
	aria-hidden="true"
>
	<div class="portal-veil" onanimationend={() => onDone()}></div>
</div>
<!-- "Entering {Realm}" rides above the dive. -->
<div class="realm-enter" style="--accent: {accent}" aria-hidden="true">
	<div class="realm-enter-label">
		<span class="game-eyebrow realm-enter-eyebrow">Entering</span>
		<span class="realm-enter-name">{locationLabel(realm)}</span>
	</div>
</div>

<style>
	/* ── Realm-enter dive ("jumping into the hole") ───────────────────────────
	   A dark veil over the whole frame with a circular window punched at the
	   navigator's centre; the window grows from the "Going to" circle's size out
	   past the screen, revealing the splat world (which sharpens + dollies in
	   beneath). Above it the title rises, holds and lifts away — together they
	   cover the navigator→HUD swap. pointer-events:none so nothing eats clicks. */

	/* Registered so the gradient's hole radius can be ANIMATED (a plain custom
	   property can't tween). Modern-browser feature; matches the WebGL splat baseline. */
	.portal-dive {
		position: absolute;
		inset: 0;
		z-index: 14;
		pointer-events: none;
		overflow: hidden;
	}
	/* Dark void with a see-through round window at (--cx,--cy) and a bright rim on its edge
	   (the mouth of the portal). The window is drawn once, at the confirm circle's size, and
	   the whole sheet is then scaled up until the window covers the screen. Only scale and
	   fade move, so the graphics card does the dive without redrawing the screen each frame
	   (the earlier version re-painted a full-screen gradient on every frame). The sheet is
	   drawn at a third of its size and scaled up 3x, which keeps it small in memory. */
	.portal-veil {
		position: absolute;
		left: var(--cx);
		top: var(--cy);
		--r: calc(var(--hole0) / 3);
		width: calc(var(--coverR) * 2 / 3);
		height: calc(var(--coverR) * 2 / 3);
		margin: calc(var(--coverR) / -3) 0 0 calc(var(--coverR) / -3);
		background: radial-gradient(
			circle at center,
			transparent 0 var(--r),
			color-mix(in srgb, var(--accent) 60%, transparent) var(--r),
			color-mix(in srgb, var(--accent) 18%, rgba(6, 4, 15, 0.97)) calc(var(--r) + 1.4px),
			rgba(6, 4, 15, 0.97) calc(var(--r) + 8.7px)
		);
		transform: scale(3);
		transform-origin: center;
		will-change: transform, opacity;
		animation: portal-dive 760ms var(--ease-in) forwards;
	}
	@keyframes portal-dive {
		0% {
			transform: scale(3);
			opacity: 1;
		}
		68% {
			opacity: 1;
		}
		100% {
			transform: scale(calc(3 * var(--dive)));
			opacity: 0;
		}
	}
	.realm-enter {
		position: absolute;
		inset: 0;
		z-index: 15;
		display: grid;
		place-items: center;
		pointer-events: none;
		overflow: hidden;
	}
	.realm-enter-label {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.25rem;
		text-align: center;
		animation: realm-title 760ms var(--ease-out) forwards;
	}
	.realm-enter-eyebrow {
		--eyebrow: color-mix(in srgb, var(--accent) 75%, #fff);
		text-shadow: 0 0 18px color-mix(in srgb, var(--accent) 70%, transparent);
	}
	.realm-enter-name {
		font-family: var(--font-display);
		font-size: clamp(2.4rem, 6vw, 4.6rem);
		letter-spacing: 0.06em;
		text-transform: uppercase;
		line-height: 1;
		color: #fff;
		text-shadow:
			0 0 30px color-mix(in srgb, var(--accent) 80%, transparent),
			0 4px 24px rgba(0, 0, 0, 0.6);
	}
	@keyframes realm-title {
		0% {
			opacity: 0;
			transform: translateY(18px) scale(0.96);
		}
		22% {
			opacity: 1;
			transform: translateY(0) scale(1);
		}
		78% {
			opacity: 1;
			transform: translateY(0) scale(1);
		}
		100% {
			opacity: 0;
			transform: translateY(-14px) scale(1.03);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.portal-veil {
			animation: none;
			opacity: 0;
		}
		.realm-enter-label {
			animation-duration: 1ms;
		}
	}
</style>
