# Cuts assets/naserian/naserian.png (white background) into the 4 animation parts used by NAS() in
# teacher-portal/index.html and writes assets/naserian/nas.json. Paste its contents into the NAS_IMG constant.
# Run: python3 scripts/naserian-cut.py   (needs pillow, numpy, scipy)
import os
from PIL import Image
import numpy as np
from scipy import ndimage
ROOT = os.path.join(os.path.dirname(__file__), '..', 'assets', 'naserian')
im = np.array(Image.open(os.path.join(ROOT, 'naserian.png')).convert('RGB')).astype(np.float32)
mn = im.min(axis=2); lab, n = ndimage.label(mn > 236)
border = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))) - {0}
bg = np.isin(lab, list(border)); fg = ~bg
alpha = fg.astype(np.float32); edge = ndimage.binary_dilation(bg, iterations=2) & fg
alpha[edge] = np.clip((255 - mn[edge]) / 60.0, 0, 1)
a3 = np.clip(alpha, 1e-3, 1)[..., None]
col = np.clip(np.where(alpha[..., None] < 1, (im - (1 - a3) * 255) / a3, im), 0, 255)
CUT = np.dstack([col, alpha * 255]).astype(np.uint8)
from PIL import ImageDraw
import json, base64, io
cut = CUT[:, ::-1].copy()
H, W = cut.shape[:2]; fx = lambda x: 1023 - x
R, G, B, A = [cut[..., i].astype(int) for i in range(4)]
shuka = ((R - G > 60) & (R > 110)) | ((B > G + 8) & (R < 140) & (B > 50))
yy, xx = np.mgrid[0:H, 0:W]
def box(x0, x1, y0, y1): return (xx >= min(fx(x0), fx(x1))) & (xx <= max(fx(x0), fx(x1))) & (yy >= y0) & (yy <= y1)
def biggest(mask):
    lab, n = ndimage.label(mask)
    if n <= 1: return mask
    sizes = ndimage.sum(mask, lab, range(1, n + 1)); return lab == (1 + int(np.argmax(sizes)))
LB = box(392, 464, 745, 800) | box(305, 475, 800, 995)
RB = box(548, 622, 712, 800) | box(530, 710, 795, 995)
legL = biggest(LB & ~shuka & (A > 40)); legL = ndimage.binary_dilation(legL, iterations=2) & LB & (A > 0) & ~shuka
legR = biggest(RB & ~shuka & (A > 40)); legR = ndimage.binary_dilation(legR, iterations=2) & RB & (A > 0) & ~shuka
poly = [(222,150),(345,150),(356,300),(360,428),(286,428),(262,300)]
m = Image.new('L', (W, H), 0); ImageDraw.Draw(m).polygon([(fx(x), y) for x, y in poly], fill=255); PM = np.array(m) > 0
hand = biggest(PM & (A > 40)); hand = ndimage.binary_dilation(hand, iterations=2) & PM & (A > 0)
body = (A > 0) & ~legL & ~legR & ~hand
# loose bits of the body: those in a leg box join that leg; others (tiny) are dropped
lab, n = ndimage.label(body & (A > 20)); sizes = ndimage.sum(body, lab, range(1, n + 1)); main = 1 + int(np.argmax(sizes))
for i in range(1, n + 1):
    if i == main: continue
    c = lab == i
    if (c & LB).sum() > c.sum() / 2: legL |= c
    elif (c & RB).sum() > c.sum() / 2: legR |= c
    elif (c & PM).sum() > c.sum() / 2: hand |= c
    body &= ~c
def layer(mask, ext=0):
    L = np.zeros_like(cut); L[mask] = cut[mask]
    if ext:
        ys = np.where(mask.any(axis=1))[0]; top = ys.min(); row = top + 8
        for x in np.where(mask[row])[0]: L[top - ext: row, x] = cut[row, x]
    return L
parts = {'legb': layer(legL, 50), 'legf': layer(legR, 50), 'body': layer(body), 'hand': layer(hand)}
k = 225 / (975 - 20); feetx = fx(510); feety = 975
out = {}; tot = 0
for name, L in parts.items():
    a = L[..., 3]; ys, xs = np.where(a > 0); x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    im = Image.fromarray(L[y0:y1, x0:x1], 'RGBA'); im = im.resize((round(im.width * .5), round(im.height * .5)), Image.LANCZOS)
    buf = io.BytesIO(); im.save(buf, 'WEBP', quality=84, method=6); b = buf.getvalue(); tot += len(b)
    out[name] = dict(x=round((x0 - feetx) * k, 2), y=round((y0 - feety) * k, 2), w=round((x1 - x0) * k, 2), h=round((y1 - y0) * k, 2), src='data:image/webp;base64,' + base64.b64encode(b).decode())
piv = lambda x, y: [round((fx(x) - feetx) * k, 2), round((y - feety) * k, 2)]
out['pivots'] = dict(legb=piv(428, 752), legf=piv(585, 716), hand=piv(322, 414), lens=piv(286, 215))
json.dump(out, open(os.path.join(ROOT, 'nas.json'), 'w')); print('bytes', tot)
