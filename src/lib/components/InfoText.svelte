<script lang="ts">
	// Game explorer: a small "i" after a name, or the name itself when `label` is given. Hover,
	// focus or tap shows a short text box: a title (with an optional icon) and its lines. The box
	// stays inside the window.
	import { createInfoPreview } from './infoPreview.svelte';
	import type { Snippet } from 'svelte';

	let { name, icon = null, label = null, children }: { name: string; icon?: string | null; label?: string | null; children: Snippet } = $props();

	const preview = createInfoPreview();
	const { position } = preview;
</script>

<button
	type="button"
	class={label ? 'word' : 'info'}
	aria-label={`About ${name}`}
	aria-expanded={preview.open}
	{...preview.trigger}>{label ?? 'i'}</button
>
{#if preview.open}
	<span class="pop" use:position>
		<span class="head">
			{#if icon}<img src={icon} alt="" width="28" height="28" />{/if}
			<b>{name}</b>
		</span>
		{@render children()}
	</span>
{/if}

<style>
	.info {
		display: inline-grid;
		place-items: center;
		width: 15px;
		height: 15px;
		margin-left: 6px;
		padding: 0;
		border: 1px solid #30343f;
		border-radius: 99px;
		background: none;
		color: #9a9eab;
		font-size: 10px;
		line-height: 1;
		font-weight: 600;
		cursor: default;
		vertical-align: middle;
	}
	.info:hover,
	.info:focus-visible {
		color: #e6e7eb;
		border-color: #9a9eab;
		outline: none;
	}
	/* The name itself as the hover target. */
	.word {
		padding: 0;
		border: 0;
		background: none;
		color: inherit;
		font: inherit;
		cursor: help;
		text-decoration: underline dotted #4a4f5c;
		text-underline-offset: 3px;
	}
	.word:hover,
	.word:focus-visible {
		color: #e6e7eb;
		text-decoration-color: #9a9eab;
		outline: none;
	}
	.pop {
		box-sizing: border-box;
		width: min(340px, 100vw - 16px);
		position: fixed;
		z-index: 50;
		display: grid;
		gap: 6px;
		padding: 10px 12px;
		background: #171a21;
		border: 1px solid #30343f;
		border-radius: 10px;
		pointer-events: none;
		color: #e6e7eb;
		font-weight: 400;
		white-space: normal;
		text-align: left;
	}
	.head {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.head img {
		object-fit: contain;
	}
	.pop :global(.line b) {
		margin-right: 6px;
	}
	.pop :global(.dim) {
		color: #9a9eab;
	}
	/* A label over a group of lines ("In the tested rules", "In the live game"). */
	.pop :global(.tag) {
		font-size: 12px;
		color: #e2b23c;
	}
	.pop :global(.tag.live) {
		margin-top: 4px;
		color: #9a9eab;
	}
</style>
