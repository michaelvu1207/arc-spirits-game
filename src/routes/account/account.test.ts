import { beforeEach, describe, expect, test, vi } from 'vitest';
import { render } from 'svelte/server';
import Account from './+page.svelte';
import AccountWidget from '$lib/components/AccountWidget.svelte';
import ProfileDock from '$lib/components/play2d/shell/ProfileDock.svelte';

const { auth } = vi.hoisted(() => ({
	auth: {
		pending: false,
		isQuarantined: false,
		isSignedIn: false,
		isAnonymous: false,
		isPermanent: false
	}
}));

vi.mock('$lib/auth/auth.svelte', () => ({ auth }));
vi.mock('$lib/stores/menuAudio.svelte', () => ({ playMenuSfx: vi.fn() }));
vi.mock('$lib/components/play2d/shell/MatchHistoryOverlay.svelte', () => ({ default: vi.fn() }));
vi.mock('$lib/auth/nativeOAuth', () => ({ isNativeShell: () => false }));
vi.mock('$app/stores', async () => ({
	page: (await import('svelte/store')).readable({ url: new URL('https://arcspirits.test/account') })
}));
vi.mock('$app/navigation', () => ({ goto: vi.fn(), invalidate: vi.fn() }));

beforeEach(() => {
	for (const flag of Object.keys(auth) as (keyof typeof auth)[]) auth[flag] = false;
});

describe('account surfaces', () => {
	test('offers sign-in only after a confirmed signed-out response', () => {
		expect(render(Account).body).toContain('data-testid="auth-submit"');
		expect(render(AccountWidget).body).toContain('data-testid="nav-signin"');
		expect(render(ProfileDock).body).toContain('Sign In');
	});

	test.each(['pending', 'isQuarantined'] as const)(
		'never offers a replacement login or account actions when %s',
		(flag) => {
			auth[flag] = true;
			const account = render(Account).body;
			expect(account).toContain('data-testid="account-checking"');
			expect(account).not.toContain('data-testid="auth-submit"');
			expect(render(AccountWidget).body).not.toContain('data-testid="nav-signin"');
			expect(render(ProfileDock).body).toContain('Checking account');
			auth.isSignedIn = auth.isPermanent = true;
			expect(render(Account).body).not.toContain('data-testid="manage-card"');
			expect(render(AccountWidget).body).not.toContain('data-testid="nav-signout"');
		}
	);

	test('guest claim and normal password step-up stay separate', () => {
		auth.isAnonymous = auth.isSignedIn = true;
		const guest = render(Account).body;
		expect(guest).toContain('data-testid="claim-card"');
		expect(guest).toContain('data-testid="guest-existing-account"');
		expect(guest).not.toContain('data-testid="auth-submit"');
		expect(guest).not.toContain('data-testid="manage-card"');
		auth.isAnonymous = false;
		auth.isPermanent = true;
		const permanent = render(Account).body;
		expect(permanent).toContain('data-testid="current-password"');
		expect(permanent).not.toContain('data-testid="claim-card"');
	});
});
