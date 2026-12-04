"""A small z-buffered triangle rasteriser (NumPy) for offline rendering.

Used to pre-render level art (scene.py) and to preview characters.  Screen
coordinates are pixels with y down; a larger depth value is nearer to the
viewer and wins.  Each triangle carries an integer id; the caller turns ids
into colours afterwards (so lighting, shadows and texturing can be done per
pixel with full information).
"""

import numpy as np


class Target:
    def __init__(self, w, h):
        self.w, self.h = w, h
        self.depth = np.full((h, w), -np.inf, np.float32)
        self.ids = np.full((h, w), -1, np.int32)
        # Barycentric weights of the winning triangle (for interpolation).
        self.b1 = np.zeros((h, w), np.float32)
        self.b2 = np.zeros((h, w), np.float32)

    def draw(self, xy, z, tid, mask=None):
        """xy: (3, 2) screen points, z: (3,) depths, tid: triangle id.

        mask: optional bool image; pixels where it is False are never written.
        """
        (x0, y0), (x1, y1), (x2, y2) = xy
        minx = max(int(np.floor(min(x0, x1, x2))), 0)
        maxx = min(int(np.ceil(max(x0, x1, x2))), self.w - 1)
        miny = max(int(np.floor(min(y0, y1, y2))), 0)
        maxy = min(int(np.ceil(max(y0, y1, y2))), self.h - 1)
        if minx > maxx or miny > maxy:
            return
        area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
        if abs(area) < 1e-9:
            return
        ys, xs = np.mgrid[miny:maxy + 1, minx:maxx + 1]
        px, py = xs + 0.5, ys + 0.5
        w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) / area
        w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) / area
        w2 = 1.0 - w0 - w1
        eps = -1e-6
        inside = (w0 >= eps) & (w1 >= eps) & (w2 >= eps)
        if not inside.any():
            return
        zz = w0 * z[0] + w1 * z[1] + w2 * z[2]
        sl = (slice(miny, maxy + 1), slice(minx, maxx + 1))
        win = inside & (zz > self.depth[sl])
        if mask is not None:
            win &= mask[sl]
        if not win.any():
            return
        self.depth[sl][win] = zz[win]
        self.ids[sl][win] = tid
        self.b1[sl][win] = w1[win]
        self.b2[sl][win] = w2[win]


def draw_all(target, xy, z, ids=None, order=None):
    """xy: (N, 3, 2), z: (N, 3)."""
    n = len(xy)
    for i in range(n) if order is None else order:
        target.draw(xy[i], z[i], i if ids is None else ids[i])
