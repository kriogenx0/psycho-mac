#!/usr/bin/env python3
"""Build the AI-enhanced level art pack (postal-hd.tar) for web/psycho-hd.js.

For every level ("hood") it composites the background with its static
building/tree/car layers (the .say sprites), upscales that 4x with Real-ESRGAN
(realesr-general-x4v3) and scales it to 2x with Lanczos. It writes:
  <hood>.webp     the upscaled composite
  <hood>.idx.gz   the composite's palette indices (what the engine draws)
  manifest.json   sizes, palettes and a version hash

The output is made from the game data, so it is private like the data pack:
upload it next to the data pack (psycho-data/postal-hd.tar), never commit it.

Usage (needs torch, numpy, pillow):
  curl -LO https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesr-general-x4v3.pth
  saktool e res/hoods/<hood>.sak <hoods-dir>    # for each .sak, extracts hoods/<hood>/...
  build_hd_pack.py <dir containing hoods/> <weights dir> <out dir>
  tar -cf postal-hd.tar -C <out dir> .
"""
import glob, gzip, hashlib, json, os, sys, time
import torch
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import esr, say

def main(src, weights, out):
    torch.set_num_threads(os.cpu_count() or 4)
    model, scale = esr.load('general', weights.rstrip('/') + '/'); model.eval()
    os.makedirs(out, exist_ok=True)
    man, h = {'levels': {}}, hashlib.sha256()
    for bmp in sorted(glob.glob(os.path.join(src, 'hoods', '*', '*.bmp'))):
        base = os.path.basename(bmp)[:-4]
        if '.' in base:
            continue  # topbar, xraymask, ...
        comp, pal, n = say.composite(os.path.dirname(bmp))
        im = Image.fromarray(comp, 'P'); im.putpalette(pal)
        t = time.time()
        hd = esr.upscale(model, scale, im).resize((im.width * 2, im.height * 2), Image.LANCZOS)
        hd.save(os.path.join(out, base + '.webp'), 'WEBP', quality=90, method=5)
        idx = comp.tobytes()
        with gzip.open(os.path.join(out, base + '.idx.gz'), 'wb', 9) as f:
            f.write(idx)
        man['levels'][base] = {'w': im.width, 'h': im.height, 'scale': 2, 'pal': list(pal) + [0] * (768 - len(pal))}
        h.update(open(os.path.join(out, base + '.webp'), 'rb').read()); h.update(idx)
        print('%s %dx%d, %d sprites, %.0fs' % (base, im.width, im.height, n, time.time() - t), flush=True)
    man['version'] = h.hexdigest()[:16]
    man['model'] = 'Real-ESRGAN realesr-general-x4v3, 4x then Lanczos to 2x'
    json.dump(man, open(os.path.join(out, 'manifest.json'), 'w'), separators=(',', ':'))

if __name__ == '__main__':
    main(*sys.argv[1:4])
