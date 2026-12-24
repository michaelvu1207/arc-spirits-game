# Lanterns at the Rift

The main web game plays the rendered files in `static/{music,sfx}/lantern`. These Python tools are offline production tools, **not build or runtime dependencies**. No network or account access is needed to check the shipped sound bank, make review reels, or remaster retained takes.

## Listening map

| Scene            | Music                                      | Palette and variation                                           |
| ---------------- | ------------------------------------------ | --------------------------------------------------------------- |
| Title / lobby    | The Last Lantern                           | The D–A–C–E call on gut harp, answered by D–C–A                 |
| Navigation       | Threads on a Map                           | Short wood and plucked notes, a sustained viol under the spaces |
| Uncharted world  | Wind Between Worlds                        | A quieter, suspended statement                                  |
| Great Plains     | A Sea of Grass → The Green Hunt            | Open strings and wind; a clipped, riding answer                 |
| Spirit Sanctuary | A Mirror of Rain → Rings on the Water      | Glass and harp ripples; lower frame drum and the G-minor answer |
| Mystical Forest  | The Ember Grove → The Cinder Fox           | Wood, reed and pizzicato; a syncopated dance                    |
| Arcane Abyss     | Below the Violet Gate → The Gate Remembers | Low viol and suspended metal; driving low fifths                |
| Interlude        | Gathering Light                            | The answer first, then the call, with space between phrases     |

Each cut is 72 seconds: 48 two-beat bars at dotted quarter = 80. The underlying performances can breathe; the additional pitched lines, percussion, edit boundaries and transition clock use this grid. The exploration score follows the visited location through navigation and cleanup, not pointer hovers. Interlude and Uncharted cover cases with no visited or focused location. Combat uses the matched arrangement. The new cue enters at the same elapsed phrase position with a one-bar equal-power crossfade once decoded.

Short tactile sounds use original tile, card, stone, leather and dice takes. Longer magic and reward signals reuse the score's resonators, pitches and stereo room. Minor variations in playback speed apply only to short table/UI sounds. Hearing a statistic change, an action and a reward all at once would obscure the animation; the board prioritizes one meaningful state-change signal per update.

## Check the shipped assets or make a reel

Use Python 3.12+ with the libraries in `requirements.txt`. Encoding also needs FFmpeg with libmp3lame. From the repository root, with the environment activated:

```sh
python -m pip install -r scripts/audio/requirements.txt
python scripts/audio/check.py > /tmp/arc-decoded.csv
python scripts/audio/transitions.py > /tmp/arc-transitions.csv
python scripts/audio/reel.py /tmp/arc-audio-review
node_modules/.bin/vitest run src/lib/stores/audioMixer.test.ts src/lib/stores/gameAudio.test.ts src/lib/components/play2d/board/boardSounds.test.ts
```

- `check.py` decodes the actual MP3s, checks sample counts and uniqueness, estimates true peaks by 4× reconstruction, and measures integrated loudness, mono loss, effect attacks/tails and loop discontinuities. Sub-400 ms effects are evaluated with the following silence to fill 400 ms.
- `transitions.py` checks every directed cue pairing at every bar. Interference compares measured power to the sum of the two individually faded signals' powers, not to a constant-volume tone. It measures music only, before the master gain and limiter.
- `reel.py` renders an accelerated tour, score-only and isolated-effects tracks, and a timestamped cue sheet. It uses the game mix ratios, then levels the reels for listening. It is not a gameplay capture.
- Browser acceptance: title → lobby → Solo Play → a location → combat; mute during a fade, background and restore, then leave /play. Check one gesture-unlocked player, no media requests while muted or hidden, no overlapping stale cues after restore, and no music on the main site. Check both a normal and a data-saving profile.

## Source and rebuild

The chosen takes are identified by `sources.sha256`. The December 2026 production archive keeps the raw MP3s under `audio-review/production/originals/`, outside the deployable tree. Set `ARC_FOLEY_DIR` to that directory (it also contains the ensemble takes). The production masters were encoded with FFmpeg 8.1.2. Different encoders or library versions can change the final bytes.

```sh
manifest="$PWD/scripts/audio/sources.sha256"
(cd "$ARC_FOLEY_DIR" && shasum -a 256 -c "$manifest")
python scripts/audio/effects.py "$ARC_FOLEY_DIR" --out /tmp/arc-effects
python scripts/audio/score.py "$ARC_FOLEY_DIR" --out /tmp/arc-score
```

Omit `--out` to update the shipping bank. Both programs accept individual cue names after the source directory. The legacy `node scripts/generate-combat-sfx.mjs` command is now a local wrapper for combat effects. It never calls a provider. Nothing here needs a key in an environment variable or source file.

`briefs.json` records the generation directions: ElevenLabs through Composio, not direct API access. For a score take combine the A or B lead with the named piece. A uses the unadorned filename, B uses `-b`; `score.py` selects the actual takes and their cut points. Each Foley take specifies seconds and prompt; apply the common suffix and settings except for explicit overrides. A new generation is **not** a bit-exact regeneration: it requires new edit marks, balance and listening review. Retain the originals for reproducible remasters.

If replacing a deployed bank, version both the directory and URL references to avoid crossing old and new assets in long-lived caches. Do not add the bank to the service worker's app precache.
