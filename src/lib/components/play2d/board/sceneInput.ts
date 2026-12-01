/**
 * Full-screen scene input: during navigation the empty space of the board turns the compass.
 *
 * HUD controls sit above this surface and keep normal pointer behaviour; the transparent gaps
 * between them fall through to it. It is a Svelte action on one full-screen element. What it
 * drives (the navigation scene's drag controls) and whether it is on at all are read through
 * `read` each time a pointer event arrives, so the action never needs to be re-installed.
 */
import type { NavigationSceneControls } from './navigationSceneControls';

export interface SceneInputState {
	/** The surface takes pointer input now (browsing destinations, nothing over the board). */
	active: boolean;
	controls: NavigationSceneControls | null;
}

export function sceneInputSurface(node: HTMLElement, read: () => SceneInputState) {
	let pointerId: number | null = null;

	function begin(event: PointerEvent) {
		const { active, controls } = read();
		if (!active || !controls) return;
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		pointerId = event.pointerId;
		try {
			(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
		} catch {
			// Some WebKit paths reject capture from an ancestor; move/up still arrive via capture listeners.
		}
		controls.beginDrag(event.clientX, event.clientY);
		event.preventDefault();
		event.stopPropagation();
	}

	function move(event: PointerEvent) {
		const { controls } = read();
		if (pointerId !== event.pointerId || !controls) return;
		controls.moveDrag(event.clientX, event.clientY);
		event.preventDefault();
		event.stopPropagation();
	}

	/** The pointer went up (`at` given) or the gesture was cancelled (no position). */
	function finish(event: PointerEvent, at: boolean) {
		if (pointerId !== event.pointerId) return;
		const { controls } = read();
		if (at) controls?.endDrag(event.clientX, event.clientY);
		else controls?.endDrag();
		try {
			(event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId);
		} catch {
			// Matching the guarded capture path above.
		}
		pointerId = null;
		event.preventDefault();
		event.stopPropagation();
	}
	const end = (event: PointerEvent) => finish(event, true);
	const cancel = (event: PointerEvent) => finish(event, false);

	node.addEventListener('pointerdown', begin);
	node.addEventListener('pointermove', move);
	node.addEventListener('pointerup', end);
	node.addEventListener('pointercancel', cancel);
	return {
		destroy() {
			node.removeEventListener('pointerdown', begin);
			node.removeEventListener('pointermove', move);
			node.removeEventListener('pointerup', end);
			node.removeEventListener('pointercancel', cancel);
		}
	};
}
