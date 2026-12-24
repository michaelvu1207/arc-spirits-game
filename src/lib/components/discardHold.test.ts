import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { beginDiscardHold } from './discardHold';

function press() {
	const view = new EventTarget();
	const doc = Object.assign(new EventTarget(), { hidden: false, defaultView: view });
	const target = Object.assign(new EventTarget(), {
		isConnected: true,
		ownerDocument: doc,
		closest: vi.fn((_selector: string): object | null => null)
	});
	const allowed = vi.fn(() => true);
	const progress = vi.fn();
	const commit = vi.fn();
	const cancel = beginDiscardHold(target as unknown as Element, allowed, progress, commit);
	return { view, doc, target, allowed, progress, commit, cancel };
}

describe('profile discard hold', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.stubGlobal('requestAnimationFrame', (task: FrameRequestCallback) =>
			setTimeout(() => task(performance.now()), 16)
		);
		vi.stubGlobal('cancelAnimationFrame', clearTimeout);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it('commits only once after a continuous 650 ms hold and retires the frame loop', () => {
		const { progress, commit, cancel } = press();
		vi.advanceTimersByTime(649);
		expect(commit).not.toHaveBeenCalled();
		expect(progress.mock.lastCall?.[0]).toBeGreaterThan(0);
		vi.advanceTimersByTime(1);
		expect(commit).toHaveBeenCalledTimes(1);
		expect(progress).toHaveBeenLastCalledWith(null);
		cancel();
		expect(vi.getTimerCount()).toBe(0);
	});

	it.each(['cancel', 'blur', 'visibilitychange', 'lostpointercapture'])(
		'%s cancels immediately without waiting for another frame',
		(reason) => {
			const { cancel, commit, view, doc, target, progress } = press();
			vi.advanceTimersByTime(350);
			if (reason === 'cancel')
				cancel(); // pointer-up or component teardown
			else if (reason === 'blur') view.dispatchEvent(new Event(reason));
			else if (reason === 'visibilitychange') doc.dispatchEvent(new Event(reason));
			else target.dispatchEvent(new Event(reason));
			expect(vi.getTimerCount()).toBe(0);
			expect(progress).toHaveBeenLastCalledWith(null);
			vi.advanceTimersByTime(1000);
			expect(commit).not.toHaveBeenCalled();
		}
	);

	it.each(['detached', 'covered', 'hidden', 'ineligible'])(
		'rechecks a %s target at the deadline, even after the final frame',
		(reason) => {
			const { target, doc, allowed, commit } = press();
			vi.advanceTimersByTime(649);
			if (reason === 'detached') target.isConnected = false;
			else if (reason === 'covered') target.closest.mockReturnValue({});
			else if (reason === 'hidden') doc.hidden = true;
			else allowed.mockReturnValue(false);
			vi.advanceTimersByTime(1);
			expect(commit).not.toHaveBeenCalled();
			expect(vi.getTimerCount()).toBe(0);
		}
	);

	it('does not resume a canceled gesture if eligibility returns', () => {
		const { allowed, commit } = press();
		allowed.mockReturnValue(false);
		vi.advanceTimersByTime(16);
		allowed.mockReturnValue(true);
		vi.advanceTimersByTime(650);
		expect(commit).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);
	});
});
