"""Fidelity report from a run.mjs output folder.

    python -I analyze.py <out dir> <library root 0> [<library root 1> ...]

The roots are the Wallpapers menu's library folders in the menu's order (a key "1:abc" is folder "abc" in root 1).
Writes <out>/report.html (one file, thumbnails embedded, so it opens anywhere) and <out>/summary.json.
Captures and previews are Workshop authors' images: the out folder stays out of git.

Signals, strongest first:
  state       failed / timeout / interrupted / harness-error (from run.mjs)
  warnings    the renderer's own diagnostics at level warn or error, exceptions, console errors, failed requests
              (the missing scene.json is expected: the loader tries a loose project before scene.pkg)
  black       the settled capture is (nearly) uniform dark
  static      no visible change between two captures 1 s apart (fine for still scenes, suspicious for others)
  late        the picture changed a lot between 3 s and 10 s (assets still loading at 3 s)
  preview     similarity to the author's preview image (cropped to the same shape). Triage only: previews are
              cropped, sometimes animated or annotated, and show the author's settings.
"""
import base64, io, json, os, re, sys, html
from collections import Counter, defaultdict
from PIL import Image, ImageOps, ImageStat
import numpy as np

out = sys.argv[1]
roots = sys.argv[2:]
IMG = os.path.join(out, "img")
EXPECTED = re.compile(r"scene\.json")
HINT = re.compile(r"unsupported|not supported|skip|fallback|missing|unknown|failed|fail|不支持|跳过|回退|缺失|未知|失败|忽略|无法", re.I)


def load(key, part):
    p = os.path.join(IMG, f"{re.sub(r'[^\w.-]', '_', key)}-{part}.jpg")
    return Image.open(p).convert("RGB") if os.path.exists(p) else None


def preview_of(key):
    i, folder = key.split(":", 1)
    d = os.path.join(roots[int(i)], folder)
    try:
        pj = json.load(open(os.path.join(d, "project.json"), encoding="utf-8-sig"))
    except Exception:
        return None, None
    name = pj.get("preview")
    for cand in ([name] if name else []) + ["preview.jpg", "preview.png", "preview.gif"]:
        p = os.path.join(d, cand)
        if os.path.exists(p):
            try:
                im = Image.open(p); im.seek(0)
                return im.convert("RGB"), pj
            except Exception:
                pass
    return None, pj


def crop_to(im, aspect):
    w, h = im.size
    if w / h > aspect:
        nw = int(h * aspect); x = (w - nw) // 2; return im.crop((x, 0, x + nw, h))
    nh = int(w / aspect); y = (h - nh) // 2; return im.crop((0, y, w, y + nh))


def similarity(ours, prev):
    """0..1. Mean of a structure score (correlation of small grey images) and a colour score (histogram overlap)."""
    a = crop_to(ours, prev.width / prev.height)
    g1 = np.asarray(ImageOps.grayscale(a).resize((48, 48)), dtype=np.float32).ravel()
    g2 = np.asarray(ImageOps.grayscale(prev).resize((48, 48)), dtype=np.float32).ravel()
    g1 -= g1.mean(); g2 -= g2.mean()
    den = float(np.sqrt((g1 * g1).sum() * (g2 * g2).sum())) or 1.0
    corr = max(0.0, float((g1 * g2).sum() / den))
    def hist(im):
        hsv = np.asarray(im.resize((96, 96)).convert("HSV"), dtype=np.int32).reshape(-1, 3)
        idx = (hsv[:, 0] * 8 // 256) * 16 + (hsv[:, 1] * 4 // 256) * 4 + (hsv[:, 2] * 4 // 256)
        h = np.bincount(idx, minlength=128).astype(np.float64); return h / h.sum()
    col = float(np.sqrt(hist(a) * hist(prev)).sum())
    return round((corr + col) / 2, 3), round(corr, 3), round(col, 3)


def thumb(im, h=120):
    if im is None: return ""
    im = im.copy(); im.thumbnail((h * 16 // 9 if im.width >= im.height else h, h))
    b = io.BytesIO(); im.save(b, "JPEG", quality=70)
    return "data:image/jpeg;base64," + base64.b64encode(b.getvalue()).decode()


def norm(msg):
    m = re.sub(r"^(warn|error|info): ", "", msg)
    m = re.sub(r"'[^']*'", "'…'", m)
    m = re.sub(r"\d+(\.\d+)?", "#", m)
    return m[:140]


rows, warn_counter, hint_counter = [], Counter(), Counter()
results = {}
for line in open(os.path.join(out, "results.jsonl"), encoding="utf-8"):
    r = json.loads(line); results[r["key"]] = r  # the last result for a key wins (retries)

for key, r in results.items():
    a, b, c = load(key, "a"), load(key, "b"), load(key, "c")
    prev, pj = preview_of(key)
    diag = r.get("diag") or []
    warns = [d for d in diag if d.startswith(("warn:", "error:"))]
    hints = [d for d in diag if d.startswith("info:") and HINT.search(re.sub(r"(失败|failed?)\s*[=:]?\s*0\b", "", d))]
    for d in set(map(norm, warns)): warn_counter[d] += 1
    for d in set(map(norm, hints)): hint_counter[d] += 1
    fails = [f for f in (r.get("consoleErrors") or []) if not EXPECTED.search(f)]
    row = dict(key=key, title=r.get("title"), state=r.get("state"), loadMs=r.get("loadMs"), fps=r.get("fps"),
               warns=warns, hints=hints, exceptions=r.get("exceptions") or [], consoleErrors=fails,
               harnessError=r.get("harnessError"), flags=[])
    if r.get("state") != "running": row["flags"].append(r.get("state"))
    if c is not None:
        st = ImageStat.Stat(ImageOps.grayscale(c))
        row["mean"], row["std"] = round(st.mean[0], 1), round(st.stddev[0], 1)
        if st.mean[0] < 8 and st.stddev[0] < 6: row["flags"].append("black")
        if a is not None and b is not None:
            row["motion"] = round(float(np.abs(np.asarray(a, np.float32) - np.asarray(b, np.float32)).mean()), 2)
            if row["motion"] < 0.15: row["flags"].append("static")
            row["late"] = round(float(np.abs(np.asarray(a, np.float32) - np.asarray(c, np.float32)).mean()), 2)
            if row["late"] > 25 and row["late"] > 4 * max(row["motion"], 1): row["flags"].append("late")
        if prev is not None:
            row["sim"], row["simStruct"], row["simColour"] = similarity(c, prev)
    if warns or row["exceptions"] or fails: row["flags"].append("warnings")
    if (row.get("loadMs") or 0) > 8000: row["flags"].append("slow")
    row["thumbOurs"], row["thumbPreview"] = thumb(c), thumb(prev)
    rows.append(row)

sims = sorted(r["sim"] for r in rows if "sim" in r)
low = sims[max(0, len(sims) // 8 - 1)] if sims else 0  # the lowest eighth goes to the eye review
for r in rows:
    if "sim" in r and r["sim"] <= low: r["flags"].append("unlike-preview")

order = {"failed": 0, "timeout": 0, "harness-error": 0, "interrupted": 0, "black": 1, "warnings": 2, "late": 3, "slow": 3, "unlike-preview": 4, "static": 5}
rows.sort(key=lambda r: (min([order.get(f, 9) for f in r["flags"]] or [9]), r.get("sim", 1)))

loads = sorted(r["loadMs"] for r in rows if r.get("loadMs"))
summary = dict(
    scenes=len(rows), running=sum(r["state"] == "running" for r in rows),
    states=Counter(r["state"] for r in rows),
    loadMs=dict(median=loads[len(loads) // 2] if loads else None, p90=loads[int(len(loads) * .9)] if loads else None, max=loads[-1] if loads else None),
    flags=Counter(f for r in rows for f in r["flags"]),
    commonWarnings=warn_counter.most_common(25), commonHints=hint_counter.most_common(25),
    simLowCut=low,
    rows=[{k: v for k, v in r.items() if not k.startswith("thumb")} for r in rows],
)
json.dump(summary, open(os.path.join(out, "summary.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)

e = html.escape
cells = []
for r in rows:
    det = "".join(f"<li>{e(x[:220])}</li>" for x in (r["warns"] + r["exceptions"] + r["consoleErrors"] + r["hints"])[:8])
    if r.get("harnessError"): det += f"<li>{e(r['harnessError'][:220])}</li>"
    cells.append(f"""<tr><td><b>{e(r['title'] or '')}</b><div class=k>{e(r['key'])}</div></td>
<td>{''.join(f'<span class="f {e(f)}">{e(f)}</span>' for f in r['flags'])}</td>
<td>{r.get('loadMs') or '—'}</td><td>{round(r['fps']) if r.get('fps') else '—'}</td><td>{r.get('sim', '—')}</td><td>{r.get('motion', '—')}</td>
<td><img src="{r['thumbOurs']}"></td><td><img src="{r['thumbPreview']}"></td><td><ul>{det}</ul></td></tr>""")
page = f"""<!DOCTYPE html><html lang=en><head><meta charset=utf-8><title>LAIOWallpaper fidelity run</title><style>
body{{font:13px system-ui,sans-serif;background:#0f1217;color:#e7eaef;margin:20px}} table{{border-collapse:collapse;width:100%}}
td,th{{border-bottom:1px solid #29313c;padding:6px;vertical-align:top;text-align:left}} img{{height:90px;border-radius:4px}}
.k{{color:#6b7584;font-size:11px}} ul{{margin:0;padding-left:16px;color:#98a2b0;font-size:11px;max-width:420px}}
.f{{display:inline-block;margin:1px;padding:1px 7px;border-radius:9px;background:#29313c;font-size:11px}}
.f.failed,.f.timeout,.f.black,.f.harness-error{{background:#5c1f24}} .f.warnings{{background:#5a4a26}} .f.unlike-preview{{background:#24405c}}
</style></head><body><h1>Fidelity run: {summary['running']} of {summary['scenes']} scenes running</h1>
<p>Load time median {summary['loadMs']['median']} ms, 90th percentile {summary['loadMs']['p90']} ms. Flags: {e(json.dumps(summary['flags']))}.
"unlike-preview" is the lowest eighth by similarity to the author's preview (≤ {low}) and is only a hint.</p>
<table><tr><th>Scene</th><th>Flags</th><th>Load ms</th><th>fps</th><th>Preview sim</th><th>Motion</th><th>Ours (10 s)</th><th>Author's preview</th><th>Details</th></tr>
{''.join(cells)}</table></body></html>"""
open(os.path.join(out, "report.html"), "w", encoding="utf-8").write(page)
print(json.dumps({k: summary[k] for k in ["scenes", "running", "states", "loadMs", "flags", "simLowCut"]}, ensure_ascii=False))
