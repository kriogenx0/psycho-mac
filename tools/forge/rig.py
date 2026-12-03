"""A tiny skeletal rig and mesh builder for low-poly 3D characters.

Model space follows the engine: y is up, characters face +x, and one unit is
about 4.5 screen pixels.  A standing adult is about 10.5 units tall.  Each
body part is a box (or a slightly tapered box) attached to a joint; poses are
per-joint rotations, so every animation of a character shares one mesh
topology (the engine relies on that for texture swaps).
"""

import math
import struct

import numpy as np

import palette


def rx(a):
    c, s = math.cos(math.radians(a)), math.sin(math.radians(a))
    return np.array([[1, 0, 0, 0], [0, c, -s, 0], [0, s, c, 0], [0, 0, 0, 1]], float)


def ry(a):
    c, s = math.cos(math.radians(a)), math.sin(math.radians(a))
    return np.array([[c, 0, s, 0], [0, 1, 0, 0], [-s, 0, c, 0], [0, 0, 0, 1]], float)


def rz(a):
    c, s = math.cos(math.radians(a)), math.sin(math.radians(a))
    return np.array([[c, -s, 0, 0], [s, c, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]], float)


def tr(x, y, z):
    m = np.eye(4)
    m[:3, 3] = (x, y, z)
    return m


def rot(e):
    """Euler (x, y, z) degrees, applied z then y then x in the joint frame."""
    if e is None:
        return np.eye(4)
    x, y, z = e
    return rz(z) @ ry(y) @ rx(x)


# Face shading offsets for a box, by local normal: +x front, -x back,
# +y top, -y bottom, +z / -z sides.
FACE_SHADE = {"+x": 0, "-x": -1, "+y": 2, "-y": -3, "+z": -1, "-z": -2}


class Mesh:
    """Geometry bound to joints: vertices in joint space plus triangles."""

    def __init__(self):
        self.verts = []      # (joint, x, y, z)
        self.tris = []       # (a, b, c)
        self.colors = []     # palette index per triangle
        self.mats = []       # (material, shade offset) per triangle

    def box(self, joint, lo, hi, mat, taper=1.0):
        """Axis aligned box in joint space; `taper` shrinks the -y end in x/z."""
        x0, y0, z0 = lo
        x1, y1, z1 = hi
        cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
        def p(x, y, z):
            if y == y0 and taper != 1.0:
                x = cx + (x - cx) * taper
                z = cz + (z - cz) * taper
            return (joint, x, y, z)
        base = len(self.verts)
        corners = [p(x0, y0, z0), p(x1, y0, z0), p(x1, y1, z0), p(x0, y1, z0),
                   p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1)]
        self.verts += corners
        quads = {
            "-z": (0, 3, 2, 1), "+z": (4, 5, 6, 7),
            "-y": (0, 1, 5, 4), "+y": (3, 7, 6, 2),
            "-x": (0, 4, 7, 3), "+x": (1, 2, 6, 5),
        }
        for face, (a, b, c, d) in quads.items():
            self.tris.append((base + a, base + b, base + c))
            self.tris.append((base + a, base + c, base + d))
            self.mats += [(mat, FACE_SHADE[face])] * 2

    def colorize(self, materials):
        """materials: name -> (ramp, shade)."""
        out = []
        for mat, off in self.mats:
            ramp, shade = materials[mat]
            out.append(palette.index(ramp, shade + off))
        return out


class Skeleton:
    def __init__(self, joints):
        # joints: list of (name, parent, (x, y, z) rest offset from parent)
        self.joints = joints
        self.index = {j[0]: i for i, j in enumerate(joints)}

    def world(self, pose):
        """Return {joint: 4x4 world matrix} for a pose dict."""
        out = {}
        root = pose.get("root", {})
        rootm = tr(*root.get("pos", (0, 0, 0))) @ rot(root.get("rot"))
        for name, parent, off in self.joints:
            local = tr(*off) @ rot(pose.get(name))
            out[name] = (rootm if parent is None else out[parent]) @ local
        return out


def skin(mesh, world):
    pts = np.empty((len(mesh.verts), 3), np.float32)
    cache = {}
    for i, (j, x, y, z) in enumerate(mesh.verts):
        m = world[j]
        pts[i] = (m @ np.array([x, y, z, 1.0]))[:3]
    return pts


# The engine treats the bound's w as the half size of a cube: its screen
# radius is w * sqrt(3) * 4.5 px.  That radius doubles as the collision
# sphere, which must fit in one 72 px collision tile, so w stays under 4.4.
# Points outside the cube still render; the bound is a hit and cull volume,
# so it follows the footprint (x, z) rather than the full height.
MAX_BOUND = 4.4
MIN_BOUND = 1.6


def bounds(pts):
    lo, hi = pts.min(axis=0), pts.max(axis=0)
    c = (lo + hi) / 2
    r = float(max(hi[0] - lo[0], hi[2] - lo[2])) / 2 + 0.4
    return (float(c[0]), float(c[1]), float(c[2]), min(max(r, MIN_BOUND), MAX_BOUND))


def write_psyanim(path, frames_pts, tris, colors, interval, bounds_list, transforms, events):
    """transforms: {name: [4x4 per frame]}, events: {name: [u8 per frame]}"""
    n = len(frames_pts)
    with open(path, "wb") as f:
        f.write(b"PSYANIM1")
        f.write(struct.pack("<IIII", n, interval, len(frames_pts[0]), len(tris)))
        f.write(np.asarray(tris, np.uint16).tobytes())
        f.write(bytes(colors))
        for pts in frames_pts:
            f.write(np.asarray(pts, np.float32).tobytes())
        for b in bounds_list:
            f.write(struct.pack("<4f", *b))
        f.write(struct.pack("<I", len(transforms)))
        for name, mats in transforms.items():
            f.write(name.encode().ljust(32, b"\0"))
            for m in mats:
                f.write(np.asarray(m, np.float32).flatten().tobytes())
        f.write(struct.pack("<I", len(events)))
        for name, vals in events.items():
            f.write(name.encode().ljust(32, b"\0"))
            f.write(bytes(vals))
