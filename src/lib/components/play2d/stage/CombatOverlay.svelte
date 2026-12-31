<script lang="ts">
	import { untrack } from 'svelte';
	import { playSfx } from '$lib/stores/gameAudio.svelte';
	import { mergeCombatLog } from '$lib/play/combatLog';
	import { latestSeatCombat, monsterReport } from './combatReport';
	import {
		dieFaceLabel,
		displayCombatLine,
		parseInitiativeRoll,
		rolledDieFace,
		statusBolt,
		type StatusBoltKind
	} from '$lib/play/initiativeDieFace';
	import type { CombatState, SeatColor } from '$lib/play/types';
	import { displayName } from '../helpers';
	import LowPolySpiritStage from '$lib/components/LowPolySpiritStage.svelte';
	import { pulseHaptic } from '$lib/stores/accessibilitySettings.svelte';
	import InitiativeBolt from '../pieces/InitiativeBolt.svelte';
	import MonsterCard from '../pieces/MonsterCard.svelte';

	interface Props {
		combats: CombatState[];
		mySeat: SeatColor | null;
		/** The seats' status now: only for a stored roll whose log line does not name it. */
		players?: Partial<Record<SeatColor, { statusToken?: string | null } | undefined>>;
	}

	let { combats, mySeat, players }: Props = $props();

	const myCombat = $derived(latestSeatCombat(combats, mySeat));
	const report = $derived(monsterReport(myCombat));
	const combatId = $derived(myCombat?.id ?? null);
	// Collapse consecutive same-source buff lines into one summed sentence (cosmetic).
	// `line` is the engine's own line (classified for colour and sound), `text` what the player reads.
	const lines = $derived(
		mergeCombatLog(myCombat?.log ?? []).map((line) => ({ line, text: displayCombatLine(line, mySeat) }))
	);
	// "14 attack − 5 (Fallen)": the status in the report gets its bolt.
	const detailStatus = $derived(/^(.*\()(Pure|Tainted|Corrupt|Fallen)(\).*)$/.exec(report?.detail ?? ''));
	// Was this player corrupted in the fight? The fight records it on the player's side. Never
	// search the log for the word: "Corrupt" is also a status name, so the initiative line of a
	// Corrupt player ("Corrupt needs 7 or less of 12") made every fight read as a corruption
	// (Michael, 2026-11-28: "i'm supposed to reduce incoming damage and not corrupt but the fight
	// says i did"). The two exact sentences cover a fight recorded before the side carried it.
	const corruptionMoment = $derived.by(() => {
		if (!myCombat || !mySeat) return false;
		const side = myCombat.sides.find((s) => s.seat === mySeat);
		if (typeof side?.corrupted === 'boolean') return side.corrupted;
		return (myCombat.log ?? []).some(
			(line) => /^You were corrupted\b/.test(line) || line.includes(`${mySeat} is corrupted`)
		);
	});

	// Each player in the fight, and the monster, rolled its 12-sided initiative die. The log has one
	// line for each die ("You roll another initiative die: …" for a Paladin's extra die) with the
	// roller's status, so the printed side can be drawn. A die rolled again (Mystic (2): "You
	// reroll the initiative die: …") replaces that seat's first die that did not show its status,
	// so each die is drawn once, with its last side.
	type DieRoll = {
		key: string;
		who: string;
		mine: boolean;
		monster: boolean;
		roll: number;
		status: StatusBoltKind | null;
		hit: boolean;
		again: boolean;
	};
	const dieRolls = $derived.by(() => {
		if (!myCombat) return [];
		const dice: DieRoll[] = [];
		for (const line of myCombat.log ?? []) {
			const parsed = parseInitiativeRoll(line);
			if (!parsed) continue;
			const { monster, roll, hit } = parsed;
			const who = parsed.who === 'You' && mySeat ? mySeat : parsed.who;
			const status = monster ? null : (parsed.status ?? currentStatus(who));
			if (parsed.verb.startsWith('reroll')) {
				const first = dice.find((d) => !d.monster && d.who === who && !d.hit && !d.again);
				if (first) {
					Object.assign(first, { roll, status, hit, again: true });
					continue;
				}
			}
			const mine = !monster && who === mySeat;
			dice.push({ key: `${who}-${dice.length}`, who, mine, monster, roll, status, hit, again: false });
		}
		if (dice.length === 0) {
			// No line to read: a player fight also carries each roll on its side.
			for (const side of myCombat.sides) {
				if (typeof side.initiativeRoll !== 'number') continue;
				dice.push({
					key: side.seat,
					who: side.seat,
					mine: side.seat === mySeat,
					monster: false,
					roll: side.initiativeRoll,
					// Corrupted in this fight: the status of now is not the one that rolled.
					status: side.corrupted ? null : currentStatus(side.seat),
					hit: (side.initiative ?? 0) > 0,
					again: false
				});
			}
		}
		return dice.map((die) => ({ ...die, face: rolledDieFace(die) }));
	});
	function currentStatus(seat: string): StatusBoltKind | null {
		return statusBolt(players?.[seat as SeatColor]?.statusToken);
	}
	// A reroll is context, not proof of initiative. Several dice may have different outcomes.
	const rerollSource = $derived(myCombat?.log.find((line) =>
		/^(Mystic \(2\)|Fire Salamander): the initiative dice that do not show the status are rolled again/.test(line)
	)?.split(':')[0]);

	type LineKind = 'upgrade' | 'ward' | 'gain' | 'strike' | 'harm' | 'cost' | 'neutral';

	/**
	 * Classify a combat-log line into one of seven flavours so each reads (and
	 * sounds) distinct. Order matters — the most specific cues are tested first:
	 *  • ward     — protection / immunity / damage you avoided ("cannot be stunned")
	 *  • upgrade  — your power grows (dice upgraded, +combat damage, potential…)
	 *  • harm     — damage taken, corruption, losses
	 *  • strike   — you deal damage / a monster falls
	 *  • gain     — resources, VP, healing, loot
	 *  • cost     — discards / payments / sacrifices
	 *  • neutral  — system prompts and no-ops
	 */
	function lineKind(line: string): LineKind {
		const l = line.toLowerCase();
		if (/(cannot be stunned|deflect|reduced incoming damage|damage is halved|protected you from corruption)/.test(l))
			return 'ward';
		if (/(upgraded|combat damage|gained \d+ potential|gained \+|initiative|extra .* action|augment|are doubled|redraw|gained [^.]*attack dice)/.test(l))
			return 'upgrade';
		if (/(attacks for|were corrupted|cannot strike back|does not attack|do not attack|flipped [^.]*broken barrier|barrier lost|^corrupted)/.test(l))
			return 'harm';
		if (/(you roll [^.]*damage|you attack at the same time as the monster for [1-9]|defeated|horde is exhausted)/.test(l)) return 'strike';
		if (/(gained|restored|purified|cultivated|\brested\b|victory point|\bvp\b|claim)/.test(l)) return 'gain';
		if (/(discarded|\bpaid\b|you are evil)/.test(l)) return 'cost';
		return 'neutral';
	}

	/** The one-shot SFX to fire as a line begins revealing (null = silent). */
	function sfxForLine(line: string): string | null {
		const l = line.toLowerCase();
		if (/\b(?:re)?rolls? (?:the|another) initiative die:/.test(l)) return 'dice-roll';
		switch (lineKind(line)) {
			case 'upgrade':
				return 'combat-upgrade';
			case 'ward':
				return 'combat-ward';
			case 'strike':
				return /defeated/.test(l) ? 'combat-defeat' : 'combat-strike';
			case 'harm':
				return /corrupt/.test(l) ? 'combat-corrupt' : 'combat-attack';
			case 'gain':
				return 'combat-gain';
			case 'cost':
				return 'combat-cost';
			default:
				return null;
		}
	}

	// ── Typewriter reveal (line by line, character by character) ───────────────
	let lineIdx = $state(0); // line currently typing
	let charIdx = $state(0); // characters revealed in that line

	function reducedMotion(): boolean {
		return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
	}

	$effect(() => {
		const id = combatId; // sole tracked dependency → restart only on a NEW combat
		if (!id) return;
		pulseHaptic('impact');
		// Walk the SAME merged lines the template renders, so the reveal stays aligned.
		const log = untrack(() => lines);
		lineIdx = 0;
		charIdx = 0;
		if (typeof window === 'undefined' || reducedMotion()) {
			lineIdx = log.length; // show everything at once
			return;
		}
		let cancelled = false;
		let timer: ReturnType<typeof setTimeout>;
		// Crawl pace — the attack log reveals at 3× the previous speed.
		const CHAR_MS = 14;
		const LINE_PAUSE_MS = 280;
		function step() {
			if (cancelled || lineIdx >= log.length) return;
			const { line, text } = log[lineIdx];
			// Fire this line's impact sound the instant it begins revealing.
			if (charIdx === 0 && line) {
				const sfx = sfxForLine(line);
				if (sfx) playSfx(sfx);
			}
			if (charIdx < text.length) {
				charIdx += 1;
				timer = setTimeout(step, CHAR_MS);
			} else {
				lineIdx += 1;
				charIdx = 0;
				if (lineIdx < log.length) timer = setTimeout(step, LINE_PAUSE_MS);
			}
		}
		timer = setTimeout(step, 160); // a short beat before the crawl begins
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	});
</script>

{#if myCombat}
	<section class="combat" class:killed={myCombat.killed} data-testid="combat-overlay" data-scrolls>
		<div class="vignette" aria-hidden="true"></div>
		{#if corruptionMoment}<div class="corruption-spirit"><LowPolySpiritStage moment="corruption" guardianName="Corrupted Spirit" accent="#ff5b6e" compact /></div>{/if}
		<header class="head">
			<span class="game-eyebrow magenta eyebrow">{myCombat.kind === 'pvp' ? 'Encounter' : 'Combat'}</span>
			{#if lineIdx < lines.length}
				<button type="button" class="show-all" data-testid="combat-show-all" onclick={() => (lineIdx = lines.length)}>
					Show all
				</button>
			{/if}
			{#if myCombat.killed}<span class="badge">Monster slain</span>{/if}
		</header>
		{#if myCombat.monster && report}
			<div class="verdict">
				{displayName(myCombat.monster.name)} — {report.verdict}
				{#if corruptionMoment}<span class="corrupted">You were corrupted</span>{/if}
			</div>
			<div class="outcome" data-testid="combat-damage" role="status">
				<strong>{report.damage}</strong>
				<span>Monster Barrier <b>{report.barrier}</b></span>
				{#if report.detail}<span class="detail">{#if detailStatus}{detailStatus[1]}<span class="status-bolt">{detailStatus[2]}<InitiativeBolt kind={statusBolt(detailStatus[2])} /></span>{detailStatus[3]}{:else}{report.detail}{/if}</span>{/if}
			</div>
		{/if}
		{#if dieRolls.length || report?.initiative}
			<div class="dice-row" data-testid="combat-initiative-dice">
				{#if report?.initiative}
					<strong class="order">{report.initiative}</strong>
				{/if}
				{#each dieRolls as die (die.key)}
					<span class="init-die" class:hit={die.hit} title="Initiative die (12 sides)">
						{#if die.face}
							<span class="die-face" role="img" aria-label={dieFaceLabel(die.face)}>
								{#each die.face.bolts as kind (kind)}
									<InitiativeBolt {kind} size={die.face.bolts.length > 1 ? '1rem' : '1.35rem'} />
								{/each}
							</span>
						{:else}
							<span class="die-face" aria-hidden="true">{die.hit ? '✓' : '✕'}</span>
						{/if}
						<span class="die-text">
							{die.mine ? 'Your' : `${die.monster ? displayName(die.who) : die.who}'s`} {die.again ? `${rerollSource ?? 'initiative'} reroll` : 'initiative die'} · {die.hit ? 'hit' : 'miss'}
						</span>
					</span>
				{/each}
			</div>
		{/if}
		<div class="body" class:with-card={!!myCombat.monster}>
			{#if myCombat.monster}
				<!-- The fought card from the hand, as it stands after the fight. -->
				<div class="fought" data-testid="combat-monster-card">
					<MonsterCard card={myCombat.monster} defeated={myCombat.killed} />
				</div>
			{/if}
			<ol class="log">
				{#each lines as { line, text }, i (i)}
					<li class={lineKind(line)} class:done={i < lineIdx} class:typing={i === lineIdx} class:pending={i > lineIdx}>
						{#if i < lineIdx}
							{text}
						{:else if i === lineIdx}
							{text.slice(0, charIdx)}<span class="cursor" aria-hidden="true"></span><span class="ghost" aria-hidden="true">{text.slice(charIdx)}</span>
						{:else}
							<span class="ghost">{text}</span>
						{/if}
					</li>
				{/each}
			</ol>
		</div>
	</section>
{/if}

<style>
	/* The fight is told a line at a time; this shows the rest at once. */
	.show-all {
		/* Reachable without scrolling past the unrevealed lines. */
		margin-block: -11px;
		margin-left: auto;
		min-height: 44px;
		padding: 0 4px;
		border: 0;
		background: none;
		color: var(--color-fog, #b9b2d6);
		font: inherit;
		font-size: 0.82rem;
		letter-spacing: 0.04em;
		text-decoration: underline;
		text-underline-offset: 3px;
		cursor: pointer;
	}
	.show-all:hover {
		color: #fff;
	}

	.combat {
		position: relative;
		overflow: hidden;
		display: flex;
		flex-direction: column;
		gap: 0.7rem;
		width: 100%;
		max-width: 100vw;
		/* fallback for older browsers, then dvh so iOS Safari toolbar doesn't clip */
		max-height: 100vh;
		max-height: 100dvh;
		padding: 1.5rem 1.75rem 1.7rem;
		border-radius: 12px;
		border: 1px solid var(--brand-magenta, #ff2bc7);
		background:
			radial-gradient(120% 90% at 50% 0%, rgba(70, 8, 40, 0.7), transparent 70%),
			linear-gradient(180deg, rgba(24, 6, 18, 0.92), rgba(8, 4, 14, 0.96));
		box-shadow: 0 18px 50px rgba(0, 0, 0, 0.6), inset 0 0 40px rgba(255, 43, 199, 0.08);
		animation: combat-in var(--m-scene) var(--ease-out) both;
		box-sizing: border-box;
	}
	.combat.killed {
		border-color: var(--brand-amber, #ffba3d);
		box-shadow: 0 18px 50px rgba(0, 0, 0, 0.6), inset 0 0 40px rgba(255, 186, 61, 0.1);
	}
	/* A drifting vignette/scanline for the dramatic "screen" feel. */
	.vignette {
		position: absolute;
		inset: 0;
		pointer-events: none;
		background:
			radial-gradient(140% 120% at 50% 50%, transparent 55%, rgba(0, 0, 0, 0.55) 100%),
			repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.03) 0 1px, transparent 1px 3px);
		mix-blend-mode: overlay;
	}
	.corruption-spirit { position:absolute; right:-28px; top:-44px; width:240px; height:220px; opacity:.32; pointer-events:none; }
	.head,.verdict,.outcome,.body,.dice-row{position:relative;z-index:1}
	.dice-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 0.9rem;
		font-size: 0.8rem;
		color: var(--color-parchment, #ebe6f7);
	}
	.init-die {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
	}
	.die-face {
		position: relative;
		z-index: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		flex: 0 0 auto;
		width: 2.6rem;
		height: 2.6rem;
		/* A 12-sided die seen from above reads as a pentagon. */
		clip-path: polygon(50% 0%, 100% 38%, 82% 100%, 18% 100%, 0% 38%);
		/* The rim; the dark side itself is ::before, so every bolt colour stays readable. */
		background: rgba(235, 230, 247, 0.4);
		font-weight: 800;
		font-size: 0.85rem;
		/* The pentagon is widest below its middle: the bolts sit there. */
		padding-top: 0.36rem;
		box-sizing: border-box;
		color: #fff;
	}
	.init-die.hit .die-face {
		background: var(--brand-cyan, #5cdfff);
	}
	.die-face::before {
		content: '';
		position: absolute;
		z-index: -1;
		inset: 2px;
		clip-path: inherit;
		background: #211a2e;
	}
	.order {
		color: var(--color-parchment, #ebe6f7);
	}
	.die-text {
		color: var(--color-fog, #c2b9ce);
	}
	.body {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: clamp(0.8rem, 2vw, 1.4rem);
		align-items: start;
	}
	.body.with-card {
		grid-template-columns: auto minmax(0, 1fr);
	}
	.fought {
		/* The printed card's name and numbers stay readable at the top size. */
		width: clamp(5.5rem, 16vw, 11.5rem);
		margin-top: 0.3rem;
		animation: fought-in var(--m-scene) var(--ease-out) both;
	}
	@keyframes fought-in {
		from {
			opacity: 0;
			transform: translateY(10px) rotate(-6deg) scale(0.9);
		}
		to {
			opacity: 1;
			transform: none;
		}
	}
	.head {
		display: flex;
		min-height: 22px;
		gap: 0.5rem;
		justify-content: space-between;
		align-items: center;
	}
	.eyebrow {
		text-shadow: 0 0 12px rgba(255, 43, 199, 0.6);
	}
	.badge {
		font-family: var(--font-display);
		font-size: 0.8rem;
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: var(--color-void, #0c0518);
		background: var(--brand-amber, #ffba3d);
		padding: 3px 10px;
		border-radius: 999px;
		box-shadow: 0 0 16px rgba(255, 186, 61, 0.6);
	}
	.outcome {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.2rem 0.75rem;
		font-size: 0.95rem;
		font-variant-numeric: tabular-nums;
		color: var(--color-parchment, #ebe6f7);
	}
	.outcome strong {
		color: var(--brand-amber-soft, #ffd56a);
	}
	.outcome b {
		color: var(--brand-cyan, #5cdfff);
	}
	.detail, .corrupted {
		font-family: var(--font-body, inherit);
		font-size: 0.85rem;
		letter-spacing: normal;
		color: var(--color-fog, #c2b9ce);
	}
	/* The status and its bolt stay together; the gap is spacing, not a character (the text reads "(Fallen)"). */
	.status-bolt {
		white-space: nowrap;
	}
	.status-bolt :global(.initiative-bolt) {
		margin-left: 0.25em;
	}
	.detail {
		flex-basis: 100%;
	}
	.corrupted {
		display: inline-block;
		color: #ff8799;
	}
	.verdict {
		font-family: var(--font-display);
		font-size: clamp(1.2rem, 2vw, 1.6rem);
		letter-spacing: 0.03em;
		color: #fff;
		text-shadow: 0 2px 10px rgba(0, 0, 0, 0.7);
	}
	/* The log "crawls" — a subtle backward tilt sells the dramatic reveal. */
	.log {
		list-style: none;
		margin: 0.2rem 0 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		transform: perspective(1400px) rotateX(7deg);
		transform-origin: 50% 100%;
	}
	.log li {
		position: relative;
		padding-left: 1.6em; /* room for the per-kind marker; text hangs past it */
		font-size: clamp(1rem, 1.5vw, 1.2rem);
		line-height: 1.45;
		letter-spacing: 0.01em;
		color: var(--color-parchment, #e7e0cf);
		min-height: 1.45em; /* reserve height so revealing lines don't shift layout */
		transition: color 200ms ease;
	}
	/* Keep all line breaks reserved while the cursor moves, not just before the line starts. */
	.log .ghost {
		visibility: hidden;
	}
	/* Each kind carries a glyph marker hanging in the left gutter. */
	.log li::before {
		position: absolute;
		left: 0;
		top: 0.04em;
		font-size: 0.9em;
		font-weight: 700;
		opacity: 0.95;
		transition: opacity 200ms ease;
	}
	.log li.pending::before {
		opacity: 0; /* don't preview markers for lines not yet revealed */
	}

	/* Upgrade — your power grows (dice upgraded, +combat damage, potential…):
	   electric cyan, bold, with a rising pop as it lands. */
	.log li.upgrade {
		color: #7df0ff;
		font-weight: 700;
		text-shadow: 0 0 14px rgba(60, 210, 255, 0.6);
	}
	.log li.upgrade::before {
		content: '▲';
		color: #4fd6ff;
		text-shadow: 0 0 10px rgba(80, 220, 255, 0.9);
	}
	.log li.upgrade.typing,
	.log li.upgrade.done {
		animation: upgrade-pop 0.36s var(--ease-out) both;
	}

	/* Ward — protection / immunity ("cannot be stunned"): calm teal, a steadily
	   pulsing sigil. Reassuring, not loud. */
	.log li.ward {
		color: #5ff0d6;
		font-weight: 600;
		text-shadow: 0 0 12px rgba(47, 224, 193, 0.55);
	}
	.log li.ward::before {
		content: '◈';
		color: #2fe0c1;
		text-shadow: 0 0 10px rgba(47, 224, 193, 0.9);
		animation: ward-pulse 2s ease-in-out infinite;
	}

	/* Gain — resources / VP / healing / loot: warm amber, a soft sparkle. */
	.log li.gain {
		color: var(--brand-amber-soft, #ffd56a);
		text-shadow: 0 0 12px rgba(255, 186, 61, 0.5);
	}
	.log li.gain::before {
		content: '✦';
		color: var(--brand-amber, #ffba3d);
		text-shadow: 0 0 10px rgba(255, 186, 61, 0.85);
	}

	/* Strike — you deal damage / a monster falls: bright gold-white, a quick flash. */
	.log li.strike {
		color: #fff7e6;
		font-weight: 700;
		letter-spacing: 0.02em;
		text-shadow: 0 0 14px rgba(255, 214, 120, 0.7);
	}
	.log li.strike::before {
		content: '➤';
		color: var(--brand-amber, #ffba3d);
	}
	.log li.strike.typing,
	.log li.strike.done {
		animation: strike-flash 0.42s ease-out both;
	}

	/* Harm — damage taken, corruption, losses: red, glowing, and shaking. */
	.log li.harm {
		color: #ff5a5a;
		font-weight: 600;
		text-shadow: 0 0 12px rgba(255, 50, 50, 0.7);
		animation: harm-shake 0.45s ease-in-out infinite;
	}
	.log li.harm::before {
		content: '✕';
		color: #ff5a5a;
	}

	/* Cost — discards / payments / sacrifices: dim, italic, receding. */
	.log li.cost {
		color: #b69ddf;
		opacity: 0.82;
		font-style: italic;
	}
	.log li.cost::before {
		content: '−';
		color: #8f78c4;
		font-style: normal;
	}

	/* Neutral — system prompts and no-ops: quiet, marker-less. */
	.log li.neutral {
		color: var(--color-fog, #b9b2cf);
		opacity: 0.9;
	}
	.log li.neutral::before {
		content: '·';
		color: var(--color-whisper, #6a5d8a);
	}
	.cursor {
		position: absolute;
		display: inline-block;
		width: 0.5em;
		height: 1.05em;
		margin-left: 2px;
		vertical-align: -0.16em;
		background: currentColor;
		box-shadow: 0 0 10px currentColor;
		animation: cursor-blink 0.7s steps(1) infinite;
	}

	@keyframes combat-in {
		from {
			opacity: 0;
			transform: translateY(14px) scale(0.98);
		}
		to {
			opacity: 1;
			transform: translateY(0) scale(1);
		}
	}
	@keyframes harm-shake {
		0%, 100% { transform: translate(0, 0); }
		20% { transform: translate(-1.6px, 0.6px); }
		40% { transform: translate(1.6px, -0.6px); }
		60% { transform: translate(-1.1px, 1px); }
		80% { transform: translate(1.1px, -1px); }
	}
	/* Upgrade lands with a confident lift + brighten. */
	@keyframes upgrade-pop {
		0% { transform: translateY(6px) scale(0.97); opacity: 0.6; }
		55% { transform: translateY(-2px) scale(1.04); opacity: 1; }
		100% { transform: translateY(0) scale(1); opacity: 1; }
	}
	/* Ward sigil breathes. */
	@keyframes ward-pulse {
		0%, 100% { opacity: 0.7; transform: scale(1); }
		50% { opacity: 1; transform: scale(1.18); }
	}
	/* Strike snaps in with a hot flash. */
	@keyframes strike-flash {
		0% { transform: translateX(-6px); filter: brightness(2.2); text-shadow: 0 0 22px rgba(255, 220, 140, 0.95); }
		100% { transform: translateX(0); filter: brightness(1); }
	}
	@keyframes cursor-blink {
		50% { opacity: 0; }
	}
	@media (prefers-reduced-motion: reduce) {
		.combat,
		.fought {
			animation: none;
		}
		.log {
			transform: none;
		}
		.log li.harm,
		.log li.upgrade,
		.log li.upgrade.typing,
		.log li.upgrade.done,
		.log li.strike,
		.log li.strike.typing,
		.log li.strike.done,
		.log li.ward::before {
			animation: none;
		}
		.cursor {
			animation: none;
		}
	}

	/* ── Mobile layout (phones ≤600px) ─────────────────────────────────────── */
	@media (max-width: 600px) {
		.combat {
			padding: 1rem 1.1rem 1.1rem;
			border-radius: 8px;
			gap: 0.5rem;
			/* Allow internal scroll if combat log is very long. */
			overflow-y: auto;
			/* Bottom safe area so content isn't behind iPhone home bar. */
			padding-bottom: calc(1.1rem + env(safe-area-inset-bottom));
		}

		.verdict {
			font-size: clamp(1rem, 4vw, 1.3rem);
		}

		.fought {
			width: 4.8rem;
		}

		.log {
			/* Flatten the perspective tilt on small screens — not enough depth to sell it. */
			transform: none;
			gap: 0.4rem;
		}

		.log li {
			font-size: clamp(0.88rem, 3.5vw, 1rem);
			padding-left: 1.4em;
		}

		.badge {
			font-size: 0.8rem;
			padding: 2px 8px;
		}
	}
	/* Phone landscape (~390px tall): compact chrome and type so the verdict, the card and
	   the log fit under the stage title; the panel scrolls if a long log still overflows. */
	@media (orientation: landscape) and (max-height: 520px) and (pointer: coarse) {
		.combat {
			gap: clamp(0.25rem, 2vh - 0.15rem, 0.4rem);
			padding: 0.5rem 0.9rem 0.75rem;
			border-radius: 8px;
			overflow-y: auto;
			overscroll-behavior: contain;
		}
		/* Keep the two dice side by side. A long name wraps inside its
		   half rather than pushing the monster's roll below the fold. */
		.dice-row {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 0.25rem 0.6rem;
		}
		.order {
			grid-column: 1 / -1;
		}
		.die-text {
			line-height: 1.2;
			overflow-wrap: anywhere;
		}
		.eyebrow {
			font-size: 0.66rem;
		}
		.badge {
			font-size: 0.62rem;
			padding: 2px 8px;
		}
		.outcome, .detail, .corrupted, .dice-row {
			font-size: 0.78rem;
		}
		.verdict {
			font-size: 0.95rem;
			line-height: 1.15;
		}
		.log {
			transform: none;
			gap: 0.25rem;
		}
		.log li {
			font-size: 0.8rem;
			line-height: 1.3;
			min-height: 1.3em;
		}
		.fought {
			width: 4.4rem;
			margin-top: 0.1rem;
		}
		.body.with-card {
			gap: 0.7rem;
		}
	}
</style>
