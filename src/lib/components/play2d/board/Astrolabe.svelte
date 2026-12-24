<script lang="ts">
	import type { Snippet } from 'svelte';
	import { locationLabel, splatFor } from '$lib/play/locations';
	import { prefersReducedData } from '$lib/play/dataSaver';
	import { splatPoster } from '$lib/play/splatBudget';
	import crest from '$lib/assets/table/crescent.svg';
	import { REALMS, arc, point, type Realm } from './astrolabe';

	let { children, active = null }: { children?: Snippet; active?: Realm['name'] | null } = $props();
	const uid = $props.id();
	const reducedData = prefersReducedData();

	// One compound path for all the engravings, rather than a DOM node per tick.
	const ticks = Array.from({ length: 144 }, (_, i) => {
		const a = i * 2.5;
		const start = point(a, 489);
		const end = point(a, i % 3 ? 481 : 473);
		return `M${start.x} ${start.y} L${end.x} ${end.y}`;
	}).join(' ');
</script>

<div class="dial">
	<!-- Four separate in-game backgrounds. All names, marks and hit areas are
	     live UI; the same frame holds the travellers during the reveal. -->
	<div class="worlds" aria-hidden="true">
		{#each REALMS as realm (realm.name)}
			{@const poster = !reducedData && splatPoster(splatFor(realm.name))}
			<div class="realm {realm.side}" class:lit={realm.name === active}>
				{#if poster}<img src={poster} alt="" draggable="false" />{/if}
			</div>
		{/each}
	</div>
	<svg class="frame" aria-hidden="true" viewBox="0 0 1000 1000" fill="none">
		<defs>
			<linearGradient id="{uid}gold" x1="0" y1="0" x2="0.75" y2="1">
				<stop stop-color="#997543" />
				<stop offset=".29" stop-color="#ffdf99" />
				<stop offset=".62" stop-color="#b68d55" />
				<stop offset="1" stop-color="#e5c68a" />
			</linearGradient>
			{#each REALMS as realm (realm.name)}
				{@const flip = realm.side === 'south'}
				<path id="{uid}{realm.side}" d={arc(realm.angle, flip ? 452 : 420, 43, flip)} />
			{/each}
		</defs>
		<g stroke="url(#{uid}gold)" stroke-width="2">
			<circle cx="500" cy="500" r="490" />
			<path d={ticks} opacity=".84" />
			<circle cx="500" cy="500" r="395" />
		</g>
		{#each REALMS as realm (realm.name)}
			<g transform="rotate({realm.angle} 500 500)" stroke="#ddb977" stroke-width="2">
				<path d={arc(0, 387, 24)} opacity=".66" />
				<path d="M492 109 500 103 508 109 500 115Z" fill="#1a1420" />
				<path d="M490 10 500 1 510 10 500 19Z" fill="#f8d48c" />
				<g transform="rotate(45 500 500)">
					<path d="M500 112V204 M500 226V398" opacity=".66" />
					<path d="M493 127H507 M493 132H507 M497 239H503" />
					<path
						d="M500 202Q501 214 513 215Q501 216 500 228Q499 216 487 215Q499 214 500 202Z"
						fill="#ffe1a1"
					/>
					<path d="M500 46 513 59 500 72 487 59Z" />
					<path d="M500 54 505 59 500 64 495 59Z" fill="#efcf93" />
				</g>
			</g>
			<text class:lit={active === realm.name} text-anchor="middle">
				<textPath href="#{uid}{realm.side}" startOffset="50%">{locationLabel(realm.name)}</textPath>
			</text>
		{/each}
		<circle cx="500" cy="500" r="97" fill="#130f1d" stroke="#dab87b" stroke-width="2.5" />
		<circle
			cx="500"
			cy="500"
			r="87"
			stroke="#c89f5e"
			stroke-width="6"
			stroke-dasharray="1.5 8.26"
		/>
	</svg>
	<!-- The crescent seals the hub; it is not a fifth destination. -->
	<span class="cap"><img src={crest} alt="" draggable="false" /></span>
	{@render children?.()}
</div>

<style>
	.dial {
		position: absolute;
		inset: 0;
		border-radius: 50%;
		overflow: hidden;
		container-type: inline-size;
		background: radial-gradient(circle at 40% 0%, #292034, #100d19 65%);
		box-shadow: 0 10px 36px -10px #03020bd1;
	}
	.worlds {
		position: absolute;
		inset: 10.5%;
		border-radius: 50%;
		overflow: hidden;
		background: #0a0913;
		pointer-events: none;
	}
	.realm {
		position: absolute;
		inset: 0;
	}
	.realm img {
		position: absolute;
		width: 100%;
		height: 100%;
		object-fit: cover;
		opacity: 0.27;
		transition: opacity var(--m-quick) var(--ease-out);
	}
	.realm.lit img {
		opacity: 0.48;
	}
	.north {
		clip-path: polygon(0 0, 100% 0, 50% 50%);
	}
	.north img {
		height: 56%;
	}
	.east {
		clip-path: polygon(100% 0, 100% 100%, 50% 50%);
	}
	.east img {
		right: 0;
		width: 60%;
		object-position: 33%;
	}
	.south {
		clip-path: polygon(0 100%, 100% 100%, 50% 50%);
	}
	.south img {
		bottom: 0;
		height: 55%;
	}
	.west {
		clip-path: polygon(0 0, 0 100%, 50% 50%);
	}
	.west img {
		width: 55%;
		object-position: 70%;
	}
	.worlds::after {
		content: '';
		position: absolute;
		inset: 0;
		background: radial-gradient(circle, #0d0a18 0%, transparent 54%, #08051144 85%, #080611ba);
	}
	.frame {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
	}
	text {
		fill: #fcf0d6;
		font-family: var(--font-display);
		font-size: 46px;
		letter-spacing: 0.065em;
		text-transform: uppercase;
	}
	text.lit {
		fill: #ffcc6b;
	}
	.cap {
		position: absolute;
		inset: 40.3%;
		border-radius: 50%;
		display: grid;
		place-items: center;
		z-index: 1;
	}
	.cap img {
		width: 69%;
		pointer-events: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.realm img {
			transition: none;
		}
	}
</style>
