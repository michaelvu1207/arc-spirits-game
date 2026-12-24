<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		label,
		end = false,
		testId,
		dismiss,
		children
	}: {
		label: string;
		end?: boolean;
		testId?: string;
		dismiss: () => void;
		children: Snippet;
	} = $props();

	// Native modality keeps Tab inside the menu and prevents a click or a
	// shortcut from activating a second menu or starting a game underneath.
	let dialog: HTMLDialogElement;

	function close(event: Event) {
		// Release the inert background before returning focus to the trigger.
		event.preventDefault();
		dialog.close();
		dismiss();
	}

	function open(node: HTMLDialogElement) {
		node.showModal();
		return { destroy: () => node.close() };
	}
</script>

<dialog bind:this={dialog} aria-label={label} use:open oncancel={close} class:end>
	<button type="button" class="backdrop" aria-label="Close {label}" tabindex="-1" onclick={close}
	></button>
	<div class="panel-body" data-testid={testId} data-scrolls>
		{@render children()}
	</div>
</dialog>

<style>
	dialog {
		margin: 0;
		position: fixed;
		inset: calc(var(--menu-top) + 52px) auto auto calc(var(--menu-edge) + env(safe-area-inset-left));
		width: min(
			340px,
			100vw - 2 * var(--menu-edge) - env(safe-area-inset-left) - env(safe-area-inset-right)
		);
		max-width: none;
		max-height: none;
		overflow: visible;
		padding: 0;
		background: transparent;
		border: 0;
		color: var(--color-bone);
	}
	dialog.end {
		inset-inline: auto calc(var(--menu-edge) + env(safe-area-inset-right));
	}
	dialog::backdrop {
		background: rgb(5 3 12 / 25%);
	}
	.backdrop {
		position: fixed;
		inset: 0;
		cursor: default;
	}
	.panel-body {
		position: relative;
		max-height: calc(100dvh - var(--menu-clearance) - max(12px, env(safe-area-inset-bottom)));
		overflow-y: auto;
		overscroll-behavior: contain;
		touch-action: pan-y;
		padding: 16px;
		border-radius: 12px;
		border: 1px solid var(--menu-border);
		background: #100e1c;
		box-shadow: 0 18px 48px -18px #000b;
		scrollbar-width: thin;
	}
</style>
