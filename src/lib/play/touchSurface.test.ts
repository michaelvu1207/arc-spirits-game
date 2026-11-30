import { describe, expect, it } from 'vitest';
import { isLongPressMenu } from './touchSurface';

const menu = (pointerType?: string) => ({ pointerType }) as unknown as Event;

describe('isLongPressMenu', () => {
	it('is a long press when a finger or pen asked for the menu', () => {
		expect(isLongPressMenu(menu('touch'), false)).toBe(true);
		expect(isLongPressMenu(menu('pen'), false)).toBe(true);
	});

	it('is not a long press when a mouse right-clicked, even on a touch device', () => {
		expect(isLongPressMenu(menu('mouse'), true)).toBe(false);
	});

	it('goes by the device when the browser does not say which pointer it was', () => {
		expect(isLongPressMenu(menu(), true)).toBe(true);
		expect(isLongPressMenu(menu(), false)).toBe(false);
		expect(isLongPressMenu(menu(''), true)).toBe(true);
	});
});
