# Decode .say sprite files (RSpry: a list of RSprite, each with an FSPR8 image)
# and composite a hood's static layers over its background, the way
# CHood/CScene draw them: per layer index, opaque sprites then alpha sprites.
import struct, glob, os, re
import numpy as np
from PIL import Image

def read_spry(path):
    d = open(path, 'rb').read(); o = 0
    def u(fmt):
        nonlocal o; v = struct.unpack_from('<' + fmt, d, o); o += struct.calcsize('<' + fmt); return v
    assert d[0:4] == b'SPRY'; o = 4
    ver, = u('I'); cnt, = u('h'); out = []
    for _ in range(cnt):
        assert d[o:o+4] == b'SPRT', (path, o); o += 4
        sver, = u('I'); x, y, z, ang = u('4h'); lw, lh = u('2i'); u('9d'); u('I'); u('3h'); imflag, = u('I')
        if not imflag: continue
        assert d[o:o+4] == b'IM  '; o += 4
        iver, = u('I'); assert iver == 5
        typ, typd, size = u('3I'); ww, wh, w, h, wx, wy = u('6h'); pitch, = u('i'); depth, = u('h')
        if ww > w and wh > h: w, h = ww, wh
        f, = u('H')
        if f == 1: o += size
        f, = u('H'); assert f == 0, 'palette in sprite'
        end = d.index(b'\0', o); tag = d[o:end]; o = end + 1
        assert tag == b'__FSPR8__', tag
        fv, = u('H'); assert fv == 6
        src, = u('H'); bufsize, codesize = u('2i'); o += 16
        buf = d[o:o+bufsize]; o += bufsize; code = d[o:o+codesize]; o += codesize
        boff = struct.unpack_from('<%dI' % (h + 1), d, o); o += 4 * (h + 1)
        coff = struct.unpack_from('<%dI' % (h + 1), d, o); o += 4 * (h + 1)
        idx = np.zeros((h, w), np.uint8); mask = np.zeros((h, w), bool)
        for row in range(h):
            s = boff[row]; c = coff[row]; px = 0
            while True:
                k = code[c]; c += 1
                if k == 255: break
                px += k
                k = code[c]; c += 1
                if k == 0: continue
                idx[row, px:px+k] = np.frombuffer(buf, np.uint8, k, s); mask[row, px:px+k] = True
                s += k; px += k
        out.append(dict(x=x, y=y, z=z, idx=idx, mask=mask))
    return out

def composite(hooddir):
    base = os.path.basename(hooddir)
    bg = Image.open(os.path.join(hooddir, base + '.bmp'))
    comp = np.array(bg, dtype=np.uint8).copy(); H, W = comp.shape
    n = 0
    for layer in range(16):
        for kind in 'oa':
            p = os.path.join(hooddir, '%s%02d%s.say' % (base, layer, kind))
            if not os.path.exists(p): continue
            for s in sorted(read_spry(p), key=lambda s: s['z']):
                h, w = s['idx'].shape; x0, y0 = s['x'], s['y']
                xs, ys = max(0, -x0), max(0, -y0); xe, ye = min(w, W - x0), min(h, H - y0)
                if xe <= xs or ye <= ys: continue
                reg = comp[y0+ys:y0+ye, x0+xs:x0+xe]; m = s['mask'][ys:ye, xs:xe]
                reg[m] = s['idx'][ys:ye, xs:xe][m]; n += 1
    pal = bg.getpalette()[:768]
    return comp, pal, n

if __name__ == '__main__':
    import sys
    comp, pal, n = composite(sys.argv[1])
    im = Image.fromarray(comp, 'P'); im.putpalette(pal); im.save(sys.argv[2]); print(n, 'sprites', comp.shape)
