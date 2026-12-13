"""A song map's draft from one songrec recording (docs/lyrics-styles.md, "Song maps"): the beat grid, sections,
build-ups, stops and the riff's short hard hits. Prints numbers only.
usage: python -I analyse.py <songN.wav> [--map map.json] [--json analysis.json]
Needs numpy and scipy. The draft is checked by hand before it is used."""
import sys, json
import numpy as np
from scipy.signal import find_peaks, medfilt
from scipy.ndimage import uniform_filter1d, maximum_filter1d

args = sys.argv[1:]
wav = args[0]
def opt(name): return args[args.index(name) + 1] if name in args else None
side = json.load(open(wav[:-4] + ".json"))
RATE = side["rate"]
x = np.fromfile(wav, dtype=np.int16, offset=44).astype(np.float32) / 32768.0

# Song position of sample 0: fit the media-control readings taken while playing (slope 1).
marks = [m for m in side["marks"] if m[2] == 1 and m[0] > 0]
offs = np.array([m[1] - m[0] / RATE * 1000 for m in marks]) if marks else np.array([0.0])
OFF = float(np.median(offs))  # ms of song at sample 0

HOP, NFFT = 240, 2048  # 10 ms frames
FPS = RATE / HOP
nfr = 1 + (len(x) - NFFT) // HOP
win = np.hanning(NFFT).astype(np.float32)
idx = np.arange(NFFT)[None, :] + HOP * np.arange(nfr)[:, None]
S = np.abs(np.fft.rfft(x[idx] * win, axis=1)).astype(np.float32)
freqs = np.fft.rfftfreq(NFFT, 1 / RATE)
edges = np.geomspace(30, 11000, 49)
B = np.stack([S[:, (freqs >= a) & (freqs < b)].sum(1) for a, b in zip(edges[:-1], edges[1:])], 1)
LB = np.log1p(100 * B)
# Onsets from a short window (512 samples, 21 ms) for timing: frame i covers the same start as the long one.
N2 = 512; xp = np.concatenate([x, np.zeros(NFFT, np.float32)])
idx2 = np.arange(N2)[None, :] + HOP * np.arange(nfr)[:, None]
S2 = np.abs(np.fft.rfft(xp[idx2] * np.hanning(N2).astype(np.float32), axis=1))
f2 = np.fft.rfftfreq(N2, 1 / RATE); e2 = np.geomspace(40, 11000, 25)
B2 = np.stack([S2[:, (f2 >= a) & (f2 < b)].sum(1) + 1e-9 for a, b in zip(e2[:-1], e2[1:])], 1)
LB2 = np.log1p(100 * B2)
flux_b = np.maximum(0, np.diff(LB2, axis=0, prepend=LB2[:1]))
bandc = np.sqrt(e2[:-1] * e2[1:])
low, mid, high = bandc < 150, (bandc >= 150) & (bandc < 2500), bandc >= 4000
on = flux_b.sum(1); on_low = flux_b[:, low].sum(1); on_mid = flux_b[:, mid].sum(1); on_high = flux_b[:, high].sum(1)
def norm(v):
    v = v - uniform_filter1d(v, int(FPS))  # local mean removed
    v = np.maximum(v, 0); return v / (np.percentile(v, 99) + 1e-9)
onN = norm(on)
rms = np.sqrt((x[idx] ** 2).mean(1)) + 1e-6
db = 20 * np.log10(rms)
# 10 ms blocks with no overlap, for when sound stops and starts (block k is k*10 ms on). Onsets come from the short
# window and read on time (clicks at known times: within 4 ms; a song's hi-hats: 8 ms): LAG 0 frames.
nb = len(x) // HOP
dbb = 20 * np.log10(np.sqrt((x[:nb * HOP].reshape(nb, HOP) ** 2).mean(1)) + 1e-6)
LAG = 0
bcL = np.sqrt(edges[:-1] * edges[1:])
e_low = np.log1p(100 * B[:, bcL < 150].sum(1)); e_high = np.log1p(100 * B[:, bcL >= 4000].sum(1))

# Tempo: autocorrelation of the onset envelope, 60-200 bpm, weighted toward 120.
def tempo(env):
    env = env - env.mean()
    ac = np.correlate(env, env, "full")[len(env) - 1:]
    lags = np.arange(len(ac)); bpm = 60 * FPS / np.maximum(lags, 1)
    ok = (bpm >= 60) & (bpm <= 200) & (lags * 4 + 2 < len(ac))
    w = np.exp(-0.5 * (np.log2(bpm / 120) / 0.9) ** 2)
    n4 = np.minimum(lags * 4, len(ac) - 1); n2 = np.minimum(lags * 2, len(ac) - 1)
    comb = ac + ac[n2] + ac[n4]  # a beat that also lines up over 2 and 4 beats (a bar): syncopation (3-3-2) doesn't win
    sc = np.where(ok, comb * w, -np.inf)
    L = int(np.argmax(sc))
    # refine with parabola
    a, b, c = ac[L - 1], ac[L], ac[L + 1]; d = 0.5 * (a - c) / (a - 2 * b + c + 1e-12)
    return 60 * FPS / (L + d)
BPM = tempo(onN)
PER = 60 * FPS / BPM  # frames per beat

# Beat tracking: dynamic programming (Ellis 2007).
def track(env, per, tight=100):
    n = len(env); score = env.copy(); back = -np.ones(n, int)
    lo, hi = int(round(per * 0.5)), int(round(per * 2))
    for t in range(hi, n):
        prev = np.arange(t - hi, t - lo)
        pen = -tight * np.log((t - prev) / per) ** 2
        k = np.argmax(score[prev] + pen); score[t] = env[t] + score[prev][k] + pen[k]; back[t] = prev[k]
    t = int(np.argmax(score[-int(per):])) + n - int(per); beats = []
    while t >= 0: beats.append(t); t = back[t]
    return np.array(beats[::-1])
beats = track(onN, PER)
beats = beats[beats > 0]

# Downbeat: which of the 4 phases has the most low-end onset plus overall change in energy.
def at(v, b, w=3): return np.array([v[max(0, i - w):i + w + 1].max() for i in b])
lowN = norm(on_low)
sc = [at(lowN, beats[p::4]).mean() + 0.5 * at(onN, beats[p::4]).mean() for p in range(4)]
P0 = int(np.argmax(sc))
bars = beats[P0::4]

def ms(fr): return round(OFF + (fr + LAG) / FPS * 1000)  # an onset frame's time
def msb(k): return round(OFF + k / FPS * 1000)  # a 10 ms block's

# Per-beat features
bt = beats
bdb = np.array([db[a:b].mean() for a, b in zip(bt[:-1], bt[1:])])
blow = np.array([e_low[a:b].mean() for a, b in zip(bt[:-1], bt[1:])])
bhigh = np.array([e_high[a:b].mean() for a, b in zip(bt[:-1], bt[1:])])
bon = np.array([onN[a:b].sum() for a, b in zip(bt[:-1], bt[1:])])  # busyness

# Sections: novelty on bar-synchronous band energies (checkerboard over 4 bars each side).
F = np.stack([LB[a:b].mean(0) for a, b in zip(bars[:-1], bars[1:])])
F = (F - F.mean(0)) / (F.std(0) + 1e-6)
Fn = F / (np.linalg.norm(F, axis=1, keepdims=True) + 1e-9)
SSM = Fn @ Fn.T
K = 4; nov = np.zeros(len(F))
for i in range(K, len(F) - K):
    A = SSM[i - K:i, i - K:i].mean() + SSM[i:i + K, i:i + K].mean(); C = SSM[i - K:i, i:i + K].mean()
    nov[i] = A / 2 - C
pk, _ = find_peaks(nov, height=max(0.15, np.percentile(nov, 75)), distance=4)
bar_db = np.array([db[a:b].mean() for a, b in zip(bars[:-1], bars[1:])])
bar_low = np.array([e_low[a:b].mean() for a, b in zip(bars[:-1], bars[1:])])
sections = [{"bar": int(i), "ms": ms(bars[i]), "nov": round(float(nov[i]), 2), "db_before": round(float(bar_db[i - 2:i].mean()), 1), "db_after": round(float(bar_db[i:i + 2].mean()), 1),
             "low_jump": round(float(bar_low[i:i + 2].mean() - bar_low[i - 2:i].mean()), 2)} for i in pk]

# Drops: a section start where loudness and the low end jump.
drops = [s for s in sections if s["db_after"] - s["db_before"] >= 2.5 and s["low_jump"] > 0.3]

# Build-ups: the 2-8 bars before a section start (that is louder) where busyness or the high end rises steadily.
bar_on = np.array([onN[a:b].sum() for a, b in zip(bars[:-1], bars[1:])])
bar_high = np.array([e_high[a:b].mean() for a, b in zip(bars[:-1], bars[1:])])
builds = []
for s in sections:
    i = s["bar"]
    if s["db_after"] - s["db_before"] < 1.5: continue
    for L in (8, 4, 2):
        if i - L < 0: continue
        seg_on, seg_hi, seg_db = bar_on[i - L:i], bar_high[i - L:i], bar_db[i - L:i]
        r = lambda v: np.corrcoef(np.arange(L), v)[0, 1] if L > 2 else float(v[-1] > v[0])
        rise = max(r(seg_on), r(seg_hi), r(seg_db))
        if rise > 0.6:
            builds.append({"from_ms": ms(bars[i - L]), "to_ms": ms(bars[i]), "bars": L, "rise": round(float(rise), 2)}); break

# Stops: the music drops out (>= 12 dB below the last 2 s) for at least 150 ms.
ref = maximum_filter1d(uniform_filter1d(dbb, 20), int(2 * FPS))
quiet = dbb < ref - 12
stops = []; i = 0
while i < len(quiet):
    if quiet[i]:
        j = i
        while j < len(quiet) and quiet[j]: j += 1
        if (j - i) / FPS >= 0.15 and i > FPS: stops.append({"ms": msb(i), "len_ms": round((j - i) / FPS * 1000)})
        i = j
    else: i += 1

# The beat grid: a straight line through the beats (studio songs keep their tempo), and which beat starts a bar.
k = np.arange(len(beats)); bms = np.array([OFF + (b + LAG) / FPS * 1000 for b in beats])
per_ms, t0 = np.polyfit(k, bms, 1)
first = t0 - np.floor(t0 / per_ms) * per_ms  # the first beat at or after 0
bar_k = int(round((ms(bars[0]) - first) / per_ms)) % 4
resid = bms - np.polyval([per_ms, t0], k)

# The riff's hits: on a 16th-note grid, a slot where the sound jumps (9 dB over the 60 ms before) and dies at once
# (6 dB down 80 ms on): short, hard hits. Kept in bars with 4 or more of them that are quieter than the song's middle
# by 3 dB (a riff on its own, as in a verse; in a full chorus they are only drums).
h5 = 120; n5 = len(x) // h5
db5 = 20 * np.log10(np.sqrt((x[:n5 * h5].reshape(n5, h5) ** 2).mean(1)) + 1e-6)  # 5 ms blocks
def slot(t):
    i = int((t - OFF) / 5)
    if i < 12 or i + 24 >= len(db5): return 0, 0
    top = db5[i:i + 8].max(); return top - db5[i - 12:i].min(), top - db5[i + 16:i + 24].mean()
bar_starts = [first + (bar_k + 4 * m) * per_ms for m in range(int((OFF + len(x) / RATE * 1000) / (4 * per_ms)) + 1)]
bar_starts = [b for b in bar_starts if b >= OFF + 100 and b + 4 * per_ms < OFF + len(x) / RATE * 1000]  # (inside the recording)
bar_loud = [float(np.mean(db5[int((b - OFF) / 5):int((b + 4 * per_ms - OFF) / 5)])) for b in bar_starts]
mid = float(np.median(bar_loud)); riff = []
for b, loud in zip(bar_starts, bar_loud):
    hs = [b + j * per_ms / 4 for j in range(16) if (lambda r: r[0] > 9 and r[1] > 6)(slot(b + j * per_ms / 4))]
    if len(hs) >= 4 and loud < mid - 3: riff += [round(h) for h in hs]

# Hit strength at each beat: share of beats with a clear hit.
hitb = at(onN, beats) > 0.3

out = {"song": side["n"], "off_ms": round(OFF), "secs": round(len(x) / RATE, 1), "bpm": round(float(BPM), 2), "beats": len(beats),
       "grid": {"t0": round(float(first), 1), "per": round(float(per_ms), 3), "bar": bar_k, "resid_p95": round(float(np.percentile(abs(resid), 95)), 1)},
       "beat_hit_share": round(float(hitb.mean()), 2), "bars": len(bars),
       "sections": sections, "drops": drops, "builds": builds, "stops": stops, "riff_hits": len(riff)}
print(json.dumps(out))
print("loud by bar", " ".join(f"{v:.0f}" for v in bar_loud))
if opt("--json"):
    out["beat_ms"] = [ms(b) for b in beats]; out["riff"] = riff
    json.dump(out, open(opt("--json"), "w"))
if opt("--map"):
    end = OFF + len(x) / RATE * 1000 - 2000
    m = {"v": 1, "beat": {"t0": out["grid"]["t0"], "per": out["grid"]["per"], "bar": bar_k},
         "stops": [{"t": s["ms"], "len": s["len_ms"]} for s in stops if s["len_ms"] >= 300 and s["ms"] < end],
         "hits": riff, "builds": [{"from": b["from_ms"], "to": b["to_ms"]} for b in builds]}
    json.dump(m, open(opt("--map"), "w"))
