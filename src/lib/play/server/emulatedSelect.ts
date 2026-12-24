/** Test tools only: mirror the subset of PostgREST used for JSON field projections
 * and multi-column ordering in both the HTTP emulator and FakePlayDb. Other
 * selects keep the emulators' existing full-row behavior. */
export function projectJsonFields<T extends Record<string, unknown>>(
	row: T,
	select?: string | null
) {
	if (!select?.includes('->')) return row;
	return Object.fromEntries(
		select.split(',').map((expression) => {
			const field = expression.trim();
			if (!field.includes('->')) return [field, row[field]];
			const match = /^(\w+):(\w+)->(\w+)$/.exec(field);
			if (!match) throw new Error('Unsupported emulated JSON projection: ' + field);
			const [, alias, column, key] = match;
			const object = row[column] as Record<string, unknown> | null;
			return [alias, object?.[key] ?? null];
		})
	);
}

export function orderRows<T extends Record<string, any>>(
	rows: T[],
	order: { key: string; ascending: boolean }[]
): T[] {
	if (!order.length) return rows;
	return [...rows].sort((a, b) => {
		for (const { key, ascending } of order) {
			if (a[key] < b[key]) return ascending ? -1 : 1;
			if (a[key] > b[key]) return ascending ? 1 : -1;
		}
		return 0;
	});
}
