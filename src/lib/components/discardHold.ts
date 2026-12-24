/** A profile discard is valid only for one continuous press on the original item.
 * The browser can remove or cover the target without delivering pointerup. */
export function beginDiscardHold(
	target: Element,
	stillEligible: () => boolean,
	progress: (fraction: number | null) => void,
	commit: () => void
) {
	const duration = 650;
	const doc = target.ownerDocument;
	const started = performance.now();
	let ended = false;
	function eligible() {
		return !doc.hidden && target.isConnected && !target.closest('[inert]') && stillEligible();
	}
	function cancel() {
		if (ended) return;
		ended = true;
		clearTimeout(timer);
		cancelAnimationFrame(frame);
		doc.defaultView?.removeEventListener('blur', cancel);
		doc.removeEventListener('visibilitychange', cancel);
		target.removeEventListener('lostpointercapture', cancel);
		progress(null);
	}
	function tick(now: number) {
		if (ended) return;
		if (!eligible()) return cancel();
		progress(Math.max(0, Math.min(1, (now - started) / duration)));
		frame = requestAnimationFrame(tick);
	}
	const timer = setTimeout(() => {
		if (ended || !eligible()) return cancel();
		cancel();
		commit();
	}, duration);
	let frame = requestAnimationFrame(tick);
	doc.defaultView?.addEventListener('blur', cancel);
	doc.addEventListener('visibilitychange', cancel);
	target.addEventListener('lostpointercapture', cancel);
	progress(0);
	return cancel;
}
