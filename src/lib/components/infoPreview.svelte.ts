/** Shared trigger for the explorer's card and ability previews. A tap can
 * synthesize mouseenter and focus before click. Only a real mouse hovers;
 * pointer activation toggles the state from the start of the press. */
export function createInfoPreview() {
	let open = $state(false);
	let button: HTMLButtonElement;
	let pressedOpen: boolean | undefined;

	function show(event: Event) {
		button = event.currentTarget as HTMLButtonElement;
		open = true;
	}

	function close() {
		open = false;
	}

	// Only the currently mounted preview needs document listeners. In
	// particular, Safari does not always focus a button when it is tapped.
	function position(panel: HTMLElement) {
		function fit() {
			const r = button.getBoundingClientRect();
			const { width, height } = panel.getBoundingClientRect();
			const right = r.right + 8;
			const left = right + width <= innerWidth - 8 ? right : Math.max(8, r.left - 8 - width);
			panel.style.left = left + 'px';
			panel.style.top = Math.max(8, Math.min(r.top - 12, innerHeight - height - 8)) + 'px';
		}
		function outside(event: PointerEvent) {
			if (!event.composedPath().includes(button)) close();
		}
		function escape(event: KeyboardEvent) {
			if (event.key === 'Escape') close();
		}
		fit();
		const resize = new ResizeObserver(fit);
		resize.observe(panel);
		document.addEventListener('pointerdown', outside, true);
		document.addEventListener('keydown', escape);
		window.addEventListener('resize', fit);
		return {
			destroy() {
				resize.disconnect();
				document.removeEventListener('pointerdown', outside, true);
				document.removeEventListener('keydown', escape);
				window.removeEventListener('resize', fit);
			}
		};
	}

	return {
		get open() {
			return open;
		},
		position,
		trigger: {
			onpointerenter(event: PointerEvent) {
				if (event.pointerType === 'mouse') show(event);
			},
			onpointerleave(event: PointerEvent) {
				if (event.pointerType === 'mouse') close();
			},
			onpointerdown() {
				pressedOpen = open;
			},
			onpointercancel() {
				pressedOpen = undefined;
			},
			onfocus: show,
			onblur: close,
			onclick(event: MouseEvent) {
				event.preventDefault();
				event.stopPropagation();
				const wasOpen = event.detail === 0 ? open : (pressedOpen ?? open);
				pressedOpen = undefined;
				if (wasOpen) close();
				else show(event);
			}
		}
	};
}
