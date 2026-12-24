// Keep the menu's public API without creating a second player or preference.
export {
	armMenuAudio,
	stopMenu,
	playSfx as playMenuSfx,
	primeSfx as primeMenuSfx,
	toggleAudioMuted as toggleMenuMute,
	getGameAudio as getMenuAudio
} from './gameAudio.svelte';
