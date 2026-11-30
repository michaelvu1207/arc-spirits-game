<script lang="ts">
	/**
	 * The Benefits claim (Cursed Spirit, Dawn Sovereign, Queen, …), shown inline in the stage.
	 *
	 * Michael, 2026-11-29: "make sure cursed spirit picking ux is also simple and intuitive.
	 * we don't want lots of 'card' ux in the main area, things should be displaying inline."
	 * Before, each status had its own boxed card with tokens to flip and, for a rune, a second
	 * rack to open. Now every line is one thing you get:
	 *  - a fixed gain is a line of text with its icon;
	 *  - each Cursed Spirit is a line with its options side by side — tap the one you want.
	 * One button takes everything.
	 */
	import type { AwakenGrant } from '$lib/play/types';
	import type { getAssetState } from '$lib/stores/assetStore.svelte';
	import { originRuneOptions } from '$lib/play/locationInteractions';
	import { attackDieImageUrl, iconPoolUrl, RESOURCE_ICON_IDS, storageUrl } from './helpers';
	import CommitBar from './takeover/CommitBar.svelte';

	interface Props {
		grants: AwakenGrant[];
		assets: ReturnType<typeof getAssetState>;
		busy?: boolean;
		/** Max Barrier taken on the Tainted, Corrupt and Fallen lines, and the runes picked. */
		onClaim: (
			taintedMaxBarrier: number,
			corruptMaxBarrier: number,
			corruptRunePicks: number[],
			fallenMaxBarrier: number
		) => void;
	}
	let { grants, assets, busy = false, onClaim }: Props = $props();

	type ChoiceKind = 'taintedChoice' | 'corruptChoice' | 'fallenChoice';
	interface Option {
		key: string;
		label: string;
		icon: string | null;
	}
	interface Unit {
		id: string;
		kind: ChoiceKind;
		/** "Cursed Spirit 2" when the line repeats. */
		title: string;
		options: Option[];
	}
	const BARRIER = 'barrier';
	/** What a line gives when the player does not touch it (null: it must be chosen). */
	const DEFAULT_PICK: Record<ChoiceKind, string | null> = {
		taintedChoice: 'attack',
		corruptChoice: null,
		fallenChoice: 'augment'
	};
	const STATUS: Record<ChoiceKind, string> = {
		taintedChoice: 'Tainted',
		corruptChoice: 'Corrupt',
		fallenChoice: 'Fallen'
	};

	const barrierIcon = $derived(iconPoolUrl(assets.iconPool, RESOURCE_ICON_IDS.barrier));
	const runes = $derived(
		originRuneOptions().map((rune, index) => ({
			key: `rune:${index}`,
			label: rune.name,
			icon: storageUrl(assets.matAssets.get(rune.runeId)?.icon_path ?? null)
		}))
	);
	function classIcon(className: string): string | null {
		for (const cls of assets.classTraits.values()) {
			if (cls.name === className) return storageUrl(cls.icon_png ?? null);
		}
		return null;
	}
	function optionsOf(kind: ChoiceKind): Option[] {
		const barrier = { key: BARRIER, label: 'Max Barrier', icon: barrierIcon };
		if (kind === 'taintedChoice') {
			// The dice of the Tainted reward are Basic.
			return [barrier, { key: 'attack', label: 'Basic Attack', icon: attackDieImageUrl(assets, 'basic') }];
		}
		if (kind === 'corruptChoice') return [barrier, ...runes];
		return [barrier, { key: 'augment', label: 'Spirit Augment', icon: null }];
	}

	const fixed = $derived(
		grants.filter((g) => g.kind === 'vp' || g.kind === 'attackDice' || g.kind === 'augment')
	);
	const units = $derived.by<Unit[]>(() => {
		const out: Unit[] = [];
		for (const grant of grants) {
			if (grant.kind !== 'taintedChoice' && grant.kind !== 'corruptChoice' && grant.kind !== 'fallenChoice') continue;
			for (let n = 0; n < grant.amount; n++) {
				out.push({
					id: `${grant.kind}:${n}`,
					kind: grant.kind,
					title: grant.amount > 1 ? `Cursed Spirit ${n + 1}` : 'Cursed Spirit',
					options: optionsOf(grant.kind)
				});
			}
		}
		return out;
	});
	function fixedLabel(grant: AwakenGrant): string {
		if (grant.kind === 'vp') return `${grant.amount} Victory Point${grant.amount === 1 ? '' : 's'}`;
		if (grant.kind === 'attackDice') {
			const tier = grant.tier.charAt(0).toUpperCase() + grant.tier.slice(1);
			return `${grant.amount} ${tier} Attack di${grant.amount === 1 ? 'e' : 'ce'}`;
		}
		if (grant.kind === 'augment') return `${grant.amount} Spirit Augment${grant.amount === 1 ? '' : 's'}`;
		return '';
	}

	/** What the player tapped, by line; untouched lines fall back to DEFAULT_PICK. */
	let tapped = $state<Record<string, string>>({});
	const pickOf = (unit: Unit): string | null => tapped[unit.id] ?? DEFAULT_PICK[unit.kind];
	function pick(unit: Unit, key: string) {
		if (busy) return;
		tapped = { ...tapped, [unit.id]: key };
	}
	const unset = $derived(units.filter((unit) => pickOf(unit) === null).length);
	const count = (kind: ChoiceKind, key: string) =>
		units.filter((unit) => unit.kind === kind && pickOf(unit) === key).length;

	function claim() {
		if (busy || unset > 0) return;
		onClaim(
			count('taintedChoice', BARRIER),
			count('corruptChoice', BARRIER),
			units.flatMap((unit) => {
				const key = unit.kind === 'corruptChoice' ? pickOf(unit) : null;
				return key?.startsWith('rune:') ? [Number(key.slice(5))] : [];
			}),
			count('fallenChoice', BARRIER)
		);
	}
</script>

<div class="claim" data-testid="awaken-claim">
	<div class="lines" data-scrolls>
		{#each fixed as grant (grant.source + grant.kind)}
			{@const icon = classIcon(grant.source)}
			<div class="line">
				<span class="who">
					{#if icon}<img src={icon} alt="" />{/if}
					{grant.source}
				</span>
				<span class="gain">
					{fixedLabel(grant)}{#if grant.kind === 'vp' && grant.note}<small> · {grant.note}</small>{/if}
				</span>
			</div>
		{/each}
		{#each units as unit (unit.id)}
			{@const chosen = pickOf(unit)}
			{@const icon = classIcon('Cursed Spirit')}
			<div class="line" class:unset={chosen === null} data-testid={`claim-${unit.id}`}>
				<span class="who">
					{#if icon}<img src={icon} alt="" />{/if}
					{unit.title}
					<small>{STATUS[unit.kind]}</small>
				</span>
				<span class="options" role="group" aria-label={`${unit.title}: choose one`}>
					{#each unit.options as option (option.key)}
						<button
							type="button"
							class="option"
							class:on={chosen === option.key}
							aria-pressed={chosen === option.key}
							aria-label={option.label}
							title={option.label}
							disabled={busy}
							data-testid={`claim-${unit.id}-${option.key}`}
							onclick={() => pick(unit, option.key)}
						>
							{#if option.icon}<img src={option.icon} alt="" />{:else}<span class="glyph" aria-hidden="true">✦</span>{/if}
							<span class="option-label">{option.label}</span>
						</button>
					{/each}
				</span>
			</div>
		{/each}
	</div>
	<CommitBar
		warning={unset > 0 ? `Choose for ${unset === 1 ? 'the highlighted line' : `the ${unset} highlighted lines`}` : null}
		confirmLabel="Take rewards"
		confirmDisabled={unset > 0}
		confirmTestid="awaken-claim-btn"
		onConfirm={claim}
		{busy}
	/>
</div>

<style>
	.claim {
		box-sizing: border-box;
		display: grid;
		grid-template-rows: minmax(0, 1fr) auto;
		gap: clamp(0.5rem, 1.6vh, 1rem);
		width: min(46rem, 100%);
		height: 100%;
		min-height: 0;
		pointer-events: auto;
	}
	/* Lines on the stage, divided by a hairline — no boxes. */
	.lines {
		display: flex;
		flex-direction: column;
		justify-content: safe center;
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.4rem 1rem;
		padding: 0.55rem 0.25rem;
		border-bottom: 1px solid rgb(255 255 255 / 0.1);
		animation: line-in 240ms cubic-bezier(0.22, 1, 0.36, 1) both;
	}
	.line:last-child {
		border-bottom: 0;
	}
	.who {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		font-family: var(--font-display);
		font-size: 1.05rem;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--color-bone, #f5f0ff);
	}
	.who img {
		width: 1.9rem;
		height: 1.9rem;
		object-fit: contain;
	}
	.who small {
		font-size: 0.72rem;
		letter-spacing: 0.1em;
		color: var(--color-fog, #9a8fb8);
	}
	.gain {
		font-size: 0.95rem;
		color: var(--brand-amber, #ffba3d);
	}
	.gain small {
		color: var(--color-fog, #9a8fb8);
	}
	.options {
		display: inline-flex;
		flex-wrap: wrap;
		gap: 0.35rem;
	}
	.option {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		min-height: 44px;
		padding: 0.25rem 0.7rem 0.25rem 0.35rem;
		border: 1px solid rgb(255 255 255 / 0.16);
		border-radius: 9999px;
		background: rgb(12 7 24 / 0.6);
		color: var(--color-parchment, #d8cfee);
		font: inherit;
		font-size: 0.85rem;
		cursor: pointer;
		opacity: 0.6;
		transition:
			transform 140ms cubic-bezier(0.22, 1, 0.36, 1),
			opacity 140ms ease;
	}
	.option img,
	.glyph {
		width: 2rem;
		height: 2rem;
		object-fit: contain;
	}
	.glyph {
		display: grid;
		place-items: center;
		color: var(--brand-cyan, #5cdfff);
	}
	/* Before a line is chosen every option reads as available. */
	.line.unset .option {
		opacity: 1;
		border-color: rgb(255 186 61 / 0.55);
	}
	.option.on {
		opacity: 1;
		border-color: var(--brand-cyan, #5cdfff);
		color: #fff;
	}
	.option:hover:not(:disabled),
	.option:focus-visible {
		opacity: 1;
		transform: translateY(-2px);
	}
	.option:focus-visible {
		outline: 2px solid var(--brand-cyan, #5cdfff);
		outline-offset: 2px;
	}
	.option:active:not(:disabled) {
		transform: scale(0.97);
	}
	@keyframes line-in {
		from {
			opacity: 0;
			transform: translateY(8px);
		}
		to {
			opacity: 1;
			transform: translateY(0);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.line {
			animation: none;
		}
		.option {
			transition: none;
		}
	}
	/* A rune line has six options: on a narrow stage the names drop, the icons stay. */
	@media (max-width: 700px) {
		.option-label {
			display: none;
		}
		.option {
			padding: 0.25rem;
		}
	}
</style>
