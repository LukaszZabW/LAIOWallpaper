import sys, glob
from PIL import Image, ImageChops
import numpy as np
def stack(pat):
    fs = sorted(glob.glob(pat)); a = np.stack([np.asarray(Image.open(f).convert('L').resize((968, 560)), dtype=np.float32) for f in fs]); return a, len(fs)
we, n1 = stack('we_prov_f*.jpg'); ww, n2 = stack('fid_3771397959_f*.jpg')
def motion(a):
    sd = a.std(axis=0); return sd
sw, sg = motion(we), motion(ww)
def img(sd): return Image.fromarray(np.clip(sd * 8, 0, 255).astype(np.uint8))
both = Image.new('L', (968 * 2 + 10, 560)); both.paste(img(sw), (0, 0)); both.paste(img(sg), (978, 0)); both.save('motion_we_vs_wwgl.png')
print('frames', n1, n2, 'mean temporal sd WE %.2f WWGL %.2f' % (sw.mean(), sg.mean()))
# regions: girl body box approx (normalized coords from screenshot), foliage left, right, bottom-left leaves
regions = {'girl': (0.37, 0.22, 0.82, 0.55), 'left foliage': (0.0, 0.05, 0.25, 0.6), 'right foliage': (0.8, 0.25, 1.0, 0.8), 'car body': (0.45, 0.55, 0.9, 0.9), 'ground leaves': (0.0, 0.62, 0.3, 0.95)}
for k, (x0, y0, x1, y1) in regions.items():
    sl = (slice(int(y0 * 560), int(y1 * 560)), slice(int(x0 * 968), int(x1 * 968)))
    print(f'{k:14} WE {sw[sl].mean():6.2f}  WWGL {sg[sl].mean():6.2f}')
# side by side single frame
a = Image.open('we_prov_f05.jpg').convert('RGB').resize((968, 560)); b = Image.open('fid_3771397959_f05.jpg').convert('RGB').resize((968, 560))
sb = Image.new('RGB', (968 * 2 + 10, 560)); sb.paste(a, (0, 0)); sb.paste(b, (978, 0)); sb.save('side_we_vs_wwgl.jpg')
ma, mb = np.asarray(a, dtype=np.float32), np.asarray(b, dtype=np.float32)
print('mean RGB WE', ma.mean(axis=(0, 1)).round(1), 'WWGL', mb.mean(axis=(0, 1)).round(1))
print('mean abs diff single frame', np.abs(ma - mb).mean().round(2))
