"""Rigid 3D props: weapons, pickups, projectiles and level objects.

Weapons are modelled in the weapon frame used by humans.HAND_TO_WEAPON: the
grip is at the origin and the barrel points along +x.  Other props sit on the
ground at the origin with y up.
"""

import math
import os

import numpy as np

import palette
from common import forge
from rig import Mesh, bounds, rx, ry, rz, tr, write_psyanim

P = palette.index


def B(lo, hi, ramp, shade, taper=1.0):
    return (lo, hi, ramp, shade, taper)


def build_mesh(boxes):
    m = Mesh()
    mats = {}
    for k, (lo, hi, ramp, shade, taper) in enumerate(boxes):
        name = "m%d" % k
        mats[name] = (ramp, shade)
        m.box("root", lo, hi, name, taper)
    return m, m.colorize(mats)


def frames_static(mesh, n=1, motion=None):
    out = []
    base = np.array([(x, y, z) for (_, x, y, z) in mesh.verts], float)
    for i in range(n):
        m = motion(i / n) if motion else np.eye(4)
        h = np.c_[base, np.ones(len(base))] @ m.T
        out.append(h[:, :3].astype(np.float32))
    return out


def write_prop(out, rel, boxes, tmp, frames=1, interval=100, motion=None, rigid=None):
    """rigid: {name: fn(t) -> 4x4} extra transform channels."""
    mesh, colors = build_mesh(boxes)
    pts = frames_static(mesh, frames, motion)
    bnd = [bounds(p) for p in pts]
    trans = {}
    for name, fn in (rigid or {}).items():
        trans[name] = [fn(i / frames) for i in range(frames)]
    path = os.path.join(tmp, os.path.basename(rel) + ".psyanim")
    write_psyanim(path, pts, mesh.tris, colors, interval, bnd, trans, {})
    forge("anim", out.path(rel), path)


# -- weapons (weapon frame) ------------------------------------------------

def gun(length, body="gray", shade=4, stock=True, mag=True, barrel_r=0.12, drum=False, big=False):
    s = 1.3 if big else 1.0
    boxes = [
        B((-0.3, -0.15, -0.16), (length * 0.55, 0.35 * s, 0.16), body, shade),           # receiver
        B((length * 0.5, 0.05, -barrel_r), (length, 0.05 + 2 * barrel_r, barrel_r), "gray", 3),  # barrel
        B((-0.15, -0.75, -0.13), (0.2, -0.1, 0.13), "dirt", 4),                          # grip
    ]
    if stock:
        boxes.append(B((-1.4, -0.3, -0.13), (-0.3, 0.25, 0.13), body, shade - 1))
    if mag:
        boxes.append(B((0.35, -0.9, -0.1), (0.7, -0.1, 0.1), "gray", 2))
    if drum:
        boxes.append(B((0.3, -0.8, -0.35), (1.1, 0.0, 0.35), "gray", 5))
    return boxes


def tube(length, r, ramp, shade, tip=None):
    boxes = [B((-0.6, -r, -r), (length, r, r), ramp, shade)]
    boxes.append(B((-0.1, -0.8, -0.13), (0.25, -r, 0.13), "dirt", 4))
    if tip:
        boxes.append(B((length, -r * 0.8, -r * 0.8), (length + 0.3, r * 0.8, r * 0.8), tip, 9))
    return boxes


WEAPONS = {
    "3d/machinegun": gun(3.0, "asphalt", 4),
    "3d/shotgun": gun(3.2, "dirt", 6, mag=False, barrel_r=0.15),
    "3d/spraygun": gun(2.8, "olive", 5, drum=True, mag=False),
    "3d/launcher": tube(3.2, 0.42, "olive", 4, tip="asphalt"),
    "3d/napalmer": tube(2.8, 0.5, "brick", 5, tip="fire"),
    "3d/flmthrower": gun(2.6, "fire", 6, stock=False, mag=False) + [B((0.2, -0.9, -0.3), (0.9, -0.1, 0.3), "blood", 7)],
    "3d/bigpistol": gun(1.6, "gray", 7, stock=False, big=True),
    "3d/submachine": gun(2.0, "asphalt", 3, stock=False),
    "3d/uzi": gun(1.7, "asphalt", 2, stock=False),
    "3d/autorifle": gun(3.4, "olive", 3),
    "3d/pistol": gun(1.3, "gray", 5, stock=False, mag=False),
}

# -- pickups and projectiles (ground frame, small) --------------------------

def crate(w, h, d, ramp, shade, band=None):
    boxes = [B((-w / 2, 0, -d / 2), (w / 2, h, d / 2), ramp, shade)]
    if band:
        boxes.append(B((-w / 2 - 0.05, h * 0.35, -d / 2 - 0.05), (w / 2 + 0.05, h * 0.65, d / 2 + 0.05), band, 11))
    return boxes


def can(r, h, ramp, shade, cap=None):
    boxes = [B((-r, 0, -r), (r, h, r), ramp, shade),
             B((-r * 0.7, 0, -r * 1.2), (r * 0.7, h, r * 1.2), ramp, shade - 1),
             B((-r * 1.2, 0, -r * 0.7), (r * 1.2, h, r * 0.7), ramp, shade - 1)]
    if cap:
        boxes.append(B((-r * 0.3, h, -r * 0.3), (r * 0.3, h + 0.3, r * 0.3), cap, 10))
    return boxes


def shell_body(length, r, ramp, shade, fins=True, nose="gray"):
    boxes = [B((-length / 2, -r, -r), (length / 2, r, r), ramp, shade),
             B((length / 2, -r * 0.6, -r * 0.6), (length / 2 + r * 1.5, r * 0.6, r * 0.6), nose, 8)]
    if fins:
        boxes += [B((-length / 2, -r * 2, -0.05), (-length / 2 + r * 2, r * 2, 0.05), ramp, shade - 2),
                  B((-length / 2, -0.05, -r * 2), (-length / 2 + r * 2, 0.05, r * 2), ramp, shade - 2)]
    return boxes


PICKUPS = {
    "3d/ammo": crate(1.6, 1.0, 1.0, "olive", 6, band="glow"),
    "3d/grenadeicon": can(0.45, 0.9, "olive", 4, cap="gray"),
    "3d/cocktail": can(0.35, 1.3, "teal", 9, cap="fire"),
    "3d/missileicon": shell_body(2.2, 0.25, "olive", 7),
    "3d/napalmicon": can(0.5, 1.4, "brick", 7, cap="fire"),
    "3d/shotshells": crate(1.2, 0.7, 0.8, "blood", 7, band="glow"),
    "3d/fuel": can(0.6, 1.6, "blood", 6, cap="gray"),
    "3d/minecrate": crate(1.8, 1.2, 1.4, "dirt", 7, band="asphalt"),
    "3d/health": crate(1.6, 1.0, 1.2, "concrete", 13, band="blood"),
    "3d/gmissileicon": shell_body(2.4, 0.28, "concrete", 11),
    "3d/kevlarvest": [B((-0.8, 0, -1.0), (0.8, 2.0, 1.0), "asphalt", 4), B((-0.85, 1.6, -0.6), (0.85, 2.1, 0.6), "gray", 7)],
    "3d/backpackicon": [B((-0.7, 0, -0.9), (0.7, 1.8, 0.9), "olive", 6), B((0.7, 0.3, -0.6), (0.95, 1.2, 0.6), "olive", 4)],
    "3d/grenade": can(0.32, 0.7, "olive", 4, cap="gray"),
    "3d/dynamite": [B((-0.7, -0.15, -0.15), (0.7, 0.15, 0.15), "blood", 8), B((0.7, -0.03, -0.03), (1.0, 0.03, 0.03), "glow", 12)],
    "3d/missile": shell_body(2.0, 0.22, "olive", 8),
    "3d/gmissile": shell_body(2.2, 0.24, "concrete", 11, nose="blood"),
    "3d/napalmcan": can(0.4, 1.0, "brick", 8, cap="fire"),
    "3d/backpack": [B((-0.55, -1.1, -0.85), (0.55, 1.1, 0.85), "asphalt", 3), B((-0.6, 0.7, -0.9), (0.6, 1.2, 0.9), "blood", 5)],
    "3d/trumpet": [B((0, -0.1, -0.1), (2.0, 0.1, 0.1), "glow", 12), B((2.0, -0.35, -0.35), (2.4, 0.35, 0.35), "glow", 13)],
    "3d/horn": [B((0, -0.15, -0.15), (1.6, 0.15, 0.15), "glow", 11), B((1.6, -0.6, -0.6), (2.0, 0.6, 0.6), "glow", 12)],
    "3d/sax": [B((0, -0.15, -0.15), (1.8, 0.15, 0.15), "glow", 12), B((1.6, -0.6, -0.3), (2.0, 0.2, 0.3), "glow", 13)],
    "3d/ball": [B((-0.6, 0, -0.6), (0.6, 1.2, 0.6), "blood", 9), B((-0.45, -0.1, -0.7), (0.45, 1.3, 0.7), "concrete", 13)],
}

BARREL = can(1.1, 3.2, "blood", 6, cap=None) + [B((-1.15, 0.8, -1.15), (1.15, 1.0, 1.15), "gray", 6),
                                                   B((-1.15, 2.3, -1.15), (1.15, 2.5, 1.15), "gray", 6)]


def flag(ramp):
    return [B((-0.08, 0, -0.08), (0.08, 6.0, 0.08), "gray", 10),
            B((0.08, 4.4, -0.04), (2.4, 5.9, 0.04), ramp, 8)]


def flagbase(ramp):
    return [B((-1.5, 0, -1.5), (1.5, 0.4, 1.5), "concrete", 8), B((-1.2, 0.4, -1.2), (1.2, 0.6, 1.2), ramp, 7)]


SENTRY_STAND = [B((-0.9, 0, -0.9), (0.9, 0.5, 0.9), "gray", 4), B((-0.25, 0.5, -0.25), (0.25, 3.0, 0.25), "gray", 6)]
SENTRY_GUN = [B((-1.0, -0.5, -0.6), (0.8, 0.6, 0.6), "asphalt", 6), B((0.8, -0.12, -0.12), (2.8, 0.12, 0.12), "gray", 3),
              B((-0.6, 0.6, -0.3), (0.4, 0.9, 0.3), "blood", 8)]

# The sentry and the flags as the 3D game draws them (game.json "props").
GOAL_PROPS = {
    "stand": SENTRY_STAND,
    "stand_damaged": SENTRY_STAND + [B((-0.4, 2.6, -0.4), (0.4, 3.0, 0.4), "fire", 4)],
    "sentry": SENTRY_GUN,
    "sentry_damaged": SENTRY_GUN + [B((-0.8, 0.6, -0.5), (0.2, 1.0, 0.5), "asphalt", 2)],
    "bflag": flag("blue"), "rflag": flag("blood"),
    "bbase": flagbase("blue"), "rbase": flagbase("blood"),
}


def build(out, tmp):
    for rel, boxes in WEAPONS.items():
        write_prop(out, rel, boxes, tmp)
    for rel, boxes in PICKUPS.items():
        write_prop(out, rel, boxes, tmp)
    write_prop(out, "3d/barrel_still", BARREL, tmp)
    write_prop(out, "3d/barrel_spin", BARREL, tmp, frames=12, interval=50,
               motion=lambda t: tr(0, 1.6, 0) @ rz(360 * t) @ tr(0, -1.6, 0))
    write_prop(out, "3d/bflag", flag("blue"), tmp)
    write_prop(out, "3d/rflag", flag("blood"), tmp)
    write_prop(out, "3d/bbase", flagbase("blue"), tmp)
    write_prop(out, "3d/rbase", flagbase("blood"), tmp)
    # Sentry gun: a stand plus a turret with a muzzle transform.
    stand_rigid = {"stand": lambda t: tr(0, 3.0, 0)}
    write_prop(out, "3d/stand_still", SENTRY_STAND, tmp, rigid=stand_rigid)
    write_prop(out, "3d/stand_damaged", SENTRY_STAND + [B((-0.4, 2.6, -0.4), (0.4, 3.0, 0.4), "fire", 4)], tmp, rigid=stand_rigid)
    tip = {"tip": lambda t: tr(3.0, 0, 0)}
    write_prop(out, "3d/sentry_still", SENTRY_GUN, tmp, rigid=tip)
    write_prop(out, "3d/sentry_shoot", SENTRY_GUN, tmp, frames=4, interval=50, rigid=tip,
               motion=lambda t: tr(-0.25 * (t < 0.5), 0, 0))
    write_prop(out, "3d/sentry_damaged", SENTRY_GUN + [B((-0.8, 0.6, -0.5), (0.2, 1.0, 0.5), "asphalt", 2)], tmp, rigid=tip)
