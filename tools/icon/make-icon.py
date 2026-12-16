# Draws LAIOWallpaper's icon: a wallpaper (a night sky going to sunset, a sun and a city skyline) with a line of
# lyrics over it, the first words sung. Each size is drawn on its own (8x larger, then scaled down), the small ones
# simpler: no windows or second line, thicker bars, a flat horizon.
#
#   python -I tools/icon/make-icon.py
#
# writes src/LAIOWallpaper.Host/app.ico (16-256 px), the menu's logo (web/menu/logo.png) and a preview
# (tools/icon/preview.png). Needs Pillow and numpy.
import os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, "..", ".."))
HOST = os.path.join(ROOT, "src", "LAIOWallpaper.Host")
SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256]

def hexc(h): return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], dtype=np.float32)

def gradient(S, stops, axis_from=0.0, axis_to=1.0):
    """Vertical gradient, S x S x 3, through (position, colour) stops."""
    y = (np.arange(S, dtype=np.float32) + 0.5) / S
    y = (y - axis_from) / (axis_to - axis_from)
    out = np.zeros((S, 3), dtype=np.float32)
    ps = [p for p, _ in stops]; cs = [hexc(c) for _, c in stops]
    for ch in range(3): out[:, ch] = np.interp(y, ps, [c[ch] for c in cs])
    return np.repeat(out[:, None, :], S, axis=1)

def mask(S, draw):
    m = Image.new("L", (S, S), 0); draw(ImageDraw.Draw(m), S); return np.asarray(m, dtype=np.float32) / 255

def over(base, colour, a):
    """Paints colour (S x S x 3 or 3) over base where a (S x S, 0-1)."""
    a = a[..., None]; return base * (1 - a) + colour * a

def render(size):
    small, tiny = size <= 32, size <= 20
    k = 8; S = size * k
    u = lambda v: v * S

    # The tile: edge to edge when small (every pixel counts), a margin when large, as Windows icons have.
    m = 0.0 if small else 0.035
    r = 0.22
    tile = mask(S, lambda d, S: d.rounded_rectangle([u(m), u(m), u(1 - m) - 1, u(1 - m) - 1], radius=u(r * (1 - 2 * m)), fill=255))

    # Sky: deep night at the top, violet, then a sunset at the horizon.
    img = gradient(S, [(0.0, "#140f38"), (0.38, "#3b1f78"), (0.62, "#a2378a"), (0.76, "#ff7a5c"), (1.0, "#ff9a5c")])

    horizon = 0.75 if small else 0.73
    # The sun, half set: glow, then the disc from gold to pink.
    sc, sr = (0.5, horizon - 0.02), (0.25 if small else 0.19)
    glow = mask(S, lambda d, S: d.ellipse([u(sc[0] - sr * 1.7), u(sc[1] - sr * 1.7), u(sc[0] + sr * 1.7), u(sc[1] + sr * 1.7)], fill=255))
    glow = np.asarray(Image.fromarray((glow * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(S * 0.06)), dtype=np.float32) / 255
    img = over(img, hexc("#ff8fb0"), glow * 0.35)
    disc = mask(S, lambda d, S: d.ellipse([u(sc[0] - sr), u(sc[1] - sr), u(sc[0] + sr), u(sc[1] + sr)], fill=255))
    sun = gradient(S, [(0.0, "#ffe08a"), (1.0, "#ff5c8a")], sc[1] - sr, sc[1] + sr * 0.6)
    img = over(img, sun, disc)

    # The city: a flat horizon when small, a skyline of towers when large, a few lit windows on the largest.
    city = hexc("#120b29")
    if small:
        img = over(img, city, mask(S, lambda d, S: d.rectangle([0, u(horizon), S, S], fill=255)))
    else:
        towers = [(0.00, 0.13, 0.64), (0.12, 0.21, 0.69), (0.20, 0.27, 0.58), (0.26, 0.35, 0.66), (0.34, 0.40, 0.71),
                  (0.60, 0.67, 0.70), (0.66, 0.74, 0.61), (0.73, 0.81, 0.67), (0.80, 0.88, 0.56), (0.87, 1.00, 0.65)]
        def sky(d, S):
            d.rectangle([0, u(horizon), S, S], fill=255)
            for x0, x1, top in towers: d.rectangle([u(x0), u(top), u(x1), S], fill=255)
            d.polygon([(u(0.84), u(0.56)), (u(0.84), u(0.50)), (u(0.845), u(0.56))], fill=255)  # an antenna
        img = over(img, city, mask(S, sky))
        if size >= 128:
            # Windows in rows and columns on each tower, about one in four lit (the same ones every time).
            rng = np.random.default_rng(7)
            spots = [(x, y) for x0, x1, top in towers
                     for x in np.arange(x0 + 0.022, x1 - 0.02, 0.028)
                     for y in np.arange(top + 0.03, 0.9, 0.034) if rng.random() < 0.22]
            lit = mask(S, lambda d, S: [d.rectangle([u(x), u(y), u(x + 0.011), u(y + 0.014)], fill=255) for x, y in spots])
            img = over(img, hexc("#ffc46b"), lit * 0.75)
            neon = mask(S, lambda d, S: [d.rectangle([u(0.215), u(0.62), u(0.255), u(0.628)], fill=255),
                                         d.rectangle([u(0.755), u(0.70), u(0.79), u(0.708)], fill=255)])
            img = over(img, hexc("#4cd7ff"), neon * 0.9)

    # The lyrics: a line with its first words sung (bright) and the rest to come (dim), and a dimmer next line.
    def bar(y, x0, x1, h):
        return mask(S, lambda d, S: d.rounded_rectangle([u(x0), u(y - h / 2), u(x1), u(y + h / 2)], radius=u(h / 2), fill=255))
    white = hexc("#ffffff")
    if tiny:
        h = 0.17; y = 0.36
        img = over(img, white, bar(y, 0.14, 0.86, h) * 0.45)
        img = over(img, white, bar(y, 0.14, 0.60, h))
    else:
        h = 0.11 if small else 0.085; y1 = 0.27 if small else 0.25
        img = over(img, white, bar(y1, 0.16, 0.84, h) * 0.42)
        img = over(img, white, bar(y1, 0.16, 0.58, h))
        if not small or size == 32:
            y2 = y1 + h * 1.75
            img = over(img, white, bar(y2, 0.28, 0.72, h * 0.85) * 0.3)

    # A faint light edge on top, so the tile stands out on a dark taskbar.
    if not small:
        inner = mask(S, lambda d, S: d.rounded_rectangle([u(m) + k * 1.5, u(m) + k * 1.5, u(1 - m) - 1 - k * 1.5, u(1 - m) - 1 - k * 1.5], radius=u(r * (1 - 2 * m)) - k * 1.5, fill=255))
        edge = np.clip(tile - inner, 0, 1) * np.linspace(0.35, 0.0, S, dtype=np.float32)[:, None]
        img = over(img, white, edge)

    rgba = np.dstack([np.clip(img, 0, 255), tile * 255]).astype(np.uint8)
    return Image.fromarray(rgba, "RGBA").resize((size, size), Image.LANCZOS)

def main():
    icons = {s: render(s) for s in SIZES}
    big = icons[256]
    big.save(os.path.join(HOST, "app.ico"), format="ICO", sizes=[(s, s) for s in SIZES],
             append_images=[icons[s] for s in SIZES if s != 256])
    render(64).save(os.path.join(HOST, "web", "menu", "logo.png"))
    # Preview: every size at 1x, on dark and light, then 16-48 at 4x.
    W = sum(SIZES) + 12 * len(SIZES) + 12
    pv = Image.new("RGBA", (W, 2 * 280 + 220), (32, 32, 32, 255))
    ImageDraw.Draw(pv).rectangle([0, 280, W, 560], fill=(236, 236, 236, 255))
    for row, y0 in ((0, 12), (1, 292)):
        x = 12
        for s in SIZES: pv.alpha_composite(icons[s], (x, y0 + 256 - s)); x += s + 12
    x = 12
    for s in (16, 20, 24, 32, 48):
        z = icons[s].resize((s * 4, s * 4), Image.NEAREST); pv.alpha_composite(z, (x, 572)); x += s * 4 + 12
    pv.save(os.path.join(HERE, "preview.png"))
    print("wrote", os.path.join(HOST, "app.ico"))

if __name__ == "__main__":
    sys.exit(main())
