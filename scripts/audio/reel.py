"""Render a listening reel and cue sheet from shipped MP3s; no raw takes required."""

import argparse
from pathlib import Path

import numpy as np
import soundfile as sf

from studio import DEST, RATE, LOOP, loudness, master, samples, write_mp3

# One example path, in 8-bar excerpts. Each hit is placed by hand; a score-only
# variant lets reviewers compare the music and the foreground independently.
SEQUENCE = [
    ("menu", "The Last Lantern · Title", [(2.4, "ui-hover"), (3.15, "ui-click"),
                                         (5.65, "ui-back"), (10.5, "game-start")]),
    ("navigation", "Threads on a Map · Navigation", [(1.7, "nav-hover"), (2.6, "nav-lock"),
         (4.2, "nav-unlock"), (7.5, "nav-reveal")]),
    ("valley", "Wind Between Worlds · Uncharted", [(1.8, "phase-advance"),
         (4.9, "dice-spawn"), (6.8, "dice-roll"), (10.9, "realm-enter")]),
    ("plains", "A Sea of Grass · Great Plains", [(3.5, "rest"), (7.3, "potential-change"),
                                               (11.54, "combat-start")]),
    ("plains-battle", "The Green Hunt · Plains battle", [(1.9, "combat-attack"),
         (3.4, "combat-ward"), (5.8, "combat-strike"), (8.8, "combat-defeat")]),
    ("sanctuary", "A Mirror of Rain · Spirit Sanctuary", [(2.5, "summon-draw"),
         (4.1, "summon-discard"), (6.15, "summon-pick"), (6.57, "summon-impact")]),
    ("sanctuary-battle", "Rings on the Water · Sanctuary battle",
         [(1.8, "combat-cost"), (3.6, "combat-gain"), (6.6, "combat-upgrade"),
          (9.2, "reward-reveal"), (10.3, "reward-pick")]),
    ("forest", "The Ember Grove · Mystical Forest", [(1.7, "cultivate"),
         (4.8, "market-take"), (7.05, "vp-gain"), (11.45, "pvp-initiate")]),
    ("forest-battle", "The Cinder Fox · Forest battle", [(2.2, "combat-strike"),
         (4.35, "combat-corrupt"), (6.35, "status-change"), (9, "combat-defeat")]),
    ("abyss", "Below the Violet Gate · Arcane Abyss", [(2.2, "error"),
         (4.87, "awaken"), (10.96, "combat-start")]),
    ("abyss-battle", "The Gate Remembers · Abyss battle", [(1.6, "dice-roll"),
         (3.2, "combat-attack"), (4.62, "combat-ward"), (6.5, "combat-strike"),
         (8.25, "combat-defeat"), (10.4, "vp-gain")]),
    ("interlude", "Gathering Light · Interlude", [(1.15, "round-start"), (9.75, "victory")]),
]


def stamp(seconds):
    return f"{int(seconds) // 60}:{seconds % 60:05.2f}"


def load(kind, name):
    y, sr = sf.read(DEST / kind / "lantern" / f"{name}.mp3", always_2d=True, dtype="float32")
    assert sr == RATE
    return y


def render(folder):
    folder.mkdir(parents=True, exist_ok=True)
    mix = np.zeros((samples(147), 2), dtype=np.float32)
    hits = np.zeros_like(mix)
    sheet = ["# Lanterns at the Rift · Arc Spirits", "",
             "An accelerated tour through all 12 cues and 38 effects. Each excerpt lasts",
             "eight bars. The player mix and music-only reel share the same timeline.",
             "Times mark the start of the transition, not the peak of the fade.", "",
             "| Time | Setting | Sound effects |", "| --- | --- | --- |"]
    used = set()
    for idx, (cue, title, cues) in enumerate(SEQUENCE):
        start = idx * 12
        at = samples(start)
        y = load("music", cue)
        segment = y[(at + np.arange(samples(13.5))) % samples(LOOP)]
        pos = np.arange(len(segment)) / RATE
        incoming = np.sin(np.minimum(1, pos / (1.5 if idx else .18)) * np.pi / 2)
        outgoing = np.cos(np.clip((pos - 12) / 1.5, 0, 1) * np.pi / 2)
        mix[at:at + len(pos)] += segment * (incoming * outgoing * .4)[:, None]
        for dt, name in cues:
            used.add(name)
            fx = load("sfx", name)
            i = at + samples(dt)
            hits[i:i + len(fx)] += fx * .56 * (.4 if "hover" in name else .8 if name == "game-start" else 1)
        listing = " · ".join(f"{stamp(start + dt)} {name}" for dt, name in cues)
        sheet.append(f"| {stamp(start)} | {title} | {listing} |")
    assert used == {p.stem for p in (DEST / "sfx" / "lantern").glob("*.mp3")}
    write_mp3(folder / "Lanterns-at-the-Rift.mp3", master(mix + hits, -16.4, -2.6), 192)
    write_mp3(folder / "Score-only.mp3", master(mix[:-samples(1.5)], -17, -2.6), 192)
    sheet += ["", "## Isolated Foley and spells", "", "| Time | Effect |", "| --- | --- |"]
    pos, parts = 0, []
    for name in sorted(used):
        fx = load("sfx", name)
        sheet.append(f"| {stamp(pos / RATE)} | {name} |")
        parts.extend((fx, np.zeros((samples(.68), 2))))
        pos += len(fx) + samples(.68)
    write_mp3(folder / "Effects-only.mp3", np.concatenate(parts), 192)
    (folder / "CUE-SHEET.md").write_text("\n".join(sheet) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    render(parser.parse_args().folder)
