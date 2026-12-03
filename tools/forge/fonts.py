"""Engine fonts (.fnt), rendered from DejaVu (Bitstream Vera licence)."""

import os

from PIL import Image, ImageDraw, ImageFont

from common import FONT_BOLD_CANDIDATES, FONT_CONDENSED_CANDIDATES, find_font, forge

FONTS = {
    # path: (font candidates, horizontal squeeze, cell heights)
    "res/fonts/system1.fnt": (FONT_BOLD_CANDIDATES, 1.0, [8, 10, 12, 15, 19, 22, 25, 30, 36, 48]),
    "res/fonts/smash.fnt": (FONT_CONDENSED_CANDIDATES, 0.8, [8, 10, 11, 12, 15, 19, 22, 25, 30, 36, 44, 48, 56]),
    "res/fonts/smsmash.fnt": (FONT_CONDENSED_CANDIDATES, 0.8, [8, 10, 12, 15]),
}


def glyphs(ttf, squeeze, cell, tmpdir):
    # Pick a point size whose ascent+descent fills the cell.
    size = cell
    while size > 4:
        f = ImageFont.truetype(ttf, size)
        a, d = f.getmetrics()
        if a + d <= cell:
            break
        size -= 1
    ascent, descent = f.getmetrics()
    top = (cell - (ascent + descent)) // 2
    files = []
    for code in range(32, 127):
        ch = chr(code)
        adv = int(round(f.getlength(ch)))
        im = Image.new("L", (adv + 2, cell), 0)
        if code != 32:
            ImageDraw.Draw(im).text((0, top), ch, font=f, fill=255)
        w = max(2, int(round((adv + 1) * squeeze)))
        if code == 32:
            w = max(3, cell // 3)
        im = im.resize((w, cell), Image.LANCZOS)
        p = im.point(lambda v: 1 if v >= 110 else 0).convert("P")
        p.putpalette([0, 0, 0, 255, 255, 255] + [0] * 762)
        path = os.path.join(tmpdir, "%d_%d.bmp" % (code, cell))
        p.save(path)
        files.append(path)
    return files


def build(out):
    for rel, (cands, squeeze, cells) in FONTS.items():
        ttf = find_font(cands)
        tmpdir = out.tmppath("fonts/" + os.path.basename(rel))
        os.makedirs(tmpdir, exist_ok=True)
        files = []
        for cell in cells:
            files += glyphs(ttf, squeeze, cell, tmpdir)
        forge("font", out.path(rel), *files)
        # The menu system loads the same fonts through the shell resource
        # manager, relative to the data folder rather than res/.
        import shutil
        shutil.copyfile(out.path(rel), out.path(rel[len("res/"):]))
