"""3D models: characters (humans.py) and props (props.py) -> engine anims."""

import os
import subprocess

import numpy as np

import humans
import props
from common import forge
from rig import bounds, skin, tr, write_psyanim

# Player animations: name -> (rigid name loaded by the engine, event name).
# Every player anim also needs the lfhand / gun / backpack transforms.
DUDE_ANIMS = ["runnogun", "grenade", "bobbing", "die", "shoot", "runshoot", "multi", "onfire",
              "strafe", "suicide", "missile", "blownup", "getup", "duck", "rise", "execute",
              "pickput", "idle"]

PERSON_VERBS = ["stand", "run", "shoot", "shot", "die", "writhing", "executed", "onfire", "walk",
                "runshoot", "45lft", "45rt", "90lft", "90rt", "runbackwr", "crouch", "search"]

# Muzzle offset along the weapon frame's +x, per rigid name.
MUZZLE = {"guntip": 3.0, "pistoltip": 1.4, "machinetip": 3.0, "boypistol": 1.2, "missile": 3.4,
          "mainmissile": 3.4}


def rigid_transforms(world, names):
    gun = world["hand_r"] @ humans.HAND_TO_WEAPON
    out = {}
    for n in names:
        if n in MUZZLE:
            out[n] = gun @ tr(MUZZLE[n], 0.3, 0)
        elif n in ("gun",):
            out[n] = gun
        elif n in ("grenade", "maingrenade"):
            out[n] = world["hand_r"] @ tr(0, -0.55, 0)
        elif n in ("lfhand",):
            out[n] = world["hand_l"] @ humans.HAND_TO_WEAPON
        elif n in ("hand",):
            out[n] = world["hand_r"] @ humans.HAND_TO_WEAPON
        elif n == "backpack":
            out[n] = world["spine"] @ tr(-1.0, 1.6, 0)
        elif n == "bhead":
            out[n] = world["head"] @ tr(-0.9, 0.8, 0)
        elif n == "exe":
            out[n] = world["spine"] @ tr(0, 1.6, 0)
        else:
            raise KeyError(n)
    return out


def render_clip(mesh, colors, clip, rigid_names, event_name, tmp, out_base, extra_tex=None):
    frames, interval, posefn, evfn = clip
    pts_list, bnds = [], []
    trans = {n: [] for n in rigid_names}
    events = []
    for i in range(frames):
        t = i / frames
        world = humans.SKELETON.world(posefn(t))
        pts = mesh.pose(world) if hasattr(mesh, "pose") else skin(mesh, world)
        pts_list.append(pts)
        bnds.append(bounds(pts))
        for n, m in rigid_transforms(world, rigid_names).items():
            trans[n].append(m)
        events.append(evfn(i) if evfn else 0)
    ev = {event_name: events} if event_name else {}
    path = os.path.join(tmp, os.path.basename(out_base) + ".psyanim")
    write_psyanim(path, pts_list, mesh.tris, colors, interval, bnds, trans, ev)
    forge("anim", out_base, path)


def write_tex(out, rel, colors, tmp):
    import struct
    p = os.path.join(tmp, os.path.basename(rel) + ".bin")
    with open(p, "wb") as f:
        f.write(struct.pack("<I", len(colors)))
        f.write(bytes(colors))
    forge("tex", out.path(rel), p)


def persons_table():
    from common import FORGE
    r = subprocess.run([FORGE, "persons"], stdout=subprocess.PIPE, text=True, check=True)
    rows = []
    for line in r.stdout.splitlines():
        i, desc, base, scheme, obj, hand, event, life = line.split("|")
        rows.append(dict(index=int(i), desc=desc, base=base, scheme=int(scheme), obj=obj,
                         hand=hand, event=event, lifestyle=int(life)))
    return rows


def build_dude(out, tmp):
    look = humans.FAMILIES["main"]
    mesh = humans.body_mesh(look)
    colors = mesh.colorize(humans.materials(look, 0))
    rig = ["guntip", "maingrenade", "mainmissile", "bhead", "lfhand", "gun", "backpack"]
    for name in DUDE_ANIMS:
        render_clip(mesh, colors, humans.CLIPS[name], rig, "mainevent", tmp, out.path("3d/main_" + name))
    for i in range(8):
        write_tex(out, "3d/main_color%d.tex" % i, mesh.colorize(humans.materials(look, i)), tmp)


def build_persons(out, tmp):
    families = {}
    for row in persons_table():
        fam = row["base"].split("/")[-1]
        f = families.setdefault(fam, {"rigid": set(), "events": set(), "schemes": set()})
        for n in (row["obj"], row["hand"]):
            if n:
                f["rigid"].add(n)
        if row["event"]:
            f["events"].add(row["event"])
        if row["scheme"] >= 0:
            f["schemes"].add(row["scheme"])
    for fam, f in sorted(families.items()):
        look = humans.FAMILIES[fam]
        mesh = humans.body_mesh(look)
        colors = mesh.colorize(humans.materials(look, 0))
        rigid = sorted(f["rigid"]) + ["exe"]
        events = sorted(f["events"])
        for verb in PERSON_VERBS:
            base = out.path("3d/%s_%s" % (fam, verb))
            # A family can have several event names; write each.
            for k, ev in enumerate(events or [None]):
                render_clip(mesh, colors, humans.CLIPS[verb], rigid if k == 0 else [], ev, tmp, base)
        for s in sorted(f["schemes"]):
            write_tex(out, "3d/%s%d.tex" % (fam, s), mesh.colorize(humans.materials(look, s)), tmp)


def build(out):
    tmp = out.tmppath("models")
    os.makedirs(tmp, exist_ok=True)
    build_dude(out, tmp)
    build_persons(out, tmp)
    props.build(out, tmp)
