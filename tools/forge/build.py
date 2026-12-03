#!/usr/bin/env python3
"""Build Psycho's original game data.

    make forge                      # build the native converter first
    python3 tools/forge/build.py --out data/

Writes a complete data folder (loose files, no .sak archives) that the engine
loads with `NoSakDir = .` in POSTAL.INI.  Everything is generated from code in
this directory; nothing comes from the original game.
"""

import argparse
import os
import shutil
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import common  # noqa: E402

STEPS = ["ini", "fonts", "titles", "menus", "hoods", "models", "sprites", "sounds", "realms"]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", required=True, help="output data folder")
    ap.add_argument("--tmp", help="scratch folder (default: <out>/../.forge-tmp)")
    ap.add_argument("steps", nargs="*", help="steps to run (default: all): " + " ".join(STEPS))
    args = ap.parse_args()

    out_root = os.path.abspath(args.out)
    tmp = os.path.abspath(args.tmp or os.path.join(os.path.dirname(out_root), ".forge-tmp"))
    out = common.Out(out_root, tmp)
    steps = args.steps or STEPS
    for s in steps:
        if s not in STEPS:
            raise SystemExit("unknown step %s (choose from %s)" % (s, " ".join(STEPS)))

    for s in STEPS:
        if s not in steps:
            continue
        t = time.time()
        mod = __import__(s)
        mod.build(out)
        print("%-8s %.1fs" % (s, time.time() - t))


if __name__ == "__main__":
    main()
