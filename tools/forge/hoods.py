"""Hoods: the painted level backgrounds and their attribute data.

A hood is drawn in the engine's fixed 3/4 view: the ground plane is seen at
45 degrees, so a point at ground position (x, gy) on the background is raised
by `h` pixels when it is `h / cos(45)` units above the ground.  Buildings are
therefore drawn as their front (south) wall plus their roof shifted up by the
wall height; the engine never shows side walls.

For each hood this writes, under hoods/<name>/:
  <name>.bmp                  background (also carries the master palette)
  <name>00o.say               opaque layer: everything that can hide a character
  <name>.mp1                  terrain: height | not-walkable | lit, per ground pixel
  <name>.mp2                  layers: bit 0 where a character is behind layer 00o
  <name>.xraymask.bmp         see-through mask used when the player is hidden
  <name>.transparency.multialpha, <name>.ambient.alpha, <name>.spot.alpha
  <name>.{empty,full}bar[selected].bmp, <name>.topbar.bmp   toolbar art

Map layouts live in maps.py so realms.py can place things on the same plan.
"""

import json
import math
import os
import random
import struct

import numpy as np
from PIL import Image

import maps
import palette
from common import forge, write_u16_raw

NOT_WALKABLE = 0x0100
LIGHT_BIT = 0x0200
P = palette.index


class Canvas:
    """Background, occluder layer and attribute planes for one hood."""

    def __init__(self, w, h, seed):
        self.w, self.h = w, h
        self.rnd = random.Random(seed)
        self.np_rnd = np.random.default_rng(seed)
        self.bg = np.zeros((h, w), np.uint8)       # palette indices
        self.layer = np.zeros((h, w), np.uint8)    # occluder layer, 0 = empty
        self.terrain = np.zeros((h, w), np.uint16)  # mp1
        self.layers = np.zeros((h, w), np.uint16)   # mp2
        self.yy, self.xx = np.mgrid[0:h, 0:w]

    # -- painting helpers ---------------------------------------------------
    def noise(self, scale, octaves=3):
        """Smooth value noise in 0..1 over the whole canvas."""
        acc = np.zeros((self.h, self.w), np.float32)
        amp, tot = 1.0, 0.0
        for o in range(octaves):
            s = max(2, int(scale / (2 ** o)))
            gh, gw = self.h // s + 2, self.w // s + 2
            g = self.np_rnd.random((gh, gw)).astype(np.float32)
            im = Image.fromarray((g * 255).astype(np.uint8)).resize((gw * s, gh * s), Image.BICUBIC)
            acc += amp * (np.asarray(im, np.float32)[: self.h, : self.w] / 255.0)
            tot += amp
            amp *= 0.5
        return acc / tot

    def fill(self, mask, ramp, base, var=0.0, noise=None, target=None):
        """Fill mask with a ramp shade, optionally varied by noise (0..1)."""
        target = self.bg if target is None else target
        # Only the masked pixels: same values as shading the whole canvas.
        shade = np.full(int(np.count_nonzero(mask)), float(base), np.float32)
        if noise is not None and var:
            shade = shade + (noise[mask] - 0.5) * 2 * var
        shade = np.clip(np.rint(shade), 0, 15).astype(np.uint8)
        target[mask] = palette.RAMP[ramp] * 16 + shade

    def _box(self, x0, y0, x1, y1):
        """Row and column slices covering [x0, x1] x [y0, y1], clipped."""
        c0, c1 = max(0, int(np.floor(x0)) - 1), min(self.w, int(np.ceil(x1)) + 2)
        r0, r1 = max(0, int(np.floor(y0)) - 1), min(self.h, int(np.ceil(y1)) + 2)
        return slice(r0, max(r0, r1)), slice(c0, max(c0, c1))

    def rect_mask(self, x0, y0, x1, y1):
        m = np.zeros((self.h, self.w), bool)
        box = self._box(x0, y0, x1, y1)
        xx, yy = self.xx[box], self.yy[box]
        m[box] = (xx >= x0) & (xx < x1) & (yy >= y0) & (yy < y1)
        return m

    def ellipse_mask(self, cx, cy, rx, ry):
        m = np.zeros((self.h, self.w), bool)
        box = self._box(cx - abs(rx), cy - abs(ry), cx + abs(rx), cy + abs(ry))
        m[box] = ((self.xx[box] - cx) / rx) ** 2 + ((self.yy[box] - cy) / ry) ** 2 <= 1.0
        return m

    def darken(self, mask, amount):
        """Shade existing pixels darker within their own ramp."""
        v = self.bg[mask].astype(np.int16)
        ramp = v // 16
        shade = np.maximum(v % 16 - amount, 0)
        out = (ramp * 16 + shade).astype(np.uint8)
        out[out == 0] = 1
        self.bg[mask] = out

    def set_terrain(self, mask, height_px, walkable=True, lit=False):
        v = min(255, max(0, int(round(height_px / 4.0))))
        if not walkable:
            v |= NOT_WALKABLE
        if lit:
            v |= LIGHT_BIT
        self.terrain[mask] = v


# -- scene elements --------------------------------------------------------

def paint_ground(c, plan):
    n = c.noise(90)
    n2 = c.noise(14, 2)
    c.fill(np.ones((c.h, c.w), bool), plan.get("ground", "grass"), 7, var=2.2, noise=n * 0.7 + n2 * 0.3)
    # Speckle: small darker tufts.
    tuft = c.np_rnd.random((c.h, c.w)) < 0.04
    c.darken(tuft, 2)


def paint_paved(c, x0, y0, x1, y1, ramp, base, var=1.0, scale=20):
    m = c.rect_mask(x0, y0, x1, y1)
    c.fill(m, ramp, base, var=var, noise=c.noise(scale, 2))
    return m


def paint_road(c, r):
    x0, y0, x1, y1 = r["rect"]
    paint_paved(c, x0, y0, x1, y1, "asphalt", 5, var=0.8, scale=12)
    # Cracks.
    for _ in range((x1 - x0) * (y1 - y0) // 6000):
        x, y = c.rnd.uniform(x0, x1), c.rnd.uniform(y0, y1)
        for _ in range(c.rnd.randint(6, 18)):
            xi, yi = int(x), int(y)
            if x0 <= xi < x1 and y0 <= yi < y1:
                c.bg[yi, xi] = P("asphalt", 2)
            x += c.rnd.uniform(-1.5, 1.5)
            y += c.rnd.uniform(-1.5, 1.5)
    # Centre dashes.
    horiz = (x1 - x0) > (y1 - y0)
    if horiz:
        cy = (y0 + y1) // 2
        for x in range(x0 + 10, x1 - 10, 48):
            c.bg[cy - 1:cy + 2, x:x + 26] = P("glow", 12)
    else:
        cx = (x0 + x1) // 2
        for y in range(y0 + 10, y1 - 10, 40):
            c.bg[y:y + 20, cx - 1:cx + 2] = P("glow", 12)


def paint_winding(c, plan):
    """Curving roads (winding.py): sidewalk bands, asphalt, centre dashes."""
    import winding
    if not plan.get("winding"):
        return
    dirt = winding.dirt(plan, c.xx.astype(np.float32), c.yy.astype(np.float32))
    c.fill(dirt, "dirt", 7, var=1.2, noise=c.noise(8, 2))
    walk, road, dash = winding.masks(plan, c.xx.astype(np.float32), c.yy.astype(np.float32))
    c.fill(walk & ~road, "concrete", 11, var=0.6, noise=c.noise(30, 2))
    c.fill(road, "asphalt", 5, var=0.8, noise=c.noise(12, 2))
    c.bg[dash] = P("glow", 12)


def paint_sidewalk(c, s):
    x0, y0, x1, y1 = s["rect"]
    paint_paved(c, x0, y0, x1, y1, "concrete", 11, var=0.6, scale=30)
    # Slab joints.
    horiz = (x1 - x0) > (y1 - y0)
    if horiz:
        for x in range(x0, x1, 24):
            c.bg[y0:y1, x] = P("concrete", 8)
    else:
        for y in range(y0, y1, 18):
            c.bg[y, x0:x1] = P("concrete", 8)
    c.bg[y0, x0:x1] = P("concrete", 7)
    c.bg[y1 - 1, x0:x1] = P("concrete", 7)


def paint_lot(c, l):
    x0, y0, x1, y1 = l["rect"]
    paint_paved(c, x0, y0, x1, y1, "asphalt", 6, var=0.7, scale=16)
    for x in range(x0 + 8, x1 - 8, 40):
        c.bg[y0 + 6:y0 + 40, x:x + 2] = P("gray", 14)


def paint_shadow(c, x0, y0, x1, y1, h):
    """Soft shadow cast to the south east of a box."""
    off = int(h * 0.45)
    m = c.rect_mask(x1, y0 - h // 3, x1 + off, y1) | c.rect_mask(x0 + off // 2, y1, x1 + off, y1 + off // 3)
    c.darken(m & (c.layer == 0), 3)


def paint_building(c, b):
    x0, y0, x1, y1 = b["rect"]            # ground footprint (y1 = south face)
    h = b["height"]                      # wall height in screen pixels
    wall, roof = b["wall"], b["roof"]
    paint_shadow(c, x0, y0, x1, y1, h)
    top = y0 - h
    # Roof (the footprint lifted by h).
    rm = c.rect_mask(x0, top, x1, y1 - h)
    roof_n = c.noise(10, 2)
    if b.get("flat"):
        c.fill(rm, roof, 7, var=0.8, noise=roof_n, target=c.layer)
        # Parapet rim.
        c.layer[top:top + 3, x0:x1] = P(roof, 10)
        c.layer[y1 - h - 3:y1 - h, x0:x1] = P(roof, 4)
        c.layer[top:y1 - h, x0:x0 + 3] = P(roof, 9)
        c.layer[top:y1 - h, x1 - 3:x1] = P(roof, 5)
        # Rooftop units.
        for _ in range(max(1, (x1 - x0) // 90)):
            ux = c.rnd.randint(x0 + 10, max(x0 + 11, x1 - 40))
            uy = c.rnd.randint(top + 8, max(top + 9, y1 - h - 30))
            c.layer[uy:uy + 18, ux:ux + 26] = P("gray", 10)
            c.layer[uy + 18:uy + 24, ux:ux + 26] = P("gray", 6)
    else:
        mid = (top + (y1 - h)) // 2
        c.fill(rm & (c.yy < mid), roof, 9, var=0.8, noise=roof_n, target=c.layer)
        c.fill(rm & (c.yy >= mid), roof, 5, var=0.8, noise=roof_n, target=c.layer)
        c.layer[mid, x0:x1] = P(roof, 12)
        # Shingle rows.
        for y in range(top + 4, y1 - h, 6):
            c.layer[y, x0:x1] = np.where(c.layer[y, x0:x1] > 0, c.layer[y, x0:x1] - 1, 0)
    # Front wall.
    wm = c.rect_mask(x0, y1 - h, x1, y1)
    c.fill(wm, wall, 9, var=0.6, noise=c.noise(6, 2), target=c.layer)
    c.layer[y1 - h:y1 - h + 3, x0:x1] = P(roof, 3)      # eave shadow
    c.layer[y1 - 3:y1, x0:x1] = P(wall, 5)              # foundation
    if wall == "brick":
        for y in range(y1 - h + 6, y1 - 3, 5):
            c.layer[y, x0:x1] = P("brick", 6)
            off = 0 if (y // 5) % 2 else 6
            for x in range(x0 + off, x1, 12):
                c.layer[y - 4:y, x] = P("brick", 6)
    # Windows and a door.
    wy0, wy1 = y1 - h + int(h * 0.25), y1 - h + int(h * 0.55)
    door_x = b.get("door", (x0 + x1) // 2)
    for x in range(x0 + 14, x1 - 30, 46):
        if abs(x + 11 - door_x) < 30:
            continue
        c.layer[wy0:wy1, x:x + 22] = P("teal", 4)
        c.layer[wy0:wy0 + (wy1 - wy0) // 2, x + 2:x + 9] = P("teal", 9)
        c.layer[wy0 - 2:wy0, x - 2:x + 24] = P(wall, 12)
        c.layer[wy1:wy1 + 3, x - 2:x + 24] = P(wall, 12)
    dh = min(int(h * 0.62), 46)
    c.layer[y1 - dh:y1 - 3, door_x - 11:door_x + 11] = P(b.get("door_ramp", "dirt"), 5)
    c.layer[y1 - dh + dh // 2, door_x + 6:door_x + 9] = P("glow", 13)
    if b.get("sign"):
        sx0 = (x0 + x1) // 2 - 50
        c.layer[y1 - h + 4:y1 - h + 18, sx0:sx0 + 100] = P(b.get("sign_ramp", "blood"), 6)
        c.layer[y1 - h + 8:y1 - h + 14, sx0 + 8:sx0 + 92:2] = P("glow", 14)
    # Attributes: the footprint is solid; anyone standing where the building
    # is drawn, north of its front wall, is hidden behind it.
    c.set_terrain(c.rect_mask(x0, y0, x1, y1), h, walkable=False)
    c.layers[c.rect_mask(x0, top, x1, y1)] |= 0x0001


def paint_tree(c, t):
    x, y = t["pos"]                       # trunk base on the ground
    r = t.get("r", 26)
    trunk_h = t.get("trunk", 22)
    paint_shadow_round(c, x + r // 2, y + 4, int(r * 1.1), int(r * 0.45))
    c.layer[y - trunk_h:y, x - 3:x + 4] = P("dirt", 4)
    c.layer[y - trunk_h:y, x - 3:x - 1] = P("dirt", 6)
    cy = y - trunk_h - int(r * 0.7)
    rampname = t.get("ramp", "foliage")
    n = c.noise(5, 2)
    for k, (dx, dy, rr) in enumerate([(0, 0, 1.0), (-0.45, 0.25, 0.65), (0.45, 0.2, 0.7), (0.1, -0.4, 0.6)]):
        m = c.ellipse_mask(x + dx * r, cy + dy * r, r * rr, r * rr * 0.85)
        # Light from the north west: brighter towards the top left.
        light = 1.0 - np.clip(((c.xx - (x - r)) + (c.yy - (cy - r))) / (4.0 * r), 0, 1)
        c.fill(m, rampname, 4 + k * 0.6, var=2.5, noise=light * 0.8 + n * 0.2, target=c.layer)
    c.set_terrain(c.ellipse_mask(x, y - 2, 6, 4), 60, walkable=False)
    c.layers[c.ellipse_mask(x, cy, r * 1.05, r * 1.25) & (c.yy < y)] |= 0x0001


def paint_shadow_round(c, cx, cy, rx, ry):
    c.darken(c.ellipse_mask(cx, cy, rx, ry) & (c.layer == 0), 3)


def paint_hedge(c, hd):
    x0, y0, x1, y1 = hd["rect"]
    hh = hd.get("height", 16)
    paint_shadow(c, x0, y0, x1, y1, hh)
    n = c.noise(4, 2)
    c.fill(c.rect_mask(x0, y0 - hh, x1, y1 - hh), "foliage", 8, var=2.5, noise=n, target=c.layer)
    c.fill(c.rect_mask(x0, y1 - hh, x1, y1), "foliage", 4, var=2.0, noise=n, target=c.layer)
    c.set_terrain(c.rect_mask(x0, y0, x1, y1), hh, walkable=False)
    c.layers[c.rect_mask(x0, y0 - hh, x1, y1)] |= 0x0001


def paint_fence(c, f):
    x0, y0, x1, y1 = f["rect"]
    fh = f.get("height", 20)
    ramp = f.get("ramp", "sand")
    horiz = (x1 - x0) >= (y1 - y0)
    if horiz:
        for x in range(x0, x1, 7):
            c.layer[y1 - fh:y1, x:x + 5] = P(ramp, 11)
            c.layer[y1 - fh:y1 - fh + 2, x:x + 5] = P(ramp, 13)
            c.layer[y1 - fh:y1, x + 4] = P(ramp, 6)
        c.layer[y1 - fh + 5:y1 - fh + 8, x0:x1] = P(ramp, 7)
        c.layer[y1 - 7:y1 - 4, x0:x1] = P(ramp, 7)
    else:
        c.layer[y0 - fh:y1, x0:x1] = P(ramp, 9)
        c.layer[y0 - fh:y1 - fh + 2, x0:x1] = P(ramp, 12)
        for y in range(y0, y1, 7):
            c.layer[y - fh, x0:x1] = P(ramp, 13)
    c.set_terrain(c.rect_mask(x0, y0, x1, y1), fh, walkable=False)
    c.layers[c.rect_mask(x0, y0 - fh, x1, y1)] |= 0x0001


def paint_car(c, car):
    x, y = car["pos"]                     # south west corner on the ground
    w, d = car.get("size", (70, 34))
    hgt = 20
    ramp = car.get("ramp", "blue")
    paint_shadow(c, x, y - d, x + w, y, hgt)
    c.layer[y - d - hgt:y - hgt, x + 3:x + w - 3] = P(ramp, 8)        # body top
    c.layer[y - hgt:y, x:x + w] = P(ramp, 6)                           # side
    c.layer[y - d - hgt + 6:y - hgt - 6, x + w // 4:x + w * 3 // 4] = P("teal", 5)  # glass
    c.layer[y - d - hgt + 8:y - hgt - 8, x + w // 4 + 4:x + w * 3 // 4 - 4] = P(ramp, 10)  # roof
    for wx in (x + 10, x + w - 22):
        c.layer[y - 8:y, wx:wx + 12] = P("gray", 2)
    c.layer[y - hgt + 4:y - hgt + 8, x + 2:x + 8] = P("glow", 14)
    c.set_terrain(c.rect_mask(x, y - d, x + w, y), hgt, walkable=False)
    c.layers[c.rect_mask(x, y - d - hgt, x + w, y)] |= 0x0001


def paint_border(c, width=10):
    """Solid low wall around the map edge so nobody walks off it."""
    m = ~c.rect_mask(width, width + 16, c.w - width, c.h - width)
    c.fill(m, "concrete", 6, var=1.0, noise=c.noise(8, 2))
    c.bg[c.rect_mask(width, width + 16, c.w - width, width + 20)] = P("concrete", 3)
    c.set_terrain(m, 40, walkable=False)


def paint_puddle_light(c, l):
    """Street lamp: a post with a bright pool marked as lit."""
    x, y = l["pos"]
    m = c.ellipse_mask(x, y, 46, 22)
    lit = c.bg[m].astype(np.int16)
    c.bg[m] = ((lit // 16) * 16 + np.minimum(lit % 16 + 2, 15)).astype(np.uint8)
    c.terrain[m] |= LIGHT_BIT
    c.layer[y - 64:y, x - 2:x + 2] = P("gray", 5)
    c.layer[y - 68:y - 62, x - 8:x + 8] = P("glow", 15)
    c.set_terrain(c.ellipse_mask(x, y, 3, 3), 60, walkable=False)
    c.layers[c.rect_mask(x - 8, y - 68, x + 9, y)] |= 0x0001


# -- support files ---------------------------------------------------------

def light_table(depth, lo, hi, gamma=1.0):
    """RAlpha lighting: for each colour, `depth` progressively brighter shades.

    3D models index this with their screen depth plus a brightness offset, so
    each row runs from dark (index 0) to bright (index depth-1).
    """
    pal = palette.PALETTE
    data = bytearray()
    for c in range(256):
        r, g, b = pal[c]
        row = bytearray()
        for k in range(depth):
            t = (k / (depth - 1)) ** gamma
            f = lo + (hi - lo) * t
            row.append(palette.nearest((min(255, r * f), min(255, g * f), min(255, b * f)),
                                       allowed=_same_ramp(c)))
        data += row
    return b"RALPHA\0" + struct.pack("<hh", 1, depth) + bytes(data)


_RAMP_CACHE = {}


def _same_ramp(c):
    """Lit colours stay in their own ramp so hues don't shift."""
    if c in (0, 255):
        return list(range(1, 16)) + [255]
    r = c // 16
    if r not in _RAMP_CACHE:
        cand = [i for i in range(r * 16, r * 16 + 16) if i not in (0, 255)]
        if r == 15:
            cand += [255]
        _RAMP_CACHE[r] = cand
    return _RAMP_CACHE[r]


_LIGHT_CACHE = {}


def write_light_tables(out, base):
    if "ambient" not in _LIGHT_CACHE:
        _LIGHT_CACHE["ambient"] = light_table(256, 0.35, 1.35, 0.9)
        _LIGHT_CACHE["spot"] = light_table(256, 0.7, 1.8, 0.9)
    with open(out.path(base + ".ambient.alpha"), "wb") as f:
        f.write(_LIGHT_CACHE["ambient"])
    with open(out.path(base + ".spot.alpha"), "wb") as f:
        f.write(_LIGHT_CACHE["spot"])


def save_p(arr, path):
    im = Image.fromarray(arr, "P")
    im.putpalette(palette.flat())
    im.save(path)


def write_xray_mask(path):
    w, h = 72, 96
    yy, xx = np.mgrid[0:h, 0:w]
    d = np.sqrt(((xx - w / 2) / (w / 2)) ** 2 + ((yy - h / 2) / (h / 2)) ** 2)
    v = np.clip(60 + (d ** 2) * 195, 60, 255).astype(np.uint8)
    v[d > 1.0] = 255
    im = Image.fromarray(v, "P")
    im.putpalette([i for g in range(256) for i in (g, g, g)])
    im.save(path)


def write_toolbar(out, base):
    """Toolbar strip art: an inventory bar across the top of the screen."""
    W, H = 640, 40

    def bar(shade_hi, shade_lo, accent):
        a = np.zeros((H, 70), np.uint8)
        for y in range(H):
            a[y, :] = P("gray", shade_hi - (y * (shade_hi - shade_lo)) // H)
        a[0, :] = P("gray", shade_hi + 2)
        a[-1, :] = P("gray", 2)
        a[:, 0] = P("gray", shade_hi + 1)
        a[:, -1] = P("gray", 2)
        if accent:
            a[2:4, 2:-2] = P(accent, 12)
        return a

    save_p(bar(6, 3, None), out.path(base + ".emptybar.bmp"))
    save_p(bar(8, 4, "fire"), out.path(base + ".emptybarselected.bmp"))
    save_p(bar(9, 5, None), out.path(base + ".fullbar.bmp"))
    save_p(bar(11, 6, "fire"), out.path(base + ".fullbarselected.bmp"))
    top = np.zeros((H, W), np.uint8)
    for y in range(H):
        top[y, :] = P("gray", 4 - (y * 3) // H)
    top[-2:, :] = P("blood", 6)
    save_p(top, out.path(base + ".topbar.bmp"))


def paint_plan(plan):
    """Paint a plan's ground and items onto a Canvas (the classic 2D
    layer, terrain and layer masks); returns (canvas, standing)."""
    W, H = plan["size"]
    c = Canvas(W, H, plan.get("seed", 1))
    paint_ground(c, plan)
    for r in plan.get("lots", []):
        paint_lot(c, r)
    for r in plan.get("roads", []):
        paint_road(c, r)
    for s in plan.get("sidewalks", []):
        paint_sidewalk(c, s)
    paint_winding(c, plan)
    # Pixels of things the 3D view builds as real shapes (trees, lamp
    # posts): its ground picture leaves them out, so they aren't painted
    # flat on the ground under the shapes as well.
    standing = np.zeros((H, W), dtype=bool)

    def track(fn, item, stands):
        before = c.layer.copy()
        fn(c, item)
        changed = c.layer != before
        if stands:
            standing[changed] = True
        else:
            standing[changed] = False

    for l in plan.get("lights", []):
        track(paint_puddle_light, l, True)
    paint_border(c)
    # Draw back to front so nearer things overlap farther ones.
    items = []
    for b in plan.get("buildings", []):
        items.append((b["rect"][3], paint_building, b))
    for t in plan.get("trees", []):
        items.append((t["pos"][1], paint_tree, t))
    for hd in plan.get("hedges", []):
        items.append((hd["rect"][3], paint_hedge, hd))
    for f in plan.get("fences", []):
        items.append((f["rect"][3], paint_fence, f))
    for car in plan.get("cars", []):
        items.append((car["pos"][1], paint_car, car))
    for _, fn, item in sorted(items, key=lambda i: i[0]):
        track(fn, item, fn is paint_tree)
    return c, standing


def _attr(c):
    def attr(x0, y0, x1, y1, hgt):
        c.set_terrain(c.rect_mask(x0, y0, x1, y1), hgt, walkable=False)
        c.layers[c.rect_mask(x0, y0 - hgt, x1, y1)] |= 0x0001
    return attr


def hood_terrain(plan):
    """The terrain map (heights and flags, H x W u16) alone, without the
    rendered art: for maps only the 3D game plays (maps.PSYCHO_ONLY)."""
    import scene
    c, _ = paint_plan(plan)
    scene.build_scene(plan, _attr(c))
    return c.terrain


def build_hood(out, plan):
    name = plan["name"]
    base = "hoods/%s/%s" % (name, name)
    W, H = plan["size"]
    c, standing = paint_plan(plan)

    # The art itself: a lit 3D render of the plan (scene.py) at 2x, reduced
    # to the palette for the engine; the full colour image is the HD art.
    render_hood_art(out, plan, c, name, base, standing)

    raw = out.tmppath("hoods/%s.mp1.raw" % name)
    write_u16_raw(raw, c.terrain.flatten().tolist())
    forge("grid", out.path(base + ".mp1"), raw, W, H, 16)
    raw = out.tmppath("hoods/%s.mp2.raw" % name)
    write_u16_raw(raw, c.layers.flatten().tolist())
    forge("grid", out.path(base + ".mp2"), raw, W, H, 16)

    write_scene_3d(out.path(base + ".3d.json"), plan)
    write_xray_mask(out.path(base + ".xraymask.bmp"))
    forge("malpha", out.path(base + ".transparency.multialpha"), out.path(base + ".bmp"))
    write_light_tables(out, base)
    write_toolbar(out, base)

    # A small preview for documentation.
    prev = Image.open(out.path(base + ".bmp")).convert("RGB")
    prev.thumbnail((640, 640))
    prev.save(out.tmppath("preview/%s.png" % name))


HD_SCALE = 2


def render_hood_art(out, plan, c, name, base, standing):
    import gzip
    import hashlib
    import scene

    W, H = plan["size"]
    K = HD_SCALE

    sc = scene.build_scene(plan, _attr(c))
    ground, _ = scene.paint_ground(plan, K)
    rgb, oid = scene.render(sc, plan, K, ground=ground)
    idx = scene.to_palette(scene.downsample(rgb, K))
    groups = np.array([o["group"] for o in sc.objects] + ["none"])
    fronts = np.array([o["front"] for o in sc.objects] + [0], np.float32)
    # Occluders at 1x: a pixel belongs to an object when most of it does.
    o1 = oid[::K, ::K].copy()
    cover = (oid >= 0).reshape(H, K, W, K).sum((1, 3))
    o1[cover * 2 < K * K] = -1
    occl = (o1 >= 0) & (groups[o1] != "border")
    c.layer[:] = 0
    c.layer[occl] = idx[occl]
    # Someone standing north of an object's front, where it is drawn, is
    # behind it.
    behind = occl & (c.yy < fronts[o1])
    c.layers[behind] |= 0x0001
    bg = idx.copy()
    bg[bg == 0] = 1
    save_p(bg, out.path(base + ".bmp"))
    layer_path = out.tmppath("hoods/%s00o.bmp" % name)
    save_p(c.layer, layer_path)
    forge("spry", out.path(base + "00o.say"), layer_path)

    # The 3D view builds trees and lamp posts itself: its ground picture is
    # the same scene without them.
    g1, _ = scene.paint_ground(plan, 1)
    rgb1, _ = scene.render(sc, plan, 1, exclude=("tree", "lamp"), ground=g1)
    ground_idx = scene.to_palette(rgb1)
    with open(out.path(base + ".3d.ground"), "wb") as f:
        f.write(ground_idx.astype(np.uint8).tobytes())

    # HD art for the browser (web/psycho-hd.js): data/hd/, outside the pack.
    hd_dir = os.path.join(out.root, "hd")
    os.makedirs(hd_dir, exist_ok=True)
    im = Image.fromarray((np.clip(rgb, 0, 1) * 255 + 0.5).astype(np.uint8), "RGB")
    im.save(os.path.join(hd_dir, name + ".webp"), "WEBP", quality=88, method=5)
    with gzip.open(os.path.join(hd_dir, name + ".idx.gz"), "wb", 9) as f:
        f.write(bg.tobytes())
    man_path = os.path.join(hd_dir, "manifest.json")
    man = {"levels": {}}
    if os.path.exists(man_path):
        with open(man_path) as f:
            man = json.load(f)
    man["levels"][name] = {"w": W, "h": H, "scale": K, "pal": palette.flat()}
    hsh = hashlib.sha256()
    for lv in sorted(man["levels"]):
        for ext in (".webp", ".idx.gz"):
            p = os.path.join(hd_dir, lv + ext)
            if os.path.exists(p):
                with open(p, "rb") as f:
                    hsh.update(f.read())
    man["version"] = hsh.hexdigest()[:16]
    man["model"] = "Psycho forge: 3D scene render at %dx" % K
    with open(man_path, "w") as f:
        json.dump(man, f, separators=(",", ":"))


def write_scene_3d(path, plan):
    """The level's shapes for the browser's 3D view (web/psycho-3d.js).

    The 3D view builds every level from its height map and art; with this
    plan it can also give our own maps their real shapes (round trees,
    pitched roofs). Background pixels, as in maps.py.
    """
    scene = {
        "version": 1,
        "buildings": [{"rect": b["rect"], "height": b["height"], "flat": bool(b.get("flat"))}
                      for b in plan.get("buildings", [])],
        "trees": [{"pos": t["pos"], "r": t.get("r", 26), "trunk": t.get("trunk", 22)}
                  for t in plan.get("trees", [])],
        "hedges": [{"rect": h["rect"], "height": h.get("height", 16)} for h in plan.get("hedges", [])],
        "fences": [{"rect": f["rect"], "height": f.get("height", 20)} for f in plan.get("fences", [])],
        "cars": [{"pos": c["pos"], "size": c.get("size", (70, 34)), "height": 20} for c in plan.get("cars", [])],
        "lights": [{"pos": l["pos"]} for l in plan.get("lights", [])],
        # <hood>.3d.ground: the background (W x H palette indices, rows top
        # down) without the trees and lamp posts the 3D view builds itself.
        "ground": {"w": plan["size"][0], "h": plan["size"][1]},
    }
    with open(path, "w") as f:
        json.dump(scene, f, separators=(",", ":"))


def build(out):
    for plan in maps.MAPS:
        build_hood(out, plan)
