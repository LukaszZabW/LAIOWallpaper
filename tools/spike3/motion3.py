"""Provence motion and transient comparison: WE vs WebWallGL (spike 2 captures) vs OWE (spike 3).

  python -I tools/spike3/motion3.py <spike2 out dir> <spike3 out dir> <image out dir>

Motion: per-pixel temporal SD over 10 frames 1 s apart, mean per region (same regions as spike 2).
Transients: per-pixel (max - median) brightness over 40 frames 1 s apart, which shows short-lived
elements such as the wind `ropetrail` streaks and falling leaves.
"""
import glob, os, sys

import numpy as np
from PIL import Image, ImageDraw

S2, S3, OUT = sys.argv[1:4]
os.makedirs(OUT, exist_ok=True)
W, H = 968, 560
SETS = {
    "WE": (f"{S2}/we_prov_f*.jpg", f"{S2}/welong_f*.jpg"),
    "WebWallGL": (f"{S2}/fid_3771397959_f*.jpg", f"{S2}/long_3771397959_f*.jpg"),
    "OWE": (f"{S3}/long_3771397959_f*.jpg", f"{S3}/long_3771397959_f*.jpg"),
}
REGIONS = {"girl": (0.37, 0.22, 0.82, 0.55), "left foliage": (0.0, 0.05, 0.25, 0.6),
           "right foliage": (0.8, 0.25, 1.0, 0.8), "car body": (0.45, 0.55, 0.9, 0.9),
           "ground leaves": (0.0, 0.62, 0.3, 0.95)}


def stack(pattern, limit):
    files = sorted(glob.glob(pattern))[:limit]
    return np.stack([np.asarray(Image.open(f).convert("L").resize((W, H)), dtype=np.float32) for f in files]), len(files)


def label(img, text):
    ImageDraw.Draw(img).text((10, 8), text, fill=255)
    return img


motion_tiles, transient_tiles = [], []
print(f"{'region':14}" + "".join(f"{n:>11}" for n in SETS))
sds = {}
for name, (mot_pat, long_pat) in SETS.items():
    a, n = stack(mot_pat, 10)
    sds[name] = a.std(axis=0)
    motion_tiles.append(label(Image.fromarray(np.clip(sds[name] * 8, 0, 255).astype(np.uint8)), f"{name} motion ({n} frames)"))
    b, m = stack(long_pat, 40)
    tr = b.max(axis=0) - np.median(b, axis=0)
    transient_tiles.append(label(Image.fromarray(np.clip(tr * 3, 0, 255).astype(np.uint8)), f"{name} transients ({m} frames)"))
for region, (x0, y0, x1, y1) in REGIONS.items():
    sl = (slice(int(y0 * H), int(y1 * H)), slice(int(x0 * W), int(x1 * W)))
    print(f"{region:14}" + "".join(f"{sds[n][sl].mean():11.2f}" for n in SETS))
print(f"{'whole frame':14}" + "".join(f"{sds[n].mean():11.2f}" for n in SETS))
for tiles, fname in ((motion_tiles, "provence-motion-3way.png"), (transient_tiles, "provence-transients-3way.png")):
    sheet = Image.new("L", (W, (H + 6) * len(tiles)))
    for i, t in enumerate(tiles):
        sheet.paste(t, (0, i * (H + 6)))
    sheet.save(f"{OUT}/{fname}")
print("wrote", OUT)
