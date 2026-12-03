"""Title and splash screens (each carries its own palette)."""

import math
import random

from PIL import Image, ImageDraw, ImageFilter, ImageFont

from common import FONT_BOLD_CANDIDATES, FONT_CONDENSED_CANDIDATES, find_font, save_bmp_adaptive

W, H = 640, 480


def _noise_bg(seed, base, var):
    rnd = random.Random(seed)
    im = Image.new("RGB", (W, H), base)
    px = im.load()
    for y in range(H):
        shade = 1.0 - 0.55 * abs(y - H * 0.45) / H
        for x in range(0, W):
            n = rnd.randint(-var, var)
            r, g, b = base
            px[x, y] = (max(0, int(r * shade) + n), max(0, int(g * shade) + n // 2), max(0, int(b * shade) + n // 2))
    return im


def _splatter(im, seed, color, count=60, cx=None, cy=None, spread=260):
    rnd = random.Random(seed)
    d = ImageDraw.Draw(im)
    cx = W // 2 if cx is None else cx
    cy = H // 2 if cy is None else cy
    for _ in range(count):
        a = rnd.uniform(0, math.tau)
        r = abs(rnd.gauss(0, spread / 2.5))
        x, y = cx + math.cos(a) * r, cy + math.sin(a) * r * 0.6
        s = max(1, rnd.expovariate(1 / 5.0))
        d.ellipse((x - s, y - s, x + s, y + s), fill=color)
        # drip
        if rnd.random() < 0.25:
            l = rnd.uniform(6, 40)
            d.line((x, y, x, y + l), fill=color, width=max(1, int(s / 2)))


def _centered(d, y, text, font, fill, stroke=0, stroke_fill=None):
    w = d.textlength(text, font=font)
    d.text(((W - w) / 2, y), text, font=font, fill=fill, stroke_width=stroke, stroke_fill=stroke_fill)


def logo_title():
    """Main title: the PSYCHO wordmark."""
    im = _noise_bg(1, (40, 18, 16), 10)
    _splatter(im, 2, (120, 8, 10), 90)
    big = ImageFont.truetype(find_font(FONT_CONDENSED_CANDIDATES), 112)
    small = ImageFont.truetype(find_font(FONT_BOLD_CANDIDATES), 20)
    # Letters with a hard shadow, slightly jittered for a hand-cut look.
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    text = "PSYCHO"
    rnd = random.Random(3)
    total = sum(d.textlength(c, font=big) for c in text) + 6 * (len(text) - 1)
    x = (W - total) / 2
    for c in text:
        y = 160 + rnd.randint(-10, 10)
        d.text((x + 8, y + 8), c, font=big, fill=(0, 0, 0, 200))
        d.text((x, y), c, font=big, fill=(230, 220, 200, 255), stroke_width=3, stroke_fill=(20, 0, 0, 255))
        x += d.textlength(c, font=big) + 6
    im.paste(layer, (0, 0), layer)
    d = ImageDraw.Draw(im)
    d.rectangle((120, 318, 520, 322), fill=(170, 20, 20))
    _centered(d, 332, "AN OPEN SOURCE RAMPAGE", small, (210, 200, 180))
    return im


def studio_logo():
    im = Image.new("RGB", (W, H), (8, 8, 10))
    d = ImageDraw.Draw(im)
    f = ImageFont.truetype(find_font(FONT_BOLD_CANDIDATES), 34)
    s = ImageFont.truetype(find_font(FONT_BOLD_CANDIDATES), 16)
    # A simple geometric mark: three stacked bars inside a ring.
    cx, cy = W // 2, 190
    d.ellipse((cx - 70, cy - 70, cx + 70, cy + 70), outline=(200, 60, 40), width=8)
    for i, w in enumerate((90, 70, 50)):
        y = cy - 30 + i * 26
        d.rectangle((cx - w // 2, y, cx + w // 2, y + 14), fill=(230, 225, 215))
    _centered(d, 290, "KRIOGENX", f, (230, 225, 215))
    _centered(d, 336, "built on the GPL Postal engine", s, (150, 145, 140))
    return im


def rating_card():
    im = Image.new("RGB", (W, H), (0, 0, 0))
    d = ImageDraw.Draw(im)
    f = ImageFont.truetype(find_font(FONT_BOLD_CANDIDATES), 26)
    s = ImageFont.truetype(find_font(FONT_BOLD_CANDIDATES), 17)
    d.rectangle((150, 120, 490, 360), outline=(220, 220, 220), width=4)
    _centered(d, 150, "CONTENT WARNING", f, (240, 240, 240))
    lines = [
        "Cartoon violence",
        "Blood and gore",
        "Not suitable for children",
    ]
    for i, l in enumerate(lines):
        _centered(d, 215 + i * 34, l, s, (200, 200, 200))
    return im


def save_bmp_cutscene(im_rgb, path):
    """Loading screens set the whole hardware palette from the image and blend
    text with entries 10..245, so the art must stay inside that range."""
    q = im_rgb.convert("RGB").quantize(colors=236, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG)
    pal = q.getpalette()[:236 * 3]
    pal += [0, 0, 0] * (236 - len(pal) // 3)
    shifted = Image.eval(q, lambda i: i + 10)
    full = [0, 0, 0] * 10 + pal + [255, 255, 255] * 10
    shifted.putpalette(full)
    shifted.save(path)


def cutscene(seed, base, splat):
    """Loading screen: dark and quiet in the middle so the level title and
    briefing (drawn in red by the engine) stay readable."""
    im = _noise_bg(seed, base, 8)
    im = im.filter(ImageFilter.GaussianBlur(3))
    rnd = random.Random(seed)
    d = ImageDraw.Draw(im)
    for k in range(7):
        y = rnd.randint(0, H)
        d.line((0, y, W, y + rnd.randint(-60, 60)), fill=tuple(int(c * 0.75) for c in base), width=rnd.randint(1, 3))
    # Splatter only in the bottom corners, away from the text.
    _splatter(im, seed, splat, count=45, cx=70, cy=H - 50, spread=150)
    _splatter(im, seed + 1, splat, count=35, cx=W - 60, cy=H - 70, spread=130)
    return im.filter(ImageFilter.GaussianBlur(0.6))


def build(out):
    save_bmp_cutscene(cutscene(41, (34, 32, 38), (96, 16, 20)), out.path("res/cutscene/abstract.bmp"))
    save_bmp_cutscene(cutscene(42, (28, 38, 30), (96, 16, 20)), out.path("res/cutscene/maple.bmp"))
    save_bmp_adaptive(rating_card(), out.path("title/rating.bmp"))
    save_bmp_adaptive(studio_logo(), out.path("title/logo2.bmp"))
    save_bmp_adaptive(logo_title(), out.path("title/postal.bmp"))
