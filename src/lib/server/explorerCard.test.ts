import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { explorerCards } from './explorerCard';

const spirit = 'hex_spirits/57b06434-0eeb-4e9e-a17f-c2bdce613e52/';
const front = spirit + 'local/front.png';
const back = spirit + 'local/back.png';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'explorer-art-'));
	mkdirSync(join(dir, 'sets'));
	mkdirSync(join(dir, 'blobs'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function release(picture: string) {
	const files = [
		[spirit + 'print-1/game-fit-v2/front.png', sha(picture), 'image/webp'],
		[spirit + 'print-2/game-fit-v2/back.png', sha('reverse'), 'image/webp']
	];
	const id = sha(JSON.stringify(files.map(([path, hash]) => [path, hash]))).slice(0, 16);
	writeFileSync(join(dir, 'sets', id + '.json'), JSON.stringify({ id, files }));
	for (const bytes of [picture, 'reverse']) {
		writeFileSync(join(dir, 'blobs', sha(bytes) + '.webp'), bytes);
	}
	writeFileSync(join(dir, 'current.json'), JSON.stringify({ id }));
	return id;
}

test('matches the face by spirit ID, revalidates cached art and follows a new release without restarting', async () => {
	const read = explorerCards(dir);
	const req = new Request('http://localhost');
	release('prior');
	const prior = await read(front, req);
	expect(await prior?.text()).toBe('prior');
	expect(await (await read(back, req))?.text()).toBe('reverse');
	const headers = { 'if-none-match': prior!.headers.get('etag')! };
	const returning = new Request(req.url, { headers });
	expect((await read(front, returning))?.status).toBe(304);
	release('updated');
	const updated = await read(front, returning);
	expect(updated?.status).toBe(200);
	expect(updated?.headers.get('cache-control')).toBe('private, no-cache');
	expect(updated?.headers.get('content-type')).toBe('image/webp');
	expect(await updated?.text()).toBe('updated');
});

test('an unavailable set, damaged image, or non-card path never serves a different picture', async () => {
	const read = explorerCards(dir);
	const req = new Request('http://localhost');
	expect(await read(front, req)).toBeNull();
	const id = release('valid');
	const set = join(dir, 'sets', id + '.json');
	writeFileSync(set, JSON.stringify({ id, files: [[front, sha('reverse'), 'image/webp']] }));
	expect(await read(front, req)).toBeNull();
	release('valid');
	writeFileSync(join(dir, 'blobs', sha('valid') + '.webp'), 'damaged');
	expect(await read(front, req)).toBeNull();
	expect(await read(spirit + 'local/../back.png', req)).toBeNull();
	expect(await read(spirit + 'local/back-base.png', req)).toBeNull();
	expect(await read('other/back.png', req)).toBeNull();
	expect(await (await read(back, req))?.text()).toBe('reverse');
});
