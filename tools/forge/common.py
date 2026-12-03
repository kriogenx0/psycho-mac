"""Shared helpers for the Psycho asset build."""

import os
import struct
import subprocess

from PIL import Image

import palette

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FORGE = os.environ.get("PSYCHO_FORGE", os.path.join(ROOT, "bin", "psycho-forge"))

FONT_BOLD_CANDIDATES = [
    os.environ.get("PSYCHO_FONT_BOLD", ""),
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "fontsrc", "DejaVuSans-Bold.ttf"),
]
# Condensed text is the bold face squeezed horizontally (see fonts.py).
FONT_CONDENSED_CANDIDATES = FONT_BOLD_CANDIDATES


def find_font(candidates):
    for c in candidates:
        if c and os.path.exists(c):
            return c
    raise SystemExit("No DejaVu font found; install fonts-dejavu-core or set PSYCHO_FONT_BOLD")


class Out:
    """Output data directory (the game's data folder)."""

    def __init__(self, root, tmp):
        self.root = root
        self.tmp = tmp
        os.makedirs(root, exist_ok=True)
        os.makedirs(tmp, exist_ok=True)

    def path(self, rel):
        # The engine lower-cases every resource name it looks up.
        p = os.path.join(self.root, rel.lower())
        os.makedirs(os.path.dirname(p), exist_ok=True)
        return p

    def tmppath(self, rel):
        p = os.path.join(self.tmp, rel)
        os.makedirs(os.path.dirname(p), exist_ok=True)
        return p


def forge(*args):
    cmd = [FORGE] + [str(a) for a in args]
    r = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    if r.returncode != 0:
        raise SystemExit("forge failed: %s\n%s%s" % (" ".join(cmd), r.stdout, r.stderr))


def to_master(im_rgb, dither=False):
    """Quantise an RGB image to the master palette (never using index 0)."""
    pal_im = Image.new("P", (1, 1))
    # Index 0 is reserved (transparent / white); make it unreachable by giving
    # it a colour no art uses.
    flat = palette.flat()
    flat[0:3] = [255, 0, 255]
    pal_im.putpalette(flat)
    q = im_rgb.convert("RGB").quantize(palette=pal_im, dither=Image.Dither.FLOYDSTEINBERG if dither else Image.Dither.NONE)
    q.putpalette(palette.flat())
    return q


def save_bmp_master(im_p, path):
    """Save a 'P' image that uses the master palette as an 8 bit BMP."""
    im_p = im_p.copy()
    im_p.putpalette(palette.flat())
    im_p.save(path)


def save_bmp_adaptive(im_rgb, path, colors=236):
    """Save an RGB image as an 8 bit BMP with its own palette."""
    q = im_rgb.convert("RGB").quantize(colors=colors, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG)
    # The engine locks palette entries 0-9 and 246-255 (system colours), so
    # move the image's colours to 10..245.
    pal = q.getpalette()[: colors * 3]
    pal += [0] * (colors * 3 - len(pal))
    shifted = q.point(lambda i: i + 10)
    shifted.putpalette([0] * 30 + pal + [0] * ((256 - 10 - colors) * 3))
    shifted.save(path)


def write_u16_raw(path, values):
    with open(path, "wb") as f:
        f.write(struct.pack("<%dH" % len(values), *values))
