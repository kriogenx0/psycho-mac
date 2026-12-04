"""Winding roads: a plan's "winding" list holds roads drawn along a smooth
curve through control points, with a sidewalk band either side.

    {"points": [(x, y), ...], "width": 64, "walk": 18}

Coordinates are ground pixels, as everywhere in maps.py.
"""

import numpy as np


_CURVES = {}


def curve(points, step=4.0):
    """Catmull-Rom through the control points, sampled about every step px."""
    key = (tuple(tuple(map(float, p)) for p in points), float(step))
    if key in _CURVES:
        return _CURVES[key]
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
    _CURVES[key] = np.array(out)
    return _CURVES[key]


# Callers only ask whether a pixel is within a road's width plus its walks
# (well under this), so pixels farther from the line than REACH come back
# as infinitely far, which lets field() look only near the line.
REACH = 96
CHUNK = 12     # curve segments handled per window of pixels


def _grid(gx, gy):
    """(x0, dx, y0, dy) when gx, gy are a regular 2D grid, else None."""
    if gx.ndim != 2 or gx.shape != gy.shape or min(gx.shape) < 2:
        return None
    dx = float(gx[0, 1] - gx[0, 0])
    dy = float(gy[1, 0] - gy[0, 0])
    if dx <= 0 or dy <= 0:
        return None
    if not (np.allclose(gx[0], gx[-1]) and np.allclose(gy[:, 0], gy[:, -1])):
        return None
    return float(gx[0, 0]), dx, float(gy[0, 0]), dy


def field(points, gx, gy):
    """Distance from each (gx, gy) to the road's centre line, and the arc
    length along the line of the nearest point.  Pixels farther than REACH
    from the line get inf (and 0 along)."""
    C = curve(points)
    seg = np.diff(C, axis=0)
    seglen = np.linalg.norm(seg, axis=1)
    cum = np.concatenate([[0], np.cumsum(seglen)])
    best = np.full(gx.shape, np.inf, np.float32)
    along = np.zeros(gx.shape, np.float32)
    g = _grid(gx, gy)
    if g is None:
        windows = [((slice(None), slice(None)), range(len(seg)))]
    else:
        x0, dx, y0, dy = g
        rows, cols = gx.shape
        windows = []
        for c0 in range(0, len(seg), CHUNK):
            pts = C[c0:min(len(C), c0 + CHUNK + 1)]
            bx0, by0 = pts.min(0) - REACH
            bx1, by1 = pts.max(0) + REACH
            j0 = max(0, int(np.floor((bx0 - x0) / dx)))
            j1 = min(cols, int(np.ceil((bx1 - x0) / dx)) + 1)
            i0 = max(0, int(np.floor((by0 - y0) / dy)))
            i1 = min(rows, int(np.ceil((by1 - y0) / dy)) + 1)
            if j0 < j1 and i0 < i1:
                windows.append(((slice(i0, i1), slice(j0, j1)),
                                range(c0, min(len(seg), c0 + CHUNK))))
    for win, segs in windows:
        wx, wy = gx[win], gy[win]
        wb, wa = best[win], along[win]
        for i in segs:
            a, d, L = C[i], seg[i], seglen[i]
            if L <= 0:
                continue
            t = np.clip(((wx - a[0]) * d[0] + (wy - a[1]) * d[1]) / (L * L), 0, 1)
            dd = np.hypot(wx - (a[0] + d[0] * t), wy - (a[1] + d[1] * t))
            m = dd < wb
            wb[m] = dd[m]
            wa[m] = (cum[i] + t * L)[m]
        best[win], along[win] = wb, wa
    if g is not None:
        far = best > REACH
        best[far] = np.inf
        along[far] = 0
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
