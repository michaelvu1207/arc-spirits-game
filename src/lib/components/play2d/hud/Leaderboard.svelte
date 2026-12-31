<script lang="ts">
	import { MONSTER_HAND_LIMIT } from '$lib/play/rules';
	import type { getAssetState } from '$lib/stores/assetStore.svelte';
	import type { PrivatePlayerState, SeatColor, SpectatorProjection } from '$lib/play/types';
	import { attackAverage, attackAverageTitle } from '$lib/play/combat';
	import { buildMonsterRewards, rewardChoiceOf } from '$lib/play/monsterRewards';
	import {
		displayName,
		statusAccent,
		storageUrl,
		iconPoolUrl,
		RESOURCE_ICON_IDS
	} from '../helpers';

	interface Props {
		room: SpectatorProjection;
		mySeat: SeatColor | null;
		assets: ReturnType<typeof getAssetState>;
		/** Seat currently being scouted/viewed (highlighted). */
		activeSeat?: SeatColor | null;
		/** Click a row to scout that seat. */
		onSelectSeat?: (seat: SeatColor) => void;
	}

	let { room, mySeat, assets, activeSeat = null, onSelectSeat }: Props = $props();

	const vpIcon = $derived(iconPoolUrl(assets.iconPool, RESOURCE_ICON_IDS.vp));
	const barrierIcon = $derived(iconPoolUrl(assets.iconPool, RESOURCE_ICON_IDS.barrier));
	const brokenBarrierIcon = $derived(iconPoolUrl(assets.iconPool, RESOURCE_ICON_IDS.brokenBarrier));

	const rows = $derived(
		room.activeSeats
			.map((seat) => {
				const player = room.players[seat];
				const guardian = player?.selectedGuardian ?? room.seats[seat]?.selectedGuardian ?? '';
				const statusToken = player?.statusToken ?? 'Pure';
				const attack = player ? attackAverage(player as unknown as PrivatePlayerState) : null;
				return {
					seat,
					name: room.seats[seat]?.displayName ?? seat,
					vp: player?.victoryPoints ?? 0,
					// Average damage of one attack (dice plus what the classes add in every
					// combat) — same number as the scout dice-pool readout.
					atk: attack?.total ?? 0,
					atkTitle: attack ? attackAverageTitle(attack) : '',
					barrierFull: Math.max(0, player?.barrier ?? 0),
					barrierMax: Math.max(Math.max(0, player?.barrier ?? 0), player?.maxBarrier ?? 0),
					icon: storageUrl(assets.guardianAssets.get(guardian)?.icon_image_path ?? null),
					ring: statusAccent(statusToken),
					ready:
						room.phase === 'navigation'
							? (room.navigation[seat]?.locked ?? false)
							: (player?.phaseReady ?? false),
					// Seated players reading this bot's reasoning now (public marks).
					readers: (Object.entries(room.reasoningReaders ?? {}) as [SeatColor, SeatColor][])
						.filter(([, target]) => target === seat)
						.map(([reader]) => (reader === mySeat ? 'You' : (room.seats[reader]?.displayName ?? reader)))
				};
			})
			// Sort by victory points, highest first; tie-break on seat order.
			.sort(
				(a, b) => b.vp - a.vp || room.activeSeats.indexOf(a.seat) - room.activeSeats.indexOf(b.seat)
			)
	);

	// My monster hand rides the top of the standings: how many monster cards I hold, and
	// the one I am fighting (the card from my latest Abyss fight while it is still in my
	// hand, else the first damaged card). This row is local to my seat. Other players
	// can see kept cards on the profile, but not a pending draw.
	const HAND_LIMIT = MONSTER_HAND_LIMIT;
	const myHand = $derived(mySeat ? (room.players[mySeat]?.monsterHand ?? []) : []);
	const underAttack = $derived.by(() => {
		if (!mySeat || myHand.length === 0) return null;
		const fought = room.combats
			.filter((c) => c.kind === 'monster' && c.sides[0]?.seat === mySeat && c.monster)
			.at(-1)?.monster;
		const live = fought ? myHand.find((card) => card.id === fought.id && card.hp > 0) : null;
		return live ?? myHand.find((card) => card.hp > 0 && card.hp < card.maxHp) ?? null;
	});
	const monsterRewards = $derived(
		underAttack
			? buildMonsterRewards(underAttack.rewardTrack)
					.map((opt) => ({
						index: opt.index,
						label: opt.label,
						url: iconPoolUrl(assets.iconPool, opt.token)
					}))
					.filter((r) => r.url)
			: []
	);
</script>

<aside class="leaderboard" data-testid="leaderboard">
	{#if myHand.length > 0}
		<!-- My monster hand sits at the apex of the standings in the SAME row grammar as the
		     players (meta-left, sigil-right, threaded on the spine): the hexagonal abyssal
		     sigil carries the card count, the chips show the card I am fighting. -->
		<div
			class="boss"
			data-testid="lb-monster"
			title={underAttack
				? `${displayName(underAttack.name)}: Barrier ${underAttack.hp}/${underAttack.maxHp}, hits for ${underAttack.damage}`
				: `${myHand.length} monster card${myHand.length === 1 ? '' : 's'} in your hand`}
		>
			<span class="meta">
				<span class="boss-name">{underAttack ? displayName(underAttack.name) : 'Monsters'}</span>
				{#if underAttack}
					<span class="meta-row">
						<span class="chip dmg" title="Monster damage before reductions">
							<span class="chip-g" aria-hidden="true">⚔️</span>{underAttack.damage}
						</span>
						<span class="chip hp" title="Barrier left: the damage still needed to defeat it (damage stays on the card)">
							{#if barrierIcon}<img class="chip-ic" src={barrierIcon} alt="" />{:else}<span
									class="chip-g"
									aria-hidden="true">❤</span
								>{/if}{underAttack.hp}/{underAttack.maxHp}
						</span>
					</span>
					{#if monsterRewards.length > 0}
						{@const oneOf = rewardChoiceOf(underAttack)}
						<span class="bounty" title={oneOf ? 'Defeat it to gain one of these rewards, your choice' : 'Defeat it to gain every reward shown'}>
							<span class="bounty-label">Bounty</span>
							<span class="bounty-icons">
								{#each monsterRewards as r, ri (r.index)}
									{#if oneOf && ri > 0}<span class="bounty-or">or</span>{/if}
									<span class="bounty-ic"
										><img src={r.url} alt={r.label} title={r.label} loading="lazy" /></span
									>
								{/each}
							</span>
						</span>
					{/if}
				{:else}
					<span class="hand-note">In hand</span>
				{/if}
			</span>

			<span class="boss-av">
				<span class="sigil" aria-hidden="true"></span>
				<span class="lives" aria-label="{myHand.length} of {HAND_LIMIT} monster cards in your hand"
					>{myHand.length}/{HAND_LIMIT}</span
				>
			</span>
		</div>
	{/if}
	{#each rows as row (row.seat)}
		<button
			type="button"
			class="lb-row"
			class:me={row.seat === mySeat}
			class:viewing={row.seat === activeSeat}
			style="--ring: {row.ring}"
			data-testid="lb-row-{row.seat}"
			onclick={() => onSelectSeat?.(row.seat)}
		>
			{#if row.seat === mySeat}<span class="me-halo" aria-hidden="true"></span>{/if}
			<span class="meta">
				{#if row.seat === mySeat}<span class="you-tag" data-testid="lb-you">You</span
					>{:else}<span class="name" title={row.name}>{row.name}</span>{/if}
				{#if room.seats[row.seat]?.away}<span class="away-tag" data-testid="lb-away-{row.seat}">Away</span>{/if}
				<span class="meta-row">
					<span class="pts" class:self-score={row.seat === mySeat} data-testid="lb-vp-{row.seat}">
						{#if row.seat === mySeat}
							<span class="pts-num">{row.vp}</span>
							{#if vpIcon}<img class="vp-ic vp-ic-self" src={vpIcon} alt="VP" />{/if}
						{:else}
							{#if vpIcon}<img class="vp-ic" src={vpIcon} alt="VP" />{/if}<span class="pts-num"
								>{row.vp}</span
							>
						{/if}
					</span>
					{#if row.atk > 0}
						<span
							class="atk"
							data-testid="lb-atk-{row.seat}"
							title={row.atkTitle}
						>
							<span class="atk-glyph" aria-hidden="true">⚔️</span><span class="atk-num"
								>{row.atk.toFixed(1)}</span
							>
						</span>
					{/if}
					{#if row.readers.length > 0}
						{@const readingTitle = `${row.readers.join(', ')} ${row.readers.length === 1 && row.readers[0] !== 'You' ? 'is' : 'are'} reading this bot's reasoning`}
						<span class="lb-eye" data-testid="lb-reading-{row.seat}" title={readingTitle} aria-label={readingTitle}>
							<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M12 5C6.5 5 2.7 9.2 1.5 12c1.2 2.8 5 7 10.5 7s9.3-4.2 10.5-7C21.3 9.2 17.5 5 12 5Zm0 11.5A4.5 4.5 0 1 1 12 7.5a4.5 4.5 0 0 1 0 9Zm0-2.3a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4Z"/></svg>{#if row.readers.length > 1}<span class="lb-eye-n">{row.readers.length}</span>{/if}
						</span>
					{/if}
				</span>
				{#if row.barrierMax > 0}
					<span class="potential" title="Max Barrier">
						{#each Array.from({ length: row.barrierMax }) as _, i (i)}
							{@const barrierSide = i < row.barrierFull}
							{@const icon = barrierSide ? barrierIcon : brokenBarrierIcon}
							{#if icon}<img
									class="pot"
									class:arcane={!barrierSide}
									src={icon}
									alt={barrierSide ? 'Barrier' : 'Broken barrier'}
									title={barrierSide ? 'Barrier' : 'Broken barrier'}
								/>{:else}<span class="pot dot" class:arcane={!barrierSide}></span>{/if}
						{/each}
					</span>
				{/if}
			</span>

			<span class="av">
				{#if row.icon}
					<img src={row.icon} alt={row.name} loading="lazy" />
				{:else}
					<span class="av-fb">{row.name.slice(0, 1)}</span>
				{/if}
				{#if row.ready}<span class="ready" title="Ready">✓</span>{/if}
			</span>
		</button>
	{/each}
</aside>

<style>
	.leaderboard {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: var(--lb-gap, 40px);
		/* The column clips at its edge: keep the avatar rings a few px inside it. */
		padding-right: var(--lb-edge, 11px);
		/* Rows are scout buttons — stay clickable even if the float lets clicks pass. */
		pointer-events: auto;
	}

	/* ── My monster hand — pinned at the apex of the standings in the SAME row grammar as
	   the players (meta-left, sigil-right, threaded on the spine). Its identity is the
	   hexagonal abyssal sigil (see .sigil), without card chrome behind the row. */
	.boss {
		--mon: #a855f7;
		align-self: flex-end;
		position: relative;
		isolation: isolate;
		z-index: 2;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 8px;
		padding: 2px 0;
	}
	/* The standings scroll vertically, so nothing can hang over the left edge.
	   Let the text column shrink beside the fixed avatar, not the icons in it. */
	.boss,
	.lb-row,
	.meta,
	.meta-row {
		min-width: 0;
		max-width: 100%;
	}
	.boss-name {
		max-width: 100%;
		text-align: right;
		overflow-wrap: anywhere;
		font-family: var(--font-display);
		font-size: var(--lb-name-size, 0.88rem);
		letter-spacing: 0.04em;
		text-transform: uppercase;
		color: color-mix(in srgb, var(--mon) 22%, #fff);
		line-height: 1.05;
		text-shadow: 0 0 12px color-mix(in srgb, var(--mon) 70%, transparent);
	}
	/* Threat read-out — small filled chips (a touch more menacing than the players' bare
	   numbers): amber damage it deals, purple health to fell it once. */
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		padding: 1px 5px;
		border-radius: 999px;
		font-family: var(--font-display);
		font-size: var(--lb-chip-size, 0.82rem);
		line-height: 1.3;
		font-variant-numeric: tabular-nums;
		background: rgba(0, 0, 0, 0.34);
		border: 1px solid color-mix(in srgb, var(--mon) 34%, transparent);
	}
	.chip.dmg {
		color: var(--brand-amber, #ffba3d);
	}
	.chip.hp {
		color: color-mix(in srgb, var(--mon) 28%, #fff);
	}
	.chip-g {
		font-size: 0.78em;
	}
	.chip-ic {
		width: 0.95em;
		height: 0.95em;
		object-fit: contain;
	}
	/* Bounty — the payoff for the kill, sitting where a player's barrier pips sit. */
	.bounty {
		display: inline-flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		align-items: center;
		gap: 2px 4px;
		max-width: 100%;
	}
	.bounty-label {
		font-size: 0.54rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: color-mix(in srgb, var(--mon) 38%, #fff 50%);
	}
	.bounty-icons {
		display: inline-flex;
		align-items: center;
		gap: 2px;
	}
	.bounty-or {
		font-family: var(--font-display);
		font-size: 0.6rem;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: #ffd27a;
	}
	.bounty-ic {
		width: var(--lb-bounty-size, 18px);
		height: var(--lb-bounty-size, 18px);
		display: grid;
		place-items: center;
	}
	.bounty-ic img {
		width: 100%;
		height: 100%;
		object-fit: contain;
	}

	.hand-note {
		white-space: nowrap;
		font-size: 0.6rem;
		letter-spacing: 0.14em;
		text-transform: uppercase;
		color: color-mix(in srgb, var(--mon) 38%, #fff 50%);
	}

	/* ── Signature: the abyssal sigil. Where players are circular souls, monsters are a
	   hexagon holding a slow void vortex with a vertical slit eye — pulsing, ringed in abyss
	   purple. The badge counts the monster cards in my hand. ───────────────────────────── */
	.boss-av {
		position: relative;
		flex: 0 0 auto;
		width: var(--lb-boss-avatar, 56px);
		height: var(--lb-boss-avatar, 56px);
		/* centre the sigil on the spine lane */
		margin-right: calc(var(--lb-lane, 34px) - var(--lb-boss-avatar, 56px) / 2);
		display: grid;
		place-items: center;
	}
	.sigil {
		position: absolute;
		inset: 0;
		clip-path: polygon(50% 0%, 100% 25%, 100% 75%, 50% 100%, 0% 75%, 0% 25%);
		background: radial-gradient(
			circle at 50% 42%,
			color-mix(in srgb, var(--mon) 70%, #fff) 0%,
			#1a0b2e 48%,
			#07040f 100%
		);
		box-shadow:
			0 0 0 2px color-mix(in srgb, var(--mon) 72%, transparent),
			0 0 13px color-mix(in srgb, var(--mon) 45%, transparent),
			inset 0 0 18px rgba(0, 0, 0, 0.72);
	}
	/* Slow swirl of the void (clip-path on .sigil also clips these pseudo-elements). */
	.sigil::before {
		content: '';
		position: absolute;
		inset: -25%;
		background: conic-gradient(
			from 0deg,
			transparent 0deg,
			color-mix(in srgb, var(--mon) 60%, transparent) 55deg,
			transparent 130deg,
			color-mix(in srgb, var(--mon) 38%, transparent) 210deg,
			transparent 300deg
		);
		opacity: 0.7;
		animation: abyss-spin 7s linear infinite;
	}
	/* The eye: a vertical slit pupil that breathes. */
	.sigil::after {
		content: '';
		position: absolute;
		left: 50%;
		top: 42%;
		width: 6px;
		height: 21px;
		border-radius: 50%;
		transform: translate(-50%, -50%);
		background: radial-gradient(
			circle,
			#fff 0%,
			color-mix(in srgb, var(--mon) 80%, #fff) 42%,
			color-mix(in srgb, var(--mon) 92%, #000) 100%
		);
		box-shadow: 0 0 10px color-mix(in srgb, var(--mon) 85%, transparent);
		animation: abyss-blink 2.6s ease-in-out infinite;
	}
	@keyframes abyss-spin {
		to {
			transform: rotate(360deg);
		}
	}
	@keyframes abyss-blink {
		0%,
		100% {
			opacity: 0.85;
			transform: translate(-50%, -50%) scaleY(1);
		}
		50% {
			opacity: 1;
			transform: translate(-50%, -50%) scaleY(1.16);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.sigil::before,
		.sigil::after {
			animation: none;
		}
	}
	.lives {
		position: absolute;
		right: -3px;
		bottom: -3px;
		min-width: 19px;
		height: 19px;
		padding: 0 4px;
		border-radius: 10px;
		background: var(--color-blood, #b1304a);
		color: #fff;
		font-family: var(--font-display);
		font-size: 0.72rem;
		font-variant-numeric: tabular-nums;
		display: grid;
		place-items: center;
		box-shadow: 0 0 0 2px var(--color-void, #0c0518);
	}

	/* A thin vertical spine threading through the avatar column, connecting every
	   icon like beads on a string. Sits behind the (opaque) avatars; fades at the
	   ends so the imprecise top/bottom stops read as intentional. */
	.leaderboard::before {
		content: '';
		position: absolute;
		right: calc(var(--lb-lane, 34px) + var(--lb-edge, 11px) - 1px);
		top: 30px;
		bottom: 30px;
		width: 2px;
		z-index: 0;
		pointer-events: none;
		background: linear-gradient(
			180deg,
			transparent,
			rgba(255, 255, 255, 0.28) 14%,
			rgba(255, 255, 255, 0.28) 86%,
			transparent
		);
	}
	.lb-row {
		position: relative;
		/* Own stacking context so the .viewing highlight bar (z-index:-1) tucks behind
		   this row's content without slipping behind the leaderboard float. */
		isolation: isolate;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 8px;
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		color: inherit;
		cursor: pointer;
		border-radius: 999px;
		min-height: var(--lb-row-min-h, 44px);
		transition: transform 120ms ease;
	}
	@media (hover: hover) and (pointer: fine) {
		.lb-row:hover {
			transform: translateX(-3px);
		}
	}
	.lb-row:focus-visible {
		outline: 2px solid var(--brand-cyan, #5cdfff);
		outline-offset: 4px;
	}
	/* A highlight bar behind the currently-viewed profile — its composition fills the
	   main stage. Click the same row again to hide it. */
	.lb-row.viewing::before {
		content: '';
		position: absolute;
		inset: -5px -8px -5px -16px;
		z-index: -1;
		border-radius: 999px;
		background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.16) 72%);
		box-shadow:
			inset 0 0 0 1px rgba(255, 255, 255, 0.25),
			0 0 18px rgba(255, 255, 255, 0.12);
	}
	/* The viewed player's avatar also gets a bright white ring. */
	.lb-row.viewing .av {
		box-shadow:
			0 0 0 3px #fff,
			0 0 16px rgba(255, 255, 255, 0.45);
	}
	/* Name + points + potential, stacked to the left of the ringed avatar (no card chrome). */
	.meta {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 3px;
	}
	.meta-row {
		display: inline-flex;
		align-items: center;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 3px 5px;
	}
	.potential {
		display: inline-flex;
		align-items: center;
		justify-content: flex-end;
		flex-wrap: wrap;
		gap: 3px;
		max-width: min(100%, var(--lb-potential-w, 9rem));
	}
	.pot {
		width: var(--lb-pip-size, 14px);
		height: var(--lb-pip-size, 14px);
		object-fit: contain;
	}
	.pot.arcane {
		filter: drop-shadow(0 0 2px rgba(177, 48, 74, 0.7));
	}
	.pot.dot {
		border-radius: 50%;
		background: var(--brand-cyan, #5cdfff);
	}
	.pot.dot.arcane {
		background: var(--color-blood, #b1304a);
	}
	/* Someone is reading this bot's reasoning (public). */
	.lb-eye {
		display: inline-flex;
		align-items: center;
		gap: 0.1rem;
		margin-left: 0.3rem;
		color: #ffd27a;
		filter: drop-shadow(0 0 4px rgba(255, 210, 122, 0.55));
	}
	.lb-eye-n {
		font-size: 0.65rem;
		font-variant-numeric: tabular-nums;
	}
	.name {
		font-family: var(--font-display);
		font-size: var(--lb-name-size, 0.82rem);
		letter-spacing: 0.04em;
		color: var(--color-parchment, #e7e0cf);
		max-width: min(100%, var(--lb-name-w, 8rem));
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.pts {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-family: var(--font-display);
		font-size: var(--lb-pts-size, 1.1rem);
		color: var(--brand-amber, #ffba3d);
		font-variant-numeric: tabular-nums;
		line-height: 1;
	}
	.vp-ic {
		width: 1.05em;
		height: 1.05em;
		object-fit: contain;
	}
	.vp-ic-self {
		width: 0.82em;
		height: 0.82em;
		opacity: 0.78;
	}
	.self-score {
		gap: 5px;
	}
	/* Attack chip — the resting average roll damage (dice + Beast), shown to
	   the left of the initiative chip. Coral, distinct from amber VP / cyan initiative. */
	.atk {
		display: inline-flex;
		align-items: center;
		gap: 1px;
		font-family: var(--font-display);
		font-size: var(--lb-chip-size, 0.9rem);
		line-height: 1;
		color: var(--brand-coral, #ff7a59);
		font-variant-numeric: tabular-nums;
	}
	.atk-glyph {
		font-size: 0.85em;
		filter: drop-shadow(0 0 3px color-mix(in srgb, var(--brand-coral, #ff7a59) 55%, transparent));
	}
	/* Avatar with a status-coloured ring. */
	.av {
		position: relative;
		z-index: 1;
		flex: 0 0 auto;
		width: var(--lb-avatar, 46px);
		height: var(--lb-avatar, 46px);
		/* centre the avatar on the spine lane */
		margin-right: calc(var(--lb-lane, 34px) - var(--lb-avatar, 46px) / 2);
		border-radius: 50%;
		overflow: hidden;
		background: var(--color-crypt, #1a1029);
		display: grid;
		place-items: center;
		box-shadow:
			0 0 0 3px var(--ring),
			0 2px 8px rgba(0, 0, 0, 0.5);
	}
	.av img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.av-fb {
		font-family: var(--font-display);
		color: #fff;
		font-size: 1.1rem;
	}
	.ready {
		position: absolute;
		right: -1px;
		bottom: -1px;
		width: 15px;
		height: 15px;
		border-radius: 50%;
		background: var(--brand-teal, #2fc7c7);
		color: var(--color-void, #0c0518);
		font-size: 0.8rem;
		display: grid;
		place-items: center;
	}

	/* The current player's whole row reads larger than every other row at every size:
	   avatar, points, attack and Barrier pips. The spine lane (--lb-lane) is half of this
	   avatar, so it sits flush right and every other avatar centres under it. */
	.lb-row.me .av {
		width: var(--lb-me-avatar, 68px);
		height: var(--lb-me-avatar, 68px);
		margin-right: calc(var(--lb-lane, 34px) - var(--lb-me-avatar, 68px) / 2);
		box-shadow:
			0 0 0 3px var(--ring),
			0 0 16px color-mix(in srgb, var(--ring) 50%, transparent);
	}
	.lb-row.me .pts {
		font-size: var(--lb-me-pts-size, 1.75rem);
		color: #fff;
	}
	.lb-row.me .atk {
		font-size: var(--lb-me-chip-size, 1.12rem);
	}
	.lb-row.me .pot {
		width: var(--lb-me-pip-size, 18px);
		height: var(--lb-me-pip-size, 18px);
	}
	.lb-row.me .potential {
		max-width: min(100%, var(--lb-potential-w, 9rem) * 1.3);
	}
	.lb-row.me .meta {
		gap: 5px;
	}

	/* ── "You" stands out by design, not only by size ──────────────────────────────
	   Three marks no other row has, all in the row's status colour (--ring):
	   a banner of light that runs from the portrait to the left, a slow orbit of light
	   around the portrait, and a small "YOU" pennant where the others carry a name. */
	.lb-row.me::after {
		content: '';
		position: absolute;
		inset: -8px calc(var(--lb-me-avatar, 68px) / 2) -8px -14px;
		z-index: -2;
		pointer-events: none;
		/* A beam, not a box: it fades out to the left, so it has no edge to be cut off. */
		-webkit-mask: linear-gradient(90deg, transparent, #000 42%);
		mask: linear-gradient(90deg, transparent, #000 42%);
		background:
			linear-gradient(color-mix(in srgb, var(--ring) 75%, #fff), color-mix(in srgb, var(--ring) 75%, #fff)) top / 100% 1.5px no-repeat,
			linear-gradient(color-mix(in srgb, var(--ring) 75%, #fff), color-mix(in srgb, var(--ring) 75%, #fff)) bottom / 100% 1.5px no-repeat,
			linear-gradient(90deg, color-mix(in srgb, var(--ring) 10%, rgba(10, 6, 22, 0.55)), color-mix(in srgb, var(--ring) 36%, rgba(10, 6, 22, 0.7)));
	}
	.me-halo {
		position: absolute;
		top: 50%;
		right: calc(var(--lb-lane, 34px) - var(--lb-me-avatar, 68px) / 2 - 8px);
		width: calc(var(--lb-me-avatar, 68px) + 16px);
		height: calc(var(--lb-me-avatar, 68px) + 16px);
		transform: translateY(-50%);
		border-radius: 50%;
		pointer-events: none;
		z-index: 0;
		/* Two comets of light chasing each other around the portrait. */
		background: conic-gradient(
			from 0deg,
			transparent 0deg,
			color-mix(in srgb, var(--ring) 70%, #fff) 70deg,
			#fff 88deg,
			transparent 92deg,
			transparent 180deg,
			color-mix(in srgb, var(--ring) 70%, #fff) 250deg,
			#fff 268deg,
			transparent 272deg
		);
		-webkit-mask: radial-gradient(closest-side, transparent calc(100% - 4.5px), #000 calc(100% - 3.5px), #000 calc(100% - 0.5px), transparent 100%);
		mask: radial-gradient(closest-side, transparent calc(100% - 4.5px), #000 calc(100% - 3.5px), #000 calc(100% - 0.5px), transparent 100%);
		filter: drop-shadow(0 0 3px color-mix(in srgb, var(--ring) 80%, transparent));
		animation: me-orbit 7s linear infinite;
	}
	@keyframes me-orbit {
		to {
			transform: translateY(-50%) rotate(360deg);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.me-halo {
			animation: none;
		}
	}
	/* The seat's player stopped answering (seatPresence.ts). */
	.away-tag {
		align-self: flex-end;
		padding: 1px 7px;
		border-radius: 999px;
		font-family: var(--font-display);
		font-size: 0.62rem;
		letter-spacing: 0.16em;
		text-transform: uppercase;
		color: #1a1206;
		background: #ffd27a;
	}
	.you-tag {
		align-self: flex-end;
		padding: 2px 9px 1px 12px;
		font-family: var(--font-display);
		font-size: var(--lb-you-size, 0.72rem);
		line-height: 1.15;
		letter-spacing: 0.22em;
		text-transform: uppercase;
		color: #0c0518;
		background: color-mix(in srgb, var(--ring) 30%, #fff);
		/* A small pennant, notched on the left. */
		clip-path: polygon(0 0, 100% 0, 100% 100%, 0 100%, 6px 50%);
		box-shadow: 0 0 12px color-mix(in srgb, var(--ring) 60%, transparent);
	}

	@media (orientation: landscape) and (max-height: 520px) and (pointer: coarse) {
		/* A long boss name needs the whole narrow column above the sigil. */
		.boss {
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto;
			justify-items: end;
			gap: 3px 4px;
		}
		.boss .meta {
			display: contents;
		}
		.boss-name {
			grid-column: 1 / -1;
		}
		.boss-av {
			grid-column: 2;
			grid-row: 2 / span 2;
		}
		.chip {
			padding-inline: 2px;
			gap: 1px;
		}
	}
	@media (max-width: 600px) and (orientation: portrait) {
		.leaderboard {
			--lb-gap: 24px;
			--lb-lane: 25px;
			--lb-avatar: 38px;
			--lb-me-avatar: 50px;
			--lb-boss-avatar: 46px;
			--lb-name-size: 0.8rem;
			--lb-name-w: 5.5rem;
			--lb-pts-size: 0.95rem;
			--lb-me-pts-size: 1.3rem;
			--lb-me-chip-size: 1.05rem;
			--lb-pip-size: 11px;
			--lb-me-pip-size: 14px;
			--lb-potential-w: 6rem;
			--lb-bounty-size: 18px;
		}
		.boss-name {
			font-size: var(--lb-chip-size, 0.82rem);
		}
		.sigil::after {
			height: 17px;
		}
	}
</style>
