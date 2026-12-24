// Rebuild the lightweight, motionless fallback art from the shipped .spz scenes.
// Run from the game root: node scripts/render-splat-posters.mjs
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const bundle = await build({
	stdin: {
		resolveDir: process.cwd(),
		loader: 'ts',
		contents: `
      import * as THREE from 'three';
      import { SparkRenderer, SplatMesh } from '@sparkjsdev/spark';
      import { POSE_BY_URL } from './src/lib/play/splatPoses';
      window.scenes = Object.keys(POSE_BY_URL).filter(k=>!k.endsWith('/cyber-city.spz'));
      window.makePoster = async function (url) {
        const renderer = new THREE.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});
        renderer.setClearColor(0x050310);
        renderer.setSize(1440,810);
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(65,16/9,.01,1000);
        const spark = new SparkRenderer({renderer, autoUpdate:false, enableDriveLod:false, enableLod:false});
        scene.add(spark);
        const mesh = new SplatMesh({url,raycastable:false});
        mesh.rotation.x = -Math.PI/2;
        await mesh.initialized;
        scene.add(mesh);
        const pose=POSE_BY_URL[url];
        camera.position.fromArray(pose.base);
        camera.lookAt(...pose.look);
        renderer.render(scene,camera);
        await spark.update({scene,camera});
        renderer.render(scene,camera);
        const result=renderer.domElement.toDataURL('image/webp',0.84);
        mesh.dispose(); spark.dispose(); renderer.dispose(); renderer.forceContextLoss();
        return result;
      }`
	},
	bundle: true,
	format: 'iife',
	write: false,
	logLevel: 'silent'
});
const browser = await chromium.launch({
	channel: 'chromium',
	args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu'] : []
});
try {
	const page = await browser.newPage();
	await page.route('**/*', async (route) => {
		const path = new URL(route.request().url()).pathname;
		if (path === '/')
			return route.fulfill({
				contentType: 'text/html',
				body: '<!doctype html><html><body></body></html>'
			});
		if (!/^\/splats\/[a-z-]+\.spz$/.test(path)) return route.abort();
		return route.fulfill({
			contentType: 'application/octet-stream',
			body: await readFile('static' + path)
		});
	});
	await page.goto('http://localhost/');
	await page.addScriptTag({ content: bundle.outputFiles[0].text });
	for (const url of await page.evaluate(() => window.scenes)) {
		const data = await page.evaluate((url) => window.makePoster(url), url);
		if (!data.startsWith('data:image/webp;base64,')) throw Error('WebP encoding unavailable');
		const path = 'static' + url.replace('.spz', '.webp');
		const bytes = Buffer.from(data.split(',')[1], 'base64');
		if (bytes.length < 5000) throw Error('Unexpectedly small image for ' + url);
		await writeFile(path, bytes);
		console.log(path, bytes.length);
	}
} finally {
	await browser.close();
}
