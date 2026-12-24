<script lang="ts">
	import { ABYSS_SUMMON_ICON } from '$lib/play/locationInteractions';
	import type { GameLocationRewardRow, IconPoolEntry, RewardIconToken } from '$lib/types';
	import { iconPoolUrl } from '../helpers';
	import { arc, placeMarks, type Mark, type Realm } from './astrolabe';
	import { tipAttr, type HubIcon } from './locationIconTips';

	type Token = {
		kind: Mark;
		src?: string | null;
		tip?: string;
		text?: string;
		ring?: string;
		mine?: boolean;
	};
	interface Props {
		realm: Realm;
		rows: GameLocationRewardRow[];
		iconPool: Map<string, IconPoolEntry>;
		players: { src: string | null; text: string; ring: string; mine: boolean }[];
		flat: boolean;
	}
	let { realm, rows, iconPool, players, flat }: Props = $props();

	function addTokens(out: Token[], tokens: RewardIconToken[], row: number, side: 'gain' | 'cost') {
		tokens.forEach((token, index) => {
			const options = typeof token === 'string' ? [token] : token.icon_ids;
			options.forEach((id, option) => {
				if (option) out.push({ kind: 'or' });
				out.push({
					kind: 'icon',
					src: iconPoolUrl(iconPool, id),
					tip: tipAttr({ place: realm.name, kind: 'icon', row, side, token: index, option })
				});
			});
		});
	}
	function abyss(icon: HubIcon, src: string | null): Token {
		return { kind: 'icon', src, tip: tipAttr({ place: realm.name, kind: 'hubIcon', icon }) };
	}

	// Preserve the catalog indices on every token, even when a free action
	// moves to the innermost track and two of the same rune pay for a trade.
	const tracks = $derived.by(() => {
		const groups: Token[][] = [];
		if (players.length) groups.push(players.map((p) => ({ ...p, kind: 'player' })));
		if (realm.name === 'Arcane Abyss') {
			groups.push(
				[abyss('draw', '/icons/draw-monster-card.svg')],
				[
					abyss('fight', '/icons/fight-monster.svg'),
					{ kind: 'or' },
					abyss('summon', iconPoolUrl(iconPool, ABYSS_SUMMON_ICON))
				]
			);
		} else {
			const ordered = rows
				.map((row, i) => ({ row, i }))
				.sort((a, b) => Number(b.row.type === 'gain') - Number(a.row.type === 'gain'));
			for (const { row, i } of ordered) {
				const group: Token[] = [];
				if (row.type === 'text') group.push({ kind: 'text', text: row.text });
				else {
					if (row.type === 'trade') {
						addTokens(group, row.cost_icon_ids, i, 'cost');
						group.push({
							kind: 'trade',
							tip: tipAttr({ place: realm.name, kind: 'arrow', row: i })
						});
					}
					addTokens(group, row.gain_icon_ids, i, 'gain');
				}
				if (group.length) groups.push(group);
			}
		}
		return groups.map((group, i) => {
			const at = placeMarks(
				realm.angle,
				group.map((t) => t.kind),
				i,
				groups.length
			);
			return {
				divider: i ? arc(realm.angle, 106 + (i * 280) / groups.length, 33) : null,
				marks: group.map((token, index) => ({ ...token, ...at[index] }))
			};
		});
	});
</script>

<span class="actions" class:flat aria-hidden="true" data-testid="realm-actions-{realm.side}">
	{#each tracks as track, i (i)}
		{#if track.divider && !flat}
			<svg class="divider" viewBox="0 0 1000 1000" fill="none">
				<path d={track.divider} stroke="#fbe0ab" stroke-width="1.8" opacity=".42" />
			</svg>
		{/if}
		<span class="track">
			{#each track.marks as mark, j (j)}
				<span
					class="mark {mark.kind}"
					class:mine={mark.mine}
					data-tip={mark.tip}
					style={flat
						? undefined
						: `left:${mark.x / 10}%; top:${mark.y / 10}%; width:${mark.width / 10}%; height:${(mark.kind === 'trade' ? mark.width : mark.size) / 10}%; font-size:${mark.size / 10}cqw; --turn:${mark.turn}deg`}
				>
					{#if mark.kind === 'or'}
						<span class="slash">/</span>
					{:else if mark.kind === 'trade'}
						<svg
							class="arrow"
							viewBox="0 0 40 40"
							fill="none"
							stroke="currentColor"
							stroke-width="3.4"
							stroke-linecap="round"
							stroke-linejoin="round"
						>
							<path d="M5 20H34M23 9L34 20 23 31" />
						</svg>
					{:else if mark.kind === 'text'}
						<span class="note">{mark.text}</span>
					{:else if mark.kind === 'player'}
						<span class="player-icon" style="--ring: {mark.ring}" title={mark.text}>
							{#if mark.src}<img src={mark.src} alt="" />{:else}{mark.text?.slice(0, 1)}{/if}
						</span>
					{:else if mark.src}
						<img src={mark.src} alt="" draggable="false" />
					{:else}✦{/if}
				</span>
			{/each}
		</span>
	{/each}
</span>

<style>
	.actions:not(.flat),
	.divider {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.divider {
		pointer-events: none;
	}
	.mark {
		display: grid;
		place-items: center;
		color: #fff4d7;
		line-height: 1;
	}
	.actions:not(.flat) .mark {
		position: absolute;
		transform: translate(-50%, -50%);
	}
	.mark img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: contain;
		filter: drop-shadow(0 2px 3px #060412b8);
		transition: transform var(--m-quick) var(--ease-out);
	}
	.mark:hover img {
		transform: scale(1.08);
	}
	.or {
		pointer-events: none;
	}
	.slash {
		font: normal 0.5em/1 var(--font-body);
		color: #fff1cae0;
	}
	.arrow {
		width: 100%;
		height: 100%;
		color: #ffce72;
		transform: rotate(var(--turn, 0deg));
	}
	.note {
		font: normal 0.28em/1.1 var(--font-body);
	}
	.player-icon {
		display: grid;
		place-items: center;
		width: 90%;
		aspect-ratio: 1;
		border-radius: 50%;
		background: #161121;
		box-shadow: 0 0 0 2px var(--ring);
		font: normal 0.5em/1 var(--font-display);
		overflow: hidden;
	}
	.mine .player-icon {
		outline: 1px solid white;
		outline-offset: 2px;
	}
	.flat,
	.flat .track {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.1em;
	}
	.flat {
		font-size: var(--icon-size);
		gap: 0.28em;
	}
	.flat .track + .track {
		border-left: 1px solid #f5e4bc47;
		padding-left: 0.28em;
	}
	.flat .mark {
		width: 1em;
		height: 1em;
	}
	.flat .trade {
		width: 0.68em;
	}
	.flat .or {
		width: 0.28em;
	}
	.flat .text {
		width: auto;
	}
	.flat .note {
		font-size: 0.66em;
	}
	@media (prefers-reduced-motion: reduce) {
		.mark img {
			transition: none;
		}
	}
</style>
