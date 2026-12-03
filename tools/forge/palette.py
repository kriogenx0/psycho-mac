"""Psycho master palette.

Every generated asset (hoods, 3D textures, sprites, UI) shares this single
256-colour palette, because the engine runs in 8-bit mode and each hood's
background image supplies the palette for the whole screen.

Layout: 16 ramps of 16 shades each, dark to light.  Ramp r occupies indices
r*16 .. r*16+15.  The engine treats index 0 as white (RSP_WHITE_INDEX) and as the
transparent colour of every sprite, so generated art never uses it, and index
255 as black (RSP_BLACK_INDEX).
"""

import colorsys

# (name, hue 0-1, saturation 0-1, min value, max value)
RAMPS = [
    ("gray",     0.00, 0.00, 0.00, 1.00),
    ("concrete", 0.10, 0.10, 0.10, 0.92),
    ("asphalt",  0.60, 0.12, 0.08, 0.70),
    ("grass",    0.27, 0.55, 0.10, 0.85),
    ("foliage",  0.36, 0.60, 0.06, 0.60),
    ("dirt",     0.08, 0.55, 0.10, 0.75),
    ("sand",     0.11, 0.35, 0.25, 0.95),
    ("brick",    0.02, 0.60, 0.12, 0.80),
    ("skin",     0.07, 0.45, 0.20, 0.98),
    ("blood",    0.99, 0.90, 0.10, 0.85),
    ("fire",     0.09, 0.95, 0.25, 1.00),
    ("blue",     0.60, 0.65, 0.10, 0.95),
    ("purple",   0.78, 0.50, 0.10, 0.85),
    ("teal",     0.48, 0.60, 0.08, 0.85),
    ("olive",    0.17, 0.45, 0.10, 0.80),
    ("glow",     0.14, 0.40, 0.55, 1.00),
]

RAMP = {name: i for i, (name, *_rest) in enumerate(RAMPS)}


def build():
    """Return a list of 256 (r, g, b) tuples."""
    pal = []
    for name, h, s, vmin, vmax in RAMPS:
        for k in range(16):
            t = k / 15.0
            v = vmin + (vmax - vmin) * t
            # Desaturate the brightest shades slightly so highlights read.
            ss = s * (1.0 - 0.35 * max(0.0, t - 0.7) / 0.3)
            r, g, b = colorsys.hsv_to_rgb(h, ss, v)
            pal.append((round(r * 255), round(g * 255), round(b * 255)))
    pal[0] = (255, 255, 255)
    pal[255] = (0, 0, 0)
    return pal


PALETTE = build()


def index(ramp, shade):
    """Palette index for a ramp name and a shade 0 (dark) .. 15 (light)."""
    shade = max(0, min(15, int(shade)))
    return RAMP[ramp] * 16 + shade


def flat():
    return [c for rgb in PALETTE for c in rgb]


def pil_palette_image():
    from PIL import Image
    im = Image.new("P", (16, 16))
    im.putpalette(flat())
    im.putdata(list(range(256)))
    return im


def nearest(rgb, allowed=None):
    """Nearest palette index to an RGB colour (never 0, the transparent index)."""
    best, bi = None, 1
    cand = allowed if allowed is not None else range(1, 256)
    r, g, b = rgb
    for i in cand:
        pr, pg, pb = PALETTE[i]
        d = (pr - r) ** 2 * 3 + (pg - g) ** 2 * 4 + (pb - b) ** 2 * 2
        if best is None or d < best:
            best, bi = d, i
    return bi
