#!/usr/bin/env python3
"""Hex spirit generator: the Figma design (file "ARC SPIRITS DESIGN (LATEST)", page "Hex Spirits") rebuilt in code.

    python hex_generate.py --spec spec.json

The fixed parts of the frame (borders, rim glow, outline texture, Arcane Fill panels, paint strokes, origin icons,
non-arcane ring) were exported from Figma once into <workspace>/references/hex_template/ (the "template kit").
This script adds what changes per spirit: the art (placed like the art editor, with the Figma blurs), the name and
its plate (sized to the name), the class / rune icons, the back text, and the outline colour (Difference blend,
base colour chosen from the art, as in Figma).

spec = { "template": "arcane" | "non-arcane", "origin": "Fire" | ... , "side": "front" | "back", "name": "...",
         "art": "/abs/art.png", "transform": {scale,x,y,flip} | null,
         "classes": [{"name","icon": "/abs" | null, "special": bool}], "runes": [["/abs", ...], ...],
         "awakenType": "text" | "rune_cost" | null, "awakenText": str | null, "className": str | null, "classDesc": str,
         (an arcane front with a classDesc shows that text under the raised name instead of the class icons;
          "frame": "soft" makes the variation with the quieter frame, see soft_frame)
         "kit": "/abs/references/hex_template", "out": "/abs/out.png", "preview": "/abs/out-preview.png" }
Words of the class text named in inline_icons.json are printed as icons (inline_icons/*.png, made by make_inline_icons.py).
"""
import argparse, json, math, os, re, sys
import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

CW, CH = 2784, 2414
OX, OY = 110, 298            # card origin inside the old 3000 x 3000 PSD canvas (back text styles use PSD coordinates)
BACKING = (26, 26, 26)
BLUR_K = 0.5                 # Figma blur radius -> gaussian sigma
DIFF_TARGET = {'Fire': (180, 41, 41), 'Mountain': (150, 155, 165), 'Water': (45, 110, 200)}   # Difference-blend origins
NO_CORNER = {'Heroes'}       # colour sets without the origin corner (Michael, 1 December 2026: "the heros shouldn't have an origin icon, i would get rid of the origin corner")
FIXED_BASE = {'Forest': (116, 138, 56), 'Sun': (242, 184, 28), 'Moon': (16, 16, 26), 'Eclipse': (58, 34, 92), 'Heroes': (190, 208, 232)}  # Normal-blend origins; Heroes = the silver / pale blue of the old hero frame's rim (Michael, 1 December 2026: heroes "styled like the arcane spirits")
NAME_STYLE = {'left': 656.409066055798, 'baseline': 2072.4574923083997, 'visual_pt': 181.87399314424766}
NAME_COLOUR = (242, 242, 242)
HEX_INCHES = 2.54            # printed width of a hex, point to point (print-hex-spirits/README.md)
BODY_PT = 8.0                # the one size of the body text on a back (Michael, 1 December 2026: "we have to make the font
                             # bigger. we should have 1 consistent size", then "i like 8pt"). It never shrinks: a text that
                             # does not fit is reported in "warnings" and must be shortened.
BODY_PX = BODY_PT / 72 * CW / HEX_INCHES
WARNINGS = []
RUNE_SLOTS = [(1048, 419), (1373, 413), (714, 414), (1698, 408)]  # 4th slot (2026-11-14): Sun spirits that cost 4 runes
FRONT_UP = 300               # arcane front with a class description (2026-11-30): the name sits this much higher
FRONT_UP_STEPS = 2           # ... and, since 3 December 2026, up to this many body lines higher still, only as far as the
                             # card's own text needs (Michael: "can you bring up the name plate so another line can be
                             # displayed?", then "the name plate should be dynamically positioned"). A short text keeps the
                             # name at FRONT_UP; a text that still runs off at the highest position is drawn there and warned.
FRONT_TEXT = {'size': 100.0, 'tight': 90.0, 'min': 76.0, 'leading': 1.16, 'pad': 65, 'padr': 60, 'boxgap': 55, 'bottom': 2240, 'flourish_y': 1786, 'flourish_min': 820, 'text_y': 1840, 'fill': (246, 236, 236, 255), 'shade': 0.5}


# ---------------------------------------------------------------- small helpers
def f32(im):
    return np.asarray(im.convert('RGBA'), dtype=np.float32) / 255.0

def layer(kit, folder, name, offsets):
    """A kit layer as a full-card float RGBA array (straight alpha)."""
    out = np.zeros((CH, CW, 4), np.float32)
    off = offsets.get(folder, {}).get(name)
    if off is None:
        return out
    a = f32(Image.open(os.path.join(kit, folder, name + '.png')))
    x, y = off; h, w = a.shape[:2]
    out[y:y + h, x:x + w] = a[:CH - y, :CW - x]
    return out

ORIGIN_CENTRE = {'arcane': (928, 2140), 'non-arcane': (872, 2195)}   # the middle of the origin corner box on each kit
def origin_icon_layer(kit, folder, offsets):
    """The origin icon, moved so that its drawn part is centred in the corner box: the same margin above and below,
    and left and right (Michael, 2 December 2026: "make sure the origin icons are properly positioned in this corner
    with balanced margins on all sides around the icon"). The kit's own offset put it against the box's top line."""
    out = np.zeros((CH, CW, 4), np.float32)
    off = offsets.get(folder, {}).get('origin_icon'); centre = ORIGIN_CENTRE.get(folder.split('/')[0])
    if off is None: return out
    im = Image.open(os.path.join(kit, folder, 'origin_icon.png')).convert('RGBA'); x, y = off
    bb = im.getchannel('A').point(lambda v: 255 if v > 40 else 0).getbbox()
    if centre and bb:
        x = int(round(centre[0] - (bb[0] + bb[2]) / 2)); y = int(round(centre[1] - (bb[1] + bb[3]) / 2))
    a = f32(im); h, w = a.shape[:2]
    out[y:y + h, x:x + w] = a[:CH - y, :CW - x]
    return out

def over(dst, src, opacity=1.0):
    """Normal blend of a straight-alpha RGBA layer onto an opaque RGB canvas."""
    a = src[..., 3:4] * opacity
    return dst * (1 - a) + src[..., :3] * a

def blend(dst, src, mode, opacity=1.0):
    a = src[..., 3:4] * opacity; s = src[..., :3]
    if mode == 'difference':
        r = np.abs(dst - s)
    elif mode == 'hard_light':
        r = np.where(s <= 0.5, dst * 2 * s, 1 - (1 - dst) * (1 - (2 * s - 1)))
    else:
        r = s
    return dst * (1 - a) + r * a

def poly_alpha(points, ox, oy, ss=4):
    """Anti-aliased polygon coverage (card coordinates), as a full-card float array."""
    xs = [p[0] + ox for p in points]; ys = [p[1] + oy for p in points]
    x0, y0 = int(np.floor(min(xs))) - 2, int(np.floor(min(ys))) - 2
    x1, y1 = int(np.ceil(max(xs))) + 2, int(np.ceil(max(ys))) + 2
    im = Image.new('L', ((x1 - x0) * ss, (y1 - y0) * ss), 0)
    ImageDraw.Draw(im).polygon([((x - x0) * ss, (y - y0) * ss) for x, y in zip(xs, ys)], fill=255)
    im = im.resize((x1 - x0, y1 - y0), Image.Resampling.BOX)
    out = np.zeros((CH, CW), np.float32)
    a = np.asarray(im, np.float32) / 255
    cx0, cy0 = max(0, x0), max(0, y0); cx1, cy1 = min(CW, x1), min(CH, y1)
    out[cy0:cy1, cx0:cx1] = a[cy0 - y0:cy1 - y0, cx0 - x0:cx1 - x0]
    return out

def contain(path, size, white=False):
    im = Image.open(path).convert('RGBA'); k = min(size / im.width, size / im.height)
    im = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.Resampling.LANCZOS)
    if white:
        w = Image.new('RGBA', im.size, (255, 255, 255, 255)); w.putalpha(im.getchannel('A')); im = w
    cv = Image.new('RGBA', (size, size), (0, 0, 0, 0)); cv.paste(im, ((size - im.width) // 2, (size - im.height) // 2)); return cv

def paste_layer(img, x, y):
    out = np.zeros((CH, CW, 4), np.float32); a = f32(img); h, w = a.shape[:2]
    sx0, sy0 = max(0, -x), max(0, -y); dx0, dy0 = max(0, x), max(0, y)
    w2, h2 = min(w - sx0, CW - dx0), min(h - sy0, CH - dy0)
    if w2 > 0 and h2 > 0: out[dy0:dy0 + h2, dx0:dx0 + w2] = a[sy0:sy0 + h2, sx0:sx0 + w2]
    return out


# ---------------------------------------------------------------- art
def place_art(spec, fill=False):
    """Art on the card exactly as the art editor / old renderer places it: cover-fit, then scale and offset."""
    art = Image.open(spec['art']).convert('RGBA'); t = spec.get('transform') or {}
    k = max(CW / art.width, CH / art.height) * float(t.get('scale', 1) or 1)
    sw, sh = max(1, round(art.width * k)), max(1, round(art.height * k))
    ax = round(1502 - OX + float(t.get('x', 0) or 0) - sw / 2); ay = round(1505 - OY + float(t.get('y', 0) or 0) - sh / 2)
    a = art.resize((sw, sh), Image.Resampling.LANCZOS)
    if t.get('flip'): a = a.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    cv = Image.new('RGBA', (CW, CH), BACKING + (255,))
    if fill and (ax > 0 or ay > 0 or ax + sw < CW or ay + sh < CH):
        # the art does not reach every edge of the card: behind it the same art, cover-fit and blurred, and the placed
        # art fades into that over its last 120 px, so no bare backing and no hard edge shows
        k0 = max(CW / art.width, CH / art.height); b = art.resize((round(art.width * k0) + 1, round(art.height * k0) + 1), Image.Resampling.BILINEAR)
        cv.paste(b.crop(((b.width - CW) // 2, (b.height - CH) // 2, (b.width - CW) // 2 + CW, (b.height - CH) // 2 + CH)).filter(ImageFilter.GaussianBlur(45)))
        fm = Image.new('L', (CW, CH), 0); ImageDraw.Draw(fm).rectangle((ax + 70 if ax > 0 else -200, ay + 70 if ay > 0 else -200, ax + sw - 70 if ax + sw < CW else CW + 200, ay + sh - 70 if ay + sh < CH else CH + 200), fill=255)
        layer_a = Image.new('RGBA', (CW, CH), (0, 0, 0, 0)); layer_a.paste(a, (ax, ay)); al = ImageChops.multiply(layer_a.getchannel('A'), fm.filter(ImageFilter.GaussianBlur(35))); layer_a.putalpha(al)
        cv.alpha_composite(layer_a)
    else: cv.alpha_composite(a, (ax, ay)) if ax >= 0 and ay >= 0 else cv.paste(a, (ax, ay), a)
    return cv.convert('RGB')

def gblur(im, radius):
    return im.filter(ImageFilter.GaussianBlur(radius * BLUR_K))

def progressive_blur(im, y0=1500, y1=2414, radius=60, steps=6):
    """Figma progressive layer blur: no blur above y0, growing to `radius` at y1."""
    top = max(0, y0 - int(radius * 2)); crop = im.crop((0, top, CW, CH))
    levels = [np.asarray(crop, np.float32)] + [np.asarray(gblur(crop, radius * i / steps), np.float32) for i in range(1, steps + 1)]
    ys = np.arange(top, CH, dtype=np.float32); t = np.clip((ys - y0) / (y1 - y0), 0, 1) * steps
    lo = np.floor(t).astype(int); hi = np.minimum(lo + 1, steps); f = (t - lo)[:, None, None]
    L = np.stack(levels); rows = np.arange(len(ys))
    res = L[lo, rows] * (1 - f) + L[hi, rows] * f
    out = np.asarray(im, np.float32).copy(); out[top:] = res
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))


# ---------------------------------------------------------------- text
def load_font(kit, file, size):
    return ImageFont.truetype(os.path.join(kit, 'fonts', file), size=max(8, int(round(size))))

def name_mask(kit, text):
    """The spirit name in Opsilon Italic with its soft glow (same as the Figma name layers). Returns an 'L' image."""
    GLOW, SOFTEN, HALO, FITW = 7.0, 1.0, 0.70, 2100.0
    left, baseline, size = NAME_STYLE['left'], NAME_STYLE['baseline'], NAME_STYLE['visual_pt']
    font = load_font(kit, 'Opsilon-Italic.ttf', size); sc = ImageDraw.Draw(Image.new('RGBA', (1, 1)))
    tb = sc.textbbox((0, 0), text, font=font, anchor='ls'); tw = tb[2] - tb[0]
    if tw > FITW: WARNINGS.append(f'the name is wider than its place on the front ({round(tw)} px; {round(FITW)} fit)')   # a name is never shrunk (Michael, 1 December 2026: "never shrink the spirit name titles")
    tb = sc.textbbox((left, baseline), text, font=font, anchor='ls'); pad = int(round(GLOW * 3)) + 16
    lx0, ly0, lx1, ly1 = int(tb[0]) - pad, int(tb[1]) - pad, int(tb[2]) + pad, int(tb[3]) + pad
    lay = Image.new('RGBA', (max(1, lx1 - lx0), max(1, ly1 - ly0)), (0, 0, 0, 0))
    ImageDraw.Draw(lay).text((left - lx0, baseline - ly0), text, font=font, fill=(255, 255, 255, 255), anchor='ls')
    ha = lay.getchannel('A').filter(ImageFilter.GaussianBlur(radius=GLOW)).point(lambda p: int(p * HALO))
    halo = Image.new('RGBA', lay.size, (255, 255, 255, 0)); halo.putalpha(ha)
    return Image.alpha_composite(halo, lay.filter(ImageFilter.GaussianBlur(radius=SOFTEN))).getchannel('A')

def wrap_text(draw, text, font, max_width):
    lines = []
    for para in (text or '').replace('\r\n', '\n').replace('\r', '\n').split('\n'):
        cur = ''
        for word in para.split(' '):
            test = word if not cur else f'{cur} {word}'
            if draw.textlength(test, font=font) > max_width and cur: lines.append(cur); cur = word
            else: cur = test
        if cur or not lines: lines.append(cur)
    return lines

def back_text(kit, spec, icon=True):
    """The back's text exactly as on the Figma backs: awaken header + requirement, class name, class description.
    Returns (RGBA image of the card, bottom of the awaken text in card px or None)."""
    man = json.load(open(os.path.join(kit, 'back_overlay', 'manifest.json'))); styles = man['type_styles']
    st = lambda n: next(s for s in styles if s.get('name') == n)
    cv = Image.new('RGBA', (3000, 3000), (0, 0, 0, 0)); awb = None; aw = spec.get('awakenType')
    if aw:
        tf = 'T01_L01_to_awaken.png' if aw == 'text' else 'T00_L00_DISCARD_to_awaken.png'
        T0 = next(x for x in man['static_types'] if x['file'] == tf)
        cv.alpha_composite(Image.open(os.path.join(kit, 'back_overlay', tf)).convert('RGBA'), (T0['bbox'][0], T0['bbox'][1])); awb = 719
        if aw == 'text' and (spec.get('awakenText') or '').strip():
            s = st('REQUIREMENT'); x1, y1, x2, y2 = s['box_bounds']; width, height = x2 - x1, y2 - y1
            size = BODY_PX; lead = float(s.get('auto_leading') or 1.2); fill = tuple(s['fill'])   # the one body size; it never shrinks
            sc = ImageDraw.Draw(Image.new('RGBA', (1, 1))); text = spec['awakenText'].lstrip()
            font = load_font(kit, 'Lato-Regular.ttf', size); lines = wrap_text(sc, text, font, width)
            if len(lines) * size * lead > height + 4: WARNINGS.append(f'awaken text leaves its panel ({len(lines)} lines; {int((height + 4) // (size * lead))} fit)')
            l = Image.new('RGBA', (3000, 3000), fill[:3] + (0,)); d = ImageDraw.Draw(l)
            for i, line in enumerate(lines): d.text((x1 + width / 2, y1 + i * size * lead), line, font=font, fill=fill, anchor='mt')
            bb = l.getchannel('A').getbbox()
            if bb: awb = bb[3] - OY
            cv.alpha_composite(l)
    if spec.get('className'):
        s = st('CLASS_NAME'); size = float(s['visual_pt']); font = load_font(kit, 'Opsilon-Regular.ttf', size); text = spec['className'].upper()
        bbox = s['bbox']; max_w = max(8, int(bbox[2]) - int(bbox[0])); tw = ImageDraw.Draw(Image.new('RGBA', (1, 1))).textbbox((0, 0), text, font=font)[2]
        if float(s['left']) - OX + tw > 2300: WARNINGS.append(f'the title is wider than its bar on the back ({round(tw)} px)')   # one size for every title: it is never shrunk (Michael, 1 December 2026)
        ImageDraw.Draw(cv).text((float(s['left']), float(s['baseline'])), text, font=font, fill=tuple(s['fill']), anchor='ls')
        desc = (spec.get('classDesc') or '').strip()
        if desc:
            s = st('CLASS_DESC'); fill = tuple(s['fill'][:4]); size = float(spec.get('classDescPx') or BODY_PX)   # one fixed size, never shrunk (classDescPx: another size, for samples)
            TL = 957 if icon else 540   # left edge of the text: right of the class icon, or (no icon) inside the frame under the title
            corner = spec.get('origin') not in NO_CORNER
            def edges(yb):   # wrap inside the hex, beside the class icon and right of the origin corner (no corner: along the hex's inner border)
                left = (max(TL, 1091 + (yb - 1923) * 0.58 + 80) if yb > 1960 else TL) if corner else max(TL, 157 + OX + (yb - OY - 1207) * 0.577 + FRONT_TEXT['pad'])
                return left, min(2250, 2790 - (yb - 1210) * 0.5795 - 185 - 50)
            lines, lh = class_lines(kit, desc, size, 1408, edges)   # one fixed size: no shrinking; a text that does not fit is reported
            y = 1408 + len(lines) * lh
            if y > 2235: WARNINGS.append(f'class text runs off the card ({len(lines)} lines)')
            elif corner and any(lft > TL for lft, _, _ in lines): WARNINGS.append(f'class text runs beside the origin icon ({len(lines)} lines; 3 fit)')
            draw_class_lines(cv, kit, lines, size, fill, OX, OY - 21)
    return cv.crop((OX, OY, OX + CW, OY + CH)), awb


# ---------------------------------------------------------------- icons inside the class text
# Words of the class text printed as an icon (inline_icons.json: rules and icon size; inline_icons/*.png: the icons,
# made by make_inline_icons.py). Michael, 1 December 2026: "can you use custom icons instead of text? like Spirit
# Augment should be the ? spirit augment, basic attack dice should show the picture of a face".
INLINE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'inline_icons')
INLINE = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'inline_icons.json')))
INLINE_RX = [(re.compile(r'(?<![\w{])(?:' + r[0] + r')(?![\w}])', re.I), r[2] if len(r) > 2 else '{' + r[1] + '}') for r in INLINE['rules']]

def inline_marked(text):
    """The text with every phrase of the rules replaced by {icon} (or by the rule's own replacement text).
    Names already in braces stay."""
    for rx, repl in INLINE_RX: text = rx.sub(repl, text)
    return text

def inline_segments(word):
    """One word as [('t', text) | ('i', icon name)], e.g. '{augment}.' -> [('i', 'augment'), ('t', '.')]."""
    out = []
    for part in re.split(r'(\{[a-z0-9_]+\})', word):
        if not part: continue
        name = part[1:-1] if part.startswith('{') and part.endswith('}') else None
        out.append(('i', name) if name and os.path.exists(os.path.join(INLINE_DIR, name + '.png')) else ('t', part))
    return out

# ---------------------------------------------------------------- trigger labels, conditions and limits in the class text
# A class text is a list of abilities "Trigger: effect." (text_labels.json). The trigger is drawn as a slanted label at
# the start of its own line; "if ...," is drawn bold (a condition) and "(...)" dimmed (a limit or a reminder).
ORPHAN_SHARE = 0.30          # a last line narrower than this share of its room is an orphan (class_lines)
LABELS = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'text_labels.json')))
LABEL_RX = re.compile(r"(?:^|(?<=[.!] ))([A-Z][A-Za-z0-9 ,'\u2019+-]{1,40}?):\s+")
STYLE_RX = re.compile(r"(\([^)]*\)[.,;]?|\b[Ii]f [^,.:]+,)")

INLINE_LABEL_RX = re.compile(r"^\[([A-Za-z]+)\]([.,;:!?]*)$")
def is_label(word):
    return any(word.lower() == m.lower() for g in LABELS['groups'].values() for m in g['match'])

def ability_chunks(desc):
    """[(trigger or None, effect text)], in order. A text without "Trigger:" is one chunk without a trigger."""
    ms = list(LABEL_RX.finditer(desc))
    if not ms: return [(None, desc)]
    out = [(None, desc[:ms[0].start()].strip())] if ms[0].start() > 0 else []
    for i, m in enumerate(ms):
        out.append((m.group(1), desc[m.end():ms[i + 1].start() if i + 1 < len(ms) else len(desc)].strip()))
    return out

def label_style(trigger):
    t = trigger.lower(); flat = any(t == f.lower() for f in LABELS['flat'])
    for g in LABELS['groups'].values():
        if any(t.startswith(m.lower()) for m in g['match']): return tuple(g['colour']), not flat
    return tuple(LABELS['groups'][LABELS['default']]['colour']), not flat

def label_group(trigger):
    t = trigger.lower()
    return next((g for g in LABELS['groups'].values() if any(t.startswith(m.lower()) for m in g['match'])), LABELS['groups'][LABELS['default']])

def draw_glitch_label(cv, pts, h, seed):
    """The Combat label, as on the player aide (which leads): the same outline shape as the other labels, a deep purple
    body with fine scan lines, a thin BROKEN pink outline and a red ghost of it just behind (Michael, 1 December 2026:
    'a glitch color, kind of like how we're doing the arcane backdrop for spirits')."""
    BODY, PINK, RED, SCAN = (30, 7, 54), (255, 79, 208), (255, 46, 77), (74, 28, 120)
    xs = [p[0] for p in pts]; ys = [p[1] for p in pts]; pad = int(h * 0.3) + 2
    ox, oy = int(min(xs)) - pad, int(min(ys)) - pad; W, H = int(max(xs) - min(xs)) + 2 * pad, int(max(ys) - min(ys)) + 2 * pad
    loc = [(x - ox, y - oy) for x, y in pts]; rng = np.random.default_rng(seed)
    m = Image.new('L', (W, H), 0); ImageDraw.Draw(m).polygon(loc, fill=255)
    body = Image.new('RGBA', (W, H), BODY + (255,)); bd = ImageDraw.Draw(body); step = max(3, round(h / 9))
    for yy in range(0, H, step): bd.line([(0, yy), (W, yy)], fill=SCAN + (255,), width=max(1, round(h / 40)))
    for _ in range(3):   # a few short bright dashes inside
        yy = int(rng.integers(pad, H - pad)); x0 = int(rng.integers(pad, max(pad + 1, W - pad - int(h)))); bd.line([(x0, yy), (x0 + int(h * rng.uniform(0.3, 0.9)), yy)], fill=(168, 80, 230, 255), width=max(2, round(h / 22)))
    body.putalpha(m); cv.alpha_composite(body, (ox, oy))
    line = Image.new('RGBA', (W, H), (0, 0, 0, 0)); ld = ImageDraw.Draw(line); lw = max(2, round(h * 0.055)); gh = h * 0.075
    def edges(colour, dx, dy):
        n = len(loc)
        for k in range(n):
            (x0, y0), (x1, y1) = loc[k], loc[(k + 1) % n]; a = float(rng.uniform(0.25, 0.6)); gap = float(rng.uniform(0.08, 0.16))
            for t0, t1 in ((0.0, a), (a + gap, 1.0)):   # each edge in two strokes with a gap: the outline is broken
                ld.line([(x0 + (x1 - x0) * t0 + dx, y0 + (y1 - y0) * t0 + dy), (x0 + (x1 - x0) * t1 + dx, y0 + (y1 - y0) * t1 + dy)], fill=colour + (255,), width=lw)
    edges(RED, gh, gh); edges(PINK, 0, 0); cv.alpha_composite(line, (ox, oy))

def label_number(trigger):
    """The step of the round at which the trigger happens (text_labels.json "numbers", the rulebook's numbering), or None."""
    t = trigger.lower()
    return next((n for m, n in LABELS.get('numbers', {}).items() if not m.startswith('_') and t.startswith(m.lower())), None)

def label_icon(trigger):
    """The icon of a location action's label (text_labels.json "icons": the same icon as on the Spirit World location), or None."""
    t = trigger.lower()
    return next((ic for m, ic in LABELS.get('icons', {}).items() if t.startswith(m.lower())), None)

# The label's measures, all from its height h, as on the player aide, which leads (Michael, 1 December 2026, of the coded labels:
# "there's a weird margin around the 3.1 c.1 etc", "make sure its positioned cleanly"): one slant for every edge, one gap between
# tab, icon and word, the code centred in a tab of ONE width (the widest code + a margin) so the words of all labels start at the
# same place, the icon inside the label's height, code and word centred on the label's mid-line by the height of their capitals.
LABEL_SLANT, LABEL_GAP, LABEL_TAB_MARGIN, LABEL_ICON, LABEL_TIP = 0.26, 0.24, 0.216, 0.9, 0.42   # in label heights
_tab_cache = {}
def _label_fonts(kit, size):
    return load_font(kit, 'Opsilon-Italic.ttf', size * 0.78), load_font(kit, 'Opsilon-Regular.ttf', size * 0.66)   # the word, the code

def label_tab_width(kit, size, code='0'):
    """Width of the dark code tab: the widest code of its kind + the margin. Two kinds, as on the aide: a round label's
    single digit, and a combat label's C.x; within a kind every tab has the same width."""
    kind = len(code) > 1
    if (size, kind) not in _tab_cache:
        nf = _label_fonts(kit, size)[1]; sc = ImageDraw.Draw(Image.new('RGBA', (1, 1)))
        codes = {n for m, n in LABELS.get('numbers', {}).items() if not m.startswith('_') and (len(n) > 1) == kind}
        _tab_cache[(size, kind)] = max((sc.textlength(n, font=nf) for n in codes), default=0) + round(size * 1.12) * LABEL_TAB_MARGIN * 2
    return _tab_cache[(size, kind)]

def label_icon_image(name, h):
    """A label's icon fitted by height (the two Summon icons are wider than high)."""
    if ('label', name, h) not in _icon_cache:
        im = Image.open(os.path.join(INLINE_DIR, name + '.png')).convert('RGBA')
        _icon_cache[('label', name, h)] = im.resize((max(1, round(h * im.width / im.height)), h), Image.Resampling.LANCZOS)
    return _icon_cache[('label', name, h)]

def label_box(kit, trigger, size):
    """(width, height, slant, gap, tip, word font, tab width, icon size) of a trigger label at the given text size."""
    f = _label_fonts(kit, size)[0]; tw = ImageDraw.Draw(Image.new('RGBA', (1, 1))).textlength(trigger.upper(), font=f)
    h = round(size * 1.12); sk = h * LABEL_SLANT; g = h * LABEL_GAP; tip = h * LABEL_TIP if label_style(trigger)[1] else 0
    num = label_number(trigger); tab = label_tab_width(kit, size, num) if num else 0
    isz = label_icon_image(label_icon(trigger), round(h * LABEL_ICON)).width if label_icon(trigger) else 0   # the icon's width
    return tab + g + (isz + g if isz else 0) + tw + g + sk + tip, h, sk, g, tip, f, tab, isz

def _cap_text(d, x, ymid, text, font, anchor='l', fill=(255, 255, 255, 255)):
    """Draws text with its capitals centred on ymid (not the font's line box, which sits low for these faces)."""
    top = font.getbbox('H', anchor='ls')[1]   # negative: the height of a capital above the baseline
    d.text((x, ymid - top / 2), text, font=font, fill=fill, anchor=anchor + 's')

def draw_label(cv, kit, trigger, x, y, size):
    w, h, sk, g, tip, f, tab, isz = label_box(kit, trigger, size); colour, pointed = label_style(trigger); body = w - sk - tip
    pts = [(x + sk, y), (x + body + sk, y)] + ([(x + body + sk / 2 + tip, y + h / 2)] if pointed else []) + [(x + body, y + h), (x, y + h)]
    d = ImageDraw.Draw(cv); grp = label_group(trigger); mid = y + h / 2; tx = x + sk / 2   # tx runs along the mid-line
    if grp.get('glitch'): draw_glitch_label(cv, pts, h, sum(map(ord, trigger)) + int(w))
    else: d.polygon(pts, fill=colour + (255,))
    if tab:   # the rule's code, centred in a dark tab cut by the same slant
        dark = tuple(int(c * 0.38) for c in colour)
        d.polygon([(x + sk, y), (x + sk + tab, y), (x + tab, y + h), (x, y + h)], fill=dark + (255,))
        _cap_text(d, tx + tab / 2, mid, label_number(trigger), _label_fonts(kit, size)[1], 'm'); tx += tab
    tx += g
    if isz:
        ic = label_icon_image(label_icon(trigger), round(h * LABEL_ICON)); cv.alpha_composite(ic, (round(tx), round(mid - ic.height / 2))); tx += isz + g
    _cap_text(d, tx, mid, trigger.upper(), f, fill=tuple(grp.get('text', (255, 255, 255))) + (255,))
    return w

def class_words(kit, desc, size):
    """The class text as words for the wrapper: {'seg': [...], 'style': None | 'bold' | 'dim'} and {'label': trigger, 'brk': True}.
    A label written inside the sentence as "[Combat]" is one word of its line ({'label': ..., 'tail': ','}, no 'brk')
    (Michael, 2 December 2026: the labels "appear as part of the class description, similar to the power cards")."""
    words = []
    for trigger, body in ability_chunks(desc):
        first = len(words)
        if trigger: words.append({'label': trigger})
        for part in STYLE_RX.split(inline_marked(body)):
            style = 'dim' if part.startswith('(') else 'bold' if STYLE_RX.fullmatch(part) else None
            for w in part.split():
                m = INLINE_LABEL_RX.match(w)   # a label inside the sentence: "In [Combat], +1 damage." (2 December 2026)
                if m and is_label(m.group(1)): words.append({'label': m.group(1), 'tail': m.group(2)})
                else: words.append({'seg': inline_segments(w), 'style': style})
        if trigger and len(words) > first: words[first]['brk'] = True
    return words


# ---------------------------------------------------------------- the class text: one layout for the back and the arcane front
# Michael, 1 December 2026: "the text should be same on front/back". Both sides wrap and draw it with these two functions.
def _class_font(kit, size):
    font = load_font(kit, 'Lato-Regular.ttf', size); sc = ImageDraw.Draw(Image.new('RGBA', (1, 1)))
    return font, sc, round(size * INLINE['size']), sc.textlength(' ', font=font)

def class_lines(kit, desc, size, y0, edges, max_lines=None):
    """Wraps the class text from y0 down. edges(baseline y) -> (left, right) of the room on that line.
    An ability with a trigger label starts its own line. Returns ([(left, top, words)], line height)."""
    font, sc, isz, space = _class_font(kit, size); lh = size * 1.2
    words = class_words(kit, desc, size)
    def wlen(w):
        if w.get('label'): return label_box(kit, w['label'], size)[0] + (sc.textlength(w['tail'], font=font) - size * 0.14 if w.get('tail') else 0)
        return sum(sc.textlength(t, font=font) if k == 't' else isz + size * 0.08 for k, t in w['seg'])
    def icon_only(w): return not w.get('label') and not any(k == 't' and re.search(r'\w', t) for k, t in w['seg'])
    lines = []; j = 0; y = y0
    while j < len(words):
        left, right = edges(y + lh); cur = []; cw = 0.0
        while j < len(words):
            if cur and words[j].get('brk'): break
            nw = cw + (space if cur else 0) + wlen(words[j])
            if nw <= right - left or not cur: cur.append(words[j]); cw = nw; j += 1
            else:
                # An icon never starts a line: the word before it ("gain 1 [VP]") goes down with it
                # (3 December 2026), as long as the line keeps a word.
                if icon_only(words[j]) and len(cur) >= 2 and not cur[-1].get('label'): cur.pop(); j -= 1
                break
        lines.append((left, y, cur)); y += lh
    # No orphan on the last line (2 December 2026: "never leave a lone icon, or an icon plus punctuation, or a single
    # short word on the last line"): words move down from the line above until the last line is no longer an icon
    # alone or a short stub, as long as they fit there and the line above keeps two words.
    def width(ws): return sum(wlen(w) for w in ws) + space * max(0, len(ws) - 1)
    for _ in range(3):
        if len(lines) < 2: break
        (pl, py, prev), (ll, ly, last) = lines[-2], lines[-1]
        l0, r0 = edges(ly + lh); room = r0 - l0
        orphan = all(icon_only(w) for w in last) or width(last) < ORPHAN_SHARE * room
        if not orphan or len(prev) < 3 or last[0].get('brk'): break
        if width([prev[-1]] + last) > room: break
        last.insert(0, prev.pop())
    return lines, lh

def draw_class_lines(cv, kit, lines, size, fill, dx=0, dy=0):
    """Draws wrapped class text (from class_lines) on cv, moved by (dx, dy): labels, bold conditions, dimmed limits, icons."""
    font, sc, isz, space = _class_font(kit, size)
    d = ImageDraw.Draw(cv); dim = tuple(int(c * 0.72) for c in fill[:3]) + tuple(fill[3:])
    for lft, yv, ws in lines:
        x = lft + dx; ty = yv + dy
        for i, w in enumerate(ws):
            if i: x += space
            if w.get('label'):
                x += draw_label(cv, kit, w['label'], x, ty + size * 0.06, size)
                if w.get('tail'): x -= size * 0.14; d.text((x, ty), w['tail'], font=font, fill=fill); x += sc.textlength(w['tail'], font=font)   # the comma after a label in the sentence
                continue
            for k, t in w['seg']:
                if k == 't':
                    if w.get('style') == 'bold': d.text((x, ty), t, font=font, fill=fill, stroke_width=max(1, round(size * 0.02)), stroke_fill=fill)
                    else: d.text((x, ty), t, font=font, fill=dim if w.get('style') == 'dim' else fill)
                    x += sc.textlength(t, font=font)
                else:   # an icon, centred on the middle of the lower-case letters
                    x += size * 0.04; ic = inline_icon(t, isz); cy = ty + size * 0.62
                    cv.alpha_composite(ic, (round(x), round(cy - isz / 2))); x += isz + size * 0.04

_icon_cache = {}
def inline_icon(name, px):
    if (name, px) not in _icon_cache:
        _icon_cache[(name, px)] = Image.open(os.path.join(INLINE_DIR, name + '.png')).convert('RGBA').resize((px, px), Image.Resampling.LANCZOS)
    return _icon_cache[(name, px)]


def front_text(kit, desc, y0, corner=True, measure=False):
    """The class text on an arcane front (2026-11-30, in place of the class icon), from y0 down. Since 1 December 2026
    ("the text should be same on front/back") it is wrapped and drawn by class_lines / draw_class_lines, the same code as
    the back: trigger labels, bold conditions, dimmed limits, icons, one fixed size (BODY_PX) that never shrinks.
    Each line starts at the slanted edge beside it: the left border above the origin box, the box's edge beside the box
    (so the text follows the hex and wraps around the box's corner; Michael, 2026-11-30); the right edge follows the inner
    border. A text that runs past the bottom is drawn anyway and reported in WARNINGS. Returns (RGBA card image, size)."""
    T = FRONT_TEXT; size = BODY_PX; lh = size * 1.2
    def edges(yb):
        y = yb - lh; bl = y + size * 0.99; low = corner and y + size * 1.05 > 1880   # beside the origin box? (its top line is at y = 1890; no corner on a hero)
        # the inner border line (x = 157 at the hex's middle, y = 1207, 0.577 px per px), or the origin box's outer line (x = 1110 at y = 1900)
        left = 1110 + max(0.0, bl - 1900) * 0.57 + T['boxgap'] if low else 157 + (bl - 1207) * 0.577 + T['pad']
        return left, 2631 - (y + lh - 1207) * 0.577 - T['padr']
    lines, lh = class_lines(kit, desc, size, y0, edges)
    if measure: return y0 + len(lines) * lh <= T['bottom']
    if y0 + len(lines) * lh > T['bottom']: WARNINGS.append(f'front class text runs off the card ({len(lines)} lines; {int((T["bottom"] - y0) // lh)} fit)')
    cv = Image.new('RGBA', (CW, CH), T['fill'][:3] + (0,))
    draw_class_lines(cv, kit, lines, size, T['fill'])
    return cv, size


# ---------------------------------------------------------------- outline colour
def base_colour(spec, art_rgb, frameshape, factor):
    """Difference-blend origins: the solid base under the outline texture, per channel, so that |below - base| lands on
    the origin's target colour on average (same search as in Figma)."""
    o = spec['origin']
    if o not in DIFF_TARGET: return FIXED_BASE.get(o, (128, 128, 128)), 'normal'
    Q = 4; b = np.asarray(art_rgb.resize((CW // Q, CH // Q), Image.Resampling.BILINEAR)).astype(np.float32)
    m = frameshape[::Q, ::Q][:b.shape[0], :b.shape[1]] > 0.5
    pix = np.round(b * factor).astype(np.uint8)[m]; T = DIFF_TARGET[o]; c = []
    v = np.arange(256)
    for ch in range(3):
        h = np.bincount(pix[:, ch], minlength=256).astype(np.float64)
        c.append(int(np.argmin([(h * ((np.abs(v - k) - T[ch]) ** 2)).sum() for k in range(256)])))
    return tuple(c), 'difference'

def outline(kit, folder, offs, prefix, base):
    """Outline texture with the given solid base colour: linear between the black-base and white-base exports."""
    f0 = layer(kit, folder, prefix + 'frame0', offs); f1 = layer(kit, folder, prefix + 'frame1', offs)
    c = np.array(base, np.float32) / 255
    out = f0.copy(); out[..., :3] = f0[..., :3] + (f1[..., :3] - f0[..., :3]) * c
    return out


# ---------------------------------------------------------------- the cards
def _spiral(cx, cy, r0, r1, a0, a1, n=140):
    return [(cx + (r0 + (r1 - r0) * i / n) * math.cos(math.radians(a0 + (a1 - a0) * i / n)), cy + (r0 + (r1 - r0) * i / n) * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]

def _run(x0, x1, dip, y=0.0, n=70):                                # a level run with a slight dip, level at both ends
    return [(x0 + (x1 - x0) * i / n, y + dip * (1 - math.cos(2 * math.pi * i / n)) / 2) for i in range(n + 1)]

def _pen(d, pts, thin, thick, taper, ball, ss, xf=lambda p: p):
    """One stroke as drawn with a broad pen held at 38 degrees: thick and thin by direction, fine towards both tips,
    a ball at each tip. pts are in local coordinates, xf maps them onto the canvas, ss is the canvas' oversampling."""
    pts = [xf(p) for p in pts]
    seg = [math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) for i in range(len(pts) - 1)]; total = sum(seg); s = 0.0
    for i, (x, y) in enumerate(pts):
        j = min(i, len(pts) - 2); ang = math.atan2(pts[j + 1][1] - pts[j][1], pts[j + 1][0] - pts[j][0])
        w = thin + (thick - thin) * abs(math.sin(ang - math.radians(-38))) ** 1.3
        w = thin * .7 + (w - thin * .7) * min(1.0, s / taper, (total - s) / taper)
        w = w * ss / 2; d.ellipse((x * ss - w, y * ss - w, x * ss + w, y * ss + w), fill=255)
        if i: d.line((pts[i - 1][0] * ss, pts[i - 1][1] * ss, x * ss, y * ss), fill=255, width=max(1, round(2 * w)))
        if i < len(seg): s += seg[i]
    for x, y in (pts[0], pts[-1]) if ball else ():
        d.ellipse((x * ss - ball * ss, y * ss - ball * ss, x * ss + ball * ss, y * ss + ball * ss), fill=255)

def _flourish(x0, x1, R, up, down, dip):
    """Local points (the line is y = 0, the scrolls rise to negative y) of a flourish from x0 to x1: one stroke with a
    scroll at each end and a twist in the middle (a loop up, then a loop down), and a hairline that weaves across it."""
    xl, xr = x0 + R, x1 - R; xm = (xl + xr) / 2; g = up + 5
    main = (_spiral(xl, -R, R * .14, R, 90 + 660, 90) + _run(xl, xm - g, dip) + _spiral(xm - g, -up, up, up, 90, -270, 70)
            + _run(xm - g, xm + g, 0, n=12) + _spiral(xm + g, down, down, down, 270, 630, 60) + _run(xm + g, xr, dip) + _spiral(xr, -R, R, R * .14, 90, 90 - 660))
    h0, h1 = xl + R * 1.7, xr - R * 1.7; c = R * .24; hy = R * .38; waves = max(3, 2 * round((h1 - h0) / (R * 14)) + 1); n = 40 * waves
    hair = (_spiral(h0, hy + c, c * .45, c, 270 - 400, 270, 40)
            + [(h0 + (h1 - h0) * i / n, hy - R * .3 * math.sin(waves * math.pi * i / n) * math.sin(math.pi * i / n) ** .5) for i in range(n + 1)]
            + _spiral(h1, hy + c, c, c * .45, 270, 270 + 400, 40))
    return main, hair

def _glow(im, blur, strength):
    return ImageChops.lighter(im.filter(ImageFilter.GaussianBlur(blur)).point(lambda p: int(p * strength)), im.filter(ImageFilter.GaussianBlur(0.6)))

def name_flourish(width):
    """The line under the name of an arcane front (2026-11-30, in place of the name plate): a calligraphic flourish.
    Returns ('L' image with the name's soft glow, y of the line in it)."""
    SS, H, LINE = 3, 170, 86
    im = Image.new('L', (width * SS, H * SS), 0); d = ImageDraw.Draw(im); xf = lambda p: (p[0], p[1] + LINE)
    main, hair = _flourish(10, width - 10, 37, 21, 15, 9)
    _pen(d, main, 3.0, 15.0, 120.0, 5.5, SS, xf); _pen(d, hair, 2.2, 4.6, 40.0, 0, SS, xf)
    return _glow(im.resize((width, H), Image.Resampling.LANCZOS), 6, 0.5), LINE

# ---------------------------------------------------------------- the soft frame (a variation, spec "frame": "soft")
SOFT_TINT = {'Fire': (214, 44, 52), 'Forest': (96, 158, 52), 'Mountain': (150, 162, 184), 'Water': (36, 116, 226), 'Sun': (246, 178, 22), 'Moon': (92, 64, 190), 'Eclipse': (120, 60, 170), 'Heroes': (170, 192, 224)}
SOFT_RING = 50               # the ring's width (the standard frame's is about 135)
def soft_frame(img, art, rim, origin):
    """The quieter frame (Michael, 2026-12-01: keep the original shape and the origin's cut-out, but minimal, less loud and
    part of the artwork). A narrow ring along the hex edge and the standard frame's origin box are not painted over the art: there
    the art itself shows, blurred like frosted glass and tinted with the origin's colour (Hard Light; the kit's rim colours
    as accents). The tint fades a little way into the picture, and one thin light line marks the shape."""
    yy, xx = np.mgrid[0:CH, 0:CW].astype(np.float32); px, py = xx - CW / 2, yy - CH / 2
    d = CH / 2 - np.maximum.reduce([np.abs(py), np.abs(px * 0.866 + py * 0.5), np.abs(px * 0.866 - py * 0.5)])     # distance from the hex edge
    box = np.clip((yy - 1890) / 4 + .5, 0, 1) * np.clip((1110 + (yy - 1900) * 0.57 - xx) / 4 + .5, 0, 1)             # the origin box: the standard frame's top line and slanted side, out to the hex edge
    m = np.maximum(np.clip((SOFT_RING + 3 - d) / 6, 0, 1), box); mi = Image.fromarray(np.clip(m * 255, 0, 255).astype(np.uint8))
    # the origin's colour by direction from the centre
    Q = 4; N = 720; idx = (((np.arctan2(py[::Q, ::Q], px[::Q, ::Q]) + np.pi) / (2 * np.pi)) * N).astype(int) % N
    r = rim[::Q, ::Q]; w = r[..., 3].ravel(); k = np.exp(-0.5 * (np.minimum(np.arange(N), N - np.arange(N)) / 22.0) ** 2); K = np.fft.rfft(k)
    circ = lambda v: np.fft.irfft(np.fft.rfft(v) * K, N); den = circ(np.bincount(idx.ravel(), w, N)) + 1e-6
    pal = np.stack([circ(np.bincount(idx.ravel(), r[..., c].ravel() * w, N)) / den for c in range(3)], -1)
    pal = np.clip(pal * 0.3 + np.array(SOFT_TINT.get(origin, (128, 128, 128)), np.float32) / 255 * 0.7, 0, 1)
    col = np.asarray(Image.fromarray((pal[idx] * 255).astype(np.uint8)).resize((CW, CH), Image.Resampling.BICUBIC).filter(ImageFilter.GaussianBlur(10)), np.float32) / 255
    frost = np.asarray(gblur(art, 70), np.float32) / 255; img = img * (1 - m[..., None]) + frost * m[..., None]
    soft = np.asarray(mi.filter(ImageFilter.GaussianBlur(36)), np.float32) / 255
    img = blend(img, np.concatenate([col, np.clip(m * 0.7 + soft * (1 - m) * 0.5, 0, 1)[..., None]], -1), 'hard_light')
    edge = np.clip(np.asarray(mi.filter(ImageFilter.MaxFilter(11)).filter(ImageFilter.GaussianBlur(1.2)), np.float32) / 255 - m, 0, 1)[..., None] * 0.8
    return img * (1 - edge) + (col * 0.3 + 0.7) * edge

def text_shade(img, layers, strength):
    """Darkens the art only around the text (Michael, 2026-12-01: no dark fade over the whole lower half): a soft cloud in
    the shape of the name, the flourish and the text block, weaker where the art is dark already."""
    Q = 4; a = np.max([l[..., 3] for l in layers], 0)
    m = Image.fromarray(np.clip(a * 255, 0, 255).astype(np.uint8)).resize((CW // Q, CH // Q), Image.Resampling.BILINEAR).point(lambda p: min(255, p * 4))
    m = m.filter(ImageFilter.MaxFilter(23)).filter(ImageFilter.GaussianBlur(15))
    lum = Image.fromarray(np.clip(img @ np.array([.3, .59, .11], np.float32) * 255, 0, 255).astype(np.uint8)).resize((CW // Q, CH // Q), Image.Resampling.BILINEAR).filter(ImageFilter.GaussianBlur(18))
    big = lambda x: np.asarray(x.resize((CW, CH), Image.Resampling.BICUBIC), np.float32) / 255
    need = np.clip((big(lum) - 0.12) / 0.4, 0.35, 1.0)
    tight = np.asarray(Image.fromarray(np.clip(a * 255, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(7)), np.float32) / 255      # right around the letters
    s = np.clip(big(m) * strength * need + np.clip(tight * 1.6, 0, 1) * 0.45 * need, 0, 0.85)[..., None]
    return img * (1 - s) + (np.array(BACKING, np.float32) / 255) * s

def plate_points(w):
    return [(0, 0), (w - 83, 0), (w, 143), (w - 83, 286), (165.7, 286)]

def arcane(spec, kit, offs):
    side = spec['side']; folder = 'arcane/' + spec['origin']
    if not os.path.isdir(os.path.join(kit, folder)): folder = 'arcane/Fire'
    desc = (spec.get('classDesc') or '').strip() if side == 'front' else ''     # a front with the class description: name higher, a flourish under it, text below
    up = FRONT_UP if desc else 0
    if desc:                                                                    # the name only as high as this card's text needs
        lh = BODY_PX * 1.2; corner = spec['origin'] not in NO_CORNER
        for k in range(FRONT_UP_STEPS + 1):
            up = FRONT_UP + round(k * lh)
            if front_text(kit, desc, FRONT_TEXT['text_y'] - up, corner=corner, measure=True): break
        spec['_frontUpLines'] = k
    soft = spec.get('frame') == 'soft' and side == 'front' and bool(desc)
    art = place_art(spec, fill=bool(desc))                                      # a front with text has no dark fade any more, so bare backing would show
    if side == 'front': art_b = progressive_blur(art)
    else: art_b = art
    img = np.asarray(art_b, np.float32) / 255
    if not soft:
        band = layer(kit, 'shared', 'bandmask', offs)[..., 3:4]
        img = img * (1 - band) + (np.asarray(gblur(art, 110), np.float32) / 255) * band        # edge blur, outer 25% of the hex
    fs = layer(kit, 'shared', 'frameshape', offs)[..., 3]; words = []
    if side == 'front':
        nm = name_mask(kit, spec['name'].upper()); w = nm.width + 316
        n = Image.new('RGBA', nm.size, NAME_COLOUR + (0,)); n.putalpha(nm)
        if desc:                                                                # no plate (Michael, 2026-11-30): the name and a flourish under it, both centred on the hex; then the text
            T = FRONT_TEXT; fl, line = name_flourish(max(T['flourish_min'], nm.width - 20)); f = Image.new('RGBA', fl.size, NAME_COLOUR + (0,)); f.putalpha(fl)
            ft, spec['_textSize'] = front_text(kit, desc, T['text_y'] - up, corner=spec['origin'] not in NO_CORNER)
            words = [paste_layer(n, round(CW / 2 - nm.width / 2), round(1638 - up - nm.height / 2)), paste_layer(f, round(CW / 2 - fl.width / 2), T['flourish_y'] - up - line), f32(ft)]
            img = text_shade(img, words, T['shade'])                            # dark only around the words
            if spec.get('frontShade', 'lower' if spec['origin'] in NO_CORNER else None) == 'lower':   # the heroes (light art): the lower half darkened as well (Michael, 1 December 2026, version B); frontShade 'none' gives the lighter version A
                g = np.clip((np.arange(CH, dtype=np.float32) - 1150) / 450, 0, 1)[:, None, None] * 0.8; img = img * (1 - g) + (np.array(BACKING, np.float32) / 255) * g
        else: words = [paste_layer(n, 431, round(1638 - nm.height / 2))]
    if soft:                                                                    # the variation with the quieter frame
        img = soft_frame(img, art, layer(kit, folder, 'rim', offs), spec['origin'])
    elif side == 'front':
        img = over(img, layer(kit, folder, 'borders', offs))
        img = blend(img, layer(kit, folder, 'rim', offs), 'hard_light')
        if not desc:                                                            # the name plate (only a front without a class description still has it)
            pa = poly_alpha(plate_points(w), 255.85, 1495)[..., None]
            img = img * (1 - pa * 0.82)                                                               # under-shade, 82 % black
            # the name plate texture, stretched to this plate's width like Figma does, Difference blend
            pl = Image.open(os.path.join(kit, folder, 'plate.png')).convert('RGBA'); px, py = offs[folder]['plate']
            pl = pl.resize((max(1, round(w)), pl.height), Image.Resampling.BILINEAR)   # stretched with the plate, like the Figma gradient
            P = paste_layer(pl, px, py); P[..., 3] = pa[..., 0] * (P[..., 3] > 0.02)
            img = blend(img, P, 'difference')
        img = over(img, layer(kit, folder, 'frame_under', offs))
        base, mode = base_colour(spec, art, fs, 0.4)
        img = blend(img, outline(kit, folder, offs, '', base), mode)
    else:
        img = img * 0.65                                                                              # 35 % dim behind the text
        txt, awb = back_text(kit, spec, icon=False)   # an arcane back has no class icon (Michael, 1 December 2026): the text takes the full width, as on the front
        if awb is not None:
            ap = layer(kit, folder, 'awaken_panel', offs); ap[min(CH, awb + 90):] = 0; img = over(img, ap)
        img = over(img, layer(kit, folder, 'class_panel', offs))
        sk = layer(kit, folder, 'strokes', offs)                     # strokes of the awaken area only with an awaken panel, and not below it
        cut = min(950, awb + 130) if awb is not None else 0; sk[cut:950] = 0
        img = over(img, sk)
        img = over(img, layer(kit, folder, 'back_borders', offs))
        base, mode = base_colour(spec, art, fs, 0.65)
        img = blend(img, outline(kit, folder, offs, 'back_', base), mode)
        img = over(img, layer(kit, folder, 'strokes_over', offs))
    hexa = layer(kit, 'shared', 'hexmask', offs)[..., 3:4]
    out = np.concatenate([img, hexa], -1)
    def top(lay):
        nonlocal out
        a = lay[..., 3:4]; out[..., :3] = out[..., :3] * (1 - a) + lay[..., :3] * a; out[..., 3:4] = out[..., 3:4] + a * (1 - out[..., 3:4])
    top(origin_icon_layer(kit, folder, offs))
    if side == 'front':
        for lay in words: top(lay)
        for i, c in enumerate([] if desc else [c for c in spec.get('classes', []) if c.get('icon')][:5]):
            top(paste_layer(contain(c['icon'], 300, white=True), 1290 + i * 290, 1940))
    else:
        top(paste_layer(txt, 0, 0))
        for i, group in enumerate((spec.get('runes') or [])[:len(RUNE_SLOTS)]):
            top(paste_layer(rune_slot(group), *RUNE_SLOTS[i]))
    return out

def rune_slot(icons, s=300):
    if len(icons) == 1: return contain(icons[0], s)
    cv = Image.new('RGBA', (s, s), (0, 0, 0, 0)); n = len(icons); sub = int(s / (n + 0.35 * (n - 1)))
    gap = int(0.35 * sub); total = n * sub + (n - 1) * gap; x = (s - total) // 2; d = ImageDraw.Draw(cv)
    for i, p in enumerate(icons):
        cv.alpha_composite(contain(p, sub), (x, (s - sub) // 2)); x += sub
        if i < n - 1: d.text((x + gap / 2, s / 2), '/', fill=(255, 255, 255, 255), anchor='mm', font=ImageFont.load_default(size=sub)); x += gap
    return cv

def non_arcane(spec, kit, offs):
    folder = 'non-arcane/' + spec['origin']
    if not os.path.isdir(os.path.join(kit, folder)): folder = 'non-arcane/Fire'
    art = progressive_blur(place_art(spec)); img = np.asarray(art, np.float32) / 255
    nm = name_mask(kit, spec['name'].upper()); w = nm.width + 417
    pa = poly_alpha(plate_points(w), 207.3, 1585)
    P = layer(kit, folder, 'plate', offs); P[..., 3] = pa
    img = over(img, P)
    n = max(1, len([c for c in spec.get('classes', []) if c.get('icon')]))
    L = 545 + 293 * (n - 1); ib = poly_alpha([(0, 0), (L, 0), (L + 261.3, 451), (261.3, 451)], 1042, 1967)[..., None]
    img = img * (1 - ib) + np.array([219, 224, 229], np.float32) / 255 * ib
    img = over(img, layer(kit, folder, 'ring', offs))
    hexa = layer(kit, 'shared', 'hexmask', offs)[..., 3:4]
    out = np.concatenate([img, hexa], -1)
    def top(lay):
        a = lay[..., 3:4]; out[..., :3] = out[..., :3] * (1 - a) + lay[..., :3] * a; out[..., 3:4] = out[..., 3:4] + a * (1 - out[..., 3:4])
    n2 = Image.new('RGBA', nm.size, NAME_COLOUR + (0,)); n2.putalpha(nm); top(paste_layer(n2, 483, round(1728 - nm.height / 2)))
    top(origin_icon_layer(kit, folder, offs))
    slots = [(1234, 2006), (1527, 1997), (1820, 1988)]
    for i, c in enumerate([c for c in spec.get('classes', []) if c.get('icon')][:3]):
        top(paste_layer(contain(c['icon'], 300), *slots[i]))
    return out

def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--spec', required=True); a = ap.parse_args()
    spec = json.load(open(a.spec)); kit = spec['kit']; offs = json.load(open(os.path.join(kit, 'offsets.json')))
    out = (arcane if spec['template'] == 'arcane' else non_arcane)(spec, kit, offs)
    im = Image.fromarray(np.clip(np.round(out * 255), 0, 255).astype(np.uint8), 'RGBA')
    os.makedirs(os.path.dirname(spec['out']), exist_ok=True)
    tmp = spec['out'] + '.tmp.png'; im.save(tmp, compress_level=6); os.replace(tmp, spec['out'])
    if spec.get('preview'): im.resize((696, round(696 * CH / CW)), Image.Resampling.LANCZOS).save(spec['preview'], optimize=True)
    print(json.dumps({'ok': True, 'out': spec['out'], 'warnings': WARNINGS, **({'frontUpLines': spec['_frontUpLines']} if '_frontUpLines' in spec else {})}))

if __name__ == '__main__':
    main()
