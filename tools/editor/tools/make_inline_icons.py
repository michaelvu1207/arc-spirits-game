#!/usr/bin/env python3
"""Make the small icons that hex_generate.py prints inside the class text (inline_icons/*.png).

    python make_inline_icons.py [<icons folder>]     default ~/ArcSpiritsArt/references/icons

Two sources:
- inline_icons/svg/*.svg: icons drawn for this purpose (the four attack dice, the Spirit Augment, VP, the Broken
  Barrier). Edit the SVG, run this tool, and the PNG of the same name is remade.
- the rune pictures of the game (<icons folder>/runes), trimmed and made square, so a rune in the text is the same
  picture as in the awaken cost on the same card.

History: 1 December 2026, Michael: "can you use custom icons instead of text?"; then "can you remake all these
icons? some of them like the dice have weird white outlines. you should redesign svgs for the attack dice and make
them look cooler". The first dice were the game's die faces with the number painted out and a white rim; they are
now drawn as SVG (a die face in the die's colours with a sword, dark outline).
Then: "these icons are wayy to cute/curvy. match the style of our origin icons. and have them look more like league
of legends icons": flat facets in three tones and straight edges like references/icons/origins_new/*.svg, a dark
field with a coloured frame and a bright blade.
Needs Pillow and cairosvg (cairosvg needs the cairo library: on macOS `brew install cairo` and
DYLD_FALLBACK_LIBRARY_PATH=/opt/homebrew/lib).
"""
import glob, io, os, sys
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/ArcSpiritsArt/references/icons')
OUT = os.path.join(HERE, 'inline_icons')
S = 256   # stored size; the text is about 100 px high on the card

def square(im):
    im = im.convert('RGBA'); bb = im.getchannel('A').point(lambda a: 255 if a > 8 else 0).getbbox() or (0, 0, im.width, im.height)
    im = im.crop(bb); n = max(im.size); cv = Image.new('RGBA', (n, n), (0, 0, 0, 0)); cv.paste(im, ((n - im.width) // 2, (n - im.height) // 2))
    return cv.resize((S, S), Image.Resampling.LANCZOS)

RUNES = {'fire_rune': 'Fire Rune.png', 'forest_rune': 'Plant Rune.png', 'mountain_rune': 'Mountain Rune.png', 'water_rune': 'Water Rune.png',
         'sun_rune': 'Sun Rune.png', 'moon_rune': 'Moon Rune.png', 'any_rune': 'Any basic rune.png'}

# The icons of the location actions, as printed on the Spirit World locations (icon_pool.json: icon_guide_name "Cultivate" = activate,
# "Rest" = rare_search_artifact). They stand in the trigger label of a location action (text_labels.json "icons").
LOCATIONS = {'cultivate': 'activate.png', 'rest': 'rare_search_artifact.png',
             'spirit_world_summon': 'spirit_world_summon.png', 'arcane_abyss_summon': 'abyss_sealed_summon.png'}   # the two Summon labels (Michael, 1 December 2026)

if __name__ == '__main__':
    import cairosvg
    for f in sorted(glob.glob(os.path.join(OUT, 'svg', '*.svg'))):
        name = os.path.basename(f)[:-4]; png = cairosvg.svg2png(url=f, output_width=S, output_height=S)
        Image.open(io.BytesIO(png)).convert('RGBA').save(os.path.join(OUT, name + '.png'), optimize=True); print(name, '(svg)')
    for name, file in RUNES.items():
        p = os.path.join(SRC, 'runes', file)
        if not os.path.exists(p): print(name, 'SKIPPED: no', p); continue
        square(Image.open(p)).save(os.path.join(OUT, name + '.png'), optimize=True); print(name, '(game art)')
    for name, file in LOCATIONS.items():
        p = os.path.join(SRC, 'icon_pool', file)
        if not os.path.exists(p): print(name, 'SKIPPED: no', p); continue
        im = Image.open(p).convert('RGBA'); im = im.crop(im.getchannel('A').point(lambda v: 255 if v > 8 else 0).getbbox() or (0, 0, im.width, im.height))
        im = square(im) if abs(im.width - im.height) < 0.15 * im.height else im.resize((round(S * im.width / im.height), S), Image.Resampling.LANCZOS)   # a wide picture (the two Summon icons) keeps its shape: a label icon is fitted by height
        im.save(os.path.join(OUT, name + '.png'), optimize=True); print(name, '(game art)', im.size)
