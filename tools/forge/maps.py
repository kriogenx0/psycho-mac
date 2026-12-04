"""Level plans.

Each plan describes one hood (its painted layout) and the realm placed on it.
All coordinates are background pixels: x to the right, y down the screen, on
the ground plane.  Rectangles are (x0, y0, x1, y1) with y1 the south edge.
"""

import random as _random

import winding as _winding


def _scatter(plan, kinds, n, seed, gap=16, margin=8, allow_lots=False, area=None):
    """Drop n things of the given kinds where nothing else stands: off the
    roads and walks, clear of buildings, hedges, fences, cars, earlier props,
    and (unless allow_lots) the paved lots."""
    rnd = _random.Random(seed)
    W, H = plan["size"]
    blocked = []
    for key in ("buildings", "hedges", "fences"):
        blocked += [b["rect"] for b in plan.get(key, [])]
    blocked += [p["rect"] for p in plan.get("props", []) if "rect" in p]
    if not allow_lots:
        blocked += [l["rect"] for l in plan.get("lots", [])]
    for c in plan.get("cars", []):
        x, y = c["pos"]
        w, d = c.get("size", (70, 34))
        blocked.append((x, y - d, x + w, y))
    taken = [p["pos"] for p in plan.get("props", []) if "pos" in p] + [t["pos"] for t in plan.get("trees", [])]
    import numpy as np
    out = []
    tries = 0
    while len(out) < n and tries < n * 60:
        tries += 1
        x0, y0, x1, y1 = area or (20, 20, W - 20, H - 20)
        x, y = rnd.uniform(x0, x1), rnd.uniform(y0, y1)
        if any(bx0 - margin < x < bx1 + margin and by0 - margin < y < by1 + margin for bx0, by0, bx1, by1 in blocked):
            continue
        if any((x - tx) ** 2 + (y - ty) ** 2 < gap * gap for tx, ty in taken):
            continue
        wk, _, _ = _winding.masks(plan, np.array([[x]], np.float32), np.array([[y]], np.float32))
        near = False
        for r in plan.get("winding", []):
            d, _ = _winding.field(r["points"], np.array([[x]], np.float32), np.array([[y]], np.float32))
            if d[0, 0] < r.get("width", 64) / 2 + r.get("walk", 18) + margin:
                near = True
        if near:
            continue
        k = rnd.choice(kinds)
        out.append({"kind": k, "pos": (round(x), round(y))})
        taken.append((x, y))
    return out


MAPLE_COURT = {
    "name": "maple",
    "title": "Maple Court",
    "briefing": "A tangle of streets, yards and junk. Somebody here wants you gone.",
    "size": (1280, 1024),
    "seed": 11,
    # A main road snaking from west to east, a lane winding down from the
    # north and a loop dropping south.
    "winding": [
        {"points": [(-20, 320), (170, 290), (330, 370), (450, 510), (620, 560), (780, 500), (930, 555),
                    (1060, 690), (1300, 740)], "width": 64, "walk": 16},
        {"points": [(700, -20), (650, 110), (740, 240), (690, 380), (780, 500)], "width": 52, "walk": 14},
        {"points": [(450, 510), (390, 680), (470, 840), (640, 900), (780, 1044)], "width": 52, "walk": 14},
        # Dirt tracks linking the pockets.
        {"points": [(240, 250), (300, 200), (470, 250), (560, 300), (690, 380)], "width": 22, "surface": "dirt"},
        {"points": [(820, 820), (900, 780), (1000, 760), (1120, 790)], "width": 20, "surface": "dirt"},
        {"points": [(200, 600), (240, 640), (300, 660), (390, 680)], "width": 20, "surface": "dirt"},
        {"points": [(1000, 310), (1060, 340), (1130, 350), (1260, 350)], "width": 20, "surface": "dirt"},
    ],
    "roads": [],
    "sidewalks": [],
    "lots": [
        {"rect": (800, 330, 990, 440)},           # market parking
        {"rect": (540, 640, 820, 820)},           # the work yard
        {"rect": (40, 880, 200, 990)},            # body shop forecourt
    ],
    "walks": [],
    "drives": [],
    "paths": [{"rect": (240, 180, 254, 250)}, {"rect": (1100, 950, 1114, 1010)}],
    "beds": [{"rect": (60, 170, 200, 178)}, {"rect": (300, 150, 420, 158)}],
    "crosswalks": [],
    "manholes": [(250, 320), (620, 555), (1000, 610), (700, 300), (420, 700)],
    "props": [
        # Rubble ridges that split the map into pockets.
        {"kind": "ridge", "points": [(330, 600), (300, 560), (330, 460)], "r": 11},
        {"kind": "ridge", "points": [(860, 650), (960, 690), (1000, 740)], "r": 12},
        {"kind": "ridge", "points": [(1200, 40), (1260, 120)], "r": 12},
        {"kind": "ridge", "points": [(470, 960), (520, 990), (600, 1000)], "r": 10},
        {"kind": "ridge", "points": [(20, 280), (60, 260)], "r": 10},
        {"kind": "barrier", "rect": (840, 450, 960, 458)},
        {"kind": "barrier", "rect": (560, 630, 640, 638)},
        {"kind": "barrier", "rect": (1180, 760, 1188, 820)},
    ],
    "lights": [
        {"pos": (300, 420)}, {"pos": (560, 610)}, {"pos": (760, 180)}, {"pos": (880, 610)},
        {"pos": (1100, 650)}, {"pos": (520, 860)}, {"pos": (140, 250)},
    ],
    "buildings": [
        # North west.
        {"rect": (40, 60, 220, 170), "height": 70, "wall": "sand", "roof": "brick", "door": 130},
        {"rect": (290, 40, 440, 150), "height": 64, "wall": "blue", "roof": "asphalt", "door": 365},
        {"rect": (470, 150, 590, 240), "height": 40, "wall": "gray", "roof": "asphalt", "flat": True, "door": 530},
        # North east: the market and a liquor store.
        {"rect": (830, 120, 1110, 300), "height": 96, "wall": "brick", "roof": "concrete", "flat": True,
         "door": 970, "door_ramp": "teal", "sign": True},
        {"rect": (1140, 180, 1260, 300), "height": 60, "wall": "concrete", "roof": "gray", "flat": True,
         "door": 1200, "door_ramp": "blood"},
        {"rect": (1060, 380, 1250, 500), "height": 66, "wall": "olive", "roof": "dirt", "door": 1150},
        # South west: trailers and houses.
        {"rect": (30, 430, 120, 480), "height": 30, "wall": "concrete", "roof": "gray", "flat": True, "door": 75},
        {"rect": (30, 530, 120, 580), "height": 30, "wall": "sand", "roof": "gray", "flat": True, "door": 70},
        {"rect": (170, 470, 300, 560), "height": 60, "wall": "purple", "roof": "dirt", "door": 235},
        {"rect": (60, 680, 280, 800), "height": 72, "wall": "concrete", "roof": "purple", "door": 170},
        {"rect": (60, 870, 190, 930), "height": 44, "wall": "gray", "roof": "concrete", "flat": True, "door": 125},
        # The yard office and south east houses.
        {"rect": (700, 740, 800, 800), "height": 34, "wall": "gray", "roof": "concrete", "flat": True, "door": 750},
        {"rect": (1020, 820, 1240, 940), "height": 66, "wall": "olive", "roof": "dirt", "door": 1110},
        {"rect": (860, 900, 980, 980), "height": 44, "wall": "brick", "roof": "gray", "flat": True, "door": 920},
        {"rect": (300, 920, 420, 1000), "height": 58, "wall": "blue", "roof": "asphalt", "door": 360},
    ],
    "hedges": [
        {"rect": (40, 200, 200, 212)}, {"rect": (290, 180, 430, 192)},
        {"rect": (1040, 960, 1240, 972)}, {"rect": (300, 880, 400, 892)},
        {"rect": (1150, 320, 1260, 332)},
    ],
    "fences": [
        {"rect": (530, 640, 536, 820), "ramp": "dirt"}, {"rect": (536, 820, 640, 826), "ramp": "dirt"},
        {"rect": (700, 820, 830, 826), "ramp": "dirt"}, {"rect": (830, 640, 836, 760), "ramp": "dirt"},
        {"rect": (30, 600, 150, 606), "ramp": "dirt"}, {"rect": (20, 400, 26, 600), "ramp": "dirt"},
        {"rect": (1000, 800, 1006, 960), "ramp": "sand"}, {"rect": (440, 20, 446, 140), "ramp": "dirt"},
    ],
    "trees": [],
    "cars": [
        # Abandoned on the roads.
        {"pos": (120, 330), "ramp": "purple"}, {"pos": (380, 460), "kind": "pickup", "ramp": "gray", "face": -1},
        {"pos": (540, 575), "ramp": "sand"}, {"pos": (820, 545), "kind": "van", "ramp": "blood", "face": -1},
        {"pos": (1150, 735), "kind": "police"}, {"pos": (660, 170), "ramp": "blue", "face": -1},
        {"pos": (400, 700), "kind": "pickup", "ramp": "olive"}, {"pos": (600, 905), "kind": "ambulance", "face": -1},
        {"pos": (1200, 745), "kind": "police", "face": -1},
        # Parked.
        {"pos": (810, 425), "ramp": "blue"}, {"pos": (900, 425), "kind": "van", "ramp": "sand"},
        {"pos": (580, 700), "ramp": "olive", "face": -1}, {"pos": (620, 790), "ramp": "sand"},
        {"pos": (60, 975), "ramp": "blood"}, {"pos": (110, 870), "ramp": "gray", "face": -1},
        {"pos": (1160, 560), "ramp": "sand"}, {"pos": (220, 640), "ramp": "blue"},
    ],
    # Realm contents.
    "player": (620, 560),
    "pickups": [((600, 545), "health", 50), ((650, 575), "bullets", 100), ((590, 580), "grenades", 6),
                ((150, 900), "shotgun", 1), ((700, 700), "health", 30), ((880, 380), "grenades", 4),
                ((1150, 960), "health", 50), ((300, 300), "bullets", 100)],
    "barrels": [(680, 540), (600, 680), (760, 700), (960, 330), (100, 630), (1200, 520), (450, 600)],
    "enemies": [
        (200, 300), (360, 400), (820, 360), (1000, 600), (960, 470),
        (300, 640), (470, 860), (880, 860), (1150, 780), (660, 760),
        (700, 60), (1220, 700), (1000, 330), (100, 520), (400, 200), (1200, 360),
    ],
}

# Vehicle sizes by kind (the classic hood and the 3D scene must agree).
for _c in MAPLE_COURT["cars"]:
    _c.setdefault("size", {"van": (84, 36), "ambulance": (88, 38), "pickup": (78, 36)}.get(_c.get("kind"), (70, 34)))

# Ridges block scatter like walls do.
for _p in MAPLE_COURT["props"]:
    if _p["kind"] == "ridge":
        xs = [q[0] for q in _p["points"]]
        ys = [q[1] for q in _p["points"]]
        _p["rect"] = (min(xs) - 12, min(ys) - 12, max(xs) + 12, max(ys) + 12)

# Tree lines close off the north edge and the corners.
_edge = _random.Random(3)
MAPLE_COURT["trees"] = []
for _x in range(30, 1260, 46):
    if not 600 < _x < 760:
        MAPLE_COURT["trees"].append({"pos": (_x + _edge.randint(-8, 8), 24 + _edge.randint(0, 10)),
                                     "r": _edge.choice([22, 26, 30])})

# Clutter everywhere: bushes thickest, then junk.
MAPLE_COURT["trees"] += [{"pos": p["pos"], "r": r} for p, r in zip(
    _scatter(MAPLE_COURT, ["tree"], 22, 5, gap=40, margin=18), [18, 22, 26, 30, 20, 24] * 4)]
MAPLE_COURT["props"] += _scatter(MAPLE_COURT, ["crate", "dumpster", "tires", "junk", "pallet"], 14, 9, gap=30,
                                 allow_lots=True, area=(540, 640, 820, 820))
MAPLE_COURT["props"] += _scatter(MAPLE_COURT, ["crate", "tires", "junk", "cone", "pallet"], 6, 13, gap=24,
                                 allow_lots=True, area=(800, 330, 990, 440))
MAPLE_COURT["props"] += _scatter(MAPLE_COURT, ["bush"] * 6 + ["junk", "tires", "crate", "bin", "dumpster"], 140, 7,
                                 gap=18, margin=6)
MAPLE_COURT["props"] += _scatter(MAPLE_COURT, ["bush"], 120, 17, gap=16, margin=4)
MAPLE_COURT["props"] += _scatter(MAPLE_COURT, ["mailbox", "hydrant", "bin", "bench", "planter", "cone"], 16, 21,
                                 gap=30, margin=1)

MAPS = [MAPLE_COURT]
