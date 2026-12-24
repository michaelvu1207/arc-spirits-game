"""Check all directed score transitions at every bar on decoded production masters."""

from contextlib import ExitStack
import csv
from itertools import permutations
import sys

import numpy as np
import soundfile as sf

from score import CUTS
from studio import BEAT, DEST, LOOP, RATE, db, samples

BAR = 2 * BEAT
FRAMES = samples(BAR)


def scan():
    # Mirror the mixer's 16 linear ramps, including their small approximation error.
    steps = np.linspace(0, 1, 17)
    x = np.arange(FRAMES) / FRAMES
    fade = np.interp(x, steps, np.sin(steps * np.pi / 2)).astype("float32")[:, None]
    pairs = list(permutations(CUTS, 2))
    out = csv.writer(sys.stdout)
    out.writerow(["from", "to", "bar", "interference_dB", "unity_peak_dBFS"])
    with ExitStack() as stack:
        tracks = {key: stack.enter_context(sf.SoundFile(DEST / "music" / "lantern" / f"{key}.mp3"))
                  for key in CUTS}
        assert all(f.samplerate == RATE and f.frames == LOOP * RATE for f in tracks.values())
        for bar in range(round(LOOP / BAR)):
            block = {k: f.read(FRAMES, dtype="float32") for k, f in tracks.items()}
            left = {k: y * fade[::-1] for k, y in block.items()}
            right = {k: y * fade for k, y in block.items()}
            outgoing = {k: np.sum(y*y) for k, y in left.items()}
            incoming = {k: np.sum(y*y) for k, y in right.items()}
            for a, b in pairs:
                mixed = left[a] + right[b]
                # Compare with uncorrelated energy: how much addition/cancellation
                # does actual overlap introduce, independent of either cue's dynamics?
                ref = outgoing[a] + incoming[b]
                change = 10 * np.log10(np.sum(mixed * mixed) / ref)
                peak = db(np.max(abs(mixed)))
                out.writerow([a, b, bar + 1, round(float(change), 3), round(float(peak), 3)])
                assert abs(change) < 3 and peak < 0, (a, b, bar, change, peak)


if __name__ == "__main__":
    scan()
