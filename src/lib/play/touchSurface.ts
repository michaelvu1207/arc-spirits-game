/**
 * The game is a touch surface, not a web page.
 *
 * Michael, 2026-11-29: "How do we make it such that touch controls work well, don't
 * accidentally trigger highlighting etc". On every /play screen a finger must only ever
 * tap, press or swipe game things. The browser's own reactions to a finger are switched
 * off in two places, and nowhere else:
 *  - CSS, in routes/layout.css under `html.immersive-play`: no text selection, no
 *    long-press callout, no tap flash, no image drag, no rubber-band scroll, no
 *    double-tap zoom;
 *  - this file, for the reactions CSS cannot stop: the long-press menu, dragging a
 *    picture out of the page, pinch zoom.
 * A text field keeps the normal behaviour, and so does anything marked `data-selectable`.
 *
 * Components do not repeat these rules. A component that needs a finger gesture of its
 * own (a swipe, a hold) sets `touch-action` on its element and uses pointer events.
 */

/** The class every /play screen puts on <html> while it is shown. */
export const TOUCH_SURFACE_CLASS = 'immersive-play';

const KEEPS_BROWSER_BEHAVIOUR =
	'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [data-selectable]';

/** A text field, or something the player is meant to select or copy. */
export function keepsBrowserBehaviour(target: EventTarget | null): boolean {
	return target instanceof Element && !!target.closest(KEEPS_BROWSER_BEHAVIOUR);
}

/**
 * True when the menu was asked for by a finger or a pen (a long press), not by a mouse.
 * A right-click on a laptop still opens the browser menu.
 */
export function isLongPressMenu(event: Event, coarsePrimary: boolean): boolean {
	const pointerType = (event as PointerEvent).pointerType;
	if (pointerType === 'touch' || pointerType === 'pen') return true;
	if (pointerType === 'mouse') return false;
	// Browsers that do not say which pointer it was: go by the device.
	return coarsePrimary;
}

/**
 * Install the touch-surface guards on the document. They only act while a /play screen
 * is shown (TOUCH_SURFACE_CLASS on <html>). Returns the function that removes them.
 */
export function installTouchSurface(doc: Document = document): () => void {
	const view = doc.defaultView;
	const active = () => doc.documentElement.classList.contains(TOUCH_SURFACE_CLASS);
	const coarsePrimary = () => !!view?.matchMedia?.('(pointer: coarse)').matches;

	const onContextMenu = (event: Event) => {
		if (!active() || keepsBrowserBehaviour(event.target)) return;
		if (isLongPressMenu(event, coarsePrimary())) event.preventDefault();
	};
	const onDragStart = (event: Event) => {
		if (!active() || keepsBrowserBehaviour(event.target)) return;
		// A component that really drags something says so with draggable="true".
		const target = event.target instanceof Element ? event.target : null;
		if (target?.closest('[draggable="true"]')) return;
		event.preventDefault();
	};
	// Safari on iOS only shows `:active` (the pressed look) on a page that listens for touches.
	// Pinch is stopped by `touch-action` in CSS and by the gesture events below; a second
	// finger is never cancelled here, so a tap still lands while another finger rests.
	const onTouchStart = () => {};
	const onGesture = (event: Event) => {
		if (active()) event.preventDefault();
	};
	// Trackpad pinch arrives as a wheel event with ctrl held.
	const onWheel = (event: WheelEvent) => {
		if (active() && event.ctrlKey) event.preventDefault();
	};

	const loud = { passive: false } as const;
	doc.addEventListener('contextmenu', onContextMenu);
	doc.addEventListener('dragstart', onDragStart);
	doc.addEventListener('touchstart', onTouchStart, { passive: true });
	doc.addEventListener('gesturestart', onGesture, loud);
	doc.addEventListener('gesturechange', onGesture, loud);
	doc.addEventListener('gestureend', onGesture, loud);
	view?.addEventListener('wheel', onWheel, loud);

	return () => {
		doc.removeEventListener('contextmenu', onContextMenu);
		doc.removeEventListener('dragstart', onDragStart);
		doc.removeEventListener('touchstart', onTouchStart);
		doc.removeEventListener('gesturestart', onGesture);
		doc.removeEventListener('gesturechange', onGesture);
		doc.removeEventListener('gestureend', onGesture);
		view?.removeEventListener('wheel', onWheel);
	};
}

/**
 * A list that scrolls under a finger during a game. Anything that scrolls carries
 * `data-scrolls`; the class names are the lists that existed before that marker.
 */
export const SCROLL_ISLAND_SELECTOR = [
	'[data-scrolls]',
	'.trait-host .traits',
	'.players-col',
	'.int-scroll',
	'.legend-body',
	'.tip.touch',
	'.panel',
	'.grid',
	'.body'
].join(',');

/**
 * The board never scrolls as a page: a one-finger drag only scrolls a list that can scroll
 * ({@link SCROLL_ISLAND_SELECTOR}), and nothing else moves. Installed by the room page while a
 * game is on screen. Returns the function that removes it.
 */
export function installScrollLock(doc: Document = document): () => void {
	const active = () => doc.documentElement.classList.contains(TOUCH_SURFACE_CLASS);
	let lastY = 0;
	/** The list under the finger, found once when the finger goes down. */
	let island: HTMLElement | null = null;

	const islandFor = (target: EventTarget | null): HTMLElement | null => {
		let el = target instanceof Element ? target : null;
		while (el && el !== doc.documentElement) {
			if (el instanceof HTMLElement && el.matches(SCROLL_ISLAND_SELECTOR) && el.scrollHeight > el.clientHeight + 1) {
				return el;
			}
			el = el.parentElement;
		}
		return null;
	};
	const canScroll = (el: HTMLElement, fingerDeltaY: number) => {
		if (Math.abs(fingerDeltaY) < 0.5) return true;
		if (fingerDeltaY > 0) return el.scrollTop > 0;
		return el.scrollTop + el.clientHeight < el.scrollHeight - 1;
	};
	const onTouchStart = (event: TouchEvent) => {
		if (!active() || event.touches.length > 1) return;
		lastY = event.touches[0]?.clientY ?? 0;
		island = islandFor(event.target);
	};
	const onTouchMove = (event: TouchEvent) => {
		if (!active()) return;
		if (event.touches.length > 1) {
			event.preventDefault();
			return;
		}
		if (keepsBrowserBehaviour(event.target)) return;
		const y = event.touches[0]?.clientY ?? lastY;
		const deltaY = y - lastY;
		lastY = y;
		if (island?.isConnected && canScroll(island, deltaY)) return;
		event.preventDefault();
	};

	doc.addEventListener('touchstart', onTouchStart, { passive: true });
	doc.addEventListener('touchmove', onTouchMove, { passive: false });
	return () => {
		doc.removeEventListener('touchstart', onTouchStart);
		doc.removeEventListener('touchmove', onTouchMove);
	};
}
