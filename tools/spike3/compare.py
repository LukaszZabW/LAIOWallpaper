"""Three-way comparison: Wallpaper Engine vs WebWallGL (spike 2 captures) vs OWE (spike 3 frames).

  python -I tools/spike3/compare.py <spike2 out dir> <spike3 out dir> <image out dir> <spike3 tag> id [id ...]

Spike 2 file names: WE = weset_<id>.jpg (Provence: we_3771397959_a.png), WebWallGL = set_<id>.jpg
(Provence: fid_3771397959.jpg). Spike 3: <tag>_<id>_f<NN>.jpg; the last frame is used.
Prints mean RGB per renderer and mean |difference| from WE, and writes <id>-3way.jpg.
"""
from __future__ import annotations

import glob, json, os, sys

import numpy as np
from PIL import Image, ImageDraw


def load(path):
    return np.asarray(Image.open(path).convert("RGB"), dtype=np.float32) if path and os.path.exists(path) else None


def first(*paths):
    return next((p for p in paths if os.path.exists(p)), None)


def main() -> None:
    s2, s3, out, tag, ids = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4], sys.argv[5:]
    os.makedirs(out, exist_ok=True)
    for scene in ids:
        safe = scene.replace("/", "-")
        we_p = first(f"{s2}/we_{safe}_a.png", f"{s2}/weset_{safe}.jpg")
        ww_p = first(f"{s2}/fid_{safe}.jpg", f"{s2}/set_{safe}.jpg")
        owe_frames = sorted(glob.glob(f"{s3}/{tag}_{safe}_f*.jpg"))
        owe_p = owe_frames[-1] if owe_frames else None
        imgs = {"WE": load(we_p), "WebWallGL": load(ww_p), "OWE": load(owe_p)}
        rec = {"id": scene, "files": {"WE": we_p, "WebWallGL": ww_p, "OWE": owe_p}}
        we = imgs["WE"]
        for name, im in imgs.items():
            if im is None:
                continue
            rec[f"meanRGB_{name}"] = [round(float(im[:, :, c].mean()), 1) for c in range(3)]
            if we is not None and name != "WE" and im.shape == we.shape:
                rec[f"absdiff_vs_WE_{name}"] = round(float(np.abs(im - we).mean()), 1)
        print(json.dumps(rec))
        tiles = [(n, im) for n, im in imgs.items() if im is not None]
        if not tiles:
            continue
        w = 960
        row = []
        for name, im in tiles:
            pil = Image.fromarray(im.astype(np.uint8))
            pil = pil.resize((w, round(pil.height * w / pil.width)))
            ImageDraw.Draw(pil).text((12, 10), name, fill=(255, 255, 0))
            row.append(pil)
        sheet = Image.new("RGB", (w * len(row), max(p.height for p in row)))
        for i, p in enumerate(row):
            sheet.paste(p, (i * w, 0))
        sheet.save(f"{out}/{safe}-3way.jpg", quality=88)


if __name__ == "__main__":
    main()
