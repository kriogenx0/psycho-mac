"""Winding roads: a plan's "winding" list holds roads drawn along a smooth
curve through control points, with a sidewalk band either side.

    {"points": [(x, y), ...], "width": 64, "walk": 18}

Coordinates are ground pixels, as everywhere in maps.py.
"""

import numpy as np


def curve(points, step=4.0):
    """Catmull-Rom through the control points, sampled about every step px."""
    P = [np.array(p, float) for p in points]
    P = [P[0] * 2 - P[1]] + P + [P[-1] * 2 - P[-2]]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        n = max(2, int(np.linalg.norm(p2 - p1) / step))
        for k in range(n):
            t = k / n
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2
                              + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(P[-2])
    return np.array(out)


def field(points, gx, gy):
    """Distance from each (gx, gy) to the road's centre line, and the arc
    length along the line of the nearest point."""
    C = curve(points)
    seg = np.diff(C, axis=0)
    seglen = np.linalg.norm(seg, axis=1)
    cum = np.concatenate([[0], np.cumsum(seglen)])
    best = np.full(gx.shape, np.inf, np.float32)
    along = np.zeros(gx.shape, np.float32)
    x0, x1 = gx.min(), gx.max()
    y0, y1 = gy.min(), gy.max()
    for i in range(len(seg)):
        a, d, L = C[i], seg[i], seglen[i]
        if L <= 0:
            continue
        # Skip segments far from this block of pixels.
        if min(a[0], a[0] + d[0]) > x1 + 200 or max(a[0], a[0] + d[0]) < x0 - 200 or \
           min(a[1], a[1] + d[1]) > y1 + 200 or max(a[1], a[1] + d[1]) < y0 - 200:
            continue
        t = np.clip(((gx - a[0]) * d[0] + (gy - a[1]) * d[1]) / (L * L), 0, 1)
        dd = np.hypot(gx - (a[0] + d[0] * t), gy - (a[1] + d[1] * t))
        m = dd < best
        best[m] = dd[m]
        along[m] = (cum[i] + t * L)[m]
    return best, along


def masks(plan, gx, gy):
    """(walk, road, centre-dash) masks for all winding roads.  Dashes stop
    where a road meets another one."""
    walk = np.zeros(gx.shape, bool)
    road = np.zeros(gx.shape, bool)
    dash = np.zeros(gx.shape, bool)
    fields = []
    for r in plan.get("winding", []):
        if r.get("surface") == "dirt":
            continue
        d, s = field(r["points"], gx, gy)
        w = r.get("width", 64) / 2
        walk |= d < w + r.get("walk", 18)
        road |= d < w
        fields.append((d, s, w))
    for i, (d, s, w) in enumerate(fields):
        m = (d < 1.2) & ((s % 48) < 26)
        for j, (d2, _, w2) in enumerate(fields):
            if j != i:
                m &= d2 > w2 + 4
        dash |= m
    return walk, road, dash


def dirt(plan, gx, gy):
    """Mask of the dirt tracks ("surface": "dirt" entries)."""
    m = np.zeros(gx.shape, bool)
    for r in plan.get("winding", []):
        if r.get("surface") == "dirt":
            d, _ = field(r["points"], gx, gy)
            m |= d < r.get("width", 24) / 2
    return m
