"""Build 2987520959 night copy from unpacked folder, project.json, new folder.
Requires the city.py dependencies plus lz4 and texture2ddecoder.
"""
import json
import shutil
import struct
import sys
from pathlib import Path

import cv2
import lz4.block
import numpy as np
import texture2ddecoder as bc
import tex
from city import add_lights, smooth


def decode(path):
    head, fmt, levels = tex.read_mips(path)
    kind, _, w, h, iw, ih, _ = struct.unpack_from('<7I', head, 18)
    assert fmt == -1 and kind in (7, 4)
    compressed, size = struct.unpack_from('<2I', path.read_bytes(), 75)
    data = levels[0][2]
    if compressed:
        data = lz4.block.decompress(data, uncompressed_size=size)
    raw = (bc.decode_bc1 if kind == 7 else bc.decode_bc3)(data, w, h)
    return np.frombuffer(raw, np.uint8).reshape(h, w, 4)[:ih, :iw].copy()


def encode(path, pixels):
    head, _, levels = tex.read_mips(path)
    # Lossless RGBA keeps the skyline cutout and the clock's thin edges.
    h, w = pixels.shape[:2]
    head = head[:18] + struct.pack('<4I', 0, 2, w, h) + head[34:]
    mips = []
    for i in range(len(levels)):
        a = cv2.resize(pixels, (w >> i, h >> i), interpolation=cv2.INTER_AREA)
        ok, data = cv2.imencode('.png', a, [cv2.IMWRITE_PNG_COMPRESSION, 3])
        assert ok
        mips.append((w >> i, h >> i, data.tobytes()))
    tex.write_tex(head, 13, mips, path)


def night_sky(x, y):
    # Paint the whole sky plane so parallax never exposes a second skyline.
    # Scattered city light catches long banks of cloud over the horizon.
    rng = np.random.default_rng(2987520959)
    clouds = np.zeros((2160, 3840), np.float32)
    for nx, ny, strength in [(7, 18, .56), (16, 44, .27), (36, 90, .15), (90, 180, .07)]:
        noise = rng.standard_normal((ny, nx), dtype=np.float32)
        clouds += strength * cv2.resize(noise, (3840, 2160), interpolation=cv2.INTER_CUBIC)
    height = y + 13 * clouds
    west = np.exp(-((x - 130) / 340)**2)
    east = np.exp(-((x - 865) / 385)**2)
    haze = smooth(-45, 205, height)
    sky = np.stack([9 + 35*haze, 12 + 45*haze, 32 + 65*haze], axis=2)
    sky += (west * smooth(0, 215, height))[..., None] * np.array([59, 14, 14], np.float32)
    sky += (east * smooth(-12, 144, height))[..., None] * np.array([0, 21, 22], np.float32)
    scatter = np.exp(-((x - 604)/196)**2 - ((height - 72)/104)**2)
    sky += scatter[..., None] * np.array([19, 27, 38], np.float32)
    sky += (clouds * (2 + 5*haze))[..., None]
    # Sparse, soft points disappear in the brighter haze.
    stars = np.zeros_like(clouds)
    for _ in range(430):
        cx, cy = rng.integers([0, 0], [3840, 730])
        stars[cy, cx] = rng.uniform(95, 580)
    sky += (cv2.GaussianBlur(stars, (0,0), 1.08) * (1 - haze)**2)[..., None]
    return sky


def build(source, project, target):
    shutil.copytree(source, target)
    base, skyline, ledge = [target / 'materials' / (n + '.tex')
                            for n in ('back', 'build', 'side')]
    back, buildings, side = map(decode, (base, skyline, ledge))
    # Grade upright, then restore the inverted camera view for both layers.
    y = np.arange(2160, dtype=np.float32)[:, None] / 3
    x = np.arange(3840, dtype=np.float32)[None, :] / 3
    alpha = buildings[::-1, :, 3].astype(np.float32) / 255
    src = back[::-1, :, 2::-1].astype(np.float32)
    l = cv2.cvtColor(src, cv2.COLOR_RGB2GRAY)
    depth = smooth(365, 675, y)
    # Keep the spires legible against a brighter sky, especially at the left.
    exposure = 0.48 + 0.30 * depth - 0.21 * (1 - smooth(95, 335, y))
    city = src * exposure[..., None]
    city += (1 - depth[..., None]) * np.array([-6, 6, 13], np.float32)
    add_lights(city, src, l, x, y, cv2.erode(alpha, np.ones((9,9), np.uint8)))
    sky = night_sky(x, y)
    behind = sky + (city - sky) * alpha[..., None]
    back[::-1, :, 2::-1] = np.clip(sky + 0.5, 0, 255)
    buildings[::-1, :, 2::-1] = np.clip(city + 0.5, 0, 255)
    # Tower coordinates are already in display orientation.
    sy, sx = np.indices(side.shape[:2], dtype=np.float32) / 4
    clock = np.exp(-((sx - 156)/55)**2 - ((sy - 268)/94)**2)
    pair = np.exp(-((sx - 28)/22)**2 - ((sy - 369)/26)**2)
    gain = 0.78 + 0.54 * clock + 0.64 * pair
    side[:, :, :3] = np.clip(side[:, :, :3] * gain[..., None] + 0.5, 0, 255)
    for path, pixels in [(base, back), (skyline, buildings), (ledge, side)]:
        encode(path, pixels)
    scene = json.loads((source / 'scene.json').read_text(encoding='utf-8-sig'))
    scene['general']['clearcolor'] = '0.03 0.05 0.11'
    for obj in scene['objects']:
        if obj['name'].startswith('Light shafts'):
            obj['visible'] = False
    meta = json.loads(project.read_text(encoding='utf-8-sig'))
    for field in ('workshopid', 'workshopurl', 'approved'):
        meta.pop(field, None)
    meta.update(title=meta['title'] + ' (Night)', visibility='private', preview='preview.jpg')
    meta['general']['properties']['schemecolor']['value'] = '0.08 0.12 0.21'
    for name, data in [('project', meta), ('scene', scene)]:
        (target / (name + '.json')).write_text(json.dumps(data, indent=2), encoding='utf-8')
    preview = np.clip(behind[::-1, :, ::-1] + 0.5, 0, 255).astype(np.uint8)
    a = side[:, :, 3:] / 255.0
    preview[:, -886:] = side[:, :, :3] * a + preview[:, -886:] * (1 - a)
    cv2.imwrite(str(target / 'preview.jpg'), cv2.resize(preview, (640,360), interpolation=cv2.INTER_AREA))


if __name__ == '__main__':
    build(*map(Path, sys.argv[1:4]))
