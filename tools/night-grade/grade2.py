# Night grade using exposure and local reflections, preserving the original palette.
# usage: python -I grade2.py <dir with orig_bg.png and mask_*.png>
import numpy as np, sys, cv2
d = sys.argv[1]
src = cv2.imread(d + '/orig_bg.png', cv2.IMREAD_COLOR)[..., ::-1].astype(np.float32) / 255
H, W, _ = src.shape
lin = src ** 2.2
def lum(a): return a[..., 0] * 0.2126 + a[..., 1] * 0.7152 + a[..., 2] * 0.0722
L = lum(lin) + 1e-5
def blur(a, s): return cv2.GaussianBlur(a, (0, 0), s)
def sstep(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
yy /= H; xx /= W

def mask(n):
    m = cv2.imread(f'{d}/mask_{n}.png', cv2.IMREAD_GRAYSCALE).astype(np.float32) / 255
    return blur(cv2.resize(m, (W, H), interpolation=cv2.INTER_CUBIC), 8)
skymask = np.maximum(mask('clouds'), mask('pulse'))
# A smooth exposure shoulder keeps overcast highlights dim without a
# brightness inversion at the blurred tree edge. Protect the lit knee.
e = ((xx - 0.565) / 0.16) ** 2 + ((yy - 0.62) / 0.24) ** 2
knee = sstep(1, 0.15, e)
exposure = 0.31 / (1 + 6.5 * L)
exposure += knee * (0.32 / (1 + 1.4 * L) - exposure)
# Apply the same gain to all channels, including the darkest ink lines.
out = lin * exposure[..., None]
sky = sstep(0.09, 0.36, L) * (1 - knee)
# --- moon behind thin cloud, top centre, between the tree and the gravestone -------------------------------
mx, my, mr = 0.630 * W, 0.075 * H, 0.020 * W
r = np.sqrt((xx * W - mx) ** 2 + (yy * H - my) ** 2)
clouds_tex = np.clip(L / 0.5, 0, 1.3)                 # the original sky's cloud texture veils the moon
behind = sstep(0.19, 0.52, L) * skymask               # only where there is sky (not hair, not stone)
disc = blur(sstep(mr * 1.02, mr * 0.98, r), 3) * (0.85 + 0.15 * np.clip(clouds_tex, 0, 1))
halo = np.exp(-(r / (mr * 3.2)) ** 2) * 0.9 + np.exp(-(r / (mr * 11)) ** 2) * 0.35
moonc = np.array([0.80, 0.90, 1.00], np.float32)
out += (moonc * (disc * 1.35 + halo * 0.21)[..., None]) * behind[..., None]
# Local light falling on the face, sleeves and stone. Use a spatial
# falloff so the gain remains continuous through soft edges.
key = np.exp(-(r / (W * 0.29)) ** 2)
out *= (1 + 0.78 * key)[..., None]
# --- moonlight: a thin rim where something in front meets the bright sky, strongest facing the moon --------
near = np.clip(blur(sky, 7) - sky, 0, 1)
moonward = np.exp(-(r / (W * 0.22)) ** 2)
rim = near * moonward * 0.035
out += rim[..., None] * np.array([0.70, 0.85, 1.0], np.float32)

# --- wet highlights: small bright details (rain on stone, hair lines) catch the moon -------------------------
hp = np.clip(L - blur(L, 2), 0, None)
spec = np.clip(hp * 0.65, 0, 0.05) * (1 - sky) ** 2
out += spec[..., None] * np.array([0.88, 0.94, 1.0], np.float32)

# Moon-facing contours traced in the half-size portrait crop.
# Fade inward from the crown and sleeve seams, keeping the folds in shadow.
portrait = out[200:1320, 1320:2920]
y, x = np.indices(portrait.shape[:2], dtype=np.float32) / 2
def band(points, width, fade):
    px, py = zip(*points)
    depth = y - np.interp(x[0], px, py).astype(np.float32)
    ends = sstep(px[0], px[0] + fade, x) * sstep(px[-1], px[-1] - fade, x)
    return ends * sstep(0, 9, depth) * np.exp(-(depth / width) ** 2)

crown = [(226,158),(246,120),(283,82),(317,57),(345,45),(384,36),
         (417,36),(446,40),(476,49),(500,62),(519,78),(539,102),
         (553,126),(566,165),(582,210)]
shoulder = [(435,328),(478,316),(531,264),(565,240),(584,229),
            (612,220),(650,235),(689,261),(735,302)]
sleeve = [(89,454),(150,391),(167,367),(193,353),(214,324),(253,390),
          (286,387),(325,374),(357,389),(411,399),(488,392)]
hair = 1.35 * band(crown, 105, 65) + 1.55 * band(crown, 19, 65)
hair *= sstep(0.10, 0.03, L[200:1320, 1320:2920]) * sstep(221, 467, x)
cloth = 1.12 * band(shoulder, 89, 84) + 0.56 * band(sleeve, 57, 78)
bounce = 0.63 * np.exp(-((x - 349) / 95) ** 2 - ((y - 329) / 66) ** 2)
# Scale the finished linear RGB together, including existing wet highlights.
light = (hair + cloth + bounce) * sstep(560, 513, y)
portrait *= (1 + light)[..., None]

# --- vignette ---------------------------------------------------------------------------------------------
v = ((xx - 0.5) / 0.75) ** 2 + ((yy - 0.45) / 0.70) ** 2
out *= (1 - 0.35 * np.clip(v, 0, 1))[..., None]

out = np.clip(out, 0, 1) ** (1 / 2.2)
o = (out * 255 + 0.5).astype(np.uint8)[..., ::-1]
cv2.imwrite(d + '/night2_bg.png', o)
cv2.imwrite(d + '/night2_small.jpg', cv2.resize(o, (1280, 720), interpolation=cv2.INTER_AREA), [cv2.IMWRITE_JPEG_QUALITY, 90])
cv2.imwrite(d + '/night2_moon.jpg', o[0:900, 1700:3300], [cv2.IMWRITE_JPEG_QUALITY, 90])
