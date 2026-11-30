import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { hoverGuard, pressedSelector, reactsToHover } from './hoverGuard';

/** Whitespace does not matter in these comparisons. */
const flat = (css: string) => css.replace(/\s+/g, '');
const run = (css: string) => flat(postcss([hoverGuard() as never]).process(css, { from: undefined }).css);

describe('hoverGuard', () => {
	it('limits a hover look to devices that hover, and shows it while pressed on touch', () => {
		expect(run('.btn:hover { color: red }')).toBe(flat(
			'@media (hover: hover) { .btn:hover { color: red } } @media (hover: none) { .btn:active { color: red } }'
		));
	});

	it('keeps the selectors that are not about hover where they were', () => {
		expect(run('.btn:hover:not(:disabled), .btn:focus-visible { color: red }')).toBe(flat(
			'.btn:focus-visible { color: red } ' +
				'@media (hover: hover) { .btn:hover:not(:disabled) { color: red } } ' +
				'@media (hover: none) { .btn:active:not(:disabled) { color: red } }'
		));
	});

	it('leaves a rule the author already limited by hover or pointer', () => {
		const css = '@media (hover: hover) and (pointer: fine) { .die:hover .chip { opacity: 1 } }';
		expect(run(css)).toBe(flat(css));
		const coarse = '@media (pointer: coarse) { .die:hover { opacity: 1 } }';
		expect(run(coarse)).toBe(flat(coarse));
	});

	it('still rewrites inside a media query about size', () => {
		expect(run('@media (max-width: 600px) { .a:hover { top: 0 } }')).toBe(flat(
			'@media (max-width: 600px) { @media (hover: hover) { .a:hover { top: 0 } } @media (hover: none) { .a:active { top: 0 } } }'
		));
	});

	it('does not treat :not(:hover) or an escaped class name as a hover look', () => {
		const notHover = '.hit.hold:not(:hover):not(:focus-visible) .tint { opacity: 0 }';
		expect(run(notHover)).toBe(flat(notHover));
		expect(reactsToHover('.hover\\:glow')).toBe(false);
		expect(pressedSelector('.hover\\:glow:hover')).toBe('.hover\\:glow:active');
	});

	it('follows hover inside :has()', () => {
		expect(pressedSelector('.frame:has(.hit:hover:not(:disabled))')).toBe(
			'.frame:has(.hit:active:not(:disabled))'
		);
		expect(reactsToHover('.frame:has(.hit:hover:not(:disabled))')).toBe(true);
	});

	it('leaves a rule that limits itself by hover inside (the nested Tailwind shape)', () => {
		const css = '.glow { &:hover { @media (hover: hover) { color: red } } }';
		expect(run(css)).toBe(flat(css));
	});

	it('turns a hover rule nested in a hover rule into a pressed look too', () => {
		const out = run('.card:hover { color: red; .aura:hover { opacity: 1 } }');
		const finger = out.slice(out.indexOf('@media(hover:none)'));
		expect(finger).toContain('.card:active');
		expect(finger).toContain('.aura:active');
		expect(finger).not.toContain(':hover');
	});
});
