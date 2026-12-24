"""Cut, orchestrate and master Lanterns at the Rift. See README for source conventions."""

import argparse
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import ndimage, signal

from studio import (
    BEAT, DEST, LOOP, RATE, amp, band, db, layer, loudness, master, note, room, samples, write_mp3,
)

# Source, exact edit point (seconds), overlap handle, fader ride, low shelf,
# high shelf, stereo width and target LUFS. The unmetered Abyss floats above
# the same grid via a slow glass/viol refrain rather than a forced time warp.
CUTS = {
    "menu":              ("menu-b",              5.960, 1.50, .32,  1.0, -.5, 1.00, -19.0),
    "navigation":        ("navigation-b",        5.960, 2.25, .79,  -.5,  .5, 1.00, -19.4),
    "interlude":         ("interlude-b",         5.960, 1.50, .31,  1.5, 1.5,  .78, -20.7),
    "valley":            ("valley-b",            6.020, 1.50, .48,  1.5, -.5, 1.00, -20.0),
    "plains":            ("plains",              2.960, 1.50, .36,   .5,  .8, 1.02, -19.8),
    "sanctuary":         ("sanctuary-b",         2.965, 2.25, .72, -2.0, -.8, 1.08, -20.0),
    "forest":            ("forest-b",            5.950, 1.50, .61,  1.5,-1.1, 1.00, -19.7),
    "abyss":             ("abyss-b",             2.960, 2.65, .51, -2.7,  .7, 1.10, -20.5),
    "plains-battle":     ("plains-battle",       2.965, 1.50, .37, -1.1, -.7, 1.00, -18.5),
    "sanctuary-battle":  ("sanctuary-battle-b",  5.965, 1.50, .29,  1.5, -.4, 1.00, -18.9),
    "forest-battle":     ("forest-battle-b",     5.957, 1.50, .53, -1.0,  .2, 1.10, -18.6),
    "abyss-battle":      ("abyss-battle-b",      6.157, 1.50, .54, -1.2,  .2, 1.08, -18.6),
}

# A small recurring call written into all twelve masters. Pitches are MIDI note numbers.
# In the G minor answers at the Gate and Sanctuary, resolve E to D instead of forcing
# a major sixth against E flat. Start numbers count dotted-quarter beats from zero.
CALL = (62, 69, 72, 76)
ANSWER = (74, 72, 69)
OPEN = (62, 69, 72, 74)
LINES = {
    "menu": [
        (0, "harp", CALL, .5, -26, 2.5), (4, "glass", ANSWER, 1, -33, 2.7),
        (30, "harp", (57, 62, 65, 69), .5, -31, 2.4), (58, "glass", CALL, 1, -34, 2.9),
        (83, "harp", ANSWER, .5, -30, 2.1)],
    "navigation": [
        (0, "wood", OPEN, 1, -28, .9), (5, "harp", ANSWER, .5, -29, 2.1),
        (10, "harp", (50, 57, 62, 69), .5, -27, 1.9), (15, "wood", (74, 69, 62), .5, -30, .85),
        (26, "wood", CALL, .5, -30, 1), (47, "harp", ANSWER, .5, -32, 2.1),
        (74, "wood", (62, 69, 74), .5, -30, .82), (91, "harp", (69, 62), 1, -28, 1.9)],
    "interlude": [
        (3, "glass", ANSWER, 2, -33, 3.1), (21, "harp", (50, 57, 62, 69), 1, -31, 2.8),
        (39, "glass", CALL, 2, -34, 3.6), (68, "harp", (57, 62, 69), 1, -30, 2.4)],
    "valley": [
        (1, "harp", CALL, 1, -28, 2.3), (26, "glass", ANSWER, 1, -35, 2.5),
        (62, "harp", (62, 65, 69, 74), .5, -31, 2.3), (80, "glass", (81, 76, 74), 2, -35, 2.9)],
    "plains": [
        (8, "harp", CALL, .5, -29, 2.4), (16, "harp", ANSWER, .5, -31, 2.1),
        (41, "glass", (74, 81, 86), 1, -34, 2.7), (70, "harp", (57, 62, 69), .5, -29, 2.2)],
    "sanctuary": [
        (0, "harp", (50, 57, 62), 1, -28, 3.6), (2, "glass", CALL, 1, -30, 3.6),
        (8, "glass", ANSWER, 1, -32, 3.4), (14, "harp", (50, 57, 64, 69), 1, -28, 3.4),
        (20, "glass", (74, 81), 1, -32, 3.5), (36, "harp", (57, 62, 69), .5, -29, 2.4),
        (59, "glass", (81, 86, 81), 1, -33, 3), (80, "harp", CALL, .5, -30, 2.7),
        (89, "glass", ANSWER, 1, -31, 3.2)],
    "forest": [
        (0, "wood", CALL, .5, -29, 1.1), (5, "harp", ANSWER, .5, -32, 2.1),
        (12, "wood", (55, 62, 67), .5, -28, 1), (20, "harp", (55, 62, 70, 74), .5, -29, 2.3),
        (32, "wood", CALL, 1, -30, 1.1), (57, "wood", (62, 69, 74), .5, -30, 1),
        (80, "harp", ANSWER, .5, -30, 2.1)],
    "abyss": [
        (0, "viol", (38, 45), 2, -33, 5), (9, "glass", OPEN, 2, -35, 4.1),
        (24, "harp", (50, 57, 62), 2, -30, 3.4), (40, "glass", ANSWER, 2, -33, 3.5),
        (56, "harp", (50, 57, 62), 2, -31, 3.2), (72, "viol", (50, 45), 3, -33, 5),
        (88, "glass", (69, 74), 2, -35, 3.2)],
    "plains-battle": [
        (3, "harp", CALL, 1 / 3, -27, 1.5), (17, "harp", (62, 69, 74), .5, -29, 1.72),
        (43, "harp", ANSWER, 1 / 3, -28, 1.5), (60, "wood", OPEN, .5, -30, .89)],
    "sanctuary-battle": [
        (0, "glass", OPEN, .5, -29, 2.1), (10, "harp", (55, 62, 67, 74), .5, -27, 1.9),
        (24, "glass", (74, 72, 67), 1, -32, 2.7), (43, "harp", OPEN, .5, -28, 2),
        (62, "glass", (74, 79, 81, 86), .5, -32, 2.4), (82, "harp", ANSWER, .5, -30, 1.9)],
    "forest-battle": [
        (0, "wood", CALL, .5, -27, .84), (4, "harp", ANSWER, .5, -27, 1.88),
        (17, "wood", (50, 57, 62), 1 / 3, -30, .94), (46, "harp", CALL, 1 / 3, -29, 1.62),
        (68, "wood", (69, 62, 57), .5, -29, .83), (84, "wood", (62, 69, 74), .5, -30, .94)],
    "abyss-battle": [
        (0, "viol", (43, 50), 1, -31, 3.8), (12, "harp", OPEN, .5, -27, 2.15),
        (28, "glass", (74, 79, 86), 1, -34, 2.8), (53, "harp", (55, 62, 67), .5, -29, 2),
        (72, "viol", (43, 50), 1, -31, 3.7), (85, "glass", (74, 72, 67), 1, -33, 2.5)],
}


def signature(cue):
    y = np.zeros((samples(LOOP), 2))
    for beat, instrument, notes, step, level, length in LINES[cue]:
        for i, n in enumerate(notes):
            start = (beat + i * step) * BEAT + (.045, .053, .037, .048)[i % 4]
            layer(y, note(instrument, n, length), start, level - .55 * i, (i - 1.5) * .185)
    if cue == "navigation":
        # Support the spaces between sparse map plucks in the first ten bars.
        for beat, pitch in [(0, 50), (4, 45), (8, 50), (12, 45), (16, 50)]:
            layer(y, note("viol", pitch, 4.9), beat * BEAT + .04, -33, -.11)
    if cue.endswith("-battle"):
        # Light answering frame drums, with a four-bar breath before each return.
        low = 43 if cue in ("sanctuary-battle", "abyss-battle") else 38
        for bar in range(46):
            if bar % 12 >= 8:
                continue
            emphasis = -26 if cue == "sanctuary-battle" else -31
            layer(y, note("skin", low, 1.08), bar * 1.5 + .049, emphasis, -.07)
            if bar % 4 in (1, 3):
                layer(y, note("skin", low + 7, .62), bar * 1.5 + 1.044, emphasis - 4, .13)
    # No notes cross the seam; leave the last beat entirely to the ensemble.
    y[-samples(.75):] *= np.linspace(1, 0, samples(.75))[:, None]
    return room(y, -9, 1.68)


def ride(y, strength):
    """Slow relative phrase rides; leave individual accents, rests and attacks alone."""
    blocks = y[:len(y) // 4800 * 4800].reshape(-1, 4800, 2)
    level = db(np.sqrt(np.mean(blocks * blocks, axis=(1, 2))))
    contour = ndimage.gaussian_filter1d(level, 11)
    target = np.percentile(contour, 60)
    gain = np.clip((target - contour) * strength, -5, 11.5)
    return y * amp(np.interp(np.arange(len(y)) / 4800, np.arange(len(level)) + .5, gain))[:, None]


def edit(source, name):
    take, start, overlap, strength, bass, air, width, target = CUTS[name]
    y, sr = sf.read(source / f"{take}.mp3", always_2d=True)
    assert sr == RATE and y.shape[1] == 2 and len(y) >= samples(start + LOOP)
    y = band(y, 31, 16100)
    for freq, kind, trim in [(165, "lowpass", bass), (2800, "highpass", air)]:
        filt = signal.butter(2, freq, btype=kind, fs=RATE, output="sos")
        y += signal.sosfiltfilt(filt, y, axis=0) * (amp(trim) - 1)
    y += (width - 1) * (y - y.mean(axis=1, keepdims=True))
    y = ride(y, strength)
    # Overlap the pre-roll, not the first beat: the last sample leads directly into
    # the uncut start. The first downbeat is 40 ms inside the loop, never cut in half.
    at, handle = samples(start), samples(overlap)
    cut = y[at:at + samples(LOOP)].copy()
    x = np.linspace(0, np.pi / 2, handle)[:, None]
    cut[-handle:] = cut[-handle:] * np.cos(x) + y[at - handle:at] * np.sin(x)
    cut *= amp(-19.5 - loudness(cut))
    cut += signature(name)
    # MP3 encoders see zeros outside the file. Land both edges softly over only
    # 3–7 ms just before the downbeat to prevent a lossy-codec step at wraparound.
    # The more percussive takes have longer MP3 reconstruction tails here.
    edge = .007 if name in ("interlude", "plains-battle", "abyss-battle") else .003
    tip = np.sin(np.linspace(0, np.pi / 2, samples(edge)))[:, None] ** 2
    cut[:len(tip)] *= tip
    cut[-len(tip):] *= tip[::-1]
    return master(cut, target + .36, -3, loop=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("names", nargs="*")
    parser.add_argument("--out", type=Path, default=DEST / "music" / "lantern")
    args = parser.parse_args()
    for name in args.names or CUTS:
        write_mp3(args.out / f"{name}.mp3", edit(args.source, name))
