"""Decode the distribution bank, validate the edit boundaries and report mix levels as CSV."""

import csv
from hashlib import sha256
import sys

import numpy as np
import soundfile as sf
from scipy import signal

from score import CUTS
from studio import DEST, LOOP, RATE, db, loudness, rms, samples


def true_peak(y):
    # 4x reconstruction in bounded overlapping blocks; check intersample overs too.
    peak = 0
    for i in range(0, len(y), RATE * 4):
        block = y[max(0, i - 128):i + RATE * 4 + 128]
        peak = max(peak, abs(signal.resample_poly(block, 4, 1, axis=0)).max())
    return db(peak)


def measure(path, music):
    y, sr = sf.read(path, always_2d=True, dtype="float32")
    assert sr == RATE and y.shape[1] == 2 and np.isfinite(y).all(), path
    duration = len(y) / RATE
    level, peak = loudness(y), true_peak(y)
    mono = db(rms(y.mean(axis=1)) / rms(y))
    assert peak < -1.5 and mono > -4, (path, peak, mono)
    attack, seam = "", ""
    if music:
        assert len(y) == samples(LOOP), path
        assert abs(CUTS[path.stem][-1] - level) < 1, (path, level)
        jump = db(np.max(abs(y[0] - y[-1])))
        seam = round(jump, 2)
        assert jump < -55, (path, jump)
        # Guard against a padded loop or an accidentally exported tail of silence.
        chunks = np.mean(y.reshape(-1, samples(.5), 2) ** 2, axis=(1, 2))
        assert db(np.sqrt(chunks.min())) > -55, path
    else:
        onset = np.argmax(abs(y).max(1) > abs(y).max() * .04) / RATE
        attack = round(1000 * onset, 2)
        assert .1 < duration < 5 and -30 < level < -17 and attack < 65, (path, level, attack)
        assert db(rms(y[-samples(.004):])) < -55, path
    return [path.stem, len(y), round(duration, 3), round(level, 2), round(peak, 2),
            round(mono, 2), attack, seam, path.stat().st_size]


if __name__ == "__main__":
    table = csv.writer(sys.stdout)
    table.writerow(["cue", "frames", "seconds", "LUFS", "dBTP", "mono_loss_dB",
                    "attack_ms", "loop_jump_dBFS", "bytes"])
    seen = set()
    for kind in ("music", "sfx"):
        files = sorted((DEST / kind / "lantern").glob("*.mp3"))
        if kind == "music":
            assert {path.stem for path in files} == set(CUTS)
        else:
            assert len(files) == 38
        for f in files:
            digest = sha256(f.read_bytes()).digest()
            assert digest not in seen, f
            seen.add(digest)
            table.writerow(measure(f, kind == "music"))
