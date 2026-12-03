"""Default settings file for the generated data folder."""

import os
import shutil

from common import ROOT


def build(out):
    # The engine (TARGET POSTAL_2015) reads POSTAL.INI; psycho-defaults.ini in the
    # repo already sets NoSakDir so loose files are found without .sak archives.
    shutil.copyfile(os.path.join(ROOT, "psycho-defaults.ini"), os.path.join(out.root, "POSTAL.INI"))
    # The engine checks that res/res.sak exists to confirm the data folder is
    # valid.  Write an empty, well formed SAK archive.
    import struct
    with open(out.path("res/res.sak"), "wb") as f:
        f.write(struct.pack("<IIH", 0x204B4153, 1, 0))
