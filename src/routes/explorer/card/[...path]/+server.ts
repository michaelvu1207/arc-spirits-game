import { error, redirect } from '@sveltejs/kit';
import { env } from '$env/dynamic/public';
import { CARD_FACE, explorerCards } from '$lib/server/explorerCard';
import type { RequestHandler } from './$types';

const card = explorerCards('.art-cache');

export const GET: RequestHandler = async ({ params, request }) => {
	if (env.PUBLIC_ARC_LOCAL_EXPLORER !== '1' || env.PUBLIC_SUPABASE_SAME_ORIGIN !== '1') {
		error(404, 'Not found');
	}
	if (!CARD_FACE.test(params.path)) error(404, 'Unknown card');
	const released = await card(params.path, request);
	if (released) return released;
	// Keep the editor's working image available on machines without a release cache.
	redirect(
		307,
		'/storage/v1/render/image/public/game_assets/' +
			params.path +
			'?width=1024&height=1024&resize=contain&quality=80'
	);
};
