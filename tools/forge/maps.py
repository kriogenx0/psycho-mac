"""Level plans.

Each plan describes one hood (its painted layout) and the realm placed on it.
All coordinates are background pixels: x to the right, y down the screen, on
the ground plane.  Rectangles are (x0, y0, x1, y1) with y1 the south edge.
"""

MAPLE_COURT = {
    "name": "maple",
    "title": "Maple Court",
    "briefing": "A quiet street of shops and houses. Somebody here wants you gone.",
    "size": (1280, 1024),
    "seed": 11,
    "roads": [
        {"rect": (10, 470, 1270, 540)},
        {"rect": (600, 26, 670, 470)},
        {"rect": (600, 540, 670, 1014)},
    ],
    "sidewalks": [
        {"rect": (10, 450, 600, 470)}, {"rect": (670, 450, 1270, 470)},
        {"rect": (10, 540, 600, 560)}, {"rect": (670, 540, 1270, 560)},
        {"rect": (580, 26, 600, 450)}, {"rect": (670, 26, 690, 450)},
        {"rect": (580, 560, 600, 1014)}, {"rect": (670, 560, 690, 1014)},
    ],
    "lots": [
        {"rect": (720, 345, 1250, 448)},
    ],
    # Decoration (ground paint and small props; see scene.py).
    "walks": [
        {"rect": (740, 320, 1170, 345)},
        {"rect": (158, 330, 172, 450)}, {"rect": (433, 355, 447, 450)},
        {"rect": (828, 830, 842, 860)}, {"rect": (1103, 820, 1117, 860)},
    ],
    "drives": [{"rect": (1095, 985, 1145, 1014)}],
    "paths": [
        {"rect": (74, 780, 526, 800)}, {"rect": (290, 634, 310, 950)},
    ],
    "beds": [
        {"rect": (70, 330, 150, 340)}, {"rect": (180, 330, 262, 340)},
        {"rect": (340, 355, 425, 365)}, {"rect": (455, 355, 537, 365)},
        {"rect": (750, 830, 820, 840)}, {"rect": (1008, 820, 1095, 830)},
    ],
    "crosswalks": [
        {"rect": (604, 446, 666, 466)}, {"rect": (604, 544, 666, 564)},
        {"rect": (576, 474, 596, 536)}, {"rect": (674, 474, 694, 536)},
    ],
    "manholes": [(400, 490), (900, 522), (622, 300), (648, 760)],
    "props": [
        {"kind": "bush", "pos": (90, 338)}, {"kind": "bush", "pos": (130, 339)},
        {"kind": "bush", "pos": (200, 338)}, {"kind": "bush", "pos": (245, 339)},
        {"kind": "bush", "pos": (355, 363)}, {"kind": "bush", "pos": (405, 362)},
        {"kind": "bush", "pos": (475, 363)}, {"kind": "bush", "pos": (520, 362)},
        {"kind": "bush", "pos": (770, 838)}, {"kind": "bush", "pos": (805, 838)},
        {"kind": "bush", "pos": (1030, 828)}, {"kind": "bush", "pos": (1075, 828)},
        {"kind": "mailbox", "pos": (182, 444)}, {"kind": "mailbox", "pos": (457, 444)},
        {"kind": "hydrant", "pos": (566, 444)}, {"kind": "hydrant", "pos": (706, 568)},
        {"kind": "bin", "pos": (740, 330)}, {"kind": "bin", "pos": (1160, 330)},
        {"kind": "bench", "pos": (200, 776)}, {"kind": "bench", "pos": (360, 776)},
        {"kind": "planter", "pos": (880, 334)}, {"kind": "planter", "pos": (1030, 334)},
    ],
    "lights": [
        {"pos": (575, 455)}, {"pos": (700, 455)}, {"pos": (575, 575)}, {"pos": (700, 575)},
    ],
    "buildings": [
        # North west: two houses.
        {"rect": (60, 210, 270, 330), "height": 70, "wall": "sand", "roof": "brick", "door": 165},
        {"rect": (330, 240, 545, 355), "height": 64, "wall": "blue", "roof": "asphalt", "door": 440},
        # North east: a grocery with a flat roof.
        {"rect": (760, 170, 1150, 320), "height": 96, "wall": "brick", "roof": "concrete", "flat": True,
         "door": 955, "door_ramp": "teal", "sign": True},
        # South east: houses and a garage.
        {"rect": (740, 720, 930, 830), "height": 66, "wall": "olive", "roof": "dirt", "door": 835},
        {"rect": (1000, 700, 1220, 820), "height": 72, "wall": "concrete", "roof": "purple", "door": 1110},
        {"rect": (1040, 905, 1200, 985), "height": 50, "wall": "gray", "roof": "asphalt", "flat": True, "door": 1120},
    ],
    "hedges": [
        # Park square in the south west.
        {"rect": (60, 620, 260, 634)}, {"rect": (340, 620, 540, 634)},
        {"rect": (60, 950, 540, 964)},
        {"rect": (60, 634, 74, 950)}, {"rect": (526, 634, 540, 950)},
        # Front yards.
        {"rect": (40, 400, 290, 412)},
    ],
    "fences": [
        {"rect": (320, 400, 560, 406), "ramp": "sand"},
        {"rect": (730, 860, 950, 866), "ramp": "dirt"},
        {"rect": (990, 860, 1240, 866), "ramp": "sand"},
    ],
    "trees": [
        {"pos": (120, 700)}, {"pos": (200, 780), "r": 30}, {"pos": (420, 700)}, {"pos": (460, 860), "r": 32},
        {"pos": (160, 900)}, {"pos": (300, 820), "r": 22, "ramp": "grass"},
        {"pos": (40, 150)}, {"pos": (300, 120), "r": 30}, {"pos": (520, 110)},
        {"pos": (720, 120), "ramp": "grass"}, {"pos": (1220, 140), "r": 30},
        {"pos": (960, 640)}, {"pos": (1180, 620), "r": 22}, {"pos": (730, 990)},
    ],
    "cars": [
        {"pos": (760, 440), "ramp": "blue"},
        {"pos": (880, 440), "ramp": "blood"},
        {"pos": (1120, 440), "ramp": "olive", "size": (74, 36)},
        {"pos": (300, 532), "ramp": "purple"},
    ],
    # Realm contents (ground coordinates as above).
    "title": "Maple Court",
    "briefing": "A quiet street of shops and houses. Somebody here wants you gone.",
    "player": (635, 505),
    "pickups": [((600, 540), "health", 50), ((680, 540), "bullets", 100), ((560, 470), "grenades", 6)],
    "barrels": [(700, 470)],
    "enemies": [
        (220, 520), (420, 380), (820, 380), (1000, 520), (980, 400),
        (300, 760), (450, 900), (850, 900), (1150, 860), (640, 800),
        (640, 200), (1180, 520),
    ],
}

MAPS = [MAPLE_COURT]
