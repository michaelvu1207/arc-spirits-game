// A fresh, loopback-only Supabase stand-in for the platform browser tests.
// PgrestEmu handles auth and HTTP; give the actual browser SDK a real room
// channel as well, rather than masking its repeated failed handshakes.
import { createServer } from 'node:http';
import { createReadStream, readFileSync } from 'node:fs';
import { PgrestEmu } from '../server/pgrestEmu.ts';
import { createRealtime } from './local-game/realtime.mjs';
import { blobFile, currentArtSet } from './local-game/webArt.mjs';

const db = new PgrestEmu({ rpc: true });
const realtime = createRealtime({});
const revisions = new Map();
// Keep this UI suite offline, including on a clean CI runner. Use the actual
// art when cached. Otherwise emulate storage with bundled images only for
// paths named by this exact package. Unknown keys still fail. The separate
// web-resilience gate always requires the full, hash-checked art set.
const index = JSON.parse(readFileSync('packages/index.json', 'utf8'));
const artId = index.versions.find((v) => v.version === index.live).art.id;
const prefix = '/storage/v1/object/public/game_assets/art/' + artId + '/';
const art = currentArtSet('.art-cache');
const files = new Map();
if (art?.id === artId) {
	for (const [path, hash, type] of art.files)
		files.set(path, [blobFile('.art-cache', hash, type), type]);
} else {
	JSON.parse(readFileSync('packages/' + index.live + '/tables.json', 'utf8'), (_, value) => {
		if (typeof value === 'string' && /\.(?:png|jpe?g|webp|svg(?:\+xml)?|gif)$/i.test(value)) {
			files.set(
				value,
				value.startsWith('hex_spirits/')
					? ['static/monster-cards/difficulty-1-back.webp', 'image/webp']
					: ['static/icons/navigation-power.svg', 'image/svg+xml']
			);
		}
		return value;
	});
}
const server = createServer((req, res) => {
	const path = new URL(req.url, 'http://localhost').pathname;
	if (req.method === 'GET' && path.startsWith(prefix)) {
		const image = files.get(decodeURIComponent(path.slice(prefix.length)));
		if (!image) return res.writeHead(404).end();
		res.setHeader('Content-Type', image[1]);
		res.setHeader('Access-Control-Allow-Origin', '*');
		return createReadStream(image[0])
			.on('error', () => res.writeHead(404).end())
			.pipe(res);
	}
	if (['POST', 'PATCH', 'DELETE'].includes(req.method)) {
		res.once('finish', () => {
			for (const { room_code, revision } of db.table('arc_spirits_2d', 'play_game_sessions')) {
				if (!room_code || revisions.get(room_code) === revision) continue;
				revisions.set(room_code, revision);
				realtime.broadcast('realtime:room:' + room_code, 'sync', { revision });
			}
		});
	}
	return db.handle(req, res);
});
server.on('upgrade', (req, socket, head) => {
	if (req.url?.split('?')[0] !== '/realtime/v1/websocket') return socket.destroy();
	realtime.handleUpgrade(req, socket, head);
});
server.listen(Number(process.argv[2]), '127.0.0.1');
