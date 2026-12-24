"""Lanterns at the Rift — 38 short, gesture-specific Foley and pitched cues."""

import argparse
from functools import lru_cache
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy import signal

from studio import DEST, RATE, band, fade, layer, master, note, room, samples, write_mp3

# D4 → A4 → C5 → E5. The complete call is reserved for important events.
CALL = (62, 69, 72, 76)


@lru_cache(maxsize=32)
def take(path):
    y, sr = sf.read(path, always_2d=True)
    return signal.resample_poly(y.mean(1), RATE, sr)


class Cue:
    def __init__(self, seconds, lufs=-20, send=-14):
        self.mix = np.zeros((samples(seconds), 2))
        self.lufs, self.send = lufs, send

    def f(self, sound, at, db, start=0, end=None, pitch=0, pan=0, top=7800, reverse=False):
        # All trim marks refer to the original, before varispeed/transposition.
        y = take(self.source / (sound + ".mp3"))[samples(start):samples(end) if end else None]
        if reverse:
            y = y[::-1]
        if pitch:
            y = signal.resample(y, round(len(y) * 2 ** (-pitch / 12)))
        y = band(y, 43 if sound in ("beast", "drum", "thump", "tile") else 105, top)
        y = fade(y, .0018, min(.11, len(y) / RATE * .22))
        layer(self.mix, y, at, db, pan)
        return self

    def n(self, kind, midi, at, db, duration, pan=0):
        layer(self.mix, note(kind, midi, duration), at, db, pan)
        return self

    def phrase(self, kind, notes, at, step, db, duration):
        for i, midi in enumerate(notes):
            start = at + i * step + (0, .006, -.004, .009)[i % 4]
            self.n(kind, midi, start, db - i * .65, duration, (i % 4 - 1.5) * .14)
        return self

    def render(self, path):
        wet = room(self.mix, self.send, length=1.22 if len(self.mix) > RATE * 1.8 else .68)
        wet *= fade(np.ones(len(wet)), .001, min(.26, len(wet) / RATE * .16))[:, None]
        write_mp3(path, master(wet, self.lufs, -3.5), 112)


def arrange():
    # Board UI: matte wood at the edge, polished stone in the centre, no sustained ping.
    yield "ui-hover", (Cue(.145, -21, -20)
                       .f("tile", 0, -14, .225, .345, 9, top=5100)
                       .n("wood", 81, .009, -24, .124))
    yield "ui-click", (Cue(.24, -20, -19)
                       .f("token", 0, -14, 0, .206, 1, top=5500)
                       .f("tile", .003, -16, .222, .39, 4)
                       .n("wood", 74, .009, -21, .2))
    yield "ui-back", (Cue(.37, -21, -18)
                      .f("book", 0, -18, .43, .8, 4, -.15, 5400)
                      .f("tile", .075, -15, .22, .367, -2)
                      .phrase("wood", (69, 62), .014, .08, -19, .204))
    yield "error", (Cue(.47, -21, -16)
                    .f("wood", 0, -14, .033, .32, -4, top=3400)
                    .phrase("wood", (57, 52), .013, .106, -14, .267))
    yield "game-start", (Cue(2.47, -18, -10)
                         .f("tile", 0, -14, .215, .38)
                         .f("sweep", .018, -21, .12, .75, -3, -.2)
                         .f("ward", .12, -26, pitch=-.49)
                         .phrase("harp", CALL, .013, .125, -14, 1.62)
                         .n("viol", 50, .06, -21, 2.19)
                         .n("glass", 81, .509, -25, 1.64))

    # Compass: paired ascending and descending locks, then a wider page turn.
    yield "nav-hover", (Cue(.236, -21, -17)
                        .f("cards", 0, -16, .073, .258, 3)
                        .n("wood", 76, .024, -18, .192))
    yield "nav-lock", (Cue(.76, -20, -15)
                       .f("wood", 0, -17, .01, .24, 3)
                       .f("tile", .071, -14, .213, .38, -2)
                       .phrase("harp", (62, 69), .016, .103, -16, .548))
    yield "nav-unlock", (Cue(.59, -21, -16)
                         .f("wood", 0, -17, .01, .24, 4, reverse=True)
                         .f("token", .054, -15, pitch=-4)
                         .phrase("harp", (69, 62), .009, .098, -17, .44))
    yield "nav-reveal", (Cue(1.68, -19, -11)
                         .f("fan", 0, -19, .066, .93, 3, -.27)
                         .f("sweep", .064, -24, .11, .93, -5, .26)
                         .phrase("harp", (57, 62, 69, 76), .018, .086, -15, 1.16)
                         .n("glass", 81, .334, -22, 1.24, .14))
    yield "realm-enter", (Cue(2.28, -20, -10)
                          .f("wind", 0, -20, 0, 1.68, -3, -.08, 5800)
                          .f("chimes", .22, -28, 0, 1.03, -9, .3)
                          .n("skin", 38, .029, -17, 1.44)
                          .n("viol", 57, .003, -21, 2.03, -.15)
                          .phrase("glass", (69, 72, 76), .065, .18, -17, 1.48))
    yield "round-start", (Cue(1.78, -19, -12)
                          .f("book", 0, -22, .2, .82, 3)
                          .n("skin", 45, .013, -17, .88)
                          .phrase("harp", (50, 57, 62), .017, .125, -14, 1.24)
                          .n("glass", 74, .29, -22, 1.38))
    yield "phase-advance", (Cue(.78, -23, -15)
                            .f("cards", 0, -16, .058, .241, -2, -.16)
                            .n("wood", 69, .027, -17, .42)
                            .n("harp", 74, .093, -22, .576, .09))

    # Draw, keep, return, and the breath after an apparition lands.
    yield "summon-draw", (Cue(.658, -21, -16)
                          .f("fan", 0, -16, .33, 1.07, 6, -.12)
                          .f("cards", .007, -18, .055, .238, 0, .13)
                          .n("harp", 69, .051, -22, .485))
    yield "summon-pick", (Cue(.775, -19, -13)
                          .f("cards", 0, -15, .642, .832, 2)
                          .f("glass", .072, -24, .042, .423, -4.07, .21, 5100)
                          .phrase("harp", (62, 76), .023, .082, -17, .605))
    yield "summon-discard", (Cue(.53, -21, -17)
                             .f("sweep", 0, -19, .091, .63, 6, .14)
                             .f("cards", .18, -14, .64, .83, -3)
                             .n("wood", 57, .2, -19, .27))
    yield "summon-impact", (Cue(1.92, -18.5, -10)
                            .f("thump", 0, -15, 0, .82, 5)
                            .f("ward", .037, -22, 0, 1.83, -.49)
                            .f("magic", .117, -29, 0, .93, -12, -.2)
                            .phrase("glass", (74, 81, 86), .023, .072, -19, 1.56)
                            .n("harp", 50, .015, -16, 1.26))
    yield "awaken", (Cue(2.86, -18.5, -9.5)
                     .f("drop", 0, -20, 0, .72, -4, -.14)
                     .f("sparks", .093, -27, 0, 1.13, -8, .24)
                     .n("viol", 57, .018, -21, 2.33, -.2)
                     .phrase("harp", (50, 57, 62, 69, 72, 76), .012, .125, -14, 1.84)
                     .phrase("glass", (81, 86), .791, .196, -22, 1.69))

    # Rewards and small changes: the board stays legible under a busy turn.
    yield "reward-reveal", (Cue(1.084, -20.5, -13)
                            .f("fan", .01, -19, .255, .701, 3)
                            .f("tokens", .114, -23, 0, .46, -8, .14)
                            .phrase("harp", (62, 69, 74), .012, .082, -16, .86))
    yield "reward-pick", (Cue(.801, -19.5, -14)
                          .f("token", 0, -16, pitch=3)
                          .f("tokens", .054, -25, .691, .95, -6, -.12)
                          .phrase("glass", (69, 76), .016, .077, -17, .628))
    yield "market-take", (Cue(.703, -20, -15)
                          .f("cards", 0, -16, .052, .47, 3)
                          .f("tokens", .111, -19, .556, .991, -3, .18)
                          .n("wood", 62, .144, -17, .46))
    yield "vp-gain", (Cue(1.05, -20, -12)
                      .f("glass", 0, -21, .035, .383, -4.07, .15, 5400)
                      .phrase("harp", (69, 74, 81), .013, .091, -17, .765)
                      .n("glass", 81, .154, -18, .821, -.12))
    yield "potential-change", (Cue(.57, -23, -15)
                               .f("tile", 0, -18, .224, .4, 5)
                               .f("ward", .015, -25, 0, .41, 6.52)
                               .n("wood", 62, .006, -18, .451))
    yield "status-change", (Cue(.87, -22, -13)
                            .f("drop", 0, -23, 0, .48, -7)
                            .n("harp", 57, .013, -16, .751)
                            .n("glass", 69, .101, -24, .722, .2))
    yield "rest", (Cue(1.81, -21, -10)
                   .f("fire", 0, -23, .046, .78, -4, -.17)
                   .f("sweep", .031, -27, .07, .8, -8, .13)
                   .phrase("harp", (69, 64, 62), .022, .17, -17, 1.31))
    yield "cultivate", (Cue(1.581, -20, -12)
                        .f("leaves", 0, -18, .09, 1.23, 1, -.19)
                        .f("drop", .043, -22, 0, .75, -2, .1)
                        .phrase("wood", (62, 67, 69), .019, .108, -18, .581)
                        .n("harp", 76, .365, -19, 1.13))
    yield "dice-spawn", (Cue(.621, -21, -15)
                         .f("ivory", 0, -15, .186, .427, 2)
                         .f("token", .114, -19, pitch=4, pan=.23)
                         .n("wood", 69, .048, -19, .456))
    yield "dice-roll", (Cue(.847, -20, -16)
                        .f("dice", 0, -15, .106, 1.245, 7, -.13)
                        .f("tile", .016, -18, .23, .366, 4)
                        .f("ivory", .269, -20, .178, .428, -1, .34))

    # Combat. Keep transients identifiable through the overlay's fast reveal beats.
    yield "combat-start", (Cue(1.617, -18, -12)
                           .f("drum", 0, -12, 0, 1.53, 1.83)
                           .f("clang", .056, -19, 0, .59, -5, .14, 6100)
                           .n("skin", 45, .194, -15, 1.06)
                           .n("viol", 50, .003, -19, 1.466))
    yield "pvp-initiate", (Cue(1.511, -18.5, -12)
                           .f("swoosh", 0, -19, pitch=-5, pan=-.27)
                           .f("metal", .105, -24, 0, .508, -11, .18, 6400)
                           .f("thump", .113, -14, pitch=1)
                           .phrase("skin", (50, 45, 38), .021, .119, -15, 1.1))
    yield "combat-attack", (Cue(.938, -19, -15)
                            .f("beast", 0, -18, 0, .941, 2, -.16, 5200)
                            .f("swoosh", .018, -19, pitch=-2, pan=.22)
                            .f("thump", .092, -14, 0, .792, 4)
                            .n("skin", 38, .103, -17, .68))
    yield "combat-strike", (Cue(.712, -19, -14)
                            .f("swoosh", 0, -18, pitch=5, pan=-.14)
                            .f("clang", .063, -17, 0, .476, -3, .19)
                            .f("tile", .069, -16, .21, .43, -5)
                            .n("skin", 45, .067, -14, .566))
    yield "combat-corrupt", (Cue(1.291, -20, -13)
                             .f("corruption", 0, -17, 0, 1.06, -2, top=5200)
                             .f("wind", .018, -21, .57, 1.46, -3, .13, 3500, True)
                             .phrase("viol", (51, 50), 0, .19, -19, 1.01))
    yield "combat-defeat", (Cue(1.581, -18.5, -12)
                            .f("vanish", 0, -17, 0, 1.29, -2, -.13, 6100)
                            .f("beast", .027, -23, .353, 1.17, -5, .19, 3800)
                            .n("skin", 38, .015, -14, 1.29)
                            .phrase("harp", (57, 62, 69), .188, .093, -19, 1.07))
    yield "combat-ward", (Cue(1.067, -20, -12)
                          .f("ward", 0, -19, 0, .92, -.49)
                          .f("thump", 0, -16, 0, .591, 7)
                          .n("glass", 69, .017, -21, .933))
    yield "combat-cost", (Cue(.536, -22, -16)
                          .f("tile", 0, -15, .224, .398, -2)
                          .f("tokens", .033, -23, .811, 1.13, -4, -.11)
                          .phrase("wood", (62, 57), .016, .074, -18, .36))
    yield "combat-gain", (Cue(.68, -21.5, -15)
                          .f("token", 0, -16, pitch=-2)
                          .phrase("harp", (57, 62), .009, .088, -17, .536))
    yield "combat-upgrade", (Cue(.895, -20.5, -13)
                             .f("ivory", 0, -16, .191, .446, 3, -.13)
                             .f("metal", .044, -25, 0, .411, -12, .2)
                             .phrase("wood", (57, 62, 69), .018, .081, -16, .457)
                             .n("glass", 74, .207, -22, .647))

    # Played for all participants on completion: a warm, dignified resolution.
    yield "victory", (Cue(4.67, -18, -9.5)
                      .f("drum", 0, -15, 0, 1.75, 1.83)
                      .f("ward", .077, -24, pitch=-.49)
                      .f("chimes", .67, -29, 0, 1.35, -10, .27)
                      .n("viol", 38, .002, -18, 3.93, -.09)
                      .n("viol", 57, .071, -21, 3.55, .21)
                      .phrase("harp", CALL, .018, .25, -14, 2.2)
                      .phrase("glass", (81, 84, 88), .276, .25, -24, 2.25)
                      .phrase("harp", (74, 72, 69), 1.516, .25, -16, 2.08)
                      .n("harp", 50, 2.267, -15, 2.29)
                      .n("glass", 74, 2.279, -22, 2.28))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("names", nargs="*")
    parser.add_argument("--out", type=Path, default=DEST / "sfx" / "lantern")
    args = parser.parse_args()
    Cue.source = args.source
    for name, cue in arrange():
        if not args.names or name in args.names:
            cue.render(args.out / f"{name}.mp3")
