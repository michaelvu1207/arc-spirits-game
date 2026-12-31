import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// The local game can render unpublished editor exports. The balance explorer
// instead shows the printed cards from the last completed "art:fetch". Never
// use a URL path as a filename or resolve arbitrary entries from the art set.
export const CARD_FACE = /^hex_spirits\/([0-9a-f-]{36})\/(?:[\w-]+\/)*(front|back)\.png$/;
type CardSet = { id: string; files: [string, string, string][] };

export function explorerCards(dir: string) {
	let cached: { id: string; cards: Map<string, string> } | undefined;

	async function load() {
		const { id } = JSON.parse(await readFile(join(dir, 'current.json'), 'utf8'));
		if (typeof id !== 'string' || !/^[0-9a-f]{16}$/.test(id)) return;
		if (cached?.id === id) return cached.cards;
		const set: CardSet = JSON.parse(await readFile(join(dir, 'sets', id + '.json'), 'utf8'));
		const hash = createHash('sha256')
			.update(JSON.stringify(set.files.map(([path, digest]) => [path, digest])))
			.digest('hex');
		if (set.id !== id || hash.slice(0, 16) !== id) return;
		const cards = new Map<string, string>();
		for (const [path, digest, type] of set.files) {
			const match = CARD_FACE.exec(path);
			if (match && type === 'image/webp' && /^[a-f0-9]{64}$/.test(digest)) {
				cards.set(match[1] + '/' + match[2], digest);
			}
		}
		cached = { id, cards };
		return cards;
	}

	return async (path: string, request: Request): Promise<Response | null> => {
		const face = CARD_FACE.exec(path);
		if (!face) return null;
		try {
			const digest = (await load())?.get(face[1] + '/' + face[2]);
			if (!digest) return null;
			const headers = { etag: '"' + digest + '"', 'cache-control': 'private, no-cache' };
			if (request.headers.get('if-none-match') === headers.etag) {
				return new Response(null, { status: 304, headers });
			}
			const bytes = await readFile(join(dir, 'blobs', digest + '.webp'));
			if (createHash('sha256').update(bytes).digest('hex') !== digest) return null;
			return new Response(new Uint8Array(bytes), {
				headers: { ...headers, 'content-type': 'image/webp' }
			});
		} catch {
			// No web art on this machine, an incomplete download, or a corrupt cache.
			return null;
		}
	};
}
