"""Build a private night project from an unpacked copy of 2989563633.

python -B city.py <unpacked folder> <original project.json> <new folder>
"""
import json
import shutil
import sys
from pathlib import Path

import cv2
import numpy as np
import tex


def smooth(lo, hi, value):
    a = np.clip((value - lo) / (hi - lo), 0, 1)
    return a * a * (3 - 2 * a)


def grade(rgb):
    # Work upright in the coordinate system of the 1280x720 study.
    h, w = rgb.shape[:2]
    assert (w, h) == (3840, 2160)
    y = np.arange(h, dtype=np.float32)[:, None] / 3
    x = np.arange(w, dtype=np.float32)[None, :] / 3
    src = rgb.astype(np.float32)
    l = cv2.cvtColor(src, cv2.COLOR_RGB2GRAY)
    tower = np.zeros_like(l)
    # Full-resolution edge coordinates relative to the ledge detail.
    outline = [(599,-420),(599,44),(496,64),(496,72),(505,77),(503,95),
               (599,125),(599,152),(381,245),(114,283),(108,277),(104,277),
               (108,283),(99,285),(90,277),(85,277),(89,285),(74,289),
               (74,311),(100,329),(102,356),(105,378),(121,375),(126,353),
               (134,376),(142,377),(145,319),(269,320),(270,339),(395,333),
               (397,342),(411,344),(411,1065),(510,1740),(1020,1740),(1020,-420)]
    cv2.fillPoly(tower, [np.array(outline, np.int32) + [2820,420]], 1)
    tower = cv2.GaussianBlur(tower, (0, 0), 1.25)
    # Exclude slivers of sky between the figures and beneath the beam.
    # Keep warm reflected light on the clock and the figures themselves.
    warm = smooth(48, 96, src[..., 0] - src[..., 2])
    tower *= 1 - smooth(61, 108, l) * (1 - warm) * (1 - smooth(1060, 1085, x))
    tower *= 1 - smooth(41, 86, l) * (1 - warm) * (1 - smooth(174, 193, y))

    # Preserve the painted cloud gradients and distant silhouettes, rolling
    # the sunset into a cool, hazy horizon above the rooftops.
    sky = (1 - smooth(110, 266, y)) + smooth(110, 266, y) * smooth(79, 181, l)
    sky *= 1 - smooth(320, 400, y)
    glow = smooth(55, 246, l)
    night = np.stack([5 + 59 * glow**1.8, 10 + 84 * glow**1.35,
                      26 + 108 * glow**1.25], axis=2)
    night += (src - l[..., None]) * np.array([0.17, 0.12, 0.12], np.float32)
    depth = smooth(390, 690, y)
    city = src * (0.48 + 0.39 * depth[..., None])
    city += np.array([-7, 10, 15], np.float32) * (1 - depth[..., None])
    out = city + (night - city) * sky[..., None]

    add_lights(out, src, l, x, y, 1 - cv2.dilate(tower, np.ones((13,13), np.uint8)))

    # Warm original clock face and the two figures on the ledge.
    clock = np.exp(-((x - 1140) / 88)**2 - ((y - 337) / 148)**2)
    pair = np.exp(-((x - 980) / 23)**2 - ((y - 251) / 24)**2)
    front = src * (0.79 + 0.49 * clock + 0.59 * pair)[..., None]
    out += (front - out) * tower[..., None]
    return np.clip(out + 0.5, 0, 255).astype(np.uint8)


def add_lights(out, src, l, x, y, mask):
    h, w = l.shape
    # Extract actual bright strokes with a horizontal and vertical opening.
    # Taking the weaker response suppresses long building edges.
    def opening(a, b):
        return cv2.morphologyEx(l, cv2.MORPH_OPEN, np.ones((a,b), np.uint8))
    local = l - np.maximum(opening(7, 21), opening(15, 7))
    lamps = smooth(4, 25, local) * smooth(63, 117, l)
    lamps *= smooth(128, 200, y) * (1 - smooth(160, 214, l - local))
    power = lamps * (0.24 + 0.81 * smooth(3, 60, local))
    power *= mask
    power *= 0.56 + 0.44 * smooth(140, 300, x)
    # Keep colored signs. Separate small windows by their original warmth.
    tint = smooth(-18, 8, src[..., 0] - src[..., 1] - 0.36 * (src[..., 2] - src[..., 1]))
    bulbs = np.array([0.52, 1.06, 1.18], np.float32) + tint[..., None] * np.array(
        [0.86, -0.07, -0.74], np.float32)
    windows = (1 - smooth(34, 79, np.ptp(src, axis=2))) * smooth(6, 28, local)
    emission = np.maximum(0, src + 0.68 * (src - l[..., None]))
    emission += (bulbs * l[..., None] - emission) * windows[..., None]
    emission *= power[..., None]
    out += emission + 0.65 * cv2.GaussianBlur(emission, (0, 0), 3)
    small = cv2.resize(emission, (960, 540), interpolation=cv2.INTER_AREA)
    out += cv2.resize(cv2.GaussianBlur(small, (0, 0), 4), (w, h))
    # Ease the brightest signs toward white without clipping individual channels.
    peak = np.maximum(0, out.max(axis=2) - 155)
    out *= ((155 + 100 * (1 - np.exp(-peak / 100))) / (155 + peak))[..., None]


def build(source, project, target):
    texture = next((source / 'materials').glob('Spider-Man*.tex'))
    hdr, fmt, levels = tex.read_mips(texture)
    image = cv2.imdecode(np.frombuffer(levels[0][2], np.uint8), cv2.IMREAD_COLOR)
    result = grade(image[::-1, :, ::-1])[:, :, ::-1]
    cv2.imwrite(str(source.parent / 'study.jpg'), cv2.resize(
        result, (1280, 720), interpolation=cv2.INTER_AREA), [cv2.IMWRITE_JPEG_QUALITY, 96])
    if '--study' in sys.argv:
        return
    assert fmt == 2 and len(levels) == 5
    shutil.copytree(source, target)
    def mip(w, h):
        pixels = cv2.resize(result[::-1], (w, h), interpolation=cv2.INTER_AREA)
        return cv2.imencode('.jpg', pixels, [cv2.IMWRITE_JPEG_QUALITY, 97])[1].tobytes()
    tex.write_tex(hdr, fmt, [(w,h,mip(w,h)) for w,h,_ in levels],
                  target / texture.relative_to(source))
    cv2.imwrite(str(target / 'preview.jpg'), cv2.resize(
        result[94:-94, 167:-167], (640,360), interpolation=cv2.INTER_AREA))
    meta = json.loads(project.read_text(encoding='utf-8-sig'))
    meta.update(title=meta['title'] + ' (Night)', visibility='private', preview='preview.jpg')
    meta['general']['properties']['schemecolor']['value'] = '0.09 0.09 0.18'
    scene = json.loads((source / 'scene.json').read_text())
    scene['general']['clearcolor'] = '0.04 0.05 0.12'
    for obj in scene['objects']:
        if obj['name'] == 'Light shafts 0':
            obj['instanceoverride'].update(alpha=0.075, colorn='0.8 0.48 0.75')
        elif obj['name'] == 'Fog 2':
            obj['instanceoverride']['alpha'] *= 0.32
    for name, data in [('project', meta), ('scene', scene)]:
        (target / (name + '.json')).write_text(json.dumps(data, indent=2), encoding='utf-8')


if __name__ == '__main__':
    build(*map(Path, sys.argv[1:4]))
