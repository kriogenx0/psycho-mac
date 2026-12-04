"""Human characters: one shared skeleton, per-family looks, procedural clips."""

import math

import numpy as np

from rig import Mesh, Skeleton, rx, ry, rz, tr, rot

# Joint offsets (units).  Pelvis at 5.0 puts the soles on y = 0.
SKELETON = Skeleton([
    ("pelvis", None, (0, 5.0, 0)),
    ("spine", "pelvis", (0, 0.2, 0)),
    ("neck", "spine", (0, 3.2, 0)),
    ("head", "neck", (0, 0.3, 0)),
    ("shoulder_r", "spine", (0, 2.85, 1.45)),
    ("elbow_r", "shoulder_r", (0, -2.0, 0)),
    ("hand_r", "elbow_r", (0, -1.85, 0)),
    ("shoulder_l", "spine", (0, 2.85, -1.45)),
    ("elbow_l", "shoulder_l", (0, -2.0, 0)),
    ("hand_l", "elbow_l", (0, -1.85, 0)),
    ("hip_r", "pelvis", (0, -0.1, 0.62)),
    ("knee_r", "hip_r", (0, -2.3, 0)),
    ("ankle_r", "knee_r", (0, -2.2, 0)),
    ("hip_l", "pelvis", (0, -0.1, -0.62)),
    ("knee_l", "hip_l", (0, -2.3, 0)),
    ("ankle_l", "knee_l", (0, -2.2, 0)),
])

# Weapon frame relative to the right hand: weapon +x along the forearm
# (away from the elbow), weapon +y along the hand's +x, grip in the fist.
HAND_TO_WEAPON = tr(0, -0.35, 0) @ np.array([[0, 1, 0, 0], [-1, 0, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]], float)


def body_mesh(look):
    """Build the smooth skinned mesh for a look (see FAMILIES)."""
    from body import Ring as R, SkinMesh
    m = SkinMesh(SKELETON)
    w = look.get("build", 1.0)           # width scale
    hair = look.get("hair", "short")
    hat = look.get("hat")
    skirt = look.get("skirt")

    def W(**kw):
        return kw

    # Torso: hips to shoulders, squared a little.  Short sleeved shirts end
    # at the waist; the belt band covers the join.
    def torso_mat(i, a, c):
        return "pants" if c[1] < 5.05 else "shirt"
    torso = [
        R((0.0, 4.35, 0), (0.50 * w, 0.78 * w), W(pelvis=1), "pants"),
        R((0.0, 4.75, 0), (0.60 * w, 0.98 * w), W(pelvis=1), "pants"),
        R((0.0, 5.35, 0), (0.56 * w, 0.92 * w), W(pelvis=0.5, spine=0.5)),
        R((0.03, 6.35, 0), (0.60 * w, 1.0 * w), W(spine=1)),
        R((0.06, 7.35, 0), (0.68 * w, 1.12 * w), W(spine=1)),
        R((0.02, 8.0, 0), (0.58 * w, 1.22 * w), W(spine=1)),
        R((0.0, 8.38, 0), (0.40 * w, 0.75 * w), W(spine=1, neck=0.3)),
    ]
    m.loft(torso, 10, torso_mat, power=2.6)
    # Collar and neck.
    m.loft([R((0.02, 8.25, 0), (0.36, 0.42), W(spine=1)),
            R((0.02, 8.48, 0), (0.33, 0.38), W(spine=0.6, neck=0.4))], 8, "shirt", cap0=False, cap1=False)
    m.loft([R((0.04, 8.3, 0), (0.25, 0.27), W(neck=1)),
            R((0.06, 8.95, 0), (0.25, 0.26), W(neck=0.4, head=0.6))], 6, "skin", cap0=False, cap1=False)

    # Head: chin to crown.  Faces are picked out by where each face sits:
    # a dark band for brows and eyes, a darker mouth.
    def head_mat(i, a, c):
        x, y, z = c
        if x > 0.32 and 9.48 < y < 9.72 and 0.08 < abs(z) < 0.42:
            return "eyes"
        if x > 0.3 and 9.04 < y < 9.2 and abs(z) < 0.22:
            return "mouth"
        return "skin"
    head = [
        R((0.20, 8.74, 0), (0.24, 0.24), W(head=1)),
        R((0.10, 8.98, 0), (0.48, 0.42), W(head=1)),
        R((0.04, 9.3, 0), (0.60, 0.52), W(head=1)),
        R((0.02, 9.62, 0), (0.63, 0.55), W(head=1)),
        R((-0.02, 9.95, 0), (0.58, 0.51), W(head=1)),
        R((-0.04, 10.2, 0), (0.40, 0.36), W(head=1)),
        R((-0.04, 10.3, 0), (0.15, 0.14), W(head=1)),
    ]
    m.loft(head, 10, head_mat, power=2.2)
    # Nose: a small wedge.
    a = m.vert((0.62, 9.62, 0.0), W(head=1))
    b = m.vert((0.62, 9.36, 0.11), W(head=1))
    c = m.vert((0.62, 9.36, -0.11), W(head=1))
    d = m.vert((0.80, 9.38, 0.0), W(head=1))
    ref = (0.5, 9.45, 0)
    m.tri(a, b, d, "skin", ref)
    m.tri(a, d, c, "skin", ref)
    m.tri(b, c, d, "skin", ref)
    # Ears.
    for s in (1, -1):
        m.loft([R((-0.02, 9.32, s * 0.5), (0.13, 0.06), W(head=1)),
                R((-0.04, 9.68, s * 0.52), (0.14, 0.06), W(head=1))], 4, "skin")

    # Hair or headwear.
    if hat == "cap":
        m.loft([R((-0.04, 9.82, 0), (0.67, 0.6), W(head=1)),
                R((-0.06, 10.2, 0), (0.62, 0.56), W(head=1)),
                R((-0.08, 10.42, 0), (0.42, 0.38), W(head=1))], 10, "hat", power=2.2, cap0=False)
        m.loft([R((0.35, 9.86, 0), (0.035, 0.5), W(head=1)),
                R((1.12, 9.8, 0), (0.03, 0.42), W(head=1))], 8, "hat", axis="x")
        m.loft([R((-0.1, 9.35, 0), (0.62, 0.56), W(head=1)),
                R((-0.06, 9.84, 0), (0.66, 0.59), W(head=1))], 10,
               lambda i, a, c: "hair" if c[0] < 0.25 else "skin", power=2.2, cap0=False, cap1=False)
    elif hat == "helmet":
        m.loft([R((-0.06, 9.35, 0), (0.76, 0.68), W(head=1)),
                R((-0.04, 9.9, 0), (0.78, 0.7), W(head=1)),
                R((-0.06, 10.35, 0), (0.6, 0.54), W(head=1)),
                R((-0.08, 10.56, 0), (0.25, 0.22), W(head=1))], 10,
               lambda i, a, c: "skin" if (c[0] > 0.45 and c[1] < 9.85) else "hat", power=2.2, cap0=False)
    elif hat == "hardhat":
        m.loft([R((0.0, 9.88, 0), (0.95, 0.82), W(head=1)),
                R((0.0, 9.96, 0), (0.95, 0.82), W(head=1)),
                R((-0.02, 10.02, 0), (0.68, 0.6), W(head=1)),
                R((-0.04, 10.38, 0), (0.6, 0.53), W(head=1)),
                R((-0.05, 10.58, 0), (0.3, 0.27), W(head=1))], 10, "hat", power=2.2)
    elif hat == "bandana":
        m.loft([R((-0.03, 9.78, 0), (0.66, 0.58), W(head=1)),
                R((-0.04, 10.08, 0), (0.62, 0.55), W(head=1)),
                R((-0.05, 10.33, 0), (0.38, 0.34), W(head=1))], 10, "hat", power=2.2, cap0=False)
        m.loft([R((-0.6, 9.86, 0), (0.12, 0.1), W(head=1)),
                R((-0.9, 9.6, 0.1), (0.1, 0.08), W(head=1))], 4, "hat")
    elif hair != "bald":
        hl = 9.72 if hair != "long" else 9.78
        m.loft([R((-0.12, 9.05, 0), (0.56, 0.57), W(head=1)),
                R((-0.06, hl, 0), (0.66, 0.59), W(head=1)),
                R((-0.04, 10.08, 0), (0.62, 0.56), W(head=1)),
                R((-0.04, 10.3, 0), (0.44, 0.40), W(head=1)),
                R((-0.04, 10.4, 0), (0.15, 0.14), W(head=1))], 10,
               lambda i, a, c: "skin" if (i == 0 and c[0] > 0.1) else "hair", power=2.2, cap0=False)
        if hair == "long":
            m.loft([R((-0.4, 8.35, 0), (0.28, 0.6), W(head=0.6, spine=0.4)),
                    R((-0.34, 9.1, 0), (0.36, 0.62), W(head=1)),
                    R((-0.2, 9.9, 0), (0.48, 0.62), W(head=1))], 8, "hair", power=2.4)

    # Arms: shoulder ball, upper arm, forearm, hand.
    def arm_mat(i, a, c):
        return "sleeve" if c[1] > 6.55 else "forearm"
    for s, sd in ((1, "r"), (-1, "l")):
        sh, el, ha = "shoulder_" + sd, "elbow_" + sd, "hand_" + sd
        z = s * 1.42
        m.loft([
            R((0.0, 8.42, z * 0.92), (0.30, 0.30), W(spine=0.5, **{sh: 0.5})),
            R((0.0, 8.05, z), (0.40, 0.38), {sh: 1}),
            R((0.0, 7.2, z), (0.34, 0.31), {sh: 1}),
            R((0.0, 6.35, z), (0.29, 0.27), {sh: 0.65, el: 0.35}),
            R((0.0, 5.9, z), (0.27, 0.26), {sh: 0.3, el: 0.7}),
            R((0.03, 5.2, z), (0.27, 0.25), {el: 1}),
            R((0.0, 4.45, z), (0.19, 0.17), {el: 0.5, ha: 0.5}),
        ], 7, arm_mat, power=2.2)
        m.loft([
            R((0.0, 4.5, z), (0.18, 0.15), {ha: 1}),
            R((0.04, 4.0, z), (0.22, 0.12), {ha: 1}),
            R((0.06, 3.65, z), (0.16, 0.10), {ha: 1}),
        ], 6, "skin", power=2.4)

    # Legs.
    leg_mat = "legs" if skirt else "pants"
    for s, sd in ((1, "r"), (-1, "l")):
        hp, kn, an = "hip_" + sd, "knee_" + sd, "ankle_" + sd
        z = s * 0.56
        m.loft([
            R((0.0, 4.85, z * 0.9), (0.5, 0.46), {"pelvis": 0.7, hp: 0.3}, None if not skirt else "pants"),
            R((0.02, 4.1, z), (0.48, 0.44), {"pelvis": 0.15, hp: 0.85}),
            R((0.03, 3.3, z), (0.40, 0.37), {hp: 1}),
            R((0.04, 2.75, z), (0.33, 0.31), {hp: 0.65, kn: 0.35}),
            R((0.03, 2.4, z), (0.32, 0.3), {hp: 0.3, kn: 0.7}),
            R((-0.04, 1.75, z), (0.33, 0.29), {kn: 1}),
            R((0.0, 0.85, z), (0.23, 0.22), {kn: 0.85, an: 0.15}),
            R((0.0, 0.42, z), (0.21, 0.2), {kn: 0.3, an: 0.7}),
        ], 7, (lambda i, a, c: "pants" if c[1] > 3.2 else "legs") if skirt else leg_mat, power=2.2,
            cap0=False)
        # Shoe, along x.
        m.loft([
            R((-0.34, 0.24, z), (0.2, 0.2), {an: 1}),
            R((-0.05, 0.27, z), (0.26, 0.24), {an: 1}),
            R((0.45, 0.19, z), (0.19, 0.25), {an: 1}),
            R((0.88, 0.14, z), (0.13, 0.2), {an: 1}),
            R((1.0, 0.13, z), (0.08, 0.12), {an: 1}),
        ], 8, "shoes", axis="x", power=2.6)

    if skirt:
        def skirt_w(p):
            side = "hip_r" if p[2] > 0 else "hip_l"
            return {"pelvis": 0.45, side: 0.55}
        m.loft([R((0.0, 5.4, 0), (0.6 * w, 0.95 * w), W(pelvis=0.5, spine=0.5)),
                R((0.0, 4.6, 0), (0.72 * w, 1.1 * w), W(pelvis=1)),
                R((0.02, 3.45, 0), (0.88 * w, 1.25 * w), skirt_w)], 10, "skirt", power=2.4, cap0=False)
    if look.get("belt"):
        m.loft([R((0.0, 5.0, 0), (0.6 * w, 0.99 * w), W(pelvis=0.8, spine=0.2)),
                R((0.0, 5.32, 0), (0.6 * w, 0.95 * w), W(pelvis=0.5, spine=0.5))], 10,
               lambda i, a, c: "buckle" if (c[0] > 0.5 and abs(c[2]) < 0.2) else "belt",
               power=2.6, cap0=False, cap1=False)
    if look.get("vest"):
        m.loft([R((0.0, 5.45, 0), (0.62 * w, 0.97 * w), W(pelvis=0.4, spine=0.6)),
                R((0.04, 6.4, 0), (0.67 * w, 1.06 * w), W(spine=1)),
                R((0.07, 7.4, 0), (0.75 * w, 1.17 * w), W(spine=1)),
                R((0.03, 8.0, 0), (0.64 * w, 1.0 * w), W(spine=1))], 10, "vest", power=2.8,
               cap0=False, cap1=False)
    if look.get("jacket"):
        # An open jacket: a shell just outside the torso from the hips to
        # the shoulders, the shirt showing down the open front, a turned-up
        # collar.  Its sleeves are the arms' sleeve and forearm colours.
        def jacket_mat(i, a, c):
            return "shirt" if (c[0] > 0.42 * w and abs(c[2]) < 0.30 * w and c[1] < 8.05) else "jacket"
        m.loft([R((0.0, 4.55, 0), (0.66 * w, 1.04 * w), W(pelvis=1)),
                R((0.0, 5.0, 0), (0.66 * w, 1.04 * w), W(pelvis=0.7, spine=0.3)),
                R((0.0, 5.4, 0), (0.64 * w, 1.0 * w), W(pelvis=0.5, spine=0.5)),
                R((0.04, 6.4, 0), (0.68 * w, 1.07 * w), W(spine=1)),
                R((0.07, 7.4, 0), (0.76 * w, 1.19 * w), W(spine=1)),
                R((0.03, 8.05, 0), (0.66 * w, 1.29 * w), W(spine=1)),
                R((0.0, 8.42, 0), (0.46 * w, 0.82 * w), W(spine=1, neck=0.2))], 12, jacket_mat, power=2.6,
               cap0=False, cap1=False)
        m.loft([R((-0.02, 8.28, 0), (0.42, 0.52), W(spine=1)),
                R((-0.04, 8.72, 0), (0.40, 0.47), W(spine=0.5, neck=0.5))], 10, "jacket", cap0=False, cap1=False)
    if look.get("backpack"):
        m.loft([R((-1.0, 5.9, 0), (0.36, 0.78), W(spine=1)),
                R((-1.05, 6.9, 0), (0.42, 0.85), W(spine=1)),
                R((-0.98, 7.85, 0), (0.34, 0.75), W(spine=1))], 8, "pack", power=3.0)
    return m.finish()


def box_body_mesh(look):
    """The first, box-per-bone body (still used by the /next/ export,
    tools/forge/webgame.py, whose renderer poses boxes)."""
    m = Mesh()
    w = look.get("build", 1.0)           # width scale
    # Torso and hips.
    m.box("spine", (-0.72 * w, 0.0, -1.2 * w), (0.72 * w, 3.15, 1.2 * w), "shirt", taper=0.92)
    m.box("pelvis", (-0.68 * w, -0.65, -1.02 * w), (0.68 * w, 0.35, 1.02 * w), "pants")
    if look.get("belt"):
        m.box("pelvis", (-0.72 * w, 0.2, -1.06 * w), (0.72 * w, 0.45, 1.06 * w), "belt")
    if look.get("vest"):
        m.box("spine", (-0.8 * w, 0.6, -1.25 * w), (0.8 * w, 2.9, 1.25 * w), "vest")
    # Head and hair / hat.
    m.box("head", (-0.72, 0.0, -0.62), (0.78, 1.55, 0.62), "skin")
    m.box("head", (0.70, 0.75, -0.42), (0.80, 0.95, 0.42), "boxeyes")
    hat = look.get("hat")
    if hat == "cap":
        m.box("head", (-0.78, 1.3, -0.68), (0.8, 1.75, 0.68), "hat")
        m.box("head", (0.6, 1.3, -0.55), (1.35, 1.42, 0.55), "hat")
    elif hat == "helmet":
        m.box("head", (-0.85, 1.0, -0.74), (0.85, 1.85, 0.74), "hat")
    elif hat == "hardhat":
        m.box("head", (-0.95, 1.35, -0.85), (1.05, 1.5, 0.85), "hat")
        m.box("head", (-0.75, 1.5, -0.65), (0.8, 1.95, 0.65), "hat")
    elif hat == "bandana":
        m.box("head", (-0.76, 1.2, -0.66), (0.8, 1.7, 0.66), "hat")
    else:
        hair = look.get("hair", "short")
        if hair == "long":
            m.box("head", (-0.8, 0.2, -0.7), (0.1, 1.75, 0.7), "hair")
            m.box("head", (-0.76, 1.35, -0.66), (0.8, 1.72, 0.66), "hair")
        elif hair == "bald":
            pass
        else:
            m.box("head", (-0.76, 1.3, -0.66), (0.8, 1.68, 0.66), "hair")
    # Arms.
    for side in ("r", "l"):
        m.box("shoulder_" + side, (-0.42, -2.0, -0.4), (0.42, 0.25, 0.4), "sleeve", taper=0.85)
        m.box("elbow_" + side, (-0.34, -1.85, -0.33), (0.34, 0.0, 0.33), "forearm", taper=0.9)
        m.box("hand_" + side, (-0.28, -0.6, -0.25), (0.3, 0.0, 0.25), "skin")
    # Legs.
    skirt = look.get("skirt")
    for side in ("r", "l"):
        m.box("hip_" + side, (-0.5, -2.3, -0.46), (0.5, 0.1, 0.46), "skirt" if skirt else "pants", taper=0.85)
        m.box("knee_" + side, (-0.4, -2.2, -0.38), (0.4, 0.0, 0.38), "legs" if skirt else "pants", taper=0.9)
        m.box("ankle_" + side, (-0.38, -0.4, -0.36), (1.05, 0.15, 0.36), "shoes")
    if look.get("backpack"):
        m.box("spine", (-1.45, 0.5, -0.9), (-0.72, 2.8, 0.9), "pack")
    return m


def materials(look, scheme):
    """Colour materials for a look and texture scheme number."""
    pal = look["schemes"][scheme % len(look["schemes"])]
    mats = {
        "skin": (pal.get("skin", "skin"), pal.get("skin_shade", 9)),
        "eyes": (pal.get("skin", "skin"), pal.get("skin_shade", 9) - 6),
        "mouth": (pal.get("skin", "skin"), pal.get("skin_shade", 9) - 3),
        "buckle": ("glow", 9),
        "boxeyes": ("gray", 1),
        "hair": (pal.get("hair", "dirt"), pal.get("hair_shade", 3)),
        "shirt": (pal["shirt"], pal.get("shirt_shade", 8)),
        "sleeve": (pal.get("sleeve", pal["shirt"]),
                   pal["jacket_shade"] if "jacket_shade" in pal else pal.get("shirt_shade", 8) - 1),
        "forearm": (pal.get("forearm", pal.get("skin", "skin")), pal.get("forearm_shade", 9)),
        "pants": (pal["pants"], pal.get("pants_shade", 6)),
        "legs": (pal.get("skin", "skin"), 8),
        "skirt": (pal.get("skirt", pal["pants"]), 7),
        "shoes": (pal.get("shoes", "gray"), pal.get("shoes_shade", 3)),
        "hat": (pal.get("hat", "gray"), pal.get("hat_shade", 6)),
        "belt": ("gray", 3),
        "vest": (pal.get("vest", "olive"), 5),
        "pack": (pal.get("pack", "olive"), 6),
        "jacket": (pal.get("jacket", "dirt"), pal.get("jacket_shade", 3)),
    }
    return mats


def S(**kw):
    return kw


# Families: every look is original.  Schemes are alternate colourings that
# the engine picks with its texture scheme number.
FAMILIES = {
    # The player: an open jacket over a shirt, bandana.
    "main": {"hat": "bandana", "belt": True, "jacket": True, "schemes": [
        S(shirt="concrete", shirt_shade=8, sleeve="dirt", jacket="dirt", jacket_shade=4, forearm="dirt", forearm_shade=4,
          pants="blue", pants_shade=3, hat="blood", hat_shade=7),
        S(shirt="gray", shirt_shade=6, sleeve="dirt", jacket="dirt", jacket_shade=4, forearm="dirt", forearm_shade=4, pants="asphalt", pants_shade=3, hat="blue", hat_shade=10),
        S(shirt="sand", shirt_shade=8, sleeve="olive", jacket="olive", jacket_shade=4, forearm="olive", forearm_shade=4, pants="dirt", pants_shade=3, hat="olive", hat_shade=9),
        S(shirt="asphalt", shirt_shade=3, sleeve="purple", jacket="purple", jacket_shade=4, forearm="purple", forearm_shade=4, pants="asphalt", pants_shade=3, hat="glow", hat_shade=10),
        S(shirt="concrete", shirt_shade=9, sleeve="teal", jacket="teal", jacket_shade=3, forearm="teal", forearm_shade=3, pants="asphalt", pants_shade=3, hat="teal", hat_shade=10),
        S(shirt="gray", shirt_shade=8, sleeve="brick", jacket="brick", jacket_shade=3, forearm="brick", forearm_shade=3, pants="dirt", pants_shade=2, hat="fire", hat_shade=9),
        S(shirt="asphalt", shirt_shade=4, sleeve="concrete", jacket="concrete", jacket_shade=7, forearm="concrete", forearm_shade=7, pants="asphalt", pants_shade=4, hat="gray", hat_shade=12),
        S(shirt="concrete", shirt_shade=9, sleeve="dirt", jacket="dirt", jacket_shade=3, forearm="dirt", forearm_shade=3, pants="dirt", pants_shade=4, hat="dirt", hat_shade=6),
    ]},
    "cop": {"hat": "cap", "belt": True, "schemes": [
        S(shirt="blue", shirt_shade=6, pants="blue", pants_shade=3, hat="blue", hat_shade=4),
        S(shirt="sand", shirt_shade=8, pants="dirt", pants_shade=4, hat="dirt", hat_shade=5),
        S(shirt="gray", shirt_shade=9, pants="asphalt", pants_shade=3, hat="asphalt", hat_shade=3, skin_shade=7),
        S(shirt="teal", shirt_shade=4, pants="asphalt", pants_shade=2, hat="asphalt", hat_shade=2, skin_shade=11),
    ]},
    "swat": {"hat": "helmet", "vest": True, "belt": True, "schemes": [
        S(shirt="asphalt", shirt_shade=3, pants="asphalt", pants_shade=2, hat="asphalt", hat_shade=2, vest="gray"),
    ]},
    "mi": {"hat": "helmet", "belt": True, "backpack": True, "schemes": [
        S(shirt="olive", shirt_shade=5, pants="olive", pants_shade=4, hat="olive", hat_shade=3, pack="olive"),
    ]},
    "gnr": {"hair": "long", "belt": True, "schemes": [
        S(shirt="blood", shirt_shade=5, pants="asphalt", pants_shade=3, hair="dirt", hair_shade=2),
    ]},
    "grnd": {"hat": "cap", "schemes": [
        S(shirt="olive", shirt_shade=7, pants="blue", pants_shade=3, hat="blood", hat_shade=6),
        S(shirt="fire", shirt_shade=6, pants="dirt", pants_shade=3, hat="fire", hat_shade=4, skin_shade=7),
        S(shirt="teal", shirt_shade=6, pants="asphalt", pants_shade=4, hat="teal", hat_shade=3, skin_shade=11),
    ]},
    "rockt": {"hat": "helmet", "vest": True, "schemes": [
        S(shirt="dirt", shirt_shade=5, pants="olive", pants_shade=3, hat="dirt", hat_shade=4, vest="dirt"),
        S(shirt="brick", shirt_shade=5, pants="asphalt", pants_shade=3, hat="brick", hat_shade=4, vest="asphalt", skin_shade=7),
    ]},
    "miner": {"hat": "hardhat", "schemes": [
        S(shirt="sand", shirt_shade=6, pants="blue", pants_shade=4, hat="glow", hat_shade=12),
        S(shirt="dirt", shirt_shade=6, pants="blue", pants_shade=3, hat="glow", hat_shade=10, skin_shade=7),
    ]},
    "con": {"hat": "hardhat", "vest": True, "schemes": [
        S(shirt="concrete", shirt_shade=10, pants="blue", pants_shade=5, hat="fire", hat_shade=10, vest="fire"),
        S(shirt="dirt", shirt_shade=8, pants="blue", pants_shade=4, hat="glow", hat_shade=11, vest="glow", skin_shade=7),
    ]},
    "kid": {"build": 0.8, "hair": "short", "schemes": [
        S(shirt="fire", shirt_shade=9, pants="blue", pants_shade=6, hair="sand", hair_shade=9),
    ]},
    "protestor": {"hair": "long", "schemes": [
        S(shirt="purple", shirt_shade=8, pants="blue", pants_shade=5, hair="sand", hair_shade=6),
    ]},
    "man": {"hair": "short", "schemes": [
        S(shirt="concrete", shirt_shade=11, pants="asphalt", pants_shade=5),
        S(shirt="blue", shirt_shade=9, pants="sand", pants_shade=6, hair="gray", hair_shade=8),
        S(shirt="grass", shirt_shade=8, pants="dirt", pants_shade=5, skin_shade=11),
        S(shirt="gray", shirt_shade=12, pants="asphalt", pants_shade=3, skin_shade=11, hair="gray", hair_shade=2),
        S(shirt="olive", shirt_shade=9, pants="blue", pants_shade=4, skin_shade=11),
    ]},
    "woman": {"hair": "long", "skirt": True, "build": 0.9, "schemes": [
        S(shirt="purple", shirt_shade=9, pants="purple", skirt="purple", hair="sand", hair_shade=8),
        S(shirt="teal", shirt_shade=9, pants="asphalt", skirt="asphalt", hair="dirt", hair_shade=3, skin_shade=7),
        S(shirt="blood", shirt_shade=8, pants="gray", skirt="gray", hair="gray", hair_shade=2, skin_shade=11),
        S(shirt="glow", shirt_shade=8, pants="blue", skirt="blue", hair="dirt", hair_shade=2, skin_shade=11),
        S(shirt="concrete", shirt_shade=12, pants="brick", skirt="brick", hair="gray", hair_shade=1, skin_shade=11),
    ]},
    "emp2": {"hair": "short", "schemes": [
        S(shirt="blood", shirt_shade=7, pants="asphalt", pants_shade=4),                 # 0 store clerk
        S(shirt="blue", shirt_shade=8, pants="asphalt", pants_shade=4, skin_shade=7),
        S(shirt="concrete", shirt_shade=13, pants="concrete", pants_shade=12),          # 2 medic
        S(shirt="concrete", shirt_shade=13, pants="concrete", pants_shade=11, skin_shade=7),
        S(shirt="grass", shirt_shade=10, pants="sand", pants_shade=10),                 # 4 golfer
        S(shirt="glow", shirt_shade=10, pants="sand", pants_shade=9, skin_shade=11),
        S(shirt="asphalt", shirt_shade=3, pants="asphalt", pants_shade=3),              # 6 suit
        S(shirt="dirt", shirt_shade=5, pants="olive", pants_shade=3, hair="gray", hair_shade=6),  # 7 drifter
        S(shirt="olive", shirt_shade=4, pants="dirt", pants_shade=3, skin_shade=7),
        S(shirt="olive", shirt_shade=6, pants="olive", pants_shade=5, hair="gray", hair_shade=9),  # 9 veteran
        S(shirt="olive", shirt_shade=7, pants="olive", pants_shade=4, skin_shade=7),
        S(shirt="skin", shirt_shade=9, sleeve="skin", pants="skin", pants_shade=8),     # 11 streaker
        S(shirt="teal", shirt_shade=8, pants="asphalt", pants_shade=3, skin_shade=11),
        S(shirt="purple", shirt_shade=8, pants="blue", pants_shade=3, skin_shade=11),
        S(shirt="sand", shirt_shade=9, pants="dirt", pants_shade=4, skin_shade=11),
        S(shirt="gray", shirt_shade=10, pants="asphalt", pants_shade=4, skin_shade=11),
    ]},
    "nude2": {"hair": "short", "schemes": [
        S(shirt="skin", shirt_shade=9, sleeve="skin", pants="skin", pants_shade=8, hair="sand", hair_shade=8),
    ]},
    "gramps": {"hair": "bald", "build": 0.95, "schemes": [
        S(shirt="sand", shirt_shade=11, pants="dirt", pants_shade=6),
        S(shirt="sand", shirt_shade=11, pants="dirt", pants_shade=6),
        S(shirt="concrete", shirt_shade=10, pants="asphalt", pants_shade=6),
        S(shirt="purple", shirt_shade=10, pants="gray", pants_shade=8, hair="gray"),
        S(shirt="blue", shirt_shade=11, pants="gray", pants_shade=7),
        S(shirt="grass", shirt_shade=10, pants="dirt", pants_shade=5),
        S(shirt="teal", shirt_shade=9, pants="asphalt", pants_shade=4, skin_shade=11),
        S(shirt="brick", shirt_shade=9, pants="asphalt", pants_shade=5, skin_shade=11),
        S(shirt="gray", shirt_shade=11, pants="asphalt", pants_shade=4, skin_shade=11),
        S(shirt="olive", shirt_shade=9, pants="dirt", pants_shade=4, skin_shade=11),
    ]},
}


# ---------------------------------------------------------------------------
# Poses.  Angles in degrees; rz swings a limb forward (+) / back (-), rx swings
# it sideways, ry twists.  "root" moves the whole body.

def aim_arms(pose, raise_=88, twist=0, kick=0.0):
    """Two handed forward aim with the right hand on the grip."""
    pose["shoulder_r"] = (-8, 0, raise_ + kick * 8)
    pose["elbow_r"] = (0, 0, 4 - kick * 4)
    pose["shoulder_l"] = (22, 0, raise_ - 18)
    pose["elbow_l"] = (0, -28, 34)
    if twist:
        pose["spine"] = (0, twist, pose.get("spine", (0, 0, 0))[2])
    return pose


def relaxed_arms(pose, swing=0.0):
    pose["shoulder_r"] = (-6, 0, 18 * swing)
    pose["elbow_r"] = (0, 0, 14 + max(0, 18 * swing))
    pose["shoulder_l"] = (6, 0, -18 * swing)
    pose["elbow_l"] = (0, 0, 14 + max(0, -18 * swing))
    return pose


def legs_cycle(pose, t, stride=38, lift=55, bob=0.18, lean=-8):
    s = math.sin(t * math.tau)
    c = math.cos(t * math.tau)
    pose["hip_r"] = (0, 0, stride * s)
    pose["hip_l"] = (0, 0, -stride * s)
    pose["knee_r"] = (0, 0, -lift * max(0.0, -c) - 8)
    pose["knee_l"] = (0, 0, -lift * max(0.0, c) - 8)
    pose["ankle_r"] = (0, 0, 10 * max(0, s))
    pose["ankle_l"] = (0, 0, 10 * max(0, -s))
    pose["root"] = {"pos": (0, -abs(s) * bob, 0)}
    pose["spine"] = (0, 0, lean)
    return pose


def legs_strafe(pose, t, spread=18):
    s = math.sin(t * math.tau)
    pose["hip_r"] = (spread * s, 0, 0)
    pose["hip_l"] = (spread * s, 0, 0)
    pose["knee_r"] = (0, 0, -20 * max(0, s))
    pose["knee_l"] = (0, 0, -20 * max(0, -s))
    pose["root"] = {"pos": (0, -abs(s) * 0.15, 0)}
    return pose


def lying(pose, back=True, drop=1.0, wiggle=0.0):
    """Body on the ground: on its back (+rz) or face down (-rz)."""
    a = 90 * drop if back else -90 * drop
    pose["root"] = {"pos": (-(3.6 if back else -3.6) * drop * 0.0, -4.4 * drop, 0), "rot": (0, 0, a)}
    pose["shoulder_r"] = (-20 - 40 * drop + wiggle * 10, 0, 30 * drop)
    pose["shoulder_l"] = (20 + 40 * drop - wiggle * 10, 0, 30 * drop)
    pose["elbow_r"] = (0, 0, 20)
    pose["elbow_l"] = (0, 0, 20)
    pose["hip_r"] = (-6 * drop, 0, 10 * drop + wiggle * 8)
    pose["hip_l"] = (6 * drop, 0, 4 * drop - wiggle * 8)
    pose["knee_r"] = (0, 0, -10 * drop)
    pose["knee_l"] = (0, 0, -20 * drop)
    return pose


def ease(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


# A clip: (frames, interval ms, pose function of t in 0..1, events)
# events: None or a function frame -> u8.

def clip_stand(t, armed=True):
    p = {"root": {"pos": (0, -0.08 * (1 - math.cos(t * math.tau)), 0)}}
    p["hip_r"] = (0, 0, 6)
    p["hip_l"] = (0, 0, -6)
    p["knee_r"] = (0, 0, -6)
    p["knee_l"] = (0, 0, -6)
    if armed:
        aim_arms(p, raise_=62)
        p["spine"] = (0, 0, -3)
    else:
        relaxed_arms(p, 0.05 * math.sin(t * math.tau))
    p["head"] = (0, 6 * math.sin(t * math.tau), 0)
    return p


def clip_idle(t):
    p = clip_stand(0, armed=False)
    p["head"] = (0, 40 * math.sin(t * math.tau), -6)
    p["shoulder_r"] = (-30, 0, 20 + 30 * ease(min(1, t * 3)) * (1 - ease(max(0, t * 3 - 2))))
    return p


def clip_run(t, armed=False, twist=0, backward=False):
    tt = (1 - t) if backward else t
    p = legs_cycle({}, tt, lean=(4 if backward else -12))
    if armed:
        aim_arms(p, raise_=84, twist=twist)
    else:
        relaxed_arms(p, math.sin(t * math.tau) * 2.2)
        p["elbow_r"] = (0, 0, 70)
        p["elbow_l"] = (0, 0, 70)
    return p


def clip_walk(t, armed=False):
    p = legs_cycle({}, t, stride=24, lift=30, bob=0.08, lean=-3)
    if armed:
        aim_arms(p, raise_=60)
    else:
        relaxed_arms(p, math.sin(t * math.tau))
    return p


def clip_shoot(t):
    p = clip_stand(0)
    kick = max(0.0, 1 - t * 3)
    aim_arms(p, raise_=88, kick=kick)
    p["spine"] = (0, 0, -4 + 4 * kick)
    return p


def clip_strafe(t):
    p = legs_strafe({}, t)
    aim_arms(p, raise_=84)
    return p


def clip_throw(t):
    p = clip_stand(0, armed=False)
    if t < 0.45:
        k = ease(t / 0.45)
        p["shoulder_r"] = (-10, 0, -40 * k + 160 * k * 0)  # wind back
        p["shoulder_r"] = (-10, 0, -60 * k)
        p["elbow_r"] = (0, 0, 90 * k)
        p["spine"] = (0, 0, 10 * k)
    else:
        k = ease((t - 0.45) / 0.35)
        p["shoulder_r"] = (-10, 0, -60 + 210 * k)
        p["elbow_r"] = (0, 0, 90 - 80 * k)
        p["spine"] = (0, 0, 10 - 25 * k)
    p["shoulder_l"] = (10, 0, 40)
    p["hip_r"] = (0, 0, 20)
    p["knee_r"] = (0, 0, -10)
    return p


def clip_launch(t):
    p = clip_stand(0, armed=False)
    # Launcher on the right shoulder.
    p["shoulder_r"] = (-30, 0, 70)
    p["elbow_r"] = (0, 0, 110)
    p["shoulder_l"] = (25, 0, 75)
    p["elbow_l"] = (0, -30, 40)
    kick = max(0.0, 1 - abs(t - 0.6) * 6)
    p["spine"] = (0, 0, 8 * kick)
    return p


def clip_shot(t):
    p = clip_stand(0, armed=False)
    k = math.sin(t * math.pi)
    p["spine"] = (0, 0, 22 * k)
    p["head"] = (0, 0, 25 * k)
    p["shoulder_r"] = (-40 * k, 0, 40 * k)
    p["shoulder_l"] = (40 * k, 0, 40 * k)
    p["root"] = {"pos": (-0.6 * k, 0, 0)}
    return p


def clip_die(t, back=True):
    if t < 0.25:
        p = clip_shot(t * 2)
    else:
        k = ease((t - 0.25) / 0.6)
        p = lying({}, back=back, drop=k)
        p["head"] = (0, 0, 20 * k)
    return p


def clip_blownup(t):
    # Thrown up and spinning, landing on the back.
    h = 6.0 * math.sin(min(1.0, t / 0.75) * math.pi)
    k = ease(min(1.0, t / 0.75))
    p = lying({}, back=True, drop=k)
    r = p["root"]
    r["pos"] = (r["pos"][0] - 2 * k, r["pos"][1] + h, 0)
    r["rot"] = (0, 0, 90 * k + 360 * (1 - k) * (t < 0.75))
    p["shoulder_r"] = (-70, 0, 120 * (1 - k))
    p["shoulder_l"] = (70, 0, 120 * (1 - k))
    return p


def clip_getup(t):
    k = ease(t)
    if k < 0.5:
        p = lying({}, back=True, drop=1 - k * 0.6)
        p["knee_r"] = (0, 0, -90 * k * 2)
        p["knee_l"] = (0, 0, -90 * k * 2)
        p["hip_r"] = (0, 0, 90 * k * 2)
        p["hip_l"] = (0, 0, 90 * k * 2)
    else:
        q = (k - 0.5) * 2
        p = clip_crouch(1 - q)
    return p


def clip_crouch(t):
    k = ease(t)
    p = clip_stand(0)
    p["hip_r"] = (0, 0, 80 * k)
    p["hip_l"] = (0, 0, 60 * k)
    p["knee_r"] = (0, 0, -120 * k)
    p["knee_l"] = (0, 0, -110 * k)
    p["ankle_r"] = (0, 0, 40 * k)
    p["ankle_l"] = (0, 0, 40 * k)
    p["root"] = {"pos": (-0.6 * k, -2.0 * k, 0)}
    p["spine"] = (0, 0, -20 * k)
    return p


def clip_onfire(t):
    p = legs_cycle({}, t * 2 % 1.0, stride=20, lift=40, lean=-2)
    s = math.sin(t * math.tau * 2)
    p["shoulder_r"] = (-40, 0, 150 + 25 * s)
    p["shoulder_l"] = (40, 0, 150 - 25 * s)
    p["elbow_r"] = (0, 0, 40 + 30 * s)
    p["elbow_l"] = (0, 0, 40 - 30 * s)
    p["head"] = (0, 30 * s, 15)
    return p


def clip_multi(t):
    p = clip_shot(0.5 + 0.5 * math.sin(t * math.tau))
    return p


def clip_suicide(t):
    p = clip_crouch(min(1.0, t * 1.5))
    p["hip_r"] = (0, 0, 10)
    p["knee_r"] = (0, 0, -100)
    # Right hand to the side of the head.
    k = ease(min(1.0, t * 2))
    p["shoulder_r"] = (-30 * k, -20 * k, 150 * k)
    p["elbow_r"] = (0, 0, 120 * k)
    p["shoulder_l"] = (10, 0, 10)
    if t > 0.6:
        q = ease((t - 0.6) / 0.4)
        p["spine"] = (-30 * q, 0, -10)
        p["head"] = (-40 * q, 0, 10)
    return p


def clip_execute(t):
    p = clip_stand(0)
    kick = max(0.0, 1 - abs(t - 0.5) * 5)
    aim_arms(p, raise_=38, kick=kick)
    p["spine"] = (0, 0, -15)
    p["head"] = (0, 0, -20)
    return p


def clip_pickput(t):
    k = math.sin(t * math.pi)
    p = clip_crouch(k * 0.8)
    p["shoulder_l"] = (10, 0, 50 * k)
    p["elbow_l"] = (0, 0, 10)
    return p


def clip_writhing(t):
    p = lying({}, back=True, drop=1.0, wiggle=math.sin(t * math.tau))
    p["head"] = (0, 20 * math.sin(t * math.tau * 2), 30)
    p["root"]["pos"] = (p["root"]["pos"][0] + 0.3 * math.sin(t * math.tau), p["root"]["pos"][1], 0)
    return p


def clip_executed(t):
    p = lying({}, back=True, drop=1.0, wiggle=max(0.0, 1 - t * 2) * math.sin(t * 40))
    return p


def clip_search(t):
    p = clip_stand(0)
    p["spine"] = (0, 50 * math.sin(t * math.tau), -3)
    p["head"] = (0, 30 * math.sin(t * math.tau), 0)
    return p


def clip_march(t):
    p = legs_cycle({}, t, stride=30, lift=60, bob=0.12, lean=0)
    p["shoulder_r"] = (-10, 0, 60)
    p["elbow_r"] = (0, 0, 90)
    p["shoulder_l"] = (10, 0, 60)
    p["elbow_l"] = (0, 0, 90)
    return p


def steps(n):
    """Footstep events: alternate 1 and 2 on each foot plant."""
    def f(i):
        return 1 if (i * 2 // n) % 2 == 0 else 2
    return f


def release(show_at, fire_at, n):
    def f(i):
        if i >= fire_at:
            return 2
        if i >= show_at:
            return 1
        return 0
    return f


def single(at):
    def f(i):
        return 2 if i == at else 0
    return f


def after(at, val=2):
    def f(i):
        return val if i >= at else 0
    return f


# Clip table: name -> (frames, interval, posefn, eventfn)
CLIPS = {
    "stand": (16, 80, clip_stand, None),
    "bobbing": (16, 80, clip_stand, None),
    "idle": (24, 90, clip_idle, None),
    "run": (10, 60, lambda t: clip_run(t, armed=False), steps(10)),
    "runnogun": (10, 60, lambda t: clip_run(t, armed=False), steps(10)),
    "runshoot": (10, 60, lambda t: clip_run(t, armed=True), steps(10)),
    "45lft": (10, 60, lambda t: clip_run(t, armed=True, twist=45), steps(10)),
    "45rt": (10, 60, lambda t: clip_run(t, armed=True, twist=-45), steps(10)),
    "90lft": (10, 60, lambda t: clip_run(t, armed=True, twist=85), steps(10)),
    "90rt": (10, 60, lambda t: clip_run(t, armed=True, twist=-85), steps(10)),
    "runbackwr": (10, 70, lambda t: clip_run(t, armed=True, backward=True), steps(10)),
    "walk": (12, 90, lambda t: clip_walk(t), steps(12)),
    "shoot": (6, 50, clip_shoot, lambda i: 2 if i == 0 else 0),
    "strafe": (10, 60, clip_strafe, steps(10)),
    "grenade": (14, 55, clip_throw, release(2, 9, 14)),
    "missile": (12, 60, clip_launch, release(1, 7, 12)),
    "die": (16, 70, clip_die, after(12)),
    "blownup": (18, 60, clip_blownup, None),
    "getup": (14, 70, clip_getup, None),
    "duck": (6, 60, clip_crouch, None),
    "rise": (6, 60, lambda t: clip_crouch(1 - t), None),
    "crouch": (6, 60, clip_crouch, None),
    "multi": (8, 60, clip_multi, None),
    "shot": (8, 60, clip_shot, None),
    "onfire": (12, 60, clip_onfire, steps(12)),
    "suicide": (20, 80, clip_suicide, after(15)),
    "execute": (10, 60, clip_execute, single(5)),
    "pickput": (12, 60, clip_pickput, release(3, 6, 12)),
    "writhing": (16, 90, clip_writhing, None),
    "executed": (12, 70, clip_executed, None),
    "search": (24, 90, clip_search, None),
    "march": (12, 80, clip_march, steps(12)),
}
