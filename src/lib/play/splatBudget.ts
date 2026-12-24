/** The 1080p art direction uses a 1152 × 648 buffer. Don't silently quadruple
 * fragment work on a 4K monitor, or multiply it again by devicePixelRatio. */
const MAX_PIXELS = 1152 * 648;
const MAX_EDGE = 2048;

export function splatBufferSize(width: number, height: number, mobile: boolean, dpr: number) {
	const scale = Math.min(
		mobile ? Math.min(0.45, 0.6 / Math.min(dpr, 1.5)) : 0.6,
		Math.sqrt(MAX_PIXELS / (width * height)),
		MAX_EDGE / Math.max(width, height)
	);
	return {
		width: Math.max(1, Math.floor(width * scale)),
		height: Math.max(1, Math.floor(height * scale))
	};
}

/** Derived from the same baked camera pose as the animated world. */
export function splatPoster(url: string | null): string | null {
	return url &&
		/^\/splats\/(abyssal-portal|forest-clearing|lantern-market|misty-valley|underwater-cave)\.spz$/.test(
			url
		)
		? url.replace(/\.spz$/, '.webp')
		: null;
}

/** Local capability check only. Never persist the driver's name or send it over the wire. */
export function softwareRenderer(gl: WebGL2RenderingContext): boolean {
	const info = gl.getExtension('WEBGL_debug_renderer_info');
	const name = info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
	return /swiftshader|llvmpipe|softpipe|software (renderer|rasterizer)|microsoft basic render|\bwarp\b/i.test(
		name ?? ''
	);
}
