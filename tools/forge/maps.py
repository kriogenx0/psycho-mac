"""Level plans.

Each plan describes one hood (its painted layout) and the realm placed on it.
All coordinates are background pixels: x to the right, y down the screen, on
the ground plane.  Rectangles are (x0, y0, x1, y1) with y1 the south edge.
"""

MAPLE_COURT = {
    "name": "maple",
    "title": "Maple Court",
    "briefing": "A rundown street of shops, yards and junk. Somebody here wants you gone.",
    "size": (1280, 1024),
    "seed": 11,
    # Streets: the main road, the cross street, a dead-end side street in the
    # south west and a service alley behind the market.
    "roads": [
        {"rect": (10, 470, 1270, 540)},
        {"rect": (600, 26, 670, 470)},
        {"rect": (600, 540, 670, 1014)},
        {"rect": (150, 540, 200, 790)},
    ],
    "sidewalks": [
        {"rect": (10, 450, 600, 470)}, {"rect": (670, 450, 1270, 470)},
        {"rect": (10, 540, 130, 560)}, {"rect": (220, 540, 600, 560)}, {"rect": (670, 540, 1270, 560)},
        {"rect": (580, 26, 600, 450)}, {"rect": (670, 26, 690, 450)},
        {"rect": (580, 560, 600, 1014)}, {"rect": (670, 560, 690, 1014)},
        {"rect": (130, 560, 150, 790)}, {"rect": (200, 560, 220, 700)},
    ],
    "lots": [
        {"rect": (720, 345, 1250, 448)},          # market parking
        {"rect": (100, 790, 250, 860)},           # dead end turnaround
        {"rect": (690, 40, 1270, 150)},           # loading yard behind the market
        {"rect": (250, 610, 560, 940)},           # the work yard
    ],
    "walks": [
        {"rect": (740, 320, 1170, 345)},
        {"rect": (158, 330, 172, 450)}, {"rect": (433, 355, 447, 450)},
        {"rect": (828, 830, 842, 860)}, {"rect": (1103, 820, 1117, 860)},
        {"rect": (60, 650, 130, 662)}, {"rect": (60, 740, 130, 752)},
    ],
    "drives": [{"rect": (1095, 985, 1145, 1014)}, {"rect": (500, 360, 540, 450)}],
    "paths": [
        {"rect": (20, 880, 100, 900)}, {"rect": (380, 940, 400, 1010)},
        {"rect": (300, 60, 520, 76)}, {"rect": (950, 870, 966, 1010)},
    ],
    "beds": [
        {"rect": (70, 330, 150, 340)}, {"rect": (180, 330, 262, 340)},
        {"rect": (340, 355, 425, 365)}, {"rect": (455, 355, 537, 365)},
        {"rect": (750, 830, 820, 840)}, {"rect": (1008, 820, 1095, 830)},
    ],
    "crosswalks": [
        {"rect": (604, 446, 666, 466)}, {"rect": (604, 544, 666, 564)},
        {"rect": (576, 474, 596, 536)}, {"rect": (674, 474, 694, 536)},
        {"rect": (154, 544, 196, 564)},
    ],
    "manholes": [(400, 490), (900, 522), (622, 300), (648, 760), (175, 700)],
    "props": [
        # Front yards on the north side.
        {"kind": "bush", "pos": (90, 338)}, {"kind": "bush", "pos": (130, 339)},
        {"kind": "bush", "pos": (200, 338)}, {"kind": "bush", "pos": (245, 339)},
        {"kind": "bush", "pos": (355, 363)}, {"kind": "bush", "pos": (405, 362)},
        {"kind": "mailbox", "pos": (182, 444)}, {"kind": "mailbox", "pos": (457, 444)},
        {"kind": "hydrant", "pos": (566, 444)}, {"kind": "hydrant", "pos": (706, 568)},
        {"kind": "hydrant", "pos": (226, 566)},
        # Back yards up north: junk, a burn pile, tyres.
        {"kind": "junk", "pos": (120, 150), "r": 22, "n": 9}, {"kind": "tires", "pos": (200, 180), "n": 4},
        {"kind": "tires", "pos": (225, 165), "n": 2}, {"kind": "crate", "pos": (420, 170), "stack": 2},
        {"kind": "crate", "pos": (440, 180)}, {"kind": "pallet", "pos": (470, 160)},
        {"kind": "junk", "pos": (540, 120), "r": 14, "n": 6}, {"kind": "bin", "pos": (300, 200)},
        {"kind": "bin", "pos": (316, 204)},
        # Loading yard behind the market.
        {"kind": "dumpster", "pos": (760, 160), "col": "green"}, {"kind": "dumpster", "pos": (812, 160), "col": "blue"},
        {"kind": "crate", "pos": (880, 100), "stack": 2}, {"kind": "crate", "pos": (898, 104)},
        {"kind": "crate", "pos": (884, 124)}, {"kind": "pallet", "pos": (930, 90)},
        {"kind": "pallet", "pos": (934, 110)}, {"kind": "crate", "pos": (1010, 70), "stack": 2},
        {"kind": "crate", "pos": (1030, 74), "size": 12}, {"kind": "junk", "pos": (1100, 80), "r": 18},
        {"kind": "dumpster", "pos": (1180, 160), "col": "rust"}, {"kind": "tires", "pos": (1230, 70), "n": 3},
        {"kind": "barrier", "rect": (700, 128, 760, 136)},
        # Market front and parking.
        {"kind": "bin", "pos": (740, 330)}, {"kind": "bin", "pos": (1160, 330)},
        {"kind": "planter", "pos": (880, 334)}, {"kind": "planter", "pos": (1030, 334)},
        {"kind": "cone", "pos": (990, 380)}, {"kind": "cone", "pos": (1004, 388)}, {"kind": "cone", "pos": (1020, 380)},
        {"kind": "barrier", "rect": (1200, 360, 1208, 430)},
        {"kind": "crate", "pos": (1220, 340)},
        # The work yard: half-built walls, materials, junk.
        {"kind": "pallet", "pos": (300, 650)}, {"kind": "crate", "pos": (330, 660), "stack": 2},
        {"kind": "crate", "pos": (346, 664)}, {"kind": "crate", "pos": (338, 684), "size": 12},
        {"kind": "tires", "pos": (470, 650), "n": 4}, {"kind": "tires", "pos": (490, 670), "n": 2},
        {"kind": "junk", "pos": (420, 720), "r": 24, "n": 10}, {"kind": "junk", "pos": (300, 880), "r": 18},
        {"kind": "pallet", "pos": (520, 760)}, {"kind": "pallet", "pos": (522, 780)},
        {"kind": "crate", "pos": (380, 800), "stack": 2}, {"kind": "crate", "pos": (400, 812)},
        {"kind": "cone", "pos": (240, 600)}, {"kind": "cone", "pos": (246, 640)}, {"kind": "cone", "pos": (240, 680)},
        {"kind": "dumpster", "pos": (540, 900), "col": "yellow", "size": (44, 20)},
        {"kind": "barrier", "rect": (430, 600, 500, 608)},
        # Trailer row on the dead end.
        {"kind": "tires", "pos": (40, 700), "n": 3}, {"kind": "junk", "pos": (60, 840), "r": 14},
        {"kind": "bin", "pos": (115, 640)}, {"kind": "bin", "pos": (115, 730)}, {"kind": "crate", "pos": (40, 940)},
        {"kind": "pallet", "pos": (80, 980)}, {"kind": "cone", "pos": (175, 780)},
        # South east: back yards.
        {"kind": "bush", "pos": (770, 838)}, {"kind": "bush", "pos": (805, 838)},
        {"kind": "bush", "pos": (1030, 828)}, {"kind": "bush", "pos": (1075, 828)},
        {"kind": "junk", "pos": (860, 650), "r": 16}, {"kind": "tires", "pos": (920, 610), "n": 3},
        {"kind": "crate", "pos": (1240, 680)}, {"kind": "crate", "pos": (1250, 700), "stack": 2},
        {"kind": "bin", "pos": (980, 840)}, {"kind": "junk", "pos": (1230, 960), "r": 16},
        {"kind": "bench", "pos": (760, 960)}, {"kind": "dumpster", "pos": (900, 980), "col": "rust"},
    ],
    "lights": [
        {"pos": (575, 455)}, {"pos": (700, 455)}, {"pos": (575, 575)}, {"pos": (700, 575)},
        {"pos": (125, 600)}, {"pos": (225, 760)}, {"pos": (700, 150)},
    ],
    "buildings": [
        # North west: two houses and a garage.
        {"rect": (60, 210, 270, 330), "height": 70, "wall": "sand", "roof": "brick", "door": 165},
        {"rect": (330, 240, 495, 355), "height": 64, "wall": "blue", "roof": "asphalt", "door": 410},
        {"rect": (490, 280, 560, 355), "height": 44, "wall": "gray", "roof": "asphalt", "flat": True, "door": 520},
        {"rect": (330, 90, 400, 150), "height": 34, "wall": "olive", "roof": "dirt", "flat": True, "door": 365},
        # North east: the market, a liquor store and a shed on the yard.
        {"rect": (760, 170, 1100, 320), "height": 96, "wall": "brick", "roof": "concrete", "flat": True,
         "door": 930, "door_ramp": "teal", "sign": True},
        {"rect": (1120, 210, 1250, 320), "height": 60, "wall": "concrete", "roof": "gray", "flat": True,
         "door": 1185, "door_ramp": "blood"},
        {"rect": (960, 40, 1060, 60), "height": 30, "wall": "gray", "roof": "gray", "flat": True, "door": 1010},
        # South west: trailers on the dead end, a site office in the yard.
        {"rect": (20, 600, 110, 650), "height": 30, "wall": "concrete", "roof": "gray", "flat": True, "door": 70},
        {"rect": (20, 690, 110, 740), "height": 30, "wall": "sand", "roof": "gray", "flat": True, "door": 60},
        {"rect": (20, 780, 100, 830), "height": 30, "wall": "olive", "roof": "gray", "flat": True, "door": 55},
        {"rect": (450, 820, 560, 870), "height": 34, "wall": "gray", "roof": "concrete", "flat": True, "door": 500},
        {"rect": (130, 900, 250, 980), "height": 60, "wall": "purple", "roof": "dirt", "door": 190},
        # South east: houses and garages.
        {"rect": (740, 720, 930, 830), "height": 66, "wall": "olive", "roof": "dirt", "door": 835},
        {"rect": (1000, 700, 1220, 820), "height": 72, "wall": "concrete", "roof": "purple", "door": 1110},
        {"rect": (1040, 905, 1200, 985), "height": 50, "wall": "gray", "roof": "asphalt", "flat": True, "door": 1120},
        {"rect": (760, 600, 840, 650), "height": 40, "wall": "brick", "roof": "gray", "flat": True, "door": 800},
    ],
    "hedges": [
        {"rect": (40, 400, 160, 412)}, {"rect": (190, 400, 290, 412)},
        {"rect": (260, 960, 380, 974)}, {"rect": (400, 960, 560, 974)},
        {"rect": (1150, 600, 1260, 612)},
    ],
    "fences": [
        # Front fence with a gap at the walk.
        {"rect": (320, 400, 425, 406), "ramp": "sand"}, {"rect": (455, 400, 495, 406), "ramp": "sand"},
        # Back yard fences, broken in places.
        {"rect": (40, 190, 180, 196), "ramp": "dirt"}, {"rect": (210, 190, 290, 196), "ramp": "dirt"},
        {"rect": (290, 100, 296, 196), "ramp": "dirt"}, {"rect": (40, 100, 46, 190), "ramp": "dirt"},
        {"rect": (420, 200, 560, 206), "ramp": "dirt"},
        # Work yard hoarding with gaps to get in.
        {"rect": (250, 600, 420, 606), "ramp": "dirt"}, {"rect": (510, 600, 560, 606), "ramp": "dirt"},
        {"rect": (554, 606, 560, 700), "ramp": "dirt"}, {"rect": (554, 760, 560, 860), "ramp": "dirt"},
        {"rect": (250, 606, 256, 700), "ramp": "dirt"}, {"rect": (250, 760, 256, 940), "ramp": "dirt"},
        # South east yards.
        {"rect": (730, 860, 800, 866), "ramp": "dirt"}, {"rect": (860, 860, 950, 866), "ramp": "dirt"},
        {"rect": (990, 860, 1090, 866), "ramp": "sand"}, {"rect": (1130, 860, 1240, 866), "ramp": "sand"},
        {"rect": (950, 600, 956, 700), "ramp": "dirt"},
        # Loading yard.
        {"rect": (1250, 40, 1256, 150), "ramp": "dirt"},
    ],
    "trees": [
        {"pos": (40, 150)}, {"pos": (270, 120), "r": 30}, {"pos": (560, 60)}, {"pos": (500, 230), "r": 20},
        {"pos": (720, 120), "ramp": "grass"}, {"pos": (1150, 380), "r": 18},
        {"pos": (960, 640)}, {"pos": (1180, 640), "r": 22}, {"pos": (730, 990)}, {"pos": (1250, 900), "r": 24},
        {"pos": (40, 880), "r": 26}, {"pos": (110, 1000), "r": 22}, {"pos": (300, 1000), "r": 28},
        {"pos": (470, 1000), "r": 24, "ramp": "grass"}, {"pos": (400, 640), "r": 18}, {"pos": (240, 870), "r": 20},
        {"pos": (880, 700), "r": 18}, {"pos": (1000, 950), "r": 22},
    ],
    "cars": [
        {"pos": (760, 440), "ramp": "blue"},
        {"pos": (880, 440), "ramp": "blood"},
        {"pos": (1100, 440), "ramp": "olive", "size": (74, 36)},
        {"pos": (300, 532), "ramp": "purple"},
        {"pos": (860, 532), "ramp": "gray", "face": -1},
        {"pos": (500, 445), "ramp": "sand", "face": -1},
        {"pos": (290, 740), "ramp": "gray"},
        {"pos": (410, 900), "ramp": "olive", "face": -1},
        {"pos": (1080, 140), "ramp": "sand"},
        {"pos": (40, 1010), "ramp": "blood"},
    ],
    # Realm contents (ground coordinates as above).
    "player": (635, 505),
    "pickups": [((600, 540), "health", 50), ((680, 540), "bullets", 100), ((560, 470), "grenades", 6),
                ((175, 820), "shotgun", 1), ((380, 760), "health", 30), ((900, 90), "grenades", 4),
                ((1180, 900), "health", 50)],
    "barrels": [(700, 470), (360, 700), (520, 640), (850, 120), (60, 770), (1210, 940)],
    "enemies": [
        (220, 520), (420, 380), (820, 380), (1000, 520), (980, 400),
        (300, 760), (450, 900), (850, 900), (1150, 860), (640, 800),
        (640, 200), (1180, 520), (960, 100), (160, 640), (480, 700), (1200, 680),
    ],
}

MAPS = [MAPLE_COURT]
