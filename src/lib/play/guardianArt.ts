/**
 * The pictures of the nine guardians: files of the site in static/guardians/<name>/.
 *   icon-v2.webp   256 x 256, the chibi's head on a light tint of the guardian's colour (no transparency)
 *   chibi-v2.webp  the whole chibi, transparent outside the figure (no painted scene behind it)
 *   portrait.webp  the mat artwork, 1344 x 896 (7 December 2026, from the artworks Michael picked on 2 December)
 * The chibis are the official set of 28 December 2026 (Michael: "ok the new ones are good, make all these new
 * chibis the official one"); until then the chibis of 5 December, as icon.webp and chibi.webp.
 * A new set gets NEW FILE NAMES (-v3, ...): browsers keep these files for a week, and the service worker serves
 * its saved copy by path, so a changed picture under an old name would not reach returning players.
 */
export const GUARDIAN_NAMES = ['Embers', 'Myrtle', 'Petra', 'Taron', 'Illumina', 'Nox', 'Eclipse', 'Pip', 'Pixia'] as const;

/** What each guardian is the guardian of, and the colour its screens use. */
export const GUARDIAN_IDENTITY: Record<string, { title: string; color: string }> = {
	Embers: { title: 'Guardian of Fire', color: '#f0643c' },
	Myrtle: { title: 'Guardian of the Forest', color: '#5fbf6a' },
	Petra: { title: 'Guardian of the Mountain', color: '#b9a37a' },
	Taron: { title: 'Guardian of Water', color: '#3fa9d6' },
	Illumina: { title: 'Guardian of the Sun', color: '#f5b301' },
	Nox: { title: 'Guardian of the Moon', color: '#8b7cf6' },
	Eclipse: { title: 'Guardian of the Eclipse', color: '#d9c7a0' },
	Pip: { title: 'Guardian of the Heroes', color: '#c98a4b' },
	// Michael, 26 December 2026: "Pixia should be called the Wandering Fairy of the World."
	Pixia: { title: 'Wandering Fairy of the World', color: '#ec8fc7' }
};

/** The rune a guardian starts with: the rune of its type, null for a rune of the player's choice, 'None' for no rune
 *  (Eclipse, 27 December 2026; Nox, 28 December 2026; the engine's rule is startsWithRune in guardians.ts). */
export const GUARDIAN_START_RUNE: Record<string, string | null> = {
	Embers: 'Fire', Myrtle: 'Forest', Petra: 'Mountain', Taron: 'Water', Illumina: 'Sun', Nox: 'None', Eclipse: 'None', Pip: null, Pixia: null
};

export function guardianArtPaths(name: string) {
	const dir = `/guardians/${name.toLowerCase()}`;
	return { icon_image_path: `${dir}/icon-v2.webp`, chibi_image_path: `${dir}/chibi-v2.webp`, image_mat_path: `${dir}/portrait.webp` };
}
