"""Pre-rendered level art: Psycho's neighbourhoods as lit 3D scenes.

The engine shows a level as one painted background seen from the south at
45 degrees, plus a layer of the same pixels that is drawn over people who
walk behind things.  Instead of painting flat shapes, this module builds each
level's buildings, roofs, trees, hedges, fences, cars and street furniture as
3D geometry, rasterises it in that exact projection and lights it per pixel:
a low sun from the west with soft shadow-mapped shadows, sky light, contact
shadows where things meet the ground and procedural materials (siding,
brick, shingles, leaves, asphalt, concrete, grass...).

It renders at 2x the background's size.  That full-colour image is the
level's HD art (data/hd/, drawn by web/psycho-hd.js); a half-size copy
reduced to the master palette is the 8-bit background the engine itself
uses, so both always match.

Coordinates.  The plans in maps.py are in background pixels: x to the right,
gy down the screen on the ground.  The scene uses real units: X = x,
Z = gy * sqrt(2) (south), Y = height * sqrt(2) (up), so that a point is drawn
at screen (X, (Z - Y) / sqrt(2)): one screen pixel of wall per pixel of the
plan's "height", exactly the old painting convention.  Depth towards the
viewer is (Z + Y) / sqrt(2).
"""

import math
import os
import random

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

import palette
from raster import Target

R2 = math.sqrt(2.0)


def norm(v):
    v = np.asarray(v, float)
    return v / np.linalg.norm(v)


SUN = norm([-0.62, 0.72, 0.30])      # towards the sun: west, up, a little south
VIEW = norm([0.0, 1.0, 1.0])         # towards the viewer
HALF = norm(SUN + VIEW)
SUN_COL = np.array([1.08, 1.0, 0.88])
SKY_COL = np.array([0.50, 0.58, 0.72])

# Plan colour names (palette ramp names, kept for compatibility) to RGB.
COLOURS = {
    "sand": (0.80, 0.72, 0.56), "blue": (0.46, 0.56, 0.66), "olive": (0.52, 0.56, 0.42),
    "concrete": (0.86, 0.84, 0.78), "gray": (0.62, 0.62, 0.62), "brick": (0.58, 0.29, 0.21),
    "asphalt": (0.24, 0.25, 0.27), "dirt": (0.40, 0.28, 0.20), "purple": (0.42, 0.33, 0.42),
    "teal": (0.25, 0.45, 0.45), "blood": (0.62, 0.10, 0.10), "fire": (0.85, 0.45, 0.10),
    "glow": (0.92, 0.85, 0.55), "grass": (0.36, 0.52, 0.22), "foliage": (0.22, 0.38, 0.16),
    "skin": (0.80, 0.60, 0.45),
}
ROOF_COLOURS = {
    "brick": (0.45, 0.22, 0.17), "asphalt": (0.26, 0.27, 0.30), "dirt": (0.36, 0.27, 0.21),
    "purple": (0.30, 0.25, 0.32), "concrete": (0.55, 0.54, 0.52), "gray": (0.40, 0.40, 0.42),
}
CAR_COLOURS = {
    "blue": (0.14, 0.26, 0.52), "blood": (0.58, 0.07, 0.06), "olive": (0.32, 0.36, 0.20),
    "purple": (0.33, 0.18, 0.38), "gray": (0.55, 0.56, 0.58), "sand": (0.78, 0.74, 0.62),
}

FONT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fontsrc", "DejaVuSans-Bold.ttf")


# ---------------------------------------------------------------------------
# Noise

def _hash(ix, iy, seed):
    h = (ix.astype(np.int64) * 374761393 + iy.astype(np.int64) * 668265263 + seed * 982451653) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    h = h ^ (h >> 16)
    return (h & 0xFFFFFF).astype(np.float32) / float(0xFFFFFF)


def hash2(x, y, seed=0):
    """Random value 0..1 per integer cell."""
    return _hash(np.floor(x).astype(np.int64), np.floor(y).astype(np.int64), seed)


def vnoise(x, y, seed=0):
    ix, iy = np.floor(x), np.floor(y)
    fx, fy = (x - ix).astype(np.float32), (y - iy).astype(np.float32)
    ix, iy = ix.astype(np.int64), iy.astype(np.int64)
    u, v = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
    a, b = _hash(ix, iy, seed), _hash(ix + 1, iy, seed)
    c, d = _hash(ix, iy + 1, seed), _hash(ix + 1, iy + 1, seed)
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v


def fbm(x, y, octaves=4, seed=0, gain=0.5):
    acc, amp, tot = 0.0, 1.0, 0.0
    for o in range(octaves):
        acc = acc + amp * vnoise(x, y, seed + o * 17)
        tot += amp
        amp *= gain
        x, y = x * 2.03 + 1.7, y * 2.03 + 3.1
    return acc / tot


def smooth(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------------------
# Geometry

class Scene:
    """Triangles with materials, grouped into objects."""

    def __init__(self, w, h, seed):
        self.w, self.h = w, h
        self.rnd = random.Random(seed)
        self.seed = seed
        self.v = []          # (3, 3) per triangle: X, Y, Z
        self.mat = []        # material name per triangle
        self.col = []        # base RGB per triangle
        self.kind = []       # normal mode: 0 flat, 1 ellipsoid, 2 vertical cylinder, 3 axis cylinder, 4 tube, 5 welded smooth
        self.par = []        # 8 floats of normal / texture parameters
        self.oid = []        # object index per triangle
        self.objects = []    # dicts: group, front (bg y of its south face)
        self.images = []     # textures for "sign"
        self.cur = -1

    def begin(self, group, front):
        self.objects.append({"group": group, "front": front})
        self.cur = len(self.objects) - 1
        return self.cur

    def tri(self, a, b, c, mat, col, kind=0, par=None):
        self.v.append((a, b, c))
        self.mat.append(mat)
        self.col.append(col)
        self.kind.append(kind)
        p = list(par or [])
        self.par.append(p + [0.0] * (8 - len(p)))
        self.oid.append(self.cur)

    def quad(self, a, b, c, d, mat, col, kind=0, par=None):
        self.tri(a, b, c, mat, col, kind, par)
        self.tri(a, c, d, mat, col, kind, par)

    def box(self, x0, x1, y0, y1, z0, z1, mat, col, faces="tsewn", fmat=None, par=None):
        """Axis aligned box (real units).  faces: t top, s south, e east,
        w west, n north, b bottom.  fmat: {face: (mat, col)} overrides."""
        P = lambda x, y, z: (x, y, z)
        F = {
            "t": (P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)),
            "s": (P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)),
            "n": (P(x0, y0, z0), P(x1, y0, z0), P(x1, y1, z0), P(x0, y1, z0)),
            "e": (P(x1, y0, z0), P(x1, y0, z1), P(x1, y1, z1), P(x1, y1, z0)),
            "w": (P(x0, y0, z0), P(x0, y0, z1), P(x0, y1, z1), P(x0, y1, z0)),
            "b": (P(x0, y0, z0), P(x1, y0, z0), P(x1, y0, z1), P(x0, y0, z1)),
        }
        for f in faces:
            m, c = (fmat or {}).get(f, (mat, col))
            self.quad(*F[f], m, c, 0, par)

    def ellipsoid(self, c, r, mat, col, seg=12, rings=8, jitter=0.0, par_extra=None, flat_bottom=None):
        cx, cy, cz = c
        rx, ry, rz = r
        rows = []
        for i in range(rings + 1):
            th = math.pi * i / rings
            row = []
            for k in range(seg):
                ph = math.tau * (k + 0.5 * (i % 2)) / seg
                j = 1.0
                if jitter and 0 < i < rings:
                    j = 1.0 + self.rnd.uniform(-jitter, jitter)
                x = cx + rx * j * math.sin(th) * math.cos(ph)
                z = cz + rz * j * math.sin(th) * math.sin(ph)
                y = cy + ry * j * math.cos(th)
                if flat_bottom is not None:
                    y = max(y, flat_bottom)
                row.append((x, y, z))
            rows.append(row)
        par = [cx, cy, cz, rx, ry, rz] + list(par_extra or [0, 0])
        for i in range(rings):
            for k in range(seg):
                k2 = (k + 1) % seg
                a, b = rows[i][k], rows[i][k2]
                cc, d = rows[i + 1][k2], rows[i + 1][k]
                if i > 0:
                    self.tri(a, b, cc, mat, col, 1, par)
                if i < rings - 1:
                    self.tri(a, cc, d, mat, col, 1, par)

    def cylinder(self, base, axis, r, length, mat, col, sides=10, caps=(True, True), cap_mat=None, r1=None):
        """Cylinder (or cone with r1) from base along unit axis."""
        base, axis = np.asarray(base, float), norm(axis)
        up = np.array([0, 1.0, 0]) if abs(axis[1]) < 0.9 else np.array([1.0, 0, 0])
        u = norm(np.cross(axis, up))
        w = np.cross(axis, u)
        r1 = r if r1 is None else r1
        top = base + axis * length
        ring0 = [tuple(base + r * (math.cos(a) * u + math.sin(a) * w))
                 for a in (math.tau * k / sides for k in range(sides))]
        ring1 = [tuple(top + r1 * (math.cos(a) * u + math.sin(a) * w))
                 for a in (math.tau * k / sides for k in range(sides))]
        par = list(base) + list(axis) + [0, 0]
        for k in range(sides):
            k2 = (k + 1) % sides
            self.quad(ring0[k], ring0[k2], ring1[k2], ring1[k], mat, col, 3, par)
        cm, cc = cap_mat or (mat, col)
        if caps[0]:
            for k in range(sides):
                self.tri(tuple(base), ring0[k], ring0[(k + 1) % sides], cm, cc)
        if caps[1]:
            for k in range(sides):
                self.tri(tuple(top), ring1[k], ring1[(k + 1) % sides], cm, cc)

    def tube(self, axis, start, end, qc, yc, a, b, mat, col, seg=12, ybot=None):
        """A long rounded shape along X (axis 0) or Z (axis 2): its section
        is the upper half-plus of an ellipse (half widths a across, b up),
        flattened at ybot.  Smooth normals across the section."""
        pts = []
        for k in range(seg + 1):
            t = math.pi * k / seg          # 0..pi over the top
            q = qc + a * math.cos(t)
            y = yc + b * math.sin(t)
            pts.append((q, y))
        lo = ybot if ybot is not None else yc
        prof = [(qc + a, lo)] + pts + [(qc - a, lo)]
        par = [axis, qc, yc, a, b, 0, 0, 0]

        def P(s, q, y):
            return (s, y, q) if axis == 0 else (q, y, s)
        for k in range(len(prof) - 1):
            (q0, y0), (q1, y1) = prof[k], prof[k + 1]
            self.quad(P(start, q0, y0), P(end, q0, y0), P(end, q1, y1), P(start, q1, y1), mat, col, 4, par)
        # End caps (flat).
        for s in (start, end):
            c = P(s, qc, (yc + lo) / 2)
            for k in range(len(prof) - 1):
                self.tri(c, P(s, *prof[k]), P(s, *prof[k + 1]), mat, col, 0)


# ---------------------------------------------------------------------------
# Plan -> scene

def RX(x):
    return float(x)


def RZ(gy):
    return float(gy) * R2


def RY(h):
    return float(h) * R2


def build_house(sc, b):
    x0, y0, x1, y1 = b["rect"]
    X0, X1, Z0, Z1 = RX(x0), RX(x1), RZ(y0), RZ(y1)
    h = b["height"]
    flat = b.get("flat")
    Hw = RY(h * (1.0 if flat else 0.78))
    wall = b["wall"]
    wcol = COLOURS.get(wall, (0.7, 0.7, 0.7))
    wmat = {"brick": "brick", "concrete": "stucco", "gray": "stucco"}.get(wall, "siding")
    trim = (0.90, 0.89, 0.85)
    sc.begin("building", y1)
    # Walls and a foundation.
    sc.box(X0, X1, 0, Hw, Z0, Z1, wmat, wcol, "sewn")
    sc.box(X0 - 0.6, X1 + 0.6, 0, 3.2, Z1 - 1, Z1 + 0.8, "concrete", (0.55, 0.53, 0.50), "tsew")
    # Corner boards.
    if wmat == "siding":
        for xc in (X0, X1 - 2.6):
            sc.box(xc, xc + 2.6, 3.2, Hw, Z1, Z1 + 0.6, "paint", trim, "sew")
    door_x = b.get("door", (x0 + x1) // 2)
    shop = bool(b.get("sign"))
    if shop:
        build_storefront(sc, b, X0, X1, Z1, Hw, door_x)
    else:
        # Door with a frame, a step and a little porch roof.
        dw, dh = 15.0, min(Hw * 0.72, 44.0)
        garage = b.get("garage") or (flat and not shop)
        if garage:
            gw = min(46.0, (X1 - X0) * 0.55)
            sc.box(door_x - gw / 2 - 2, door_x + gw / 2 + 2, 0, min(Hw * 0.8, 50) + 2, Z1, Z1 + 0.7, "paint", trim, "sew")
            sc.box(door_x - gw / 2, door_x + gw / 2, 0, min(Hw * 0.8, 50), Z1 + 0.7, Z1 + 1.0, "garage",
                   (0.80, 0.79, 0.76), "s")
        else:
            dc = COLOURS.get(b.get("door_ramp", "dirt"), (0.4, 0.28, 0.2))
            sc.box(door_x - dw / 2 - 2, door_x + dw / 2 + 2, 0, dh + 2, Z1, Z1 + 0.7, "paint", trim, "sew")
            sc.box(door_x - dw / 2, door_x + dw / 2, 0, dh, Z1 + 0.7, Z1 + 1.1, "door", dc, "s")
            sc.box(door_x + dw / 2 - 4, door_x + dw / 2 - 2.5, dh * 0.45, dh * 0.5, Z1 + 1.1, Z1 + 1.8, "metal",
                   (0.85, 0.75, 0.4), "tse")
            sc.box(door_x - dw / 2 - 6, door_x + dw / 2 + 6, 0, 2.5, Z1 + 0.8, Z1 + 9, "concrete",
                   (0.66, 0.64, 0.60), "tsew")
            sc.box(door_x - dw / 2 - 8, door_x + dw / 2 + 8, dh + 3, dh + 4.2, Z1, Z1 + 10, "paint",
                   ROOF_COLOURS.get(b["roof"], (0.3, 0.3, 0.3)), "tsew")
        # Windows.
        ww, wh = 17.0, min(Hw * 0.36, 26.0)
        wy = max(Hw * 0.38, 12.0)
        xs = []
        x = X0 + 16
        while x + ww < X1 - 12:
            if abs(x + ww / 2 - door_x) > (36 if not garage else 40):
                xs.append(x)
                x += ww + 22
            else:
                x += 8
        for wx in xs:
            build_window(sc, wx, wx + ww, wy, wy + wh, Z1, trim, shutters=(wmat == "siding"),
                         shutter_col=ROOF_COLOURS.get(b["roof"], (0.25, 0.25, 0.28)))
    # Roof.
    rcol = ROOF_COLOURS.get(b["roof"], (0.35, 0.33, 0.32))
    if flat:
        ov = 0.0
        sc.box(X0, X1, Hw, Hw + 0.2, Z0, Z1, "gravel", (0.50, 0.49, 0.47), "t")
        pc = wcol if wmat != "brick" else (0.62, 0.60, 0.56)
        for bx in ((X0 - 1, X1 + 1, Z0 - 1, Z0 + 3), (X0 - 1, X1 + 1, Z1 - 3, Z1 + 1),
                   (X0 - 1, X0 + 3, Z0, Z1), (X1 - 3, X1 + 1, Z0, Z1)):
            sc.box(bx[0], bx[1], Hw, Hw + 5, bx[2], bx[3], "concrete", (0.70, 0.69, 0.66), "tsewn")
        # Rooftop units.
        n = max(1, int((X1 - X0) // 110))
        for i in range(n):
            ux = X0 + 20 + i * (X1 - X0 - 50) / max(1, n) + sc.rnd.uniform(0, 20)
            uz = Z0 + 18 + sc.rnd.uniform(0, max(1, (Z1 - Z0) - 70))
            sc.box(ux, ux + 26, Hw, Hw + 16, uz, uz + 22, "vent", (0.68, 0.69, 0.70), "tsewn")
            sc.cylinder((ux + 13, Hw + 16, uz + 11), (0, 1, 0), 6, 1.5, "metal", (0.35, 0.36, 0.38), 10)
    else:
        ov = 5.0
        ex0, ex1, ez0, ez1 = X0 - ov, X1 + ov, Z0 - ov, Z1 + ov
        d = (ez1 - ez0) / 2
        pitch = 0.62
        yr = Hw + d * pitch
        rx0, rx1 = ex0 + d, ex1 - d
        if rx1 < rx0:
            rx0 = rx1 = (ex0 + ex1) / 2
        zc = (ez0 + ez1) / 2
        A, B, C, D = (ex0, Hw, ez1), (ex1, Hw, ez1), (ex1, Hw, ez0), (ex0, Hw, ez0)
        R0, R1 = (rx0, yr, zc), (rx1, yr, zc)
        sc.quad(A, B, R1, R0, "shingle", rcol, 0, [Hw, 0])        # south
        sc.quad(C, D, R0, R1, "shingle", rcol, 0, [Hw, 0])        # north
        sc.tri(B, C, R1, "shingle", rcol, 0, [Hw, 0])             # east
        sc.tri(D, A, R0, "shingle", rcol, 0, [Hw, 0])             # west
        # Fascia board under the eaves, and a ridge cap.
        sc.box(ex0, ex1, Hw - 2.2, Hw, ez1 - 0.6, ez1, "paint", trim, "s")
        if rx1 > rx0:
            sc.box(rx0, rx1, yr - 0.4, yr + 0.9, zc - 1.2, zc + 1.2, "shingle", tuple(c * 0.8 for c in rcol), "ts", None, [Hw, 0])
        if b.get("chimney", True) and (X1 - X0) > 150:
            cx = X0 + (X1 - X0) * 0.72
            cz = zc - 6
            sc.box(cx, cx + 12, Hw, yr + 14, cz, cz + 12, "brick", (0.52, 0.26, 0.2), "tsewn")
            sc.box(cx - 1, cx + 13, yr + 14, yr + 16, cz - 1, cz + 13, "concrete", (0.6, 0.58, 0.55), "tsewn")
    return Hw


def build_window(sc, x0, x1, y0, y1, Z1, trim, shutters=True, shutter_col=(0.2, 0.2, 0.2)):
    t = 1.6
    # Frame (four strips standing proud of the wall), the pane set back in it.
    sc.box(x0 - t, x1 + t, y1, y1 + t, Z1, Z1 + 0.7, "paint", trim, "tsew")
    sc.box(x0 - t, x1 + t, y0 - t, y0, Z1, Z1 + 0.7, "paint", trim, "sew")
    sc.box(x0 - t, x0, y0, y1, Z1, Z1 + 0.7, "paint", trim, "sew")
    sc.box(x1, x1 + t, y0, y1, Z1, Z1 + 0.7, "paint", trim, "sew")
    sc.box(x0, x1, y0, y1, Z1 + 0.1, Z1 + 0.2, "glass", (0.10, 0.12, 0.15), "s", None, [y0, y1])
    sc.box(x0 - t, x1 + t, y0 + (y1 - y0) / 2 - 0.6, y0 + (y1 - y0) / 2 + 0.6, Z1 + 0.3, Z1 + 0.9, "paint", trim, "s")
    sc.box((x0 + x1) / 2 - 0.6, (x0 + x1) / 2 + 0.6, y0, y1, Z1 + 0.3, Z1 + 0.9, "paint", trim, "s")
    sc.box(x0 - t - 1, x1 + t + 1, y0 - t - 1.5, y0 - t, Z1, Z1 + 2.2, "paint", trim, "ts")
    if shutters:
        for sx in (x0 - t - 6, x1 + t):
            sc.box(sx, sx + 6, y0 - t, y1 + t, Z1, Z1 + 0.8, "shutter", shutter_col, "sew")


def build_storefront(sc, b, X0, X1, Z1, Hw, door_x):
    gy1 = Hw * 0.5
    # Big windows with mullions, a glass door, an awning and a sign.
    sc.box(X0 + 8, X1 - 8, 3.2, gy1, Z1, Z1 + 0.3, "glass", (0.18, 0.22, 0.26), "s", None, [3.2, gy1])
    x = X0 + 8
    while x <= X1 - 8:
        sc.box(x - 1, x + 1, 3.2, gy1, Z1 + 0.3, Z1 + 1.0, "metal", (0.22, 0.22, 0.24), "s")
        x += 38
    sc.box(X0 + 8, X1 - 8, gy1, gy1 + 1.6, Z1 + 0.3, Z1 + 1.2, "metal", (0.22, 0.22, 0.24), "ts")
    sc.box(door_x - 13, door_x + 13, 3.2, gy1 - 3, Z1 + 0.4, Z1 + 0.6, "glass", (0.12, 0.15, 0.18), "s", None, [3.2, gy1])
    sc.box(door_x - 14, door_x + 14, gy1 - 3, gy1 - 1, Z1 + 0.6, Z1 + 1.2, "metal", (0.6, 0.6, 0.62), "s")
    # Awning: a sloped striped sheet.
    ay = gy1 + 6
    a0, a1 = (X0 + 4, ay + 10, Z1), (X1 - 4, ay + 10, Z1)
    a2, a3 = (X1 - 4, ay - 4, Z1 + 16), (X0 + 4, ay - 4, Z1 + 16)
    col = COLOURS.get(b.get("door_ramp", "teal"))
    sc.quad(a3, a2, a1, a0, "awning", col)
    sc.box(X0 + 4, X1 - 4, ay - 8, ay - 4, Z1 + 15.6, Z1 + 16.4, "awning", col, "sew")
    # Sign board above the awning.
    text = b.get("sign_text", "MAPLE MARKET")
    sw = min(220.0, (X1 - X0) * 0.6)
    sx0 = (X0 + X1) / 2 - sw / 2
    sy0, sy1 = ay + 16, min(Hw - 6, ay + 40)
    img = Image.new("RGB", (int(sw * 4), int((sy1 - sy0) * 4)), (122, 22, 20))
    dr = ImageDraw.Draw(img)
    size = int((sy1 - sy0) * 4 * 0.62)
    font = ImageFont.truetype(FONT, size)
    while dr.textlength(text, font=font) > img.width * 0.9 and size > 8:
        size -= 2
        font = ImageFont.truetype(FONT, size)
    tw = dr.textlength(text, font=font)
    dr.text(((img.width - tw) / 2, img.height * 0.17), text, font=font, fill=(244, 232, 200))
    dr.rectangle((4, 4, img.width - 5, img.height - 5), outline=(240, 220, 180), width=4)
    sc.images.append(np.asarray(img, np.float32) / 255.0)
    sc.box(sx0 - 1.5, sx0 + sw + 1.5, sy0 - 1.5, sy1 + 1.5, Z1, Z1 + 1.6, "metal", (0.2, 0.2, 0.2), "tsew")
    sc.box(sx0, sx0 + sw, sy0, sy1, Z1 + 1.6, Z1 + 2.0, "sign", (1, 1, 1), "s", None,
           [sx0, sy1, sw, sy1 - sy0, len(sc.images) - 1])


def build_tree(sc, t, seed):
    x, y = t["pos"]
    r = float(t.get("r", 26))
    trunk = float(t.get("trunk", 22))
    rnd = random.Random(seed)
    X, Z = RX(x), RZ(y)
    sc.begin("tree", y)
    cy = RY(trunk + 0.7 * r)
    sc.cylinder((X, 0, Z), (0, 1, 0), 3.4, cy, "bark", (0.36, 0.27, 0.20), 9, (False, False), r1=2.2)
    # Two branches into the crown.
    for ang in (rnd.uniform(0, 3), rnd.uniform(3, 6)):
        d = norm([math.cos(ang), 1.2, math.sin(ang)])
        sc.cylinder((X, cy * 0.62, Z), d, 1.6, r * 0.7, "bark", (0.33, 0.25, 0.19), 6, (False, False), r1=0.8)
    green = COLOURS["grass"] if t.get("ramp") == "grass" else COLOURS["foliage"]
    green = tuple(c * rnd.uniform(0.92, 1.08) for c in green)
    # Crown: one big clump plus smaller ones around it, a little lumpy.
    sc.ellipsoid((X, cy, Z), (r * 0.85, r * 0.78, r * 0.85), "leaf", green, 14, 9, 0.06, [seed, 0])
    n = 9 if r > 24 else 7
    for i in range(n):
        a = math.tau * i / n + rnd.uniform(-0.3, 0.3)
        e = rnd.uniform(-0.25, 0.75)
        rr = r * rnd.uniform(0.42, 0.6)
        dist = r * rnd.uniform(0.5, 0.62)
        cx = X + math.cos(a) * dist * math.cos(e * 0.9)
        cz = Z + math.sin(a) * dist * math.cos(e * 0.9)
        cyy = cy + math.sin(e * 0.9) * dist * 0.85
        sc.ellipsoid((cx, cyy, cz), (rr, rr * 0.9, rr), "leaf", green, 10, 7, 0.08, [seed + i + 1, 0])
    sc.ellipsoid((X + rnd.uniform(-4, 4), cy + r * 0.55, Z + rnd.uniform(-4, 4)), (r * 0.5, r * 0.45, r * 0.5),
                 "leaf", green, 10, 7, 0.08, [seed + 99, 0])


def build_bush(sc, X, Z, r, col, seed, group="bush"):
    rnd = random.Random(seed)
    sc.begin(group, Z / R2)
    for i in range(3):
        rr = r * rnd.uniform(0.65, 0.9)
        sc.ellipsoid((X + rnd.uniform(-r, r) * 0.5, rr * 0.75, Z + rnd.uniform(-r, r) * 0.3),
                     (rr, rr * 0.85, rr), "leaf", col, 9, 6, 0.08, [seed + i, 0], flat_bottom=0.0)


def build_hedge(sc, hd):
    x0, y0, x1, y1 = hd["rect"]
    hh = RY(hd.get("height", 16))
    col = (0.20, 0.36, 0.15)
    sc.begin("hedge", y1)
    if (x1 - x0) >= (y1 - y0):
        a = (RZ(y1) - RZ(y0)) / 2
        sc.tube(0, RX(x0), RX(x1), (RZ(y0) + RZ(y1)) / 2, hh - a * 0.8, a, a * 0.8 + 0.5, "leaf", col, 10, 0.0)
        sc.box(RX(x0), RX(x1), 0, hh - a * 0.8, RZ(y0), RZ(y1), "leaf", col, "sewn", None, [11, 0])
    else:
        a = (RX(x1) - RX(x0)) / 2
        sc.tube(2, RZ(y0), RZ(y1), (RX(x0) + RX(x1)) / 2, hh - a * 0.8, a, a * 0.8 + 0.5, "leaf", col, 10, 0.0)
        sc.box(RX(x0), RX(x1), 0, hh - a * 0.8, RZ(y0), RZ(y1), "leaf", col, "sewn", None, [12, 0])


def build_fence(sc, f):
    x0, y0, x1, y1 = f["rect"]
    fh = RY(f.get("height", 20)) * 0.75
    col = {"sand": (0.90, 0.88, 0.82), "dirt": (0.52, 0.38, 0.26)}.get(f.get("ramp", "sand"), (0.85, 0.83, 0.78))
    mat = "paint" if f.get("ramp", "sand") == "sand" else "wood"
    sc.begin("fence", y1)
    horiz = (x1 - x0) >= (y1 - y0)
    zc = (RZ(y0) + RZ(y1)) / 2
    if horiz:
        X = RX(x0)
        while X < RX(x1) - 3:
            sc.box(X, X + 3.6, 0, fh, zc - 0.6, zc + 0.6, mat, col, "sew")
            sc.tri((X, fh, zc + 0.6), (X + 3.6, fh, zc + 0.6), (X + 1.8, fh + 2.5, zc + 0.6), mat, col)
            X += 6.0
        for ry in (fh * 0.25, fh * 0.75):
            sc.box(RX(x0), RX(x1), ry, ry + 2.2, zc - 1.8, zc - 0.6, mat, tuple(c * 0.85 for c in col), "ts")
    else:
        sc.box(RX(x0), RX(x1), 0, fh, RZ(y0), RZ(y1), mat, col, "tsew")


def _sstep(a, b, x):
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def build_car(sc, car, seed):
    """A smooth lofted car body: superellipse sections along its length,
    a glass greenhouse, wheels, bumpers and lights.  Triangles use normal
    kind 5 (welded smooth normals)."""
    x, y = car["pos"]
    kind = car.get("kind", "sedan")   # sedan, pickup, van, police, ambulance
    boxy = kind in ("van", "ambulance")
    w, d = car.get("size", {"van": (84, 36), "ambulance": (88, 38), "pickup": (78, 36)}.get(kind, (70, 34)))
    col = {"police": (0.05, 0.05, 0.06), "ambulance": (0.92, 0.92, 0.90)}.get(
        kind, CAR_COLOURS.get(car.get("ramp", "blue"), (0.3, 0.3, 0.35)))
    rnd = random.Random(seed)
    sc.begin("car", y)
    X0, X1 = RX(x) + 1, RX(x + w) - 1
    Zm = (RZ(y - d) + RZ(y)) / 2
    half = min(16.5, (RZ(y) - RZ(y - d)) / 2 - 1.5)
    L = X1 - X0
    face = car.get("face", 1)          # 1: front to the east

    def fx(t):
        return X0 + t * L if face > 0 else X1 - t * L
    yb = 4.2                            # body underside
    roof = (34.0 if boxy else 24.0 if kind == "pickup" else 23.0) + rnd.uniform(-0.6, 0.6)
    glass_t = {"van": (0.62, 0.94), "ambulance": (0.78, 0.94), "pickup": (0.45, 0.77)}.get(kind, (0.14, 0.79))

    def belt(t):                        # waist line: hood dips at the nose
        if boxy:
            return 14.0 - 2.0 * _sstep(0.90, 1.0, t) ** 1.5 - 1.2 * _sstep(0.06, 0.0, t)
        return 13.2 - 2.6 * _sstep(0.80, 1.0, t) ** 1.5 - 1.6 * _sstep(0.12, 0.0, t) + 0.3 * t

    def top(t):                         # roof line with screens
        if kind == "ambulance":
            # Tall box body behind a lower cab with its own windscreen.
            box = _sstep(0.0, 0.03, t) * _sstep(0.72, 0.69, t)
            cab = _sstep(0.0, 0.03, t) * _sstep(0.97, 0.86, t)
            return belt(t) + max((roof - belt(t)) * box, (roof - 8.0 - belt(t)) * cab)
        if boxy:
            up = _sstep(0.0, 0.04, t) * _sstep(0.96, 0.84, t)
        elif kind == "pickup":
            up = _sstep(0.44, 0.50, t) * _sstep(0.80, 0.68, t)
        else:
            up = _sstep(0.12, 0.36, t) * _sstep(0.80, 0.60, t)
        return belt(t) + (roof - belt(t)) * up

    def endk(t):                        # rounding of the ends (plan view)
        u = abs(2 * t - 1)
        return max(0.0, 1 - u ** 7) ** 0.28

    NS, NA = 64, 48
    ts = [0.5 - 0.5 * math.cos(math.pi * i / NS) for i in range(NS + 1)]
    grid = []
    for t in ts:
        e = endk(t)
        bt, tp = belt(t), top(t)
        H = (tp - yb) * (0.55 + 0.45 * e)
        W = half * (0.35 + 0.65 * e)
        row = []
        for k in range(NA + 1):
            th = math.pi * k / NA
            c, sn = math.cos(th), math.sin(th)
            zz = math.copysign(abs(c) ** (2 / 6.0), c)
            yy = abs(sn) ** (2 / 3.2)
            Y = yb + H * yy
            taper = 1 - 0.26 * _sstep(bt, tp + 0.01, Y)
            row.append((fx(t), Y, Zm + W * zz * taper, t, Y, bt, tp))
        grid.append(row)
    paint = col
    for i in range(NS):
        for k in range(NA):
            q = (grid[i][k], grid[i + 1][k], grid[i + 1][k + 1], grid[i][k + 1])
            tc = sum(p[3] for p in q) / 4
            Yc = sum(p[4] for p in q) / 4
            bt, tp = q[0][5], q[0][6]
            glassy = tp - bt > 3 and bt + 0.7 < Yc < tp - 1.0 and glass_t[0] < tc < glass_t[1]
            # Thin pillars between the side windows.
            mid_pillar = abs(tc - 0.49) < 0.012 and abs(grid[i][k][2] - Zm) > half * 0.4
            body = paint
            if kind == "police" and 0.26 < tc < 0.74 and Yc < bt - 0.5:
                body = (0.92, 0.92, 0.90)                 # white doors
            elif kind == "ambulance" and 9.0 < Yc < 11.5:
                body = (0.75, 0.08, 0.06)                 # red stripe
            m, cc = ("glass", (0.06, 0.08, 0.10)) if glassy and not mid_pillar else ("carpaint", body)
            P = [(p[0], p[1], p[2]) for p in q]
            sc.tri(P[0], P[1], P[2], m, cc, 5)
            sc.tri(P[0], P[2], P[3], m, cc, 5)
    # Underside (in shadow, closes the shape for shadow casting).
    sc.box(min(fx(0.06), fx(0.94)), max(fx(0.06), fx(0.94)), 2.2, yb + 0.3, Zm - half * 0.72, Zm + half * 0.72,
           "rubber", (0.06, 0.06, 0.06), "sewn")
    # Bumpers: dark rubber strips round the ends.
    for t0 in (0.0, 1.0):
        bx = fx(t0)
        s = 1 if (t0 > 0.5) == (face > 0) else -1
        sc.box(min(bx - s * 3.0, bx + s * 0.3), max(bx - s * 3.0, bx + s * 0.3), 4.6, 7.4,
               Zm - half * 0.66, Zm + half * 0.66, "rubber", (0.09, 0.09, 0.10), "tsewn")
    # Wheels with tyres and metal hubs.
    for t in (0.19, 0.80):
        for zs in (Zm + half - 3.2, Zm - half + 0.8):
            sc.cylinder((fx(t), 6.4, zs), (0, 0, 1), 6.3, 2.6, "rubber", (0.05, 0.05, 0.055), 20,
                        (False, True), cap_mat=("rubber", (0.06, 0.06, 0.065)))
            sc.cylinder((fx(t), 6.4, zs + 2.6), (0, 0, 1), 3.6, 0.35, "metal", (0.60, 0.61, 0.63), 16,
                        (False, True))
    # Pickup: an open load bed behind the cab (dark liner set into the body).
    if kind == "pickup":
        b0, b1 = sorted((fx(0.06), fx(0.42)))
        yb2 = belt(0.25) + 0.15
        sc.box(b0, b1, yb2 - 0.2, yb2, Zm - half * 0.78, Zm + half * 0.78, "metal", (0.22, 0.22, 0.23), "t")
        for zz in (Zm - half * 0.80, Zm + half * 0.80 - 1.0):
            sc.box(b0, b1, yb2, yb2 + 1.2, zz, zz + 1.0, "carpaint", paint, "tsewn")
    # Door mirrors at the base of the windscreen.
    if glass_t[1] - glass_t[0] > 0.1:
        tm = min(glass_t[1] - 0.03, 0.97)
        mx, my = fx(tm), belt(tm) + 1.2
        for sgn in (1, -1):
            sc.ellipsoid((mx, my, Zm + sgn * (half + 1.0)), (1.4, 1.1, 1.6), "carpaint", paint, 8, 4)
    # Number plates front and back.
    for t0, sgn in ((0.0, -1), (1.0, 1)):
        px = fx(t0)
        d0 = 1 if (t0 > 0.5) == (face > 0) else -1
        sc.box(min(px + d0 * 0.2, px + d0 * 0.6), max(px + d0 * 0.2, px + d0 * 0.6), 7.6, 10.0,
               Zm - 4.5, Zm + 4.5, "paint", (0.88, 0.87, 0.80), "tsewn")
    # Ambulance: a red cross on the roof of the box.
    if kind == "ambulance":
        cx, cy = fx(0.36), top(0.36) + 0.05
        red = (0.78, 0.07, 0.06)
        sc.box(cx - 9, cx + 9, cy, cy + 0.15, Zm - 3, Zm + 3, "paint", red, "t")
        sc.box(cx - 3, cx + 3, cy, cy + 0.15, Zm - 9, Zm + 9, "paint", red, "t")
    # Emergency light bar on the roof: red and blue.
    if kind in ("police", "ambulance"):
        tb = 0.5 if kind == "police" else 0.86
        bx, by = fx(tb), top(tb)
        sc.box(bx - 2.5, bx + 2.5, by, by + 1.2, Zm - half * 0.7, Zm + half * 0.7, "metal", (0.15, 0.15, 0.16), "tsewn")
        sc.box(bx - 2.2, bx + 2.2, by + 1.2, by + 3.4, Zm, Zm + half * 0.65, "lamp", (0.95, 0.10, 0.08), "tsewn")
        sc.box(bx - 2.2, bx + 2.2, by + 1.2, by + 3.4, Zm - half * 0.65, Zm, "lamp", (0.10, 0.25, 1.0), "tsewn")
    # Lights.
    for zz in (Zm + half * 0.62, Zm - half * 0.62):
        sc.ellipsoid((fx(0.985), belt(0.985) - 2.4, zz), (1.0, 1.0, 2.2), "lamp", (1.0, 0.96, 0.85), 8, 4)
        sc.ellipsoid((fx(0.012), belt(0.012) - 1.8, zz), (0.9, 0.9, 2.4), "lamp", (0.80, 0.06, 0.05), 8, 4)


def build_lamp(sc, l):
    x, y = l["pos"]
    X, Z = RX(x), RZ(y)
    sc.begin("lamp", y)
    H = RY(64)
    dark = (0.20, 0.21, 0.22)
    sc.box(X - 2.5, X + 2.5, 0, 3, Z - 2.5, Z + 2.5, "metal", dark, "tsew")
    sc.cylinder((X, 0, Z), (0, 1, 0), 1.3, H, "metal", dark, 8, (False, True))
    # Arm towards the road (east or west, whichever way the road is).
    s = l.get("arm", 1 if x < 640 else -1)
    sc.cylinder((X, H - 3, Z), (s, 0.12, 0), 0.9, 16, "metal", dark, 6, (False, False))
    hx = X + s * 16
    sc.box(min(hx - 5 * s, hx + 3 * s), max(hx - 5 * s, hx + 3 * s), H - 3, H + 0.5, Z - 3, Z + 3, "metal", dark, "tsewn")
    sc.box(min(hx - 4.5 * s, hx + 2.5 * s), max(hx - 4.5 * s, hx + 2.5 * s), H - 3.6, H - 3, Z - 2.4, Z + 2.4,
           "lamp", (1.0, 0.96, 0.80), "sewb")


def build_border(sc, w, h, width=10):
    """A low wall all round the map (the edge the player can't cross)."""
    col = (0.64, 0.62, 0.58)
    sc.begin("border", h)
    W, Hh = RX(w), RZ(h)
    t = RZ(width)
    sc.box(0, W, 0, RY(16), 0, t, "block", col, "tsew")
    sc.box(-1, W + 1, RY(16), RY(16) + 2.5, -1, t + 1.5, "concrete", (0.72, 0.70, 0.66), "tsewn")
    sc.box(0, width, 0, RY(10), t, Hh, "block", col, "tsew")
    sc.box(W - width, W, 0, RY(10), t, Hh, "block", col, "tsew")
    sc.box(0, W, 0, RY(10), Hh - t, Hh, "block", col, "tsew")


def build_props(sc, plan, c_attr):
    """Small street furniture from plan["props"]."""
    for p in plan.get("props", []):
        kind = p["kind"]
        if "pos" not in p:
            build_clutter(sc, p, c_attr)
            continue
        x, y = p["pos"]
        X, Z = RX(x), RZ(y)
        if kind == "bush":
            col = COLOURS["foliage"] if p.get("dark", True) else (0.30, 0.45, 0.20)
            build_bush(sc, X, Z, p.get("r", 7.0), col, int(x * 7 + y))
            c_attr(x - 5, y - 4, x + 5, y + 2, 10)
        elif kind == "mailbox":
            sc.begin("prop", y)
            sc.box(X - 0.8, X + 0.8, 0, 18, Z - 0.8, Z + 0.8, "wood", (0.40, 0.30, 0.22), "sew")
            sc.box(X - 5, X + 5, 18, 23.5, Z - 3, Z + 3, "metal", (0.20, 0.22, 0.26), "tsewn")
            sc.box(X + 3, X + 3.8, 22, 28, Z + 2, Z + 3, "paint", (0.75, 0.10, 0.08), "sew")
            c_attr(x - 3, y - 2, x + 3, y + 2, 14)
        elif kind == "hydrant":
            sc.begin("prop", y)
            red = (0.70, 0.12, 0.08)
            sc.cylinder((X, 0, Z), (0, 1, 0), 3.2, 12, "paint", red, 10, (False, True))
            sc.ellipsoid((X, 12, Z), (3.2, 2.6, 3.2), "paint", red, 10, 5)
            sc.cylinder((X - 5, 8, Z), (1, 0, 0), 1.3, 10, "paint", red, 6)
            c_attr(x - 3, y - 2, x + 3, y + 2, 10)
        elif kind == "bin":
            sc.begin("prop", y)
            col = (0.18, 0.34, 0.22)
            sc.cylinder((X, 0, Z), (0, 1, 0), 5.2, 17, "metal", col, 12, (False, True), r1=5.8)
            sc.cylinder((X, 17, Z), (0, 1, 0), 6.2, 1.6, "metal", (0.15, 0.16, 0.17), 12)
            c_attr(x - 5, y - 4, x + 5, y + 3, 14)
        elif kind == "bench":
            sc.begin("prop", y)
            wood = (0.50, 0.34, 0.22)
            iron = (0.12, 0.12, 0.13)
            L = p.get("len", 34)
            for lx in (X + 3, X + L - 5):
                sc.box(lx, lx + 2, 0, 9, Z - 5, Z + 4, "metal", iron, "tsew")
                sc.box(lx, lx + 2, 9, 19, Z - 6, Z - 4, "metal", iron, "tsew")
            for k in range(3):
                sc.box(X, X + L, 8.5, 9.6, Z - 4 + k * 2.8, Z - 2 + k * 2.8, "wood", wood, "ts")
            for k in range(2):
                sc.box(X, X + L, 12 + k * 3.6, 14.4 + k * 3.6, Z - 6, Z - 5, "wood", wood, "ts")
            c_attr(x, y - 4, x + L, y + 3, 10)
        elif kind == "planter":
            sc.begin("prop", y)
            sc.box(X - 9, X + 9, 0, 7, Z - 6, Z + 6, "block", (0.62, 0.60, 0.56), "tsew")
            build_bush(sc, X, Z, 7, (0.28, 0.44, 0.2), int(x + y * 3), "prop")
            c_attr(x - 7, y - 4, x + 7, y + 4, 12)
        else:
            build_clutter(sc, p, c_attr)


CLUTTER_COLOURS = {
    "green": (0.16, 0.30, 0.20), "blue": (0.14, 0.22, 0.40), "rust": (0.45, 0.22, 0.12),
    "gray": (0.42, 0.43, 0.44), "yellow": (0.80, 0.62, 0.12), "red": (0.62, 0.12, 0.08),
}


def build_clutter(sc, p, c_attr):
    """The mess a level fights through: crates, dumpsters, tyres, walls,
    junk, barriers, cones, pallets.  Positions are ground pixels; a "rect"
    kind covers (x0, y0, x1, y1)."""
    kind = p["kind"]
    q = p.get("pos", p.get("rect", (0, 0)))
    rnd = random.Random(int(q[0] * 31 + q[1] * 17) + len(kind))
    if kind == "wall":
        x0, y0, x1, y1 = p["rect"]
        h = p.get("height", 22)
        mat = p.get("mat", "block")
        col = {"brick": (0.55, 0.26, 0.18), "block": (0.62, 0.60, 0.56)}.get(mat, (0.6, 0.6, 0.6))
        sc.begin("wall", y1)
        sc.box(RX(x0), RX(x1), 0, RY(h), RZ(y0), RZ(y1), mat, col, "tsewn")
        sc.box(RX(x0) - 0.6, RX(x1) + 0.6, RY(h), RY(h) + 1.6, RZ(y0) - 0.6, RZ(y1) + 0.6,
               "concrete", (0.66, 0.65, 0.62), "tsewn")
        c_attr(x0, y0, x1, y1, h)
        return
    if kind == "ridge":
        # A rubble ridge: boulders along a curve, impassable.
        import winding
        C = winding.curve(p["points"], step=p.get("r", 10) * 0.9)
        rr = p.get("r", 10)
        rock = (0.34, 0.31, 0.27)
        for k, (x, y) in enumerate(C):
            sc.begin("prop", y + rr * 0.5)
            r = rr * rnd.uniform(0.7, 1.25)
            sc.ellipsoid((RX(x) + rnd.uniform(-3, 3), r * 0.35, RZ(y) + rnd.uniform(-3, 3)),
                         (r, r * rnd.uniform(0.7, 1.1), r * 0.9), "concrete",
                         tuple(c * rnd.uniform(0.85, 1.1) for c in rock), 8, 5, jitter=0.18, flat_bottom=0)
            c_attr(x - r * 0.8, y - r * 0.6, x + r * 0.8, y + r * 0.6, int(r * 0.9))
        return
    if kind == "barrier":
        x0, y0, x1, y1 = p["rect"]
        sc.begin("prop", y1)
        col = (0.70, 0.69, 0.66)
        if x1 - x0 >= y1 - y0:
            zc = (RZ(y0) + RZ(y1)) / 2
            sc.box(RX(x0), RX(x1), 0, 4, zc - 4.5, zc + 4.5, "concrete", col, "tsewn")
            sc.box(RX(x0), RX(x1), 4, 14, zc - 2, zc + 2, "concrete", col, "tsewn")
        else:
            xc = (x0 + x1) / 2
            sc.box(xc - 4.5, xc + 4.5, 0, 4, RZ(y0), RZ(y1), "concrete", col, "tsewn")
            sc.box(xc - 2, xc + 2, 4, 14, RZ(y0), RZ(y1), "concrete", col, "tsewn")
        c_attr(x0, y0, x1, y1, 10)
        return
    x, y = p["pos"]
    X, Z = RX(x), RZ(y)
    if kind == "crate":
        s = p.get("size", 14)
        sc.begin("prop", y + s / 2)
        wood = (0.58, 0.44, 0.26)
        for k in range(p.get("stack", 1)):
            o = rnd.uniform(-1.5, 1.5) if k else 0
            sz = s * (0.85 if k else 1.0)
            y0 = k * s * 1.0
            sc.box(X - sz / 2 + o, X + sz / 2 + o, y0, y0 + sz, Z - sz * 0.7, Z + sz * 0.7, "wood", wood, "tsewn")
            sc.box(X - sz / 2 + o - 0.4, X + sz / 2 + o + 0.4, y0 + sz * 0.45, y0 + sz * 0.55, Z - sz * 0.7 - 0.4,
                   Z + sz * 0.7 + 0.4, "wood", tuple(c * 0.8 for c in wood), "sewn")
        c_attr(x - s / 2, y - s / 2, x + s / 2, y + s / 2, int(s * 0.7 * p.get("stack", 1)))
    elif kind == "dumpster":
        w, d = p.get("size", (40, 18))
        col = CLUTTER_COLOURS.get(p.get("col", "green"), (0.16, 0.30, 0.20))
        sc.begin("prop", y)
        X0, X1, Z0, Z1 = X - w / 2, X + w / 2, RZ(y - d), Z
        sc.box(X0, X1, 2, 26, Z0, Z1, "metal", col, "tsewn")
        sc.box(X0 - 1, X1 + 1, 26, 28, Z0 - 1, Z1 + 1, "metal", tuple(c * 0.7 for c in col), "tsewn")
        for xx in (X0 + 3, X1 - 6):
            sc.cylinder((xx, 2, Z1 - 3), (0, 0, 1), 2, 2, "rubber", (0.08, 0.08, 0.09), 8)
        c_attr(x - w / 2, y - d, x + w / 2, y, 20)
    elif kind == "tires":
        sc.begin("prop", y)
        n = p.get("n", 3)
        for k in range(n):
            ox, oz = rnd.uniform(-5, 5), rnd.uniform(-4, 4)
            sc.cylinder((X + ox, k * 3.6, Z + oz), (0, 1, 0), 6.5, 3.6, "rubber", (0.07, 0.07, 0.08), 12,
                        cap_mat=("rubber", (0.03, 0.03, 0.03)))
        c_attr(x - 8, y - 6, x + 8, y + 5, 3 * n)
    elif kind == "junk":
        sc.begin("prop", y + 8)
        cols = list(CLUTTER_COLOURS.values()) + [(0.58, 0.44, 0.26)]
        r = p.get("r", 16)
        for k in range(p.get("n", 7)):
            a = rnd.uniform(0, math.tau)
            d = rnd.uniform(0, r * 0.7)
            bx, bz = X + math.cos(a) * d, Z + math.sin(a) * d * 0.8
            bw, bh, bd = rnd.uniform(4, 12), rnd.uniform(3, 12), rnd.uniform(4, 10)
            mat = rnd.choice(["wood", "metal", "paint"])
            sc.box(bx - bw / 2, bx + bw / 2, 0, bh, bz - bd / 2, bz + bd / 2, mat, rnd.choice(cols), "tsewn")
        c_attr(x - r * 0.8, y - r * 0.6, x + r * 0.8, y + r * 0.5, 8)
    elif kind == "cone":
        sc.begin("prop", y)
        sc.box(X - 3.5, X + 3.5, 0, 1, Z - 3.5, Z + 3.5, "paint", (0.85, 0.35, 0.05), "tsew")
        sc.cylinder((X, 1, Z), (0, 1, 0), 2.8, 11, "paint", (0.92, 0.42, 0.06), 10, (False, False), r1=0.6)
    elif kind == "pallet":
        sc.begin("prop", y)
        wood = (0.62, 0.50, 0.32)
        for k in range(5):
            sc.box(X - 12, X + 12, 2, 3.2, Z - 9 + k * 4.2, Z - 6.5 + k * 4.2, "wood", wood, "tsewn")
        for zz in (Z - 9, Z - 1, Z + 7):
            sc.box(X - 12, X + 12, 0, 2, zz, zz + 2, "wood", tuple(c * 0.8 for c in wood), "sewn")


# ---------------------------------------------------------------------------
# Ground

def _paint_band(plan, K, seed, MAT, out, r0, W2):
    yy, xx = np.mgrid[r0:r0 + MAT.shape[0], 0:W2].astype(np.float32)
    gx, gy = (xx + 0.5) / K, (yy + 0.5) / K
    del yy, xx

    # Grass: patches of lighter and drier grass, blades, a few weeds.
    m = MAT == 0
    big = fbm(gx[m] / 70, gy[m] / 70, 3, seed)
    mid = fbm(gx[m] / 12, gy[m] / 12, 3, seed + 5)
    fine = hash2(gx[m] * K, gy[m] * K, seed + 9)
    blade = vnoise(gx[m] * 1.6, gy[m] * 0.35, seed + 3)
    base = np.array([0.27, 0.41, 0.17])
    dry = np.array([0.42, 0.46, 0.23])
    t = smooth(0.45, 0.75, big)[:, None]
    g = base * (1 - t) + dry * t
    g = g * (0.80 + 0.35 * mid[:, None]) * (0.86 + 0.22 * fine[:, None]) * (0.9 + 0.18 * blade[:, None])
    flowers = hash2(gx[m] * 0.7, gy[m] * 0.7, seed + 11) > 0.9985
    g[flowers] = g[flowers] * 0.55 + np.array([0.80, 0.78, 0.50]) * 0.45
    out[m] = g

    # Asphalt (roads and the lot): grain, stains, patches, cracks.
    for v, tone in ((1, 0.27), (3, 0.30)):
        m = MAT == v
        if not m.any():
            continue
        grain = hash2(gx[m] * K, gy[m] * K, seed + 21)
        st = fbm(gx[m] / 40, gy[m] / 40, 4, seed + 22)
        a = tone * (0.86 + 0.22 * grain) * (0.85 + 0.3 * st)
        patch = smooth(0.62, 0.70, fbm(gx[m] / 90, gy[m] / 90, 2, seed + 23))
        a = a * (1 - 0.14 * patch)
        crack = (np.abs(fbm(gx[m] / 26, gy[m] / 26, 4, seed + 24) - 0.5) < 0.005) & \
                (fbm(gx[m] / 60, gy[m] / 60, 2, seed + 25) > 0.58)
        a = np.where(crack, a * 0.55, a)
        out[m] = np.stack([a * 0.97, a * 0.98, a * 1.04], -1)

    # Concrete walks: slabs with joints, each a slightly different tone.
    for v in (2, 6):
        m = MAT == v
        if not m.any():
            continue
        slab = 18.0
        sx, sy = gx[m] / slab, gy[m] / slab
        tone = 0.64 + 0.06 * hash2(sx, sy, seed + 31)
        speck = hash2(gx[m] * K, gy[m] * K, seed + 32)
        stain = fbm(gx[m] / 25, gy[m] / 25, 3, seed + 33)
        c = tone * (0.92 + 0.1 * speck) * (0.9 + 0.15 * stain)
        jx = np.minimum((sx % 1) * slab, (1 - sx % 1) * slab)
        jy = np.minimum((sy % 1) * slab, (1 - sy % 1) * slab)
        joint = (np.minimum(jx, jy) < 0.6 / K + 0.25)
        c = np.where(joint, c * 0.72, c)
        out[m] = np.stack([c * 1.0, c * 0.98, c * 0.93], -1)

    # Gravel path and mulch beds.
    m = MAT == 4
    if m.any():
        n = fbm(gx[m] / 6, gy[m] / 6, 3, seed + 41)
        pb = hash2(gx[m] * 1.5, gy[m] * 1.5, seed + 42)
        c = 0.52 * (0.8 + 0.3 * n) * (0.85 + 0.3 * pb)
        out[m] = np.stack([c * 1.05, c * 0.95, c * 0.78], -1)
    m = MAT == 5
    if m.any():
        n = fbm(gx[m] / 3, gy[m] / 3, 3, seed + 51)
        c = np.stack([0.30 + 0 * n, 0.20 + 0 * n, 0.13 + 0 * n], -1) * (0.7 + 0.5 * n[:, None])
        # Flowers: small round blooms in clumps, a little leaf green between.
        cell = 0.9
        fx_, fy_ = gx[m] * cell, gy[m] * cell
        ix, iy = np.floor(fx_), np.floor(fy_)
        ox = hash2(ix, iy, seed + 54) * 0.6 + 0.2
        oy = hash2(ix, iy, seed + 55) * 0.6 + 0.2
        dd = (fx_ - ix - ox) ** 2 + (fy_ - iy - oy) ** 2
        clump = fbm(gx[m] / 7, gy[m] / 7, 2, seed + 56)
        f = hash2(ix, iy, seed + 52)
        cols = np.array([[0.72, 0.14, 0.16], [0.90, 0.74, 0.22], [0.55, 0.32, 0.62], [0.88, 0.86, 0.80]])
        pick = (hash2(ix, iy, seed + 53) * 4).astype(int) % 4
        leafy = (dd < 0.16) & (clump > 0.45)
        c[leafy] = c[leafy] * 0.4 + np.array([0.16, 0.30, 0.10]) * 0.6
        sel = (dd < 0.05) & (f > 0.55) & (clump > 0.5)
        shade = (1.0 - dd[sel] * 6)[:, None]
        c[sel] = cols[pick[sel]] * (0.75 + 0.25 * shade)
        out[m] = c

    # Road markings: worn yellow centre dashes, white crossings and stalls.
    def paint(mask, colr):
        wear = fbm(gx[mask] / 3, gy[mask] / 3, 3, seed + 61)
        a = smooth(0.12, 0.32, wear)[:, None] * 0.9
        out[mask] = out[mask] * (1 - a) + np.array(colr) * a
    for r in plan.get("roads", []):
        x0, y0, x1, y1 = r["rect"]
        horiz = (x1 - x0) > (y1 - y0)
        if horiz:
            cy = (y0 + y1) / 2
            m = (np.abs(gy - cy) < 1.2) & (gx >= x0) & (gx < x1) & (((gx - x0) % 48) < 26) & (MAT == 1)
        else:
            cx = (x0 + x1) / 2
            m = (np.abs(gx - cx) < 1.2) & (gy >= y0) & (gy < y1) & (((gy - y0) % 40) < 22) & (MAT == 1)
        paint(m, (0.88, 0.74, 0.25))
    if plan.get("winding"):
        import winding
        _, _, dash = winding.masks(plan, gx, gy)
        paint(dash & (MAT == 1), (0.88, 0.74, 0.25))
    for cw in plan.get("crosswalks", []):
        x0, y0, x1, y1 = cw["rect"]
        inside = (gx >= x0) & (gx < x1) & (gy >= y0) & (gy < y1)
        if (x1 - x0) > (y1 - y0):
            m = inside & (((gx - x0) % 9) < 5)
        else:
            m = inside & (((gy - y0) % 9) < 5)
        paint(m, (0.88, 0.88, 0.84))
    for l in plan.get("lots", []):
        x0, y0, x1, y1 = l["rect"]
        m = (gx >= x0 + 8) & (gx < x1 - 8) & (gy >= y0 + 4) & (gy < y0 + 44) & (((gx - x0 - 8) % 40) < 1.6)
        paint(m, (0.88, 0.88, 0.84))
        stain = (gy > y0 + 12) & (gy < y0 + 40) & (gx > x0) & (gx < x1) & \
                (fbm(gx / 9, gy / 9, 3, seed + 71) > 0.68) & (MAT == 3)
        out[stain] *= 0.75
    # Manholes and drains.
    for mh in plan.get("manholes", []):
        x, y = mh
        d = np.sqrt((gx - x) ** 2 + ((gy - y) * 1.4) ** 2)
        out[d < 7] *= 0.55
        ring = (d < 7) & (((gx + gy) % 2.5) < 1.0)
        out[ring] *= 0.8
        out[(d >= 7) & (d < 8)] *= 0.75


def paint_ground(plan, K):
    """Ground albedo (H*K, W*K, 3) and a material map."""
    W, H = plan["size"]
    W2, H2 = W * K, H * K
    seed = plan.get("seed", 1)
    MAT = np.zeros((H2, W2), np.uint8)      # 0 grass 1 road 2 walk 3 lot 4 path 5 bed 6 drive
    def rect(r, v):
        x0, y0, x1, y1 = r
        MAT[int(y0 * K):int(y1 * K), int(x0 * K):int(x1 * K)] = v
    for r in plan.get("paths", []):
        rect(r["rect"], 4)
    for r in plan.get("beds", []):
        rect(r["rect"], 5)
    for r in plan.get("drives", []):
        rect(r["rect"], 6)
    for r in plan.get("lots", []):
        rect(r["rect"], 3)
    for r in plan.get("roads", []):
        rect(r["rect"], 1)
    for r in plan.get("sidewalks", []):
        rect(r["rect"], 2)
    for r in plan.get("walks", []):
        rect(r["rect"], 2)
    if plan.get("winding"):
        import winding
        for r0 in range(0, H2, 256):
            yy, xx = np.mgrid[r0:min(H2, r0 + 256), 0:W2].astype(np.float32)
            w_, r_, _ = winding.masks(plan, (xx + 0.5) / K, (yy + 0.5) / K)
            band = MAT[r0:r0 + w_.shape[0]]
            band[winding.dirt(plan, (xx + 0.5) / K, (yy + 0.5) / K) & (band == 0)] = 4
            band[w_ & ~r_ & (band != 1)] = 2
            band[r_] = 1
    # Curbs: walks next to a road get a lit edge; the gutter is dark.
    road = (MAT == 1) | (MAT == 3)
    walk = (MAT == 2) | (MAT == 6)
    def near(mask, r):
        im = Image.fromarray((mask * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(2 * r + 1))
        return np.asarray(im) > 0
    SHADE = np.ones((H2, W2), np.float32)
    SHADE[walk & near(road, 2 * K // 2 + 1)] = 1.18
    gutter = road & near(walk, K)
    SHADE[gutter] = 0.55
    SHADE[road & near(walk, 3 * K) & ~gutter] = 0.85
    SHADE[(MAT == 0) & near(walk | road, K)] = 0.78
    del road, walk, gutter
    out = np.zeros((H2, W2, 3), np.float32)
    band = 256
    for r0 in range(0, H2, band):
        r1 = min(H2, r0 + band)
        _paint_band(plan, K, seed, MAT[r0:r1], out[r0:r1], r0, W2)
        out[r0:r1] *= SHADE[r0:r1, :, None]
    return out, MAT


# ---------------------------------------------------------------------------
# Rendering

def _project(V, K):
    X, Y, Z = V[..., 0], V[..., 1], V[..., 2]
    sx = K * X
    sy = K * (Z - Y) / R2
    d = (Z + Y) / R2
    return sx, sy, d


def material_albedo(mat, P, N, col, par, sx, sy, sc, seed):
    """Per pixel albedo, normal perturbation, specular strength."""
    n = len(P)
    X, Y, Z = P[:, 0], P[:, 1], P[:, 2]
    a = col.copy()
    spec = np.zeros(n, np.float32)
    dn = None
    if mat == "siding":
        board = 4.6
        f = (Y % board) / board
        shade = 0.80 + 0.22 * smooth(0.0, 0.25, f)
        a *= (shade * (0.95 + 0.07 * vnoise(X / 4, Y / 30, seed)))[:, None]
    elif mat == "brick":
        row = np.floor(Y / 3.0)
        off = (row % 2) * 3.6
        bx = (X + off) / 7.2
        fx, fy = bx % 1, (Y / 3.0) % 1
        mortar = (fx < 0.08) | (fy < 0.18)
        tint = 0.82 + 0.3 * hash2(bx, row, seed)
        a *= tint[:, None]
        a[mortar] = np.array([0.66, 0.63, 0.58])
    elif mat == "stucco":
        a *= (0.92 + 0.12 * fbm(X / 3, (Y + Z) / 3, 3, seed))[:, None]
    elif mat == "block":
        row = np.floor(Y / 6.0)
        bx = (X + Z + (row % 2) * 8) / 16
        a *= (0.88 + 0.16 * hash2(bx, row, seed) + 0.06 * vnoise(X, Y + Z, seed))[:, None]
        a[((bx % 1) < 0.05) | (((Y / 6.0) % 1) < 0.1)] *= 0.7
    elif mat == "shingle":
        h0 = par[:, 0]
        s = (Y - h0) * 1.0
        rowh = 3.2
        row = np.floor(s / rowh)
        side = np.abs(N[:, 0]) > np.abs(N[:, 2])
        along = np.where(side, Z, X)
        tab = np.floor((along + (row % 2) * 3.5) / 7.0)
        fr = (s / rowh) % 1
        t = 0.80 + 0.28 * hash2(tab, row, seed)
        lip = 0.70 + 0.30 * smooth(0.0, 0.35, fr)
        a *= (t * lip * (0.92 + 0.12 * hash2(X * 2, Y * 2, seed + 1)))[:, None]
    elif mat == "gravel":
        a *= (0.82 + 0.3 * hash2(X * 1.3, Z * 1.3, seed) * 0.6 + 0.12 * fbm(X / 20, Z / 20, 2, seed))[:, None]
    elif mat == "glass":
        y0, y1 = par[:, 0], par[:, 1]
        t = np.clip((Y - y0) / np.maximum(y1 - y0, 1e-3), 0, 1)
        sky = np.array([0.55, 0.65, 0.78])
        refl = (0.15 + 0.55 * t ** 1.5)[:, None]
        streak = (np.abs(((X - Y * 0.8) % 30) - 15) < 2.5)[:, None] * 0.12
        a = col * (1 - refl) + sky * (refl + streak)
        a *= 0.85
        spec[:] = 0.6
    elif mat == "leaf":
        s0 = par[:, 6]
        n1 = vnoise(sx / 2.2, sy / 2.2, seed + 5)
        n2 = vnoise(sx / 5.5 + s0 * 3, sy / 5.5, seed + 7)
        clump = smooth(0.3, 0.8, n2)
        a *= (0.62 + 0.42 * n1 * 0.6 + 0.4 * clump)[:, None]
        hue = vnoise(sx / 40 + s0, sy / 40, seed + 9)
        a[:, 0] *= 0.9 + 0.25 * hue
        g1 = vnoise(sx / 3.0 + 9.1, sy / 3.0, seed + 11) - 0.5
        g2 = vnoise(sx / 3.0, sy / 3.0 + 4.7, seed + 13) - 0.5
        dn = np.stack([g1 * 1.1, g2 * 0.3, g2 * 1.1], -1)
    elif mat == "bark":
        a *= (0.75 + 0.35 * vnoise(np.arctan2(Z - par[:, 2], X - par[:, 0]) * 6, Y / 6, seed))[:, None]
    elif mat == "wood":
        a *= (0.85 + 0.2 * vnoise(X * 1.5 + Z * 1.5, Y / 8, seed))[:, None]
    elif mat == "door":
        u = (X % 15) / 15
        panel = ((np.abs(u - 0.5) > 0.38) | (((Y % 10) / 10) < 0.12))
        a = np.where(panel[:, None], a * 0.8, a)
        spec[:] = 0.1
    elif mat == "garage":
        groove = ((Y % 9) < 0.9)
        a = np.where(groove[:, None], a * 0.65, a)
        spec[:] = 0.1
    elif mat == "shutter":
        slat = ((Y % 2.2) < 0.7)
        a = np.where(slat[:, None], a * 0.7, a)
    elif mat == "awning":
        stripe = ((X % 12) < 6)
        a = np.where(stripe[:, None], a, np.array([0.92, 0.90, 0.85]))
    elif mat == "vent":
        g = ((X % 2.5) < 0.9) & (np.abs(N[:, 1]) < 0.5)
        a = np.where(g[:, None], a * 0.6, a)
        spec[:] = 0.2
    elif mat == "metal":
        spec[:] = 0.35
    elif mat == "carpaint":
        spec[:] = 0.9
        a *= (0.97 + 0.04 * vnoise(X, Y, seed))[:, None]
    elif mat == "paint":
        a *= (0.96 + 0.06 * vnoise(X / 2, Y / 2 + Z, seed))[:, None]
        spec[:] = 0.08
    elif mat == "concrete":
        a *= (0.9 + 0.14 * fbm(X / 4, (Y + Z) / 4, 3, seed))[:, None]
    elif mat == "sign":
        img = sc.images[int(par[0, 4])]
        u = np.clip((X - par[:, 0]) / par[:, 2], 0, 0.999)
        v = np.clip((par[:, 1] - Y) / par[:, 3], 0, 0.999)
        a = img[(v * img.shape[0]).astype(int), (u * img.shape[1]).astype(int)]
    return a, dn, spec


def render(sc, plan, K, exclude=(), ground=None):
    """Render the scene; returns (rgb float (H2, W2, 3), object id map)."""
    W, H = plan["size"]
    W2, H2 = W * K, H * K
    seed = plan.get("seed", 1)
    V = np.array(sc.v, np.float64)
    keep = np.array([sc.objects[o]["group"] not in exclude for o in sc.oid], bool)
    tids = np.nonzero(keep)[0]
    sx, sy, d = _project(V, K)

    T = Target(W2, H2)
    T.depth[:] = ((np.arange(H2, dtype=np.float32) + 0.5) / K)[:, None]   # the ground plane
    xy = np.stack([sx, sy], -1)
    # Draw far to near, so the z test mostly passes once (faster) - any order is correct.
    order = tids[np.argsort(d[tids].mean(1))]
    for i in order:
        T.draw(xy[i], d[i], i)

    ids = T.ids
    obj = ids >= 0
    py, px = np.nonzero(obj)
    sxp = (px + 0.5).astype(np.float32)
    syp = (py + 0.5).astype(np.float32)
    del px
    dp = T.depth[obj].astype(np.float32)
    P = np.stack([sxp / K, (R2 * dp - R2 * syp / K) / 2, (R2 * syp / K + R2 * dp) / 2], -1).astype(np.float32)
    del dp
    tid = ids[obj]
    T.b1 = T.b2 = None

    # Normals: per triangle, or smooth for round shapes.
    FN = np.cross(V[:, 1] - V[:, 0], V[:, 2] - V[:, 0])
    FN /= np.maximum(np.linalg.norm(FN, axis=1, keepdims=True), 1e-12)
    FN[(FN @ VIEW) < 0] *= -1
    N = FN[tid].astype(np.float32)
    kind = np.array(sc.kind, np.int8)[tid]
    par = np.array(sc.par, np.float32)[tid]
    k1 = kind == 1
    if k1.any():
        c, r = par[k1, 0:3], par[k1, 3:6]
        N[k1] = (P[k1] - c) / (r * r)
    k3 = kind == 3
    if k3.any():
        b, ax = par[k3, 0:3], par[k3, 3:6]
        rel = P[k3] - b
        N[k3] = rel - (rel * ax).sum(1, keepdims=True) * ax
    k4 = kind == 4
    if k4.any():
        axis, qc, yc, a, bb = par[k4, 0], par[k4, 1], par[k4, 2], par[k4, 3], par[k4, 4]
        q = np.where(axis == 0, P[k4, 2], P[k4, 0])
        nq = (q - qc) / (a * a)
        ny = np.maximum(P[k4, 1] - yc, 0) / (bb * bb)
        N4 = np.zeros((int(k4.sum()), 3), np.float32)
        N4[:, 1] = ny
        N4[:, 2] = np.where(axis == 0, nq, 0)
        N4[:, 0] = np.where(axis == 0, 0, nq)
        N[k4] = N4
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)

    # Albedo per material.
    cols = np.array(sc.col, np.float32)[tid]
    mat_names = np.array(sc.mat)
    mat_ids = np.unique(mat_names, return_inverse=True)
    mnames, mtri = mat_ids[0], mat_ids[1].astype(np.int16)
    mpix = mtri[tid]
    alb = np.zeros_like(cols)
    spec = np.zeros(len(tid), np.float32)
    for mi, m in enumerate(mnames):
        s = mpix == mi
        if not s.any():
            continue
        a, dn, sp = material_albedo(m, P[s], N[s], cols[s], par[s], sxp[s], syp[s], sc, seed)
        alb[s] = a
        spec[s] = sp
        if dn is not None:
            nn = N[s] + dn
            N[s] = nn / np.linalg.norm(nn, axis=1, keepdims=True)
    del cols, sxp, syp

    # Ambient occlusion: objects darker near the ground, leaves inside a
    # clump darker; the ground darker round things standing on it.
    aobj = np.clip(0.55 + 0.45 * np.clip(P[:, 1] / 14.0, 0, 1), 0, 1).astype(np.float32)
    leafm = np.nonzero(mnames == "leaf")[0]
    if len(leafm):
        lk = (mpix == leafm[0]) & k1
        if lk.any():
            rad = np.linalg.norm((P[lk] - par[lk, 0:3]) / par[lk, 3:6], axis=1)
            aobj[lk] *= np.clip(0.55 + 0.5 * rad, 0.5, 1.0)
    del par, kind, mpix
    foot = np.zeros((H2, W2), np.uint8)
    low = P[:, 1] < 6
    if low.any():
        fy = np.clip((P[low, 2] / R2 * K).astype(int), 0, H2 - 1)
        fx = np.clip((P[low, 0] * K).astype(int), 0, W2 - 1)
        foot[fy, fx] = 255
    fim = Image.fromarray(foot).filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(4 * K))
    ao = 1.0 - 0.55 * np.clip(np.asarray(fim, np.float32) / 255.0 * 2.2, 0, 1)
    del foot, fim

    # Shadow map, looking down the sun.
    u = norm(np.cross([0, 0, 1.0], SUN))
    v = np.cross(SUN, u)
    SM = 1.2      # shadow pixels per unit
    corners = np.array([[0, 0, 0], [W, 0, 0], [0, 0, H * R2], [W, 0, H * R2]], float)
    allpts = np.concatenate([V.reshape(-1, 3), corners])
    u0, v0 = (allpts @ u).min() - 4, (allpts @ v).min() - 4
    sw = int(((allpts @ u).max() - u0) * SM) + 8
    sh = int(((allpts @ v).max() - v0) * SM) + 8
    ST = Target(sw, sh)
    Vs = np.stack([(V @ u - u0) * SM, (V @ v - v0) * SM], -1)
    Vd = V @ SUN
    for i in tids:
        ST.draw(Vs[i], Vd[i], i)
    ST.b1 = ST.b2 = None
    taps = [(-1.0, -1.0), (0, -1.2), (1.0, -1.0), (-1.2, 0), (0, 0), (1.2, 0), (-1.0, 1.0), (0, 1.2), (1.0, 1.0)]

    # Shade in bands of rows to keep memory low.
    pix = np.full((H2, W2), -1, np.int32)
    pix[obj] = np.arange(len(tid), dtype=np.int32)
    rgb = np.empty((H2, W2, 3), np.float32)
    band = 128
    for r0 in range(0, H2, band):
        r1 = min(H2, r0 + band)
        bp = pix[r0:r1]
        bo = bp >= 0
        oi = bp[bo]
        n = (r1 - r0) * W2
        yy, xx = np.mgrid[r0:r1, 0:W2]
        bP = np.zeros((r1 - r0, W2, 3), np.float32)
        bP[..., 0] = (xx + 0.5) / K
        bP[..., 2] = R2 * (yy + 0.5) / K
        bP[bo] = P[oi]
        bN = np.zeros((r1 - r0, W2, 3), np.float32)
        bN[..., 1] = 1
        bN[bo] = N[oi]
        bA = ground[r0:r1].copy() if ground is not None else np.full((r1 - r0, W2, 3), 0.4, np.float32)
        bA[bo] = alb[oi]
        bS = np.zeros((r1 - r0, W2), np.float32)
        bS[bo] = spec[oi]
        bAO = ao[r0:r1].copy()
        bAO[bo] = aobj[oi]
        own = np.full((r1 - r0, W2), -2, np.int64)
        own[bo] = tid[oi]
        Pf = bP.reshape(-1, 3)
        pu = (Pf @ u.astype(np.float32) - u0) * SM
        pv = (Pf @ v.astype(np.float32) - v0) * SM
        pd = Pf @ SUN.astype(np.float32)
        own = own.reshape(-1)
        lit = np.zeros(n, np.float32)
        for du, dv in taps:
            iu = np.clip((pu + du * 1.3).astype(np.int32), 0, sw - 1)
            iv = np.clip((pv + dv * 1.3).astype(np.int32), 0, sh - 1)
            lit += (pd >= ST.depth[iv, iu] - 1.8) | (ST.ids[iv, iu] == own)
        lit = (lit / len(taps)).reshape(r1 - r0, W2)
        ndl = np.clip((bN * SUN.astype(np.float32)).sum(-1), 0, 1)
        sky = 0.55 + 0.45 * bN[..., 1]
        light = SUN_COL.astype(np.float32) * (ndl * lit)[..., None] * 0.95 + \
            SKY_COL.astype(np.float32) * (sky * bAO)[..., None] * 0.75
        out = bA * light
        nh = np.clip((bN * HALF.astype(np.float32)).sum(-1), 0, 1)
        out += (bS * nh ** 40 * lit)[..., None] * 0.9
        rgb[r0:r1] = np.clip(out, 0, 1) ** 0.95
    del pix, P, N, alb, spec, aobj, ao

    # Smooth the edges between objects and their surroundings.
    oid_map = np.full((H2, W2), -1, np.int32)
    oid_map[obj] = np.array(sc.oid, np.int32)[tid]
    oedge = np.zeros((H2, W2), bool)
    oedge[:, 1:] |= oid_map[:, 1:] != oid_map[:, :-1]
    oedge[1:, :] |= oid_map[1:, :] != oid_map[:-1, :]
    if oedge.any():
        blur = np.asarray(Image.fromarray((rgb * 255).astype(np.uint8)).filter(ImageFilter.BoxBlur(1)),
                          np.float32) / 255.0
        rgb[oedge] = rgb[oedge] * 0.5 + blur[oedge] * 0.5
    return rgb, oid_map


# ---------------------------------------------------------------------------
# Palette reduction

def to_palette(rgb):
    """RGB float (h, w, 3) -> master palette indices (never 0), lightly
    dithered so gradients don't band."""
    h, w, _ = rgb.shape
    pal = np.array(palette.PALETTE, np.float32) / 255.0
    usable = np.arange(1, 256)
    bayer = np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]], np.float32) / 16.0 - 0.47
    dith = np.tile(bayer, (h // 4 + 1, w // 4 + 1))[:h, :w] * 0.035
    src = np.clip(rgb + dith[..., None], 0, 1).reshape(-1, 3)
    # Perceptual-ish weights.
    wts = np.array([3.0, 4.0, 2.0], np.float32)
    pw = pal[usable] * np.sqrt(wts)
    out = np.empty(len(src), np.uint8)
    step = 200000
    pn = (pw * pw).sum(1)
    for i in range(0, len(src), step):
        s = src[i:i + step] * np.sqrt(wts)
        dd = pn[None, :] - 2 * s @ pw.T
        out[i:i + step] = usable[np.argmin(dd, 1)]
    return out.reshape(h, w)


def downsample(rgb, K):
    h, w, _ = rgb.shape
    return rgb.reshape(h // K, K, w // K, K, 3).mean((1, 3))


# ---------------------------------------------------------------------------

def build_scene(plan, c_attr):
    W, H = plan["size"]
    sc = Scene(W, H, plan.get("seed", 1))
    build_border(sc, W, H)
    for b in plan.get("buildings", []):
        build_house(sc, b)
    for i, t in enumerate(plan.get("trees", [])):
        build_tree(sc, t, 1000 + i * 37)
    for hd in plan.get("hedges", []):
        build_hedge(sc, hd)
    for f in plan.get("fences", []):
        build_fence(sc, f)
    for i, car in enumerate(plan.get("cars", [])):
        build_car(sc, car, i)
    for l in plan.get("lights", []):
        build_lamp(sc, l)
    build_props(sc, plan, c_attr)
    return sc


# ---------------------------------------------------------------------------
# Unlit ground maps for real-time renderers (the /next/ edition)

def _blur_f(a, r):
    """Box blur a float image twice (about a Gaussian), radius r pixels."""
    for _ in range(2):
        for ax in (0, 1):
            c = np.cumsum(np.pad(a, [(r + 1, r) if i == ax else (0, 0) for i in range(2)], mode="edge"), axis=ax)
            if ax == 0:
                a = (c[2 * r + 1:] - c[:-2 * r - 1]) / (2 * r + 1)
            else:
                a = (c[:, 2 * r + 1:] - c[:, :-2 * r - 1]) / (2 * r + 1)
    return a.astype(np.float32)


def ground_maps(plan, K):
    """Albedo, normal and roughness images of the ground at K x the plan.

    Unlike the level art these carry no lighting or shadows: a renderer
    lights them itself.  Heights: walks and lawns sit above the road (the
    curb), slab joints and cracks are sunk, grass and asphalt get fine
    relief.  Returns three uint8 arrays: (h, w, 3), (h, w, 3), (h, w)."""
    alb, MAT = paint_ground(plan, K)
    H2, W2 = MAT.shape
    seed = plan.get("seed", 1)
    base = np.array([2.2, 0.0, 2.6, 0.0, 1.6, 2.0, 1.2], np.float32)   # by MAT id, real units
    rough_base = np.array([0.95, 0.86, 0.82, 0.84, 0.97, 1.0, 0.8], np.float32)
    hgt = base[MAT]
    hgt = _blur_f(hgt, max(1, int(round(0.8 * K))))
    rough = rough_base[MAT]
    band = 256
    for r0 in range(0, H2, band):
        r1 = min(H2, r0 + band)
        yy, xx = np.mgrid[r0:r1, 0:W2].astype(np.float32)
        gx, gy = (xx + 0.5) / K, (yy + 0.5) / K
        m = MAT[r0:r1]
        h = hgt[r0:r1]
        r = rough[r0:r1]
        g = m == 0
        h[g] += 0.5 * vnoise(gx[g] * 1.6, gy[g] * 0.5, seed + 3) + 0.35 * hash2(gx[g] * K, gy[g] * K, seed + 9)
        a = (m == 1) | (m == 3)
        h[a] += 0.25 * hash2(gx[a] * K, gy[a] * K, seed + 21) + 0.3 * fbm(gx[a] / 6, gy[a] / 6, 2, seed + 26)
        crack = a.copy()
        crack[a] = (np.abs(fbm(gx[a] / 26, gy[a] / 26, 4, seed + 24) - 0.5) < 0.005) & \
                   (fbm(gx[a] / 60, gy[a] / 60, 2, seed + 25) > 0.58)
        h[crack] -= 0.8
        r[a] -= 0.12 * fbm(gx[a] / 40, gy[a] / 40, 3, seed + 22)
        w = (m == 2) | (m == 6)
        slab = 18.0
        sx, sy = gx[w] / slab, gy[w] / slab
        jx = np.minimum((sx % 1) * slab, (1 - sx % 1) * slab)
        jy = np.minimum((sy % 1) * slab, (1 - sy % 1) * slab)
        h[w] -= 0.7 * (np.minimum(jx, jy) < 0.6 / K + 0.25)
        h[w] += 0.12 * hash2(gx[w] * K, gy[w] * K, seed + 32) + 0.15 * (hash2(sx, sy, seed + 31) - 0.5)
        p = (m == 4) | (m == 5)
        h[p] += 0.5 * hash2(gx[p] * 1.5, gy[p] * 1.5, seed + 42)
        # Painted lines are smoother and shinier: find them by colour.
        al = alb[r0:r1]
        paint = (al.min(-1) > 0.55) & ((m == 1) | (m == 3))
        paint |= (al[..., 0] > 0.6) & (al[..., 2] < 0.35) & ((m == 1) | (m == 3))
        r[paint] = 0.6
    # Normals from the height field (real units per pixel: 1/K across).
    dx = np.zeros_like(hgt)
    dy = np.zeros_like(hgt)
    dx[:, 1:-1] = (hgt[:, 2:] - hgt[:, :-2]) * K / 2
    dy[1:-1, :] = (hgt[2:, :] - hgt[:-2, :]) * K / (2 * R2)
    n = np.stack([-dx, -dy, np.ones_like(hgt)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    # Tangent space of a ground plane seen from above: x east, y north (up the image).
    nm = np.empty((H2, W2, 3), np.uint8)
    nm[..., 0] = np.clip((n[..., 0] * 0.5 + 0.5) * 255, 0, 255)
    nm[..., 1] = np.clip((-n[..., 1] * 0.5 + 0.5) * 255, 0, 255)
    nm[..., 2] = np.clip((n[..., 2] * 0.5 + 0.5) * 255, 0, 255)
    albedo = (np.clip(alb, 0, 1) ** (1 / 1.0) * 255 + 0.5).astype(np.uint8)
    rgh = (np.clip(rough, 0.05, 1) * 255).astype(np.uint8)
    return albedo, nm, rgh
