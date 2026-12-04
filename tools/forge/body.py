"""Smooth skinned bodies for Psycho's people.

The first models were built from boxes, one per bone.  These are lofted
shapes instead: each body part is a stack of rings (an elliptical, slightly
squared cross section) joined into a closed surface, and every vertex can
follow two bones at once (linear blend skinning), so knees, elbows, hips and
shoulders bend without gaps.  Lighting is baked into each triangle's colour
from its rest-pose normal (light from above and in front), plus a little
per-face variation so cloth and skin don't look flat.

Geometry is written in model space at the rest pose of humans.SKELETON
(standing, arms straight down): y up, facing +x, the character's right on +z.
"""

import math
import random

import numpy as np

import palette

# Baked light: from above, in front and a little to the right.
LIGHT = np.array([0.55, 1.0, 0.35])
LIGHT = LIGHT / np.linalg.norm(LIGHT)


class Ring:
    """One cross section of a loft.

    c: centre (x, y, z) in model space.  r: half sizes along the two axes
    across the loft (x and z for vertical lofts, y and z for lofts along x).
    w: {joint: weight}, or a function (vertex position) -> {joint: weight}.
    """

    def __init__(self, c, r, w, mat=None):
        self.c, self.r, self.w, self.mat = c, r, w, mat


class SkinMesh:
    def __init__(self, skeleton):
        self.skel = skeleton
        self.rest_world = skeleton.world({})
        self.rest = []           # model space positions
        self.weights = []        # [(joint, w), ...] per vertex
        self.tris = []
        self.mats = []           # (material, shade offset) per triangle
        self.refs = []           # a point inside the surface, per triangle

    # -- building -----------------------------------------------------------
    def vert(self, p, w):
        if callable(w):
            w = w(p)
        tot = sum(w.values())
        self.rest.append(tuple(float(v) for v in p))
        self.weights.append([(j, v / tot) for j, v in w.items() if v > 0])
        return len(self.rest) - 1

    def tri(self, a, b, c, mat, ref):
        self.tris.append((a, b, c))
        self.mats.append(mat)
        self.refs.append(np.asarray(ref, float))

    def loft(self, rings, sides, mat, axis="y", power=2.4, cap0=True, cap1=True, phase=0.0):
        """Join rings into a tube.  `mat` is a name or fn(ring index, angle,
        centre of the face) -> name.  axis "y": rings lie in x/z; "x": rings
        lie in y/z (shoes, caps' brims)."""
        idx = []
        for ring in rings:
            row = []
            for k in range(sides):
                a = (k + phase) / sides * math.tau
                ca, sa = math.cos(a), math.sin(a)
                # Superellipse: power > 2 squares the section a little.
                e = 2.0 / power
                u = math.copysign(abs(ca) ** e, ca)
                v = math.copysign(abs(sa) ** e, sa)
                cx, cy, cz = ring.c
                if axis == "y":
                    p = (cx + u * ring.r[0], cy, cz + v * ring.r[1])
                else:
                    p = (cx, cy + u * ring.r[0], cz + v * ring.r[1])
                row.append(self.vert(p, ring.w))
            idx.append(row)
        fn = mat if callable(mat) else (lambda i, a, c, m=mat: m)
        for i in range(len(rings) - 1):
            ra, rb = idx[i], idx[i + 1]
            m_ring = rings[i].mat
            for k in range(sides):
                k2 = (k + 1) % sides
                a = ((k + 0.5 + phase) / sides) * 360.0
                cen = np.mean([self.rest[ra[k]], self.rest[rb[k2]]], axis=0)
                m = m_ring or fn(i, a, cen)
                # Outward winding: the order doesn't matter for the engine,
                # but normals are computed from it.
                ref = (np.array(rings[i].c) + np.array(rings[i + 1].c)) / 2
                self.tri(ra[k], rb[k], rb[k2], m, ref)
                self.tri(ra[k], rb[k2], ra[k2], m, ref)
        for end, row, ring, inner in ((cap0, idx[0], rings[0], rings[1]), (cap1, idx[-1], rings[-1], rings[-2])):
            if not end:
                continue
            c = self.vert(ring.c, ring.w)
            m = ring.mat or fn(0 if row is idx[0] else len(rings) - 1, 0, np.array(ring.c))
            for k in range(sides):
                self.tri(c, row[(k + 1) % sides], row[k], m, inner.c)
        return idx

    # -- output -------------------------------------------------------------
    def finish(self, seed=7):
        """Compute baked shade offsets (call once, after building)."""
        P = np.array(self.rest)
        rnd = random.Random(seed)
        # Centre of mass per part is unknown, so orient normals away from
        # the body's vertical axis or, for lofts along x, by winding.
        out = []
        body_c = np.array([0.0, 0.0, 0.0])
        for (a, b, c), m, ref in zip(self.tris, self.mats, self.refs):
            n = np.cross(P[b] - P[a], P[c] - P[a])
            ln = np.linalg.norm(n)
            if ln < 1e-12:
                out.append((m, -1.0))
                continue
            n /= ln
            cen = (P[a] + P[b] + P[c]) / 3
            if np.dot(n, cen - ref) < 0:
                n = -n
            d = float(np.dot(n, LIGHT))
            lam = 0.5 + 0.5 * d                  # wrapped diffuse, 0..1
            off = -4.2 + 6.0 * lam ** 0.9        # shade steps
            off += rnd.uniform(-0.15, 0.15)
            out.append((m, off))
        self.shaded = out
        self.verts = self.rest   # for len() users
        return self

    def colorize(self, materials):
        out = []
        for m, off in self.shaded:
            ramp, shade = materials[m]
            i = palette.index(ramp, int(round(shade + off)))
            out.append(i if i != 0 else 1)   # index 0 is transparent
        return out

    def pose(self, world):
        """Vertex positions for a pose's world matrices (linear blend)."""
        P = np.c_[np.array(self.rest), np.ones(len(self.rest))]
        out = np.zeros((len(self.rest), 3))
        mats = {}
        for j, m in world.items():
            mats[j] = m @ np.linalg.inv(self.rest_world[j])
        for i, ws in enumerate(self.weights):
            acc = np.zeros(4)
            for j, w in ws:
                acc += w * (mats[j] @ P[i])
            out[i] = acc[:3]
        return out.astype(np.float32)

