"""Remake the text of an old-frame hero card back.

The six heroes still use the old frame (see README: tools/hex_render.py needs the old editor repo and a
pinned art image, which the heroes do not have). This tool changes only the text of an existing back:
it erases the printed class name and description and paints the new ones with the generator's own
text painter (hex_generate.back_text: same fonts, positions and wrap).

  python hero_back_text.py <in.png> <out.png> <Class Name> <description> [<erased-only.png>]

Run it on BOTH references/hex_bases/<Hero>/back-base.png and final-back.png (the editor redraws
final-back from back-base), remake final-back-preview.png (696 x 604), and copy final-back.png to
assets/exports/hex-spirits/<Hero>_back.png. Always start from an untouched copy of the image
(2026-11-28: ~/ArcSpiritsArt/_backup_2026-11-28_hero-backs/). A description that wraps to a 5th line
gets an indented last line: lower CLASS_DESC visual_pt in a copy of the kit manifest (98 pt fits 4 lines).
Needs numpy, scipy and Pillow (~/niji-batch/.venv has them).
"""
import os, sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import hex_generate as hg  # noqa: E402

KIT = os.environ.get('HEX_KIT') or os.path.expanduser('~/ArcSpiritsArt/references/hex_template')
CW, CH = hg.CW, hg.CH

def text_zone():
    """Card pixels where the old frame may print the class name and the description."""
    yy, xx = np.mgrid[0:CH, 0:CW]
    title = (xx >= 300) & (xx <= 1500) & (yy >= 1110) & (yy <= 1330)
    yb = yy + 21.0  # description rows (hex_generate.back_text wrap bounds), with a margin
    left = np.where(yb > 1960, np.maximum(540, 1091 + (yb - 1923) * 0.58 + 80), 540) - 30   # 540: the text starts under the title since the class icon is gone (before: 957, beside the icon)
    right = np.minimum(2250, 2790 - (yb - 1210) * 0.5795 - 235) + 40
    desc = (yy >= 1360) & (yy <= 2260) & (xx >= left) & (xx <= right)
    return title, desc

def text_mask(rgb):
    r, g, b = [rgb[..., i].astype(np.int32) for i in range(3)]
    title_zone, desc_zone = text_zone()
    magenta = (r > 120) & (b > 140) & (g < 120) & (r - g > 70) & (b - g > 90)
    mx, mn = np.maximum(np.maximum(r, g), b), np.minimum(np.minimum(r, g), b)
    white = (mn > 95) & (mx - mn < 80)
    def glyphs(m, max_h, max_w):
        lab, n = ndi.label(m)
        if not n: return m
        keep = np.zeros(n + 1, bool)
        for i, sl in enumerate(ndi.find_objects(lab), 1):
            h, w = sl[0].stop - sl[0].start, sl[1].stop - sl[1].start
            keep[i] = h <= max_h and w <= max_w
        return keep[lab]
    t = glyphs(magenta & title_zone, 260, 400)
    d = glyphs(white & desc_zone, 170, 260)
    return ndi.binary_dilation(t, iterations=7) | ndi.binary_dilation(d, iterations=6)

def fill(rgb, mask, sigma=22):
    """Normalised convolution: every erased pixel takes the blurred colour of the kept pixels around it."""
    valid = (~mask).astype(np.float32); out = rgb.astype(np.float32).copy()
    w = ndi.gaussian_filter(valid, sigma)
    for c in range(3):
        f = ndi.gaussian_filter(out[..., c] * valid, sigma) / np.maximum(w, 1e-4)
        out[..., c] = np.where(mask, f, out[..., c])
    return out

def remake(src, dst, class_name, desc, debug=None):
    im = Image.open(src).convert('RGBA'); a = np.asarray(im)
    assert im.size == (CW, CH), im.size
    mask = text_mask(a[..., :3])
    clean = np.dstack([np.clip(fill(a[..., :3], mask), 0, 255).astype(np.uint8), a[..., 3]])
    base = Image.fromarray(clean, 'RGBA')
    if debug: base.save(debug)
    text, _ = hg.back_text(KIT, {'awakenType': None, 'className': class_name, 'classDesc': desc}, icon=False)   # no class icon on a hero (Michael, 1 December 2026): the text takes the full width, as on an arcane back
    # keep the card's own alpha: text never paints outside the card
    ta = np.asarray(text).copy(); ta[..., 3] = (ta[..., 3].astype(np.float32) * (a[..., 3] / 255.0)).astype(np.uint8)
    base.alpha_composite(Image.fromarray(ta, 'RGBA'))
    base.save(dst)
    return int(mask.sum())

if __name__ == '__main__':
    print(remake(sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5] if len(sys.argv) > 5 else None))
