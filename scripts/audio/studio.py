"""Small deterministic offline instrument + mastering rack. No game/runtime dependencies."""

from functools import lru_cache
from pathlib import Path
import subprocess

import numpy as np
import pyloudnorm
import soundfile as sf
from scipy import ndimage, signal

RATE = 48000
LOOP = 72
BEAT = 0.750
DEST = Path(__file__).resolve().parents[2] / "static"


def samples(seconds):
    return round(seconds * RATE)


def amp(db):
    return 10 ** (db / 20)


def db(amp):
    return 20 * np.log10(np.maximum(1e-10, amp))


def rms(y):
    return np.sqrt(np.mean(np.square(y)))


def band(y, lo, hi):
    sos = signal.butter(2, [lo, hi], "bandpass", fs=RATE, output="sos")
    return signal.sosfilt(sos, y, axis=0)


def fade(y, attack, release):
    a, r = min(samples(attack), len(y)), min(samples(release), len(y))
    y[:a] *= np.sin(np.linspace(0, np.pi / 2, a)) ** 2
    y[-r:] *= np.cos(np.linspace(0, np.pi / 2, r)) ** 2
    return y


@lru_cache(maxsize=2)
def hall(length):
    """Stereo impulse, early wood/stone reflections, diffusion, darker late field."""
    rng = np.random.default_rng(1619)
    t = np.arange(samples(length)) / RATE
    ir = rng.standard_normal((len(t), 2)) * np.exp(-6.9 * t / length)[:, None]
    ir[:samples(.016)] = 0
    for ms, left, right in [(17, 18, 4), (23, -7, 17), (34, 12, -6), (52, -5, -14)]:
        ir[samples(ms / 1000)] += (left, right)
    return band(ir, 185, 5300)


def room(y, send_db, length=.94):
    wet = signal.oaconvolve(y.mean(axis=1)[:, None], hall(length), axes=0)[:len(y)]
    return y + wet * (rms(y) * amp(send_db) / max(1e-8, rms(wet)))


def loudness(y):
    # For sub-400 ms UI cues use a full 400 ms window including the subsequent rest.
    if len(y) < samples(.4):
        y = np.pad(y, ((0, samples(.4) - len(y)), (0, 0)))
    return pyloudnorm.Meter(RATE).integrated_loudness(y)


def master(y, lufs, ceiling, loop=False):
    """Set integrated level, then smooth lookahead limiting only at exceptional peaks."""
    y *= amp(lufs - loudness(y))
    # Work in 1 ms bins; the hold window exceeds both sides of the smoothing kernel.
    block = RATE // 1000
    padded = np.pad(np.max(np.abs(y), axis=1), (0, -len(y) % block))
    env = padded.reshape(-1, block).max(1)
    mode = "wrap" if loop else "nearest"
    peaks = ndimage.maximum_filter1d(env, 57, origin=10, mode=mode)
    reduction = ndimage.gaussian_filter1d(np.minimum(0, ceiling - db(peaks)), 5, mode=mode)
    curve = np.interp(np.arange(len(y)) / block, np.arange(len(env)), reduction)
    return y * amp(curve[:, None])


def write_mp3(path, y, bitrate=128):
    path.parent.mkdir(exist_ok=True, parents=True)
    assert np.isfinite(y).all() and np.abs(y).max() < 1
    args = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "f32le",
            "-ar", str(RATE), "-ac", "2", "-i", "-", "-c:a", "libmp3lame",
            "-b:a", f"{bitrate}k", "-write_xing", "1", str(path)]
    subprocess.run(args, input=y.astype("<f4").tobytes(), check=True)
    decoded, sr = sf.read(path, always_2d=True)
    assert sr == RATE and abs(len(decoded) - len(y)) <= 1
    print(f"{path.stem:18} {len(decoded) / RATE:5.2f}s  {loudness(decoded):5.1f} LUFS"
          f"  {db(abs(decoded).max()):5.1f} dBFS  {path.stat().st_size:8} bytes")


# Partial ratio, starting level and decay time as a fraction of the body. The same
# little family of resonators appears in the score, table pieces and spell tails.
INSTRUMENTS = {
    "harp": [(1, 1, .23), (2.001, .49, .17), (3.004, .36, .115), (4.01, .13, .071),
             (5.02, .12, .06), (6.02, .09, .05), (7.04, .05, .03)],
    "glass": [(1, 1, .25), (2.004, .28, .15), (2.989, .13, .13),
              (4.17, .09, .08), (5.46, .055, .03)],
    "wood": [(1, 1, .16), (2.013, .14, .12), (3.878, .45, .08), (6.47, .21, .047)],
    "viol": [(1, 1, .42), (2, .65, .4), (3, .5, .34), (4, .28, .35), (5, .12, .3),
             (6, .18, .27), (7, .09, .27), (8, .07, .26), (9, .085, .23)],
    "skin": [(1, 1, .14), (1.58, .55, .11), (2.13, .41, .08), (2.32, .26, .045),
             (3.21, .1, .06), (4.3, .16, .04)],
}


def note(kind, midi, duration):
    """Hand-voiced acoustic partials; a tiny pitch fall at the attack and double string."""
    t = np.arange(samples(duration)) / RATE
    rng = np.random.default_rng(int(midi * 1000))
    hz = 440 * 2 ** ((midi - 69) / 12)
    phase = t + (.012 if kind == "skin" else .00015) * (1 - np.exp(-90 * t))
    if kind == "viol":
        phase += .00012 * np.sin(t * 31.3) * np.minimum(t * 2, 1)
    out = np.zeros_like(t)
    for ratio, level, decay in INSTRUMENTS[kind]:
        w = 2 * np.pi * hz * ratio
        a = rng.uniform(0, 2 * np.pi)
        carrier = np.sin(w * phase + a)
        if kind in ("glass", "harp", "viol"):
            carrier += .5 * np.sin(w * 1.0014 * phase + a + .2)
        out += level * carrier * np.exp(-t / (duration * decay))
    edge = rng.normal(0, 1, len(t))
    out += band(edge, 660, 6500) * np.exp(-t * 92) * (.57 if kind == "skin" else .13)
    attack = {"harp": .003, "glass": .006, "skin": .002, "wood": .001, "viol": .19}[kind]
    return fade(out, attack, duration * .29)


def layer(target, mono, at, level, pan=0):
    """Level is RMS dB of the loudest 32 ms; preserve attack shape and natural tails."""
    i = samples(at)
    buf = mono[:len(target) - i]
    power = ndimage.uniform_filter1d(buf * buf, samples(.032), mode="constant")
    gain = amp(level) / max(1e-8, np.sqrt(power.max()))
    target[i:i + len(buf)] += (buf * gain)[:, None] * np.sqrt([1 - pan, 1 + pan])
