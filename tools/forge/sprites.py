"""2D sprites: explosions, fire, smoke, blood, shadows and small icons.

Effects are alpha animations (.aan): each frame is an 8 bit colour image in
the master palette plus an 8 bit opacity mask.  They are drawn procedurally
from noise so nothing here is traced from existing art.  The engine looks
them up under 2d/Top, 2d/Side or 2d/SideBright depending on the hood; the
same set is written to all three.
"""

import math
import os

import numpy as np
from PIL import Image

import palette
from common import forge, save_bmp_master

DIRS = ["2d/top", "2d/side", "2d/sidebright"]
P = palette.index


def noise(rng, h, w, scale):
    """Smooth value noise in 0..1."""
    gh, gw = max(2, h // scale + 2), max(2, w // scale + 2)
    g = rng.random((gh, gw))
    ys = np.linspace(0, gh - 1.001, h)
    xs = np.linspace(0, gw - 1.001, w)
    y0, x0 = ys.astype(int), xs.astype(int)
    fy, fx = (ys - y0)[:, None], (xs - x0)[None, :]
    fy, fx = fy * fy * (3 - 2 * fy), fx * fx * (3 - 2 * fx)
    a = g[y0][:, x0]
    b = g[y0][:, x0 + 1]
    c = g[y0 + 1][:, x0]
    d = g[y0 + 1][:, x0 + 1]
    return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy


def ramp_colors(ramp, values, lo=2, hi=15):
    """Map 0..1 values to shades of a palette ramp."""
    shades = np.clip(np.round(lo + values * (hi - lo)), lo, hi).astype(int)
    lut = np.array([P(ramp, s) for s in range(16)], np.uint8)
    return lut[shades]


def heat_colors(values):
    """0..1 heat to smoke -> red -> orange -> yellow -> white-hot."""
    v = np.clip(values, 0, 1)
    out = np.where(v < 0.25, ramp_colors("asphalt", v / 0.25, 2, 8),
          np.where(v < 0.5, ramp_colors("blood", (v - 0.25) / 0.25, 6, 13),
          np.where(v < 0.8, ramp_colors("fire", (v - 0.5) / 0.3, 7, 14),
                   ramp_colors("glow", (v - 0.8) / 0.2, 11, 15))))
    return out.astype(np.uint8)


class AlphaAnim:
    def __init__(self, name, interval):
        self.name = name
        self.interval = interval
        self.frames = []   # (color u8 HxW, mask u8 HxW, hx, hy)

    def add(self, color, mask, hx, hy):
        color = color.astype(np.uint8).copy()
        mask = np.clip(mask, 0, 255).astype(np.uint8)
        color[color == 0] = 1          # index 0 is the reserved transparent white
        color[mask == 0] = P("gray", 0)
        self.frames.append((color, mask, hx, hy))

    def write(self, out, tmp):
        work = os.path.join(tmp, self.name)
        os.makedirs(work, exist_ok=True)
        lines = []
        for i, (color, mask, hx, hy) in enumerate(self.frames):
            # Same width for both: the engine walks the mask with the colour pitch.
            cpath = os.path.join(work, "c%02d.bmp" % i)
            mpath = os.path.join(work, "m%02d.bmp" % i)
            save_bmp_master(Image.fromarray(color, "P"), cpath)
            Image.fromarray(mask, "L").save(mpath)
            lines.append("%s %s %d %d" % (cpath, mpath, hx, hy))
        spec = os.path.join(work, "frames.txt")
        with open(spec, "w") as f:
            f.write("\n".join(lines) + "\n")
        for d in DIRS:
            forge("aan", out.path("%s/%s.aan" % (d, self.name)), self.interval, spec)


def pad4(n):
    return (n + 3) & ~3


def radial(h, w, cx, cy, rx, ry):
    y, x = np.mgrid[0:h, 0:w]
    return np.sqrt(((x - cx) / max(rx, 0.1)) ** 2 + ((y - cy) / max(ry, 0.1)) ** 2)


# -- effects ----------------------------------------------------------------

def explosion(name, size, frames, seed):
    rng = np.random.default_rng(seed)
    w = h = pad4(size)
    aa = AlphaAnim(name, 60)
    base = noise(rng, h, w, max(4, size // 8))
    fine = noise(rng, h, w, max(2, size // 20))
    for i in range(frames):
        t = i / (frames - 1)
        grow = 0.35 + 0.65 * math.sqrt(t)
        r = radial(h, w, w / 2, h * 0.55 - t * h * 0.12, w * 0.48 * grow, h * 0.42 * grow)
        turb = 0.55 * base + 0.45 * np.roll(fine, i * 3, axis=0)
        shape = 1.0 - r + 0.35 * (turb - 0.5)
        heat = np.clip(shape * 1.6 * (1.0 - t) ** 0.8 + 0.25 * turb * (1 - t), 0, 1)
        color = heat_colors(heat)
        opacity = np.clip(shape * 3.0, 0, 1) * (1.0 - t ** 2.2)
        mask = np.where(shape > 0, 60 + 195 * opacity, 0)
        mask[heat > 0.55] = 255
        aa.add(color, mask, -w // 2, -int(h * 0.7))
    return aa


def flames(name, w, h, frames, seed):
    rng = np.random.default_rng(seed)
    w = pad4(w)
    aa = AlphaAnim(name, 70)
    tall = noise(rng, h * 3, w, max(2, w // 5))
    for i in range(frames):
        off = int(i * h * 2 / frames)
        n = tall[off:off + h, :]
        y, x = np.mgrid[0:h, 0:w]
        v = 1.0 - y / h                              # 0 at the base, 1 at the top
        dx = np.abs(x - w / 2) / (w / 2)
        body = (1.0 - dx * (0.6 + 0.8 * v)) - v * 0.55 + 0.45 * (n - 0.5)
        heat = np.clip(body * 1.8 + (1 - v) * 0.25, 0, 1)
        color = heat_colors(0.35 + heat * 0.65)
        mask = np.where(body > 0, np.clip(120 + body * 400, 0, 255), 0)
        aa.add(color, mask, -w // 2, -h + 2)
    return aa


def smoke(name, size, frames, seed):
    rng = np.random.default_rng(seed)
    w = h = pad4(size)
    aa = AlphaAnim(name, 90)
    n = noise(rng, h, w, max(3, size // 6))
    for i in range(frames):
        t = i / (frames - 1)
        r = radial(h, w, w / 2, h * (0.65 - 0.3 * t), w * (0.2 + 0.28 * t), h * (0.18 + 0.25 * t))
        shape = 1.0 - r + 0.4 * (n - 0.5)
        color = ramp_colors("gray", np.clip(0.35 + n * 0.4, 0, 1), 4, 11)
        mask = np.where(shape > 0, np.clip(shape * 260, 0, 170) * (1 - t), 0)
        aa.add(color, mask, -w // 2, -h // 2)
    return aa


def flare(name, size, frames, seed, ramp="glow"):
    rng = np.random.default_rng(seed)
    w = h = pad4(size)
    aa = AlphaAnim(name, 40)
    y, x = np.mgrid[0:h, 0:w]
    ang = np.arctan2(y - h / 2, x - w / 2)
    r = np.hypot(x - w / 2, y - h / 2) / (w / 2)
    for i in range(frames):
        spikes = 0.55 + 0.45 * np.abs(np.cos(ang * (3 + i) + rng.random() * 6))
        shape = spikes * (1 - i / (frames + 1)) - r
        color = heat_colors(np.clip(0.6 + shape, 0, 1)) if ramp == "glow" else ramp_colors(ramp, np.clip(shape * 2, 0, 1), 8, 15)
        mask = np.where(shape > 0, np.clip(140 + shape * 500, 0, 255), 0)
        aa.add(color, mask, -w // 2, -h // 2)
    return aa


def blood_splat(name, size, frames, seed):
    rng = np.random.default_rng(seed)
    w = h = pad4(size)
    aa = AlphaAnim(name, 50)
    drops = [(rng.random() * 2 * math.pi, 0.3 + rng.random() * 0.7, 1 + rng.random() * 2.5) for _ in range(14)]
    for i in range(frames):
        t = (i + 1) / frames
        img = np.zeros((h, w))
        y, x = np.mgrid[0:h, 0:w]
        for a, dist, rad in drops:
            cx = w / 2 + math.cos(a) * dist * t * w * 0.45
            cy = h / 2 + math.sin(a) * dist * t * h * 0.45 + t * t * h * 0.15
            img = np.maximum(img, 1.0 - np.hypot(x - cx, y - cy) / (rad * (1.3 - t * 0.5)))
        color = ramp_colors("blood", np.clip(img, 0, 1), 4, 10)
        mask = np.where(img > 0, 255 * (1 - t * 0.3), 0)
        aa.add(color, mask, -w // 2, -h // 2)
    return aa


def blood_pool(name, size, frames, seed):
    rng = np.random.default_rng(seed)
    w = pad4(size)
    h = pad4(size // 2)
    aa = AlphaAnim(name, 200)
    n = noise(rng, h, w, max(3, size // 6))
    for i in range(frames):
        t = (i + 1) / frames
        r = radial(h, w, w / 2, h / 2, w * 0.48 * t, h * 0.48 * t)
        shape = 1.0 - r + 0.3 * (n - 0.5)
        color = ramp_colors("blood", np.clip(0.3 + n * 0.5, 0, 1), 3, 8)
        mask = np.where(shape > 0, 235, 0)
        aa.add(color, mask, -w // 2, -h // 2)
    return aa


# -- still images -------------------------------------------------------------

def write_img(out, tmp, name, arr, kind="BMP8"):
    path = os.path.join(tmp, name + ".bmp")
    save_bmp_master(Image.fromarray(arr.astype(np.uint8), "P"), path)
    for d in DIRS:
        forge("img", out.path("%s/%s" % (d, name)), path, kind)


def shadow(w, h):
    w = pad4(w)
    r = radial(h, w, (w - 1) / 2, (h - 1) / 2, w / 2, h / 2)
    return np.where(r < 1.0, P("asphalt", 1), 0)


def mine(ramp, ring):
    s = 12
    r = radial(s, s, 5.5, 5.5, 5.5, 4.5)
    a = np.where(r < 1.0, P(ramp, 6), 0)
    a[(r < 0.45) & (r > 0.0)] = P(ring, 13)
    return a


def target():
    s = 24
    a = np.zeros((s, s), np.uint8)
    r = radial(s, s, 11.5, 11.5, 10, 10)
    a[(r > 0.8) & (r < 1.0)] = P("blood", 12)
    a[11:13, 2:9] = a[11:13, 15:22] = P("blood", 12)
    a[2:9, 11:13] = a[15:22, 11:13] = P("blood", 12)
    return a


def icon(ramp, shape):
    """16x16 editor marker (bouys, nav nets, warps...)."""
    s = 16
    r = radial(s, s, 7.5, 7.5, 7, 7)
    a = np.zeros((s, s), np.uint8)
    if shape == "circle":
        a[r < 1.0] = P(ramp, 9)
        a[r < 0.5] = P(ramp, 14)
    elif shape == "diamond":
        y, x = np.mgrid[0:s, 0:s]
        d = np.abs(x - 7.5) + np.abs(y - 7.5)
        a[d < 8] = P(ramp, 9)
        a[d < 4] = P(ramp, 14)
    else:
        a[1:15, 1:15] = P(ramp, 9)
        a[5:11, 5:11] = P(ramp, 14)
    return a


ICONS = {"bouy.bmp": ("teal", "circle"), "nnet.bmp": ("purple", "square"), "pylon.bmp": ("olive", "diamond"),
         "clock.bmp": ("concrete", "circle"), "soundsatellite.bmp": ("blue", "diamond"),
         "soundthing.bmp": ("blue", "square"), "demon.bmp": ("blood", "diamond"),
         "ladder.bmp": ("dirt", "square"), "dispenser.bmp": ("fire", "square"), "warp.bmp": ("glow", "circle")}


def build(out):
    for name, (ramp, shape) in ICONS.items():
        for d in DIRS:
            save_bmp_master(Image.fromarray(icon(ramp, shape), "P"), out.path("%s/%s" % (d, name)))
    tmp = out.tmppath("sprites")
    os.makedirs(tmp, exist_ok=True)
    anims = [
        explosion("explo", 112, 14, 1),
        explosion("gexplo", 84, 12, 2),
        flames("fire", 40, 60, 8, 3),
        flames("smallfire", 24, 36, 8, 4),
        flames("tinyfire", 14, 20, 6, 5),
        smoke("smoke", 48, 10, 6),
        smoke("tinysmoke", 20, 8, 7),
        flare("muzzleflare", 20, 3, 8),
        flare("ricochet", 12, 4, 9, ramp="glow"),
        blood_splat("bloodfront", 28, 6, 10),
        blood_pool("bloodpool", 44, 8, 11),
    ]
    for aa in anims:
        aa.write(out, tmp)
    write_img(out, tmp, "shadow.img", shadow(28, 10))
    write_img(out, tmp, "smallshadow.img", shadow(14, 6))
    write_img(out, tmp, "target.img", target())
    write_img(out, tmp, "proxmine.img", mine("olive", "blood"))
    write_img(out, tmp, "timemine.img", mine("asphalt", "glow"))
    write_img(out, tmp, "remotemine.img", mine("blue", "glow"))
    write_img(out, tmp, "bettymine.img", mine("dirt", "fire"))
