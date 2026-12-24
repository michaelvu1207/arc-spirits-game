/**
 * Asset store using Svelte 5 runes
 * Manages spirit and guardian assets for display
 */

import { GUARDIAN_NAMES, guardianArtPaths } from '$lib/play/guardianArt';
import { fetchAssetsData } from '$lib/supabase';
import { gameImageUrl } from '$lib/storageImages';
import { ACTION_ART, powerIconUrl } from '$lib/play/regionRules';
import { preloadImages } from '$lib/utils/preloadImages';
import { prefersReducedData } from '$lib/play/dataSaver';
import { isE2eHarness } from '$lib/play/e2eHarness';
import { FAIRY_CLASS_NAMES, currentClassName } from '$lib/play/classNames';
import type {
	HexSpiritAsset,
	GuardianAsset,
	MatAsset,
	CustomDiceAsset,
	MonsterAsset,
	IconPoolEntry,
	GameLocationAsset,
	ClassTrait,
	OriginTrait,
	ResolvedSpiritAsset,
	ResolvedGuardianAsset
} from '$lib/types';

// Reactive state using Svelte 5 runes
let spiritAssets = $state<Map<string, HexSpiritAsset>>(new Map());
let matAssets = $state<Map<string, MatAsset>>(new Map());
let customDiceAssets = $state<Map<string, CustomDiceAsset>>(new Map());
let monsterAssets = $state<Map<string, MonsterAsset>>(new Map());
let guardianAssets = $state<Map<string, GuardianAsset>>(new Map());
let classTraits = $state<Map<string, ClassTrait>>(new Map());
let originTraits = $state<Map<string, OriginTrait>>(new Map());
let statusIcons = $state<Map<string, IconPoolEntry>>(new Map()); // key: normalized status token (e.g. "corrupt")
let iconPool = $state<Map<string, IconPoolEntry>>(new Map()); // key: icon_pool id
let gameLocations = $state<Map<string, GameLocationAsset>>(new Map()); // key: location name
let isLoaded = $state<boolean>(false);
let isLoading = $state<boolean>(false);
let error = $state<string | null>(null);
let assetLoad: Promise<void> | null = null;

// Image cache warming — separate from data loading so only the play board gates
// on it (the other routes consume asset data without waiting for every image).
let imagesReady = $state<boolean>(false);
let imageProgress = $state<{ loaded: number; total: number }>({ loaded: 0, total: 0 });
let imagePreload: ReturnType<typeof startImagePreload> | null = null;

// Display-size URL for a storage path (see storageImages.ts — originals are print-size).
function getStorageUrl(path: string | null): string | null {
	return gameImageUrl(path);
}

function statusKeyFromIconName(name: string): string | null {
	const match = name.toLowerCase().match(/^status_\d+_(.+)$/);
	return match?.[1] ?? null;
}

// A room can mount while another screen is still loading the same catalog.
// All callers must wait for the maps to be populated before reading them.
export function loadAssets(): Promise<void> {
	if (isLoaded) return Promise.resolve();
	assetLoad ??= populateAssets().finally(() => {
		assetLoad = null;
	});
	return assetLoad;
}

async function populateAssets() {
	isLoading = true;
	error = null;

	try {
		const assets = await fetchAssetsData();

		// Build maps
		const newSpirits = new Map<string, HexSpiritAsset>();
		for (const spirit of assets.spirits) {
			newSpirits.set(spirit.id, spirit);
		}
		spiritAssets = newSpirits;

		const newMats = new Map<string, MatAsset>();
		for (const mat of assets.mats) {
			newMats.set(mat.id, mat);
		}
		matAssets = newMats;

		const newCustomDice = new Map<string, CustomDiceAsset>();
		for (const die of assets.customDice) {
			newCustomDice.set(die.id, die);
		}
		customDiceAssets = newCustomDice;

		const newMonsters = new Map<string, MonsterAsset>();
		for (const monster of assets.monsters) {
			newMonsters.set(monster.id, monster);
		}
		monsterAssets = newMonsters;

		const newGuardians = new Map<string, GuardianAsset>();
		for (const guardian of assets.guardians) {
			newGuardians.set(guardian.name, guardian); // Keyed by name for easy lookup
		}
		// The nine guardians' pictures are files of the site (static/guardians, made from the
		// artworks picked for the player mats): every one has an icon, a chibi and a portrait,
		// whatever the catalog row holds. A guardian the catalog lacks still gets its pictures.
		for (const name of GUARDIAN_NAMES) {
			const row = newGuardians.get(name);
			newGuardians.set(name, { id: row?.id ?? `guardian-${name.toLowerCase()}`, name, origin_id: row?.origin_id ?? '', ...row, ...guardianArtPaths(name) });
		}
		guardianAssets = newGuardians;

		const newClasses = new Map<string, ClassTrait>();
		for (const cls of assets.classes) {
			// Today's class name: the game state names classes with it, and the screens look a
			// class up by that name. A data package made before a rename still has the old one.
			newClasses.set(cls.id, { ...cls, name: currentClassName(cls.name) });
		}
		// A package from before 1 December 2026 has one Fairy row for the three fairies (it reads
		// as Fire Fairy): the other two names get a copy of it, so their text and icon are found.
		const fairyRow = [...newClasses.values()].find((cls) => cls.name === 'Fire Fairy');
		if (fairyRow) {
			for (const name of FAIRY_CLASS_NAMES) {
				if ([...newClasses.values()].some((cls) => cls.name === name)) continue;
				newClasses.set(`${fairyRow.id}:${name}`, { ...fairyRow, id: `${fairyRow.id}:${name}`, name });
			}
		}
		classTraits = newClasses;

		const newOrigins = new Map<string, OriginTrait>();
		for (const origin of assets.origins) {
			newOrigins.set(origin.id, origin);
		}
		originTraits = newOrigins;

		const newStatusIcons = new Map<string, IconPoolEntry>();
		for (const icon of assets.statusIcons) {
			const key = statusKeyFromIconName(icon.name) ?? icon.name.toLowerCase();
			newStatusIcons.set(key, icon);
		}
		statusIcons = newStatusIcons;

		const newIconPool = new Map<string, IconPoolEntry>();
		for (const icon of assets.iconPool) newIconPool.set(icon.id, icon);
		iconPool = newIconPool;

		const newLocations = new Map<string, GameLocationAsset>();
		for (const loc of assets.gameLocations) newLocations.set(loc.name, loc);
		gameLocations = newLocations;

		isLoaded = true;
	} catch (e) {
		error = e instanceof Error ? e.message : 'Failed to load assets';
		console.error('Error loading assets:', e);
	} finally {
		isLoading = false;
	}
}

// Gather every *compressed* game image URL from the loaded asset maps. For
// spirits we deliberately take only `game_print_image_path` (the print-ready,
// compressed art) and never `art_raw_image_path` (the heavy raw source). All
// other asset types have a single, already-lightweight image variant.
function collectCompressedImageUrls(): string[] {
	const urls = new Set<string>();
	const add = (path: string | null | undefined) => {
		const url = getStorageUrl(path ?? null);
		if (url) urls.add(url);
	};

	for (const spirit of spiritAssets.values()) add(spirit.game_print_image_path); // compressed only
	for (const mat of matAssets.values()) add(mat.icon_path);
	for (const die of customDiceAssets.values()) {
		add(die.background_image_path);
		add(die.template_image_path);
		add(die.exported_template_path);
		for (const side of die.sides) add(side.image_path);
	}
	// Monster card faces are NOT preloaded: 108 printed cards, of which a player sees a few.
	// MonsterCard loads a face when its card is dealt and draws the card until it is in.
	for (const icon of statusIcons.values()) add(icon.file_path);
	for (const url of Object.values(ACTION_ART)) urls.add(url);
	for (const icon of iconPool.values()) {
		if (powerIconUrl(icon.id)) continue;
		// The legacy printed map isn't a board icon. It isn't included in
		// current art packs and warming it causes a 404 on every fresh join.
		if (!icon.file_path?.startsWith('misc_assets/spirit_world_map/')) add(icon.file_path);
	}
	for (const loc of gameLocations.values()) add(loc.background_image_path);
	for (const guardian of guardianAssets.values()) {
		add(guardian.icon_image_path);
		add(guardian.image_mat_path);
		add(guardian.chibi_image_path);
	}
	for (const cls of classTraits.values()) {
		add(cls.icon_png);
		add(cls.augment_token_path);
	}
	for (const origin of originTraits.values()) {
		add(origin.icon_png);
		add(origin.icon_token_png);
	}

	return [...urls];
}

/** Start the normal bounded board warm-up while a solo table is being created.
 * A failed optional attempt must not mark an empty catalog ready for the room. */
export async function warmSoloAssets(signal: AbortSignal): Promise<void> {
	const skip = () =>
		signal.aborted || imagesReady || !!imagePreload || prefersReducedData() || isE2eHarness();
	if (skip()) return;
	await loadAssets();
	if (!isLoaded || skip()) return;
	imagePreload = startImagePreload(signal, true);
	await imagePreload.done;
}

/**
 * The board takes over a pending solo batch, including its original deadline.
 * If a previous owner already cancelled, wait for cleanup and start fresh.
 */
export async function preloadAssetImages(signal?: AbortSignal): Promise<void> {
	if (signal?.aborted) return;
	if (!isLoaded) {
		const joined = !!assetLoad;
		await loadAssets();
		// A failed speculative fetch must not consume the room's own attempt.
		if (joined && !isLoaded && !signal?.aborted) await loadAssets();
	}
	while (!imagesReady && !signal?.aborted) {
		imagePreload ??= startImagePreload(signal);
		imagePreload.claim(signal);
		await imagePreload.done;
	}
}

function startImagePreload(owner?: AbortSignal, speculative = false) {
	const batch = new AbortController();
	const cancel = () => batch.abort();
	owner?.addEventListener('abort', cancel, { once: true });

	// Only the solo menu can hand off ownership. Once mounted, the room's
	// unmount (not the departing menu's cleanup) stops outstanding downloads.
	function claim(room?: AbortSignal) {
		if (!speculative) return;
		owner?.removeEventListener('abort', cancel);
		owner = room;
		owner?.addEventListener('abort', cancel, { once: true });
		speculative = false;
	}

	const done = warmAssetImages(batch.signal)
		.catch(() => {
			// If even starting a browser image fails, stop sibling workers. The
			// room can retry a speculative batch or show its normal placeholders.
			if (batch.signal.aborted) return;
			cancel();
			if (!speculative) imagesReady = true;
		})
		.finally(() => {
			owner?.removeEventListener('abort', cancel);
			imagePreload = null;
		});
	return { done, claim, cancel };
}

async function warmAssetImages(signal?: AbortSignal) {
	const slowLink = prefersReducedData();
	await preloadImages(collectCompressedImageUrls(), {
		concurrency: slowLink ? 3 : 8,
		timeoutMs: slowLink ? 5000 : 8000,
		// Hundreds of optional images must not keep a player out for minutes.
		// Beyond this budget the board loads remaining art as it is displayed.
		maxWaitMs: 10_000,
		signal,
		onProgress: (p) => {
			imageProgress = p;
		}
	});
	if (!signal?.aborted) imagesReady = true;
}

/**
 * E2E hook: load asset DATA (the JSON the board needs to render) but SKIP the
 * bandwidth-heavy image preload, marking the board ready as soon as data is in.
 * Playwright drives this via `?e2e` on the room URL so the suite isn't gated on (and
 * starved by) caching ~240 images from storage — the game logic under test renders
 * fine with placeholder art. Production paths never call this.
 */
export async function loadAssetDataSkipImages(): Promise<void> {
	if (!isLoaded) await loadAssets();
	imagePreload?.cancel();
	imageProgress = { loaded: 0, total: 0 };
	imagesReady = true;
}

// Get a resolved spirit asset by ID
export function getSpiritAsset(spiritId: string): ResolvedSpiritAsset | null {
	const spirit = spiritAssets.get(spiritId);
	if (!spirit) return null;

	// Resolve class and origin traits
	const resolvedClasses: ClassTrait[] = [];
	const resolvedOrigins: OriginTrait[] = [];

	if (spirit.traits?.class_ids) {
		for (const classId of spirit.traits.class_ids) {
			let cls = classTraits.get(classId);
			// one shared Fairy row in an older package: each fairy shows the class of its own name
			if (cls && (FAIRY_CLASS_NAMES as readonly string[]).includes(cls.name) && (FAIRY_CLASS_NAMES as readonly string[]).includes(spirit.name) && cls.name !== spirit.name) {
				cls = [...classTraits.values()].find((row) => row.name === spirit.name) ?? cls;
			}
			if (cls) resolvedClasses.push(cls);
		}
	}

	if (spirit.traits?.origin_ids) {
		for (const originId of spirit.traits.origin_ids) {
			const origin = originTraits.get(originId);
			if (origin) resolvedOrigins.push(origin);
		}
	}

	return {
		id: spirit.id,
		name: spirit.name,
		cost: spirit.cost,
		imageUrl: getStorageUrl(spirit.game_print_image_path || spirit.art_raw_image_path),
		traits: {
			classes: resolvedClasses,
			origins: resolvedOrigins
		}
	};
}

// Get a resolved guardian asset by name
export function getGuardianAsset(guardianName: string): ResolvedGuardianAsset | null {
	const guardian = guardianAssets.get(guardianName);
	if (!guardian) return null;

	const origin = guardian.origin_id ? originTraits.get(guardian.origin_id) : null;

	return {
		id: guardian.id,
		name: guardian.name,
		iconUrl: getStorageUrl(guardian.icon_image_path),
		matUrl: getStorageUrl(guardian.image_mat_path),
		chibiUrl: getStorageUrl(guardian.chibi_image_path),
		origin: origin ?? null
	};
}

// Get class trait by ID
export function getClassTrait(classId: string): ClassTrait | null {
	return classTraits.get(classId) ?? null;
}

// Get origin trait by ID
export function getOriginTrait(originId: string): OriginTrait | null {
	return originTraits.get(originId) ?? null;
}

export function getCustomDiceAsset(diceId: string): CustomDiceAsset | null {
	return customDiceAssets.get(diceId) ?? null;
}

// Export reactive getters for use in components
export function getAssetState() {
	return {
		get spiritAssets() {
			return spiritAssets;
		},
		get matAssets() {
			return matAssets;
		},
		get customDiceAssets() {
			return customDiceAssets;
		},
		get monsterAssets() {
			return monsterAssets;
		},
		get guardianAssets() {
			return guardianAssets;
		},
		get classTraits() {
			return classTraits;
		},
		get originTraits() {
			return originTraits;
		},
		get statusIcons() {
			return statusIcons;
		},
		get iconPool() {
			return iconPool;
		},
		get gameLocations() {
			return gameLocations;
		},
		get isLoaded() {
			return isLoaded;
		},
		get isLoading() {
			return isLoading;
		},
		get imagesReady() {
			return imagesReady;
		},
		get imageProgress() {
			return imageProgress;
		},
		get error() {
			return error;
		}
	};
}
