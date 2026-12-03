# Real-ESRGAN network definitions (BSD-3-Clause, github.com/xinntao/Real-ESRGAN)
# and tiled CPU inference. Weights are downloaded separately (see build_hd_pack.py).
import sys, time, math, torch, torch.nn as nn, torch.nn.functional as F, numpy as np
from PIL import Image

class SRVGGNetCompact(nn.Module):
    def __init__(s, num_in_ch=3, num_out_ch=3, num_feat=64, num_conv=32, upscale=4):
        super().__init__(); s.upscale = upscale
        s.body = nn.ModuleList([nn.Conv2d(num_in_ch, num_feat, 3, 1, 1), nn.PReLU(num_parameters=num_feat)])
        for _ in range(num_conv):
            s.body.append(nn.Conv2d(num_feat, num_feat, 3, 1, 1)); s.body.append(nn.PReLU(num_parameters=num_feat))
        s.body.append(nn.Conv2d(num_feat, num_out_ch * upscale * upscale, 3, 1, 1))
        s.upsampler = nn.PixelShuffle(upscale)
    def forward(s, x):
        out = x
        for m in s.body: out = m(out)
        out = s.upsampler(out)
        return out + F.interpolate(x, scale_factor=s.upscale, mode='nearest')

class RDB(nn.Module):
    def __init__(s, nf=64, gc=32):
        super().__init__()
        s.conv1 = nn.Conv2d(nf, gc, 3, 1, 1); s.conv2 = nn.Conv2d(nf + gc, gc, 3, 1, 1)
        s.conv3 = nn.Conv2d(nf + 2 * gc, gc, 3, 1, 1); s.conv4 = nn.Conv2d(nf + 3 * gc, gc, 3, 1, 1)
        s.conv5 = nn.Conv2d(nf + 4 * gc, nf, 3, 1, 1); s.lrelu = nn.LeakyReLU(0.2, True)
    def forward(s, x):
        x1 = s.lrelu(s.conv1(x)); x2 = s.lrelu(s.conv2(torch.cat((x, x1), 1)))
        x3 = s.lrelu(s.conv3(torch.cat((x, x1, x2), 1))); x4 = s.lrelu(s.conv4(torch.cat((x, x1, x2, x3), 1)))
        x5 = s.conv5(torch.cat((x, x1, x2, x3, x4), 1)); return x5 * 0.2 + x
class RRDB(nn.Module):
    def __init__(s, nf, gc=32):
        super().__init__(); s.rdb1 = RDB(nf, gc); s.rdb2 = RDB(nf, gc); s.rdb3 = RDB(nf, gc)
    def forward(s, x): return s.rdb3(s.rdb2(s.rdb1(x))) * 0.2 + x
def pixel_unshuffle(x, scale):
    b, c, hh, hw = x.size(); h = hh // scale; w = hw // scale
    x = x.view(b, c, h, scale, w, scale); return x.permute(0, 1, 3, 5, 2, 4).reshape(b, c * scale * scale, h, w)
class RRDBNet(nn.Module):
    def __init__(s, scale=4, nf=64, nb=23, gc=32):
        super().__init__(); s.scale = scale
        cin = 3 * (4 if scale == 2 else 1)
        s.conv_first = nn.Conv2d(cin, nf, 3, 1, 1); s.body = nn.Sequential(*[RRDB(nf, gc) for _ in range(nb)])
        s.conv_body = nn.Conv2d(nf, nf, 3, 1, 1); s.conv_up1 = nn.Conv2d(nf, nf, 3, 1, 1); s.conv_up2 = nn.Conv2d(nf, nf, 3, 1, 1)
        s.conv_hr = nn.Conv2d(nf, nf, 3, 1, 1); s.conv_last = nn.Conv2d(nf, 3, 3, 1, 1); s.lrelu = nn.LeakyReLU(0.2, True)
    def forward(s, x):
        feat = pixel_unshuffle(x, 2) if s.scale == 2 else x
        feat = s.conv_first(feat); feat = feat + s.conv_body(s.body(feat))
        feat = s.lrelu(s.conv_up1(F.interpolate(feat, scale_factor=2, mode='nearest')))
        feat = s.lrelu(s.conv_up2(F.interpolate(feat, scale_factor=2, mode='nearest')))
        return s.conv_last(s.lrelu(s.conv_hr(feat)))

def load(name, d='./'):
    if name == 'general':
        m = SRVGGNetCompact(); sd = torch.load(d + 'realesr-general-x4v3.pth', map_location='cpu'); m.load_state_dict(sd.get('params', sd)); return m, 4
    if name == 'x4plus':
        m = RRDBNet(4); sd = torch.load(d + 'RealESRGAN_x4plus.pth', map_location='cpu'); m.load_state_dict(sd.get('params_ema', sd)); return m, 4
    if name == 'x2plus':
        m = RRDBNet(2); sd = torch.load(d + 'RealESRGAN_x2plus.pth', map_location='cpu'); m.load_state_dict(sd.get('params_ema', sd)); return m, 2

@torch.no_grad()
def upscale(m, scale, img, tile=256, pad=12):
    x = torch.from_numpy(np.asarray(img.convert('RGB'), dtype=np.float32) / 255.).permute(2, 0, 1)[None]
    _, _, H, W = x.shape
    out = torch.zeros(1, 3, H * scale, W * scale)
    for y0 in range(0, H, tile):
        for x0 in range(0, W, tile):
            y1, x1 = min(y0 + tile, H), min(x0 + tile, W)
            py0, px0, py1, px1 = max(y0 - pad, 0), max(x0 - pad, 0), min(y1 + pad, H), min(x1 + pad, W)
            inp = x[:, :, py0:py1, px0:px1]
            # pad to even for x2plus pixel_unshuffle
            ph, pw = inp.shape[2] % 2, inp.shape[3] % 2
            if ph or pw: inp = F.pad(inp, (0, pw, 0, ph), mode='replicate')
            o = m(inp)[:, :, :(py1 - py0) * scale, :(px1 - px0) * scale]
            out[:, :, y0 * scale:y1 * scale, x0 * scale:x1 * scale] = o[:, :, (y0 - py0) * scale:(y0 - py0 + y1 - y0) * scale, (x0 - px0) * scale:(x0 - px0 + x1 - x0) * scale]
    a = (out[0].clamp(0, 1).permute(1, 2, 0).numpy() * 255 + 0.5).astype(np.uint8)
    return Image.fromarray(a)
