/**
 * Build step: a hover look never sticks after a tap.
 *
 * On a touch screen there is no hover, but browsers still switch `:hover` on when a
 * finger taps and leave it on until the next tap somewhere else: the tapped button stays
 * lifted or lit. This PostCSS plugin rewrites every `:hover` rule in the app so that
 *  - with a mouse or trackpad (`hover: hover`) it works as written;
 *  - on a touch screen (`hover: none`) the same look shows only while the finger is down
 *    (`:active`), and goes when it lifts.
 *
 * So a component author writes a plain `:hover` rule and gets the right behaviour on both.
 * A rule already inside a media query about hover or pointer is left as the author wrote
 * it, and so is `:not(:hover)`.
 */

// Structural types: this file must not import postcss (vite.config.ts loads it).
interface CssNode {
	type: string;
	name?: string;
	params?: string;
	parent?: CssNode;
	nodes?: CssNode[];
}
interface CssRule extends CssNode {
	selector: string;
	selectors: string[];
	clone(overrides?: { selectors?: string[] }): CssRule;
	walkRules(callback: (rule: CssRule) => void): void;
	after(node: unknown): unknown;
	remove(): unknown;
}
interface CssAtRule {
	append(node: unknown): unknown;
}
interface Helpers {
	AtRule: new (props: { name: string; params: string }) => CssAtRule;
}

/** `:hover` as a pseudo-class, not as part of an escaped class name like `.hover\:x`. */
const HOVER = /(?<!\\):hover(?![\w-])/g;
const AUTHOR_DECIDED = /\b(?:any-)?(?:hover|pointer)\s*:/;

/** True when the selector is switched on by hovering (`:not(:hover)` does not count). */
export function reactsToHover(selector: string): boolean {
	let bare = selector;
	// Drop `:not(...)` groups, innermost first.
	for (let previous = ''; previous !== bare; ) {
		previous = bare;
		bare = bare.replace(/:not\([^()]*\)/g, '');
	}
	HOVER.lastIndex = 0;
	return HOVER.test(bare);
}

/** The same selector for a finger: the look shows while pressed. */
export function pressedSelector(selector: string): string {
	return selector.replace(HOVER, ':active');
}

export function hoverGuard() {
	return {
		postcssPlugin: 'arc-hover-guard',
		Rule(rule: CssRule, { AtRule }: Helpers) {
			if (!rule.selector.includes(':hover')) return;
			for (let node = rule.parent; node; node = node.parent) {
				if (node.type === 'atrule' && node.name === 'media' && AUTHOR_DECIDED.test(node.params ?? '')) return;
			}
			// `&:hover { @media (hover: hover) { … } }` (how Tailwind writes its hover utilities
			// before they are flattened): the author's own limit is inside the rule.
			const limitsItself = (rule.nodes ?? []).some(
				(node) => node.type === 'atrule' && node.name === 'media' && AUTHOR_DECIDED.test(node.params ?? '')
			);
			if (limitsItself) return;
			const hover = rule.selectors.filter(reactsToHover);
			if (hover.length === 0) return;
			const rest = rule.selectors.filter((selector) => !reactsToHover(selector));

			const mouse = new AtRule({ name: 'media', params: '(hover: hover)' });
			mouse.append(rule.clone({ selectors: hover }));
			const finger = new AtRule({ name: 'media', params: '(hover: none)' });
			const pressed = rule.clone({ selectors: hover.map(pressedSelector) });
			// Hover rules nested inside it are pressed looks too.
			pressed.walkRules((inner) => {
				inner.selectors = inner.selectors.map(pressedSelector);
			});
			finger.append(pressed);
			// Same place in the file, so the cascade order does not change.
			rule.after(finger);
			rule.after(mouse);
			if (rest.length > 0) rule.selectors = rest;
			else rule.remove();
		}
	};
}
hoverGuard.postcss = true;
