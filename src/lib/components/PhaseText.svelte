<script lang="ts" module>
	/** The phase words a card text carries in brackets ("Each [Awakening] phase, …"). */
	const PHASES = ['Navigation', 'Encounter', 'Location', 'Awakening', 'Combat'] as const;
	/** Game words a card text carries in brackets and the printed card draws as their icon
	 *  (Michael, 15 December 2026: the Cultivate, Barrier, Spirit Augment and Rune icons). */
	const ICON_WORDS: Record<string, string> = {
		Cultivate: 'cultivate',
		Barrier: 'barrier',
		'Spirit Augment': 'augment',
		'Spirit Augments': 'augment',
		Rune: 'rune',
		Runes: 'rune'
	};
	const TAG = new RegExp(`\\[(${[...PHASES, ...Object.keys(ICON_WORDS)].join('|')})\\]`, 'g');

	export type PhasePart = { text: string; phase: boolean; icon?: string };

	/** A card text cut at its bracketed phase words. */
	export function phaseParts(text: string): PhasePart[] {
		const parts: PhasePart[] = [];
		let last = 0;
		for (const match of text.matchAll(TAG)) {
			if (match.index > last) parts.push({ text: text.slice(last, match.index), phase: false });
			if (ICON_WORDS[match[1]]) parts.push({ text: match[1], phase: false, icon: ICON_WORDS[match[1]] });
			else parts.push({ text: match[1], phase: true });
			last = match.index + match[0].length;
		}
		if (last < text.length) parts.push({ text: text.slice(last), phase: false });
		return parts;
	}

	/** The same text with the brackets removed (titles, aria labels). */
	export function plainPhaseText(text: string): string {
		return text.replace(TAG, '$1');
	}
</script>

<script lang="ts">
	// A class text of the cards. A phase word written in brackets is drawn as the phase tag of
	// the printed card, in the words of the text (2 December 2026: the label is inside the sentence).
	let { text }: { text: string } = $props();
	const parts = $derived(phaseParts(text));
</script>

{#each parts as part, i (i)}{#if part.phase}<span class="phase-tag" data-phase={part.text}>{part.text}</span>{:else if part.icon}<span class="icon-word" data-icon={part.icon}>{part.text}</span>{:else}{part.text}{/if}{/each}

<style>
	.phase-tag {
		display: inline-block;
		padding: 0 0.42em;
		margin: 0 0.05em;
		border-radius: 3px;
		font-size: 0.82em;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		line-height: 1.45;
		color: #fff;
		background: #5b6170;
		transform: skewX(-8deg);
		white-space: nowrap;
	}
	.phase-tag[data-phase='Navigation'] {
		background: #2f6fb3;
	}
	.phase-tag[data-phase='Encounter'] {
		background: #8a5a2b;
	}
	.phase-tag[data-phase='Location'] {
		background: #2f8a5b;
	}
	.phase-tag[data-phase='Awakening'] {
		background: #8a4fb5;
	}
	.phase-tag[data-phase='Combat'] {
		background: #b23b3b;
	}
	/* A game word that the printed card shows as an icon: a marked word with the colour of its icon. */
	.icon-word {
		font-weight: 700;
		white-space: nowrap;
		border-bottom: 2px solid currentColor;
	}
	.icon-word[data-icon='cultivate'] {
		color: #2f8a5b;
	}
	.icon-word[data-icon='barrier'] {
		color: #c0455a;
	}
	.icon-word[data-icon='augment'] {
		color: #8a4fb5;
	}
	.icon-word[data-icon='rune'] {
		color: #b07a1e;
	}
</style>
