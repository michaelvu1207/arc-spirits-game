#!/usr/bin/env python3
"""Make the small icons that hex_generate.py prints inside the class text (inline_icons/*.png).

    python make_inline_icons.py [<icons folder>]     default ~/ArcSpiritsArt/references/icons

The dice icons are a die face without its number: the number of the "Side 1" face is painted over with the
die's own texture (masked blur). The other icons are the game icons, trimmed and made square. Written on
1 December 2026 (Michael: "can you use custom icons instead of text? like Spirit Augment should be the ? spirit
augment, basic attack dice should show the picture of a face"; "improve the print pipeline to support this").
Needs numpy and Pillow, like hex_generate.py.
"""
import os, sys
import numpy as np
from PIL import Image, ImageFilter

SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/ArcSpiritsArt/references/icons')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'inline_icons')
S = 256   # stored size; the text is about 100 px high on the card

def square(im):
    im = im.convert('RGBA'); bb = im.getchannel('A').point(lambda a: 255 if a > 8 else 0).getbbox() or (0, 0, im.width, im.height)
    im = im.crop(bb); n = max(im.size); cv = Image.new('RGBA', (n, n), (0, 0, 0, 0)); cv.paste(im, ((n - im.width) // 2, (n - im.height) // 2))
    return cv.resize((S, S), Image.Resampling.LANCZOS)

def blank_die(path):
    """The die face with its number removed: pixels of the number (white fill, black outline) in the middle are
    replaced by a masked blur of the rest of the face."""
    im = Image.open(path).convert('RGBA'); a = np.asarray(im, np.float32); h, w = a.shape[:2]
    lum = a[..., :3].mean(-1); yy, xx = np.mgrid[0:h, 0:w]
    mid = (xx > w * 0.25) & (xx < w * 0.75) & (yy > h * 0.15) & (yy < h * 0.85)
    m = mid & (lum > 165)   # the white fill of the number; its black outline is within ~20 px of it
    m = np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(45)), np.float32) / 255
    keep = (1 - m) * (a[..., 3] / 255)
    def box(x, r, ax):   # box blur of radius r along one axis (edges padded)
        x = np.pad(x, [(r + 1, r)] if x.ndim == 1 else [((r + 1, r) if i == ax else (0, 0)) for i in range(x.ndim)], mode='edge')
        c = np.cumsum(x, axis=ax); n = 2 * r + 1
        return (np.take(c, range(n, c.shape[ax]), axis=ax) - np.take(c, range(0, c.shape[ax] - n), axis=ax)) / n
    def blur(x, r):      # three box blurs = near-gaussian
        r = max(1, int(r / 1.7))
        for _ in range(3): x = box(box(x, r, 0), r, 1)
        return x
    out = a.copy()
    for r in (12, 30, 80):   # fill from near to far
        k = blur(keep, r)
        for c in range(3):
            f = blur(a[..., c] * keep, r) / np.maximum(k, 1e-4)
            out[..., c] = np.where((m > 0) & (k > 0.05), f, out[..., c])
        if (k[m > 0] > 0.05).all(): break
    out[..., :3] = a[..., :3] * (1 - m[..., None]) + out[..., :3] * m[..., None]
    return rim(square(Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), 'RGBA')))

def rim(im, width=10):
    """A light rim around the icon, so a dark die face reads on the dark text panel."""
    a = im.getchannel('A'); inner = a.filter(ImageFilter.MinFilter(2 * width + 1))
    ring = Image.new('RGBA', im.size, (245, 232, 236, 255)); ring.putalpha(a)
    body = im.copy(); body.putalpha(inner)
    ring.alpha_composite(body); return ring

P = lambda *p: os.path.join(SRC, *p)
ICONS = {
    'augment': lambda: square(Image.open(P('icon_pool', 'Any Spirit Augment.png'))),
    'basic_die': lambda: blank_die(P('icon_pool', 'Basic Attack - Side 1.png')),
    'arcane_die': lambda: blank_die(P('icon_pool', 'Arcane Attack - Side 1.png')),
    'exalted_die': lambda: blank_die(P('icon_pool', 'Exalted Attack - Side 1.png')),
    'enchanted_die': lambda: blank_die(P('icon_pool', 'Enchanted Attack.png')),
    'vp': lambda: square(Image.open(P('icon_pool', 'victory_point.png'))),
    'broken_barrier': lambda: square(Image.open(P('icon_pool', 'broken_barrier.png'))),
    'fire_rune': lambda: square(Image.open(P('runes', 'Fire Rune.png'))),
    'forest_rune': lambda: square(Image.open(P('runes', 'Plant Rune.png'))),
    'mountain_rune': lambda: square(Image.open(P('runes', 'Mountain Rune.png'))),
    'water_rune': lambda: square(Image.open(P('runes', 'Water Rune.png'))),
    'sun_rune': lambda: square(Image.open(P('runes', 'Sun Rune.png'))),
    'moon_rune': lambda: square(Image.open(P('runes', 'Moon Rune.png'))),
    'any_rune': lambda: square(Image.open(P('runes', 'Any basic rune.png'))),
}
if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for name, make in ICONS.items():
        make().save(os.path.join(OUT, name + '.png'), optimize=True); print(name)
