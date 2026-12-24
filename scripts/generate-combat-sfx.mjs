/**
 * Rebuild the combat bank offline from the same Foley takes as the rest of the game.
 * ARC_FOLEY_DIR=/path/to/originals node scripts/generate-combat-sfx.mjs [combat-strike ...]
 * See audio/README.md. This tool never requests keys or contacts a generation service.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readdirSync } from 'node:fs';

const source = process.env.ARC_FOLEY_DIR;
const bank = readdirSync(new URL('../static/sfx/lantern/', import.meta.url))
	.filter((file) => file.startsWith('combat-') && file.endsWith('.mp3'))
	.map((file) => file.slice(0, -4));
const requested = process.argv.slice(2);

if (!source || requested.some((key) => !bank.includes(key))) {
	console.error(
		'Set ARC_FOLEY_DIR to the original Foley directory. Available cues:',
		bank.join(', ')
	);
	process.exitCode = 1;
} else {
	const result = spawnSync(
		process.env.PYTHON ?? 'python3',
		[
			fileURLToPath(new URL('./audio/effects.py', import.meta.url)),
			source,
			...(requested.length ? requested : bank)
		],
		{ stdio: 'inherit' }
	);
	if (result.error) console.error(result.error.message);
	process.exitCode = result.status ?? 1;
}
