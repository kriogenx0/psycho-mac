#!/usr/bin/env python3
"""Export Psycho's original content for the native browser game (game/).

    python3 tools/forge/webgame.py --out <dir>

Pure Python (NumPy + Pillow); it does not need the psycho-forge tool.  It
reads the same sources as the engine data build, so any change to a map
plan, a character look, a clip or a prop shows up in both games:

  maps.py          level plans          -> game.json "maps", maps/<name>.ground.png
  humans.py        skeleton, looks, clips -> game.json "skeleton", "families", "clips"
  props.py         weapons and pickups  -> game.json "props"
  palette.py       master palette       -> game.json "palette"

The ground picture is painted with the hood painter (hoods.py) but leaves
out everything the browser game builds as real 3D shapes: buildings, trees,
hedges, fences, cars and lamp posts.
"""

import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

import hoods  # noqa: E402
import humans  # noqa: E402
import maps  # noqa: E402
import palette  # noqa: E402
import props  # noqa: E402


def r(v, n=3):
    if isinstance(v, (list, tuple)):
        return [r(x, n) for x in v]
    if isinstance(v, float):
        return round(v, n)
    return v


def jsonable(v):
    if isinstance(v, dict):
        return {k: jsonable(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [jsonable(x) for x in v]
    if isinstance(v, np.generic):
        return v.item()
    return v


# -- ground -----------------------------------------------------------------

def paint_ground_only(plan):
    W, H = plan["size"]
    c = hoods.Canvas(W, H, plan.get("seed", 1))
    hoods.paint_ground(c, plan)
    for l in plan.get("lots", []):
        hoods.paint_lot(c, l)
    for rd in plan.get("roads", []):
        hoods.paint_road(c, rd)
    for s in plan.get("sidewalks", []):
        hoods.paint_sidewalk(c, s)
    for l in plan.get("lights", []):
        hoods.paint_puddle_light(c, l)
    hoods.paint_border(c)
    bg = c.bg.copy()
    bg[bg == 0] = 1
    pal = np.array(palette.PALETTE, np.uint8)
    return Image.fromarray(pal[bg], "RGB")


def export_map(plan, out_dir):
    name = plan["name"]
    img = paint_ground_only(plan)
    os.makedirs(os.path.join(out_dir, "maps"), exist_ok=True)
    img.save(os.path.join(out_dir, "maps", name + ".ground.png"), optimize=True)
    m = jsonable(plan)
    m["ground_image"] = "maps/%s.ground.png" % name
    return m


# -- characters ---------------------------------------------------------------

def export_family(look):
    mesh = humans.box_body_mesh(look)
    # Boxes: every 8 vertices + 12 triangles in Mesh.box order.
    boxes = []
    for b in range(len(mesh.verts) // 8):
        v = mesh.verts[b * 8:(b + 1) * 8]
        joint = v[0][0]
        mat = mesh.mats[b * 12][0]
        boxes.append({"joint": joint, "mat": mat, "corners": [r(list(p[1:])) for p in v]})
    schemes = []
    for s in range(len(look["schemes"])):
        mats = humans.materials(look, s)
        schemes.append({k: palette.index(ramp, shade) for k, (ramp, shade) in mats.items()})
    return {"boxes": boxes, "schemes": schemes}


def export_pose(p):
    out = {}
    for k, v in p.items():
        if k == "root":
            out[k] = {"pos": r(list(v.get("pos", (0, 0, 0)))), "rot": r(list(v.get("rot") or (0, 0, 0)))}
        elif v is not None:
            out[k] = r(list(v), 2)
    return out


def export_clips(names):
    clips = {}
    for name in names:
        frames, interval, posefn, evfn = humans.CLIPS[name]
        clips[name] = {
            "interval": interval,
            "frames": [export_pose(posefn(i / frames)) for i in range(frames)],
            "events": [evfn(i) if evfn else 0 for i in range(frames)],
        }
    return clips


CLIP_NAMES = ["stand", "idle", "run", "runshoot", "walk", "shoot", "strafe", "grenade", "missile",
              "die", "blownup", "shot", "onfire", "writhing", "crouch", "search", "getup"]


def export_boxes(boxes):
    return [{"lo": r(list(lo)), "hi": r(list(hi)), "c": palette.index(ramp, shade), "taper": taper}
            for lo, hi, ramp, shade, taper in boxes]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    out = os.path.abspath(args.out)
    os.makedirs(out, exist_ok=True)

    game = {
        "version": 1,
        "palette": [list(c) for c in palette.PALETTE],
        "ramps": {name: i for name, i in palette.RAMP.items()},
        "skeleton": [[n, p, r(list(off))] for n, p, off in humans.SKELETON.joints],
        "hand_to_weapon": r(humans.HAND_TO_WEAPON.tolist(), 4),
        "families": {name: export_family(look) for name, look in humans.FAMILIES.items()},
        "clips": export_clips(CLIP_NAMES),
        "props": {k.split("/")[-1]: export_boxes(v) for k, v in {**props.WEAPONS, **props.PICKUPS}.items()},
        "barrel": export_boxes(props.BARREL),
        "maps": [export_map(p, out) for p in maps.MAPS],
    }
    with open(os.path.join(out, "game.json"), "w") as f:
        json.dump(game, f, separators=(",", ":"))
    print("webgame: %d maps, %d families, %d clips -> %s" % (len(game["maps"]), len(game["families"]),
                                                              len(game["clips"]), out))


if __name__ == "__main__":
    main()
