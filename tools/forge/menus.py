"""Menu art: the three menu backgrounds, the item bullet and menu GUI files.

Menus set palette entries 0..229 from the background image and match text
colours against entries 10..245, so all three backgrounds share one palette
whose art colours sit in 10..229.  The bullet uses the same palette.
"""

import math
import os
import random

from PIL import Image, ImageDraw, ImageFilter

from common import forge

PAL_LO, PAL_HI = 10, 230          # art colours live in [PAL_LO, PAL_HI)
SIZES = {"sm": (280, 350), "md": (450, 460), "lg": (640, 480)}


def panel(w, h, seed):
    rnd = random.Random(seed)
    im = Image.new("RGB", (w, h), (24, 22, 26))
    px = im.load()
    for y in range(h):
        for x in range(w):
            n = rnd.randint(-6, 6)
            v = 1.0 - 0.35 * (abs(x - w / 2) / w + abs(y - h / 2) / h)
            px[x, y] = (max(0, int(30 * v) + n), max(0, int(27 * v) + n), max(0, int(32 * v) + n))
    im = im.filter(ImageFilter.GaussianBlur(1.2))
    d = ImageDraw.Draw(im)
    # Blood in one corner, with drips.
    cx, cy = w - 30, 26
    for _ in range(70):
        a = rnd.uniform(0, math.tau)
        r = abs(rnd.gauss(0, 30))
        x, y = cx + math.cos(a) * r, cy + math.sin(a) * r * 0.7
        s = max(1.0, rnd.expovariate(1 / 3.5))
        d.ellipse((x - s, y - s, x + s, y + s), fill=(118, 12, 16))
        if rnd.random() < 0.2:
            d.line((x, y, x, y + rnd.uniform(8, 50)), fill=(100, 10, 14), width=max(1, int(s / 2)))
    # Frame.
    d.rectangle((1, 1, w - 2, h - 2), outline=(140, 18, 20), width=3)
    d.rectangle((6, 6, w - 7, h - 7), outline=(60, 54, 60), width=1)
    return im


def shared_palette(images):
    """Quantise all backgrounds together to PAL_HI - PAL_LO colours."""
    n = PAL_HI - PAL_LO
    strip = Image.new("RGB", (max(i.width for i in images), sum(i.height for i in images)))
    y = 0
    for i in images:
        strip.paste(i, (0, y))
        y += i.height
    q = strip.quantize(colors=n, method=Image.Quantize.MEDIANCUT)
    pal = q.getpalette()[:n * 3]
    pal += [0, 0, 0] * (n - len(pal) // 3)
    full = [0, 0, 0] * PAL_LO + pal + [0, 0, 0] * (256 - PAL_HI)
    pal_im = Image.new("P", (1, 1))
    pal_im.putpalette(full[:PAL_LO * 3] * 0 + [255, 0, 255] * PAL_LO + pal + [255, 0, 255] * (256 - PAL_HI))
    return full, pal_im


def to_menu(im, full, pal_im, dither=True):
    q = im.convert("RGB").quantize(palette=pal_im, dither=Image.Dither.FLOYDSTEINBERG if dither else Image.Dither.NONE)
    q.putpalette(full)
    return q


def nearest_index(full, rgb):
    best, bi = 1e9, PAL_LO
    for i in range(PAL_LO, PAL_HI):
        r, g, b = full[i * 3:i * 3 + 3]
        dd = (r - rgb[0]) ** 2 + (g - rgb[1]) ** 2 + (b - rgb[2]) ** 2
        if dd < best:
            best, bi = dd, i
    return bi


def bullet(full):
    s = 18
    im = Image.new("P", (s, s), 0)
    d = ImageDraw.Draw(im)
    red, hi = nearest_index(full, (170, 18, 20)), nearest_index(full, (220, 60, 50))
    d.polygon([(2, 3), (15, 9), (2, 15)], fill=red)
    d.polygon([(4, 6), (10, 9), (4, 11)], fill=hi)
    im.putpalette(full)
    return im


def check_images(full, tmp):
    """Check box state images: feedback (pressed), state 1 (on), state 2 (off)."""
    box, edge = nearest_index(full, (34, 30, 36)), nearest_index(full, (150, 20, 22))
    mark, press = nearest_index(full, (230, 70, 60)), nearest_index(full, (70, 20, 22))
    paths = []
    for name, fill, tick in (("feedback", press, False), ("on", box, True), ("off", box, False)):
        im = Image.new("P", (20, 20), box)
        d = ImageDraw.Draw(im)
        d.rectangle((0, 0, 19, 19), fill=fill, outline=edge, width=2)
        if tick:
            d.line((4, 10, 8, 15, 15, 4), fill=mark, width=3)
        im.putpalette(full)
        p = os.path.join(tmp, "check_%s.bmp" % name)
        im.save(p)
        paths.append(p)
    return paths


def write_gui(out, tmp, rel, lines, colors):
    spec = os.path.join(tmp, os.path.basename(rel) + ".txt")
    with open(spec, "w") as f:
        f.write("colors %s\n" % " ".join(str(c) for c in colors))
        f.write("font 19\n")
        f.write("\n".join(lines) + "\n")
    forge("gui", out.path(rel), spec, out.path("res/fonts/smash.fnt"))


def build_guis(out, full):
    tmp = out.tmppath("menus")
    os.makedirs(tmp, exist_ok=True)
    c = lambda rgb: nearest_index(full, rgb)
    colors = [c((170, 18, 20)), c((30, 27, 32)), c((90, 20, 22)), c((16, 14, 18)), c((150, 40, 40)), c((10, 10, 12))]
    # Sliders carry a value readout child (id 10) that the menu code fills in.
    slider = lambda lo, hi: ["item 0 scrollbar 0 0 150 18 min=%d max=%d orient=h border=1" % (lo, hi),
                             "item 1 txt 152 0 44 18 id=10 border=0"]
    for name in ("GammaSB", "VolumeSB", "MouseSensitivitySB", "RotationSB", "TapRotationSB"):
        write_gui(out, tmp, "menu/%s.gui" % name.lower(), slider(0, 1000), colors)
    # Difficulty: the root's id is the divisor for the slider value (1..11).
    write_gui(out, tmp, "menu/difficulty.gui", [
        "item 0 item 0 0 250 46 id=10 border=0",
        "item 1 scrollbar 0 0 150 18 min=10 max=110 orient=h border=1 id=8000",
        "item 2 txt 152 0 28 18 id=8002 border=0",
        "item 1 txt 0 22 250 22 id=8001 border=0",
    ], colors)
    states = ",".join(check_images(full, tmp))
    write_gui(out, tmp, "menu/checkbox0.gui", ["item 0 multibtn 0 0 20 20 border=0 states=%s" % states], colors)
    for name, n in (("JoinIP", 64), ("HostName", 32), ("PlayerName", 16), ("NetPort", 6)):
        write_gui(out, tmp, "menu/%s.gui" % name.lower(), ["item 0 edit 0 0 180 22 maxtext=%d border=1" % n], colors)
    # Shown over a network game when another player stops responding.
    write_gui(out, tmp, "menu/netprob.gui", ["item 0 txt 0 0 420 24 border=0"], colors)
    for name in ("PlayerColor", "NetProto", "NetConnectionTxt", "InputItm"):
        write_gui(out, tmp, "menu/%s.gui" % name.lower(), ["item 0 txt 0 0 %d 18 border=0" % (110 if name == "InputItm" else 180)], colors)


def build(out):
    bgs = {k: panel(w, h, 7 + i) for i, (k, (w, h)) in enumerate(SIZES.items())}
    full, pal_im = shared_palette(list(bgs.values()))
    for k, im in bgs.items():
        to_menu(im, full, pal_im).save(out.path("menu/menu_%s.bmp" % k))
    bullet(full).save(out.path("menu/bullet.bmp"))
    build_guis(out, full)
