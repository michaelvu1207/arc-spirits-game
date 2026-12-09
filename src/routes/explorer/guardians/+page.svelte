<script lang="ts">
	// The guardians in the test games: how often the player of each one won, its points and
	// place, and how its ability was used. With four players an average guardian wins 25% of
	// its games; the bar marks that line. "Before" is the same guardian in the test played
	// before the guardians had abilities. Data: tools/guardians.py of the balance tools.
	import { onMount } from 'svelte';
	import { fetchBalance, type BalanceData } from '$lib/explorerBalance';
	import { GUARDIAN_IDENTITY, guardianArtPaths } from '$lib/play/guardianArt';
	import { DISABLED_GUARDIANS, guardianAbilityText } from '$lib/play/guardians';

	const REFRESH_MS = 60_000;
	/** An average guardian's win rate with four players. */
	const EVEN = 25;
	/** The bar's full width, in percent of games won. */
	const BAR_MAX = 60;
	/** Further than this from 25% the row is marked (my own line, not a target of Michael's). */
	const FAR = 10;

	let data = $state<BalanceData | null>(null);
	let error = $state<string | null>(null);

	const rows = $derived(data?.guardians ?? []);
	const base = $derived(data?.guardianbase?.[0] ?? null);
	const disabled = [...DISABLED_GUARDIANS].join(', ');
	const width = (rate: number) => `${Math.min(100, (100 * rate) / BAR_MAX)}%`;
	const change = (now: number, before: number | null) => (before == null ? null : Math.round((now - before) * 10) / 10);

	async function load() {
		try {
			data = await fetchBalance();
			error = null;
		} catch (e) {
			if (!data) error = e instanceof Error ? e.message : 'Failed to load the balance data.';
		}
	}
	onMount(() => {
		void load();
		const timer = setInterval(load, REFRESH_MS);
		return () => clearInterval(timer);
	});
</script>

<svelte:head><title>Guardians · Arc Spirits</title></svelte:head>

<div class="page">
	{#if error}
		<div class="msg">{error}</div>
	{:else if !data}
		<div class="msg">Loading…</div>
	{:else if rows.length === 0}
		<div class="msg">No test games with guardian abilities yet.</div>
	{:else}
		<div class="table-wrap">
			<table class="data-table" data-testid="guardian-stats">
				<thead>
					<tr class="thead-row">
						<th class="th">Guardian</th><th class="th">Ability</th><th class="th">Win rate</th><th class="th num">Before</th><th class="th num">Games</th><th class="th num">Avg points</th><th class="th num">Avg place</th><th class="th">Ability use</th>
					</tr>
				</thead>
				<tbody>
					{#each rows as r (r.guardian)}
						{@const id = GUARDIAN_IDENTITY[r.guardian]}
						{@const diff = change(r.win_rate, r.before_win_rate)}
						<tr class:high={r.win_rate >= EVEN + FAR} class:low={r.win_rate <= EVEN - FAR} data-testid="guardian-row">
							<td class="td">
								<div class="who">
									<img class="icon" src={guardianArtPaths(r.guardian).icon_image_path} alt="" style={`--tone: ${id?.color ?? 'var(--line-2)'}`} />
									<span><b>{r.guardian}</b><span class="title">{id?.title ?? ''}</span></span>
								</div>
							</td>
							<td class="td ability">{guardianAbilityText(r.guardian) ?? 'No ability yet'}</td>
							<td class="td rate">
								<span class="bar"><i style={`width: ${width(r.win_rate)}; background: ${id?.color ?? 'var(--text)'}`}></i><u style={`left: ${width(EVEN)}`}></u></span>
								<b>{r.win_rate.toFixed(1)}%</b><span class="of">{r.wins} of {r.seat_games}</span>
							</td>
							<td class="td num">
								{#if r.before_win_rate == null}<span class="dim">–</span>{:else}{r.before_win_rate.toFixed(1)}%<span class="of" class:up={(diff ?? 0) > 0} class:down={(diff ?? 0) < 0}>{(diff ?? 0) > 0 ? '+' : ''}{diff} pts</span>{/if}
							</td>
							<td class="td num">{r.seat_games}</td>
							<td class="td num">{r.avg_vp.toFixed(1)}</td>
							<td class="td num">{r.avg_place.toFixed(2)}</td>
							<td class="td use">{r.ability_use}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		<div class="count-rule">
			{#if base}<span>{base.test}: {base.games} finished games, four players each</span>{/if}
			<span>Win: the most Victory Points in the game. An average guardian wins {EVEN}% (the line on the bar)</span>
			<span><i class="key high"></i>{EVEN + FAR}% or more</span>
			<span><i class="key low"></i>{EVEN - FAR}% or less</span>
			{#if base?.before}<span>Before: {base.before}, {base.before_games} games, played before the guardians had abilities</span>{/if}
			<span>Not in the games: {disabled} (turned off)</span>
		</div>
	{/if}
</div>

<style>
	/* One screen: the table scrolls inside its panel, the page does not. */
	.page { height: 100%; width: 100%; padding: 10px 16px; display: flex; flex-direction: column; }
	.msg { padding: 60px 20px; text-align: center; color: var(--dim); }
	.table-wrap { flex: 1; min-height: 0; overflow: auto; }
	.data-table { width: 100%; max-width: 1500px; border-collapse: collapse; }
	.thead-row { position: sticky; top: 0; z-index: 1; background: var(--bg); }
	.th { padding: 10px 10px 6px; text-align: left; border-bottom: 1px solid var(--line); white-space: nowrap; }
	.td { padding: 10px; border-bottom: 1px solid var(--line); vertical-align: middle; }
	.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
	.dim { color: var(--dim); }

	.who { display: flex; align-items: center; gap: 10px; white-space: nowrap; }
	.who > span { display: flex; flex-direction: column; }
	.icon { flex: none; width: 44px; height: 44px; border-radius: 50%; vertical-align: middle; object-fit: cover; background: color-mix(in srgb, var(--tone) 22%, var(--card)); border: 1px solid color-mix(in srgb, var(--tone) 60%, transparent); }
	.page .title { color: var(--faint); font-size: 12px !important; }
	.ability { color: var(--dim); min-width: 240px; max-width: 420px; }
	.use { color: var(--dim); min-width: 180px; max-width: 300px; }

	.rate { white-space: nowrap; font-variant-numeric: tabular-nums; }
	.bar { position: relative; display: inline-block; width: 150px; height: 10px; margin-right: 10px; border-radius: 3px; background: var(--seg); vertical-align: middle; }
	.bar i { display: block; height: 100%; border-radius: 3px; }
	.bar u { position: absolute; top: -4px; bottom: -4px; width: 2px; background: var(--text); }
	.page .of { margin-left: 8px; color: var(--faint); font-size: 12px !important; }
	.page .of.up { color: var(--ok); }
	.page .of.down { color: var(--bad); }

	tr.high .td { background: color-mix(in srgb, var(--ok) 10%, transparent); }
	tr.low .td { background: color-mix(in srgb, var(--bad) 12%, transparent); }

	.count-rule { flex: none; padding-top: 6px; display: flex; flex-wrap: wrap; gap: 2px 16px; color: var(--faint); }
	.page .count-rule span { font-size: 12px !important; }
	.key { display: inline-block; width: 9px; height: 9px; border-radius: 2px; margin-right: 5px; }
	.key.high { background: color-mix(in srgb, var(--ok) 55%, transparent); }
	.key.low { background: color-mix(in srgb, var(--bad) 55%, transparent); }
</style>
