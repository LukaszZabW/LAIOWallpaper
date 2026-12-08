"""Spike 3: render Wallpaper Engine scenes offline with OWE (wpe-render.exe from the baker fork).

For each scene: write a job.json, run `wpe-render render --job`, convert the raw RGBA readback
frames to JPEGs, and summarise per-frame timings from frames.jsonl into results.jsonl.

  python -I tools/spike3/run.py --baker <baker checkout> --out <dir> --tag prov 3771397959 [more ids]
  ids: Workshop ids, or default/<name> for WE's bundled default projects.
"""
from __future__ import annotations

import argparse, json, os, pathlib, statistics, subprocess, sys, time

import numpy as np
from PIL import Image

WE = pathlib.Path(r"C:\Program Files (x86)\Steam\steamapps")
WORKSHOP = WE / "workshop/content/431960"
WE_ROOT = WE / "common/wallpaper_engine"


def source_dir(scene_id: str) -> pathlib.Path:
    if scene_id.startswith("default/"):
        return WE_ROOT / "projects/defaultprojects" / scene_id.split("/", 1)[1]
    return WORKSHOP / scene_id


def scene_file(folder: pathlib.Path) -> pathlib.Path:
    """wpe-render accepts a folder only if it holds scene.pkg or scene.json; loose projects such as
    WE's defaults name their scene file in project.json (e.g. ricepod.json)."""
    if (folder / "scene.pkg").exists() or (folder / "scene.json").exists():
        return folder
    try:
        name = json.loads((folder / "project.json").read_text(encoding="utf-8-sig")).get("file")
        if name and (folder / name).exists():
            return folder / name
    except (OSError, ValueError):
        pass
    return folder


def find_renderer(baker: pathlib.Path) -> pathlib.Path:
    hits = sorted((baker / "build").rglob("wpe-render.exe"), key=lambda p: p.stat().st_mtime)
    if not hits:
        sys.exit("wpe-render.exe not found under " + str(baker / "build"))
    return hits[-1]


def med(values):
    values = [v for v in values if isinstance(v, (int, float))]
    return round(statistics.median(values), 3) if values else None


def p95(values):
    values = sorted(v for v in values if isinstance(v, (int, float)))
    return round(values[int(0.95 * (len(values) - 1))], 3) if values else None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("ids", nargs="+")
    ap.add_argument("--baker", required=True, type=pathlib.Path)
    ap.add_argument("--out", required=True, type=pathlib.Path)
    ap.add_argument("--tag", default="run")
    ap.add_argument("--w", type=int, default=1936)
    ap.add_argument("--h", type=int, default=1119)
    ap.add_argument("--fps", type=int, default=30)
    ap.add_argument("--warmup", type=int, default=0, help="frames simulated before the first output frame")
    ap.add_argument("--frames", type=int, default=90)
    ap.add_argument("--stride", type=int, default=30, help="read back every Nth frame")
    ap.add_argument("--props", default="", help="user_properties JSON object")
    ap.add_argument("--no-images", action="store_true")
    ap.add_argument("--sample", action="store_true", help="64x36 GPU-sampled readback, for cost runs (use --stride 1 --no-images)")
    ap.add_argument("--epoch-now", action="store_true", help="start the scene clock at the current time")
    ap.add_argument("--timeout", type=int, default=900)
    a = ap.parse_args()

    exe = find_renderer(a.baker)
    env = dict(os.environ)
    extra = [exe.parent, a.baker / ".deps/ffmpeg-lgpl21/prefix/bin", a.baker / ".tools/llvm-mingw-22/bin"]
    env["PATH"] = os.pathsep.join(map(str, extra)) + os.pathsep + env.get("PATH", "")
    a.out.mkdir(parents=True, exist_ok=True)
    results = a.out / "results.jsonl"

    for scene_id in a.ids:
        safe = scene_id.replace("/", "-")
        work = a.out / f"{a.tag}_{safe}"  # wpe-render creates it and refuses an existing one
        if work.exists():
            import shutil
            shutil.rmtree(work)
        job_path = a.out / f"{a.tag}_{safe}.job.json"
        job = {
            "schema_version": 1,
            "source": str(scene_file(source_dir(scene_id))),
            "assets": str(WE_ROOT / "assets"),
            "output_dir": str(work),
            "width": a.w, "height": a.h,
            "fps_num": a.fps, "fps_den": 1,
            "warmup_frames": a.warmup, "frames": a.frames,
            "output_frame_stride": a.stride,
            "write_audio": False,
            "gpu_timing": True,
        }
        if a.sample:  # draw every frame but read back only a tiny GPU-downsampled image (cost runs)
            job["output_sample_width"], job["output_sample_height"] = 64, 36
        if a.epoch_now:  # default epoch is 2000-01-01, which skews clock/calendar scripts
            job["epoch_ms"] = time.time() * 1000.0
        if a.props:
            job["user_properties"] = json.loads(a.props)
        job_path.write_text(json.dumps(job, indent=1), encoding="utf-8")
        rec = {"tag": a.tag, "id": scene_id, "w": a.w, "h": a.h, "fps": a.fps, "warmup": a.warmup,
               "frames": a.frames, "stride": a.stride, "exe": str(exe)}
        t0 = time.perf_counter()
        try:
            p = subprocess.run([str(exe), "render", "--job", str(job_path)], env=env,
                               capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=a.timeout)
            rec["exit"] = p.returncode
            (a.out / f"{a.tag}_{safe}.stderr.txt").write_text(p.stderr, encoding="utf-8")
            lines = [l for l in p.stderr.splitlines() if any(k in l.lower() for k in ("error", "warn", "fail", "unsupported", "missing"))]
            rec["stderr_flags"] = len(lines)
            rec["stderr_sample"] = lines[:12]
        except subprocess.TimeoutExpired:
            rec["exit"] = "timeout"
        rec["wall_s"] = round(time.perf_counter() - t0, 2)

        index = work / "frames.jsonl"
        rows = [json.loads(l) for l in index.read_text(encoding="utf-8").splitlines() if l.strip()] if index.exists() else []
        rec["frames_written"] = len(rows)
        if rows:
            for key in sorted({k for r in rows for k in r if k.endswith("_ms")}):
                vals = [r.get(key) for r in rows]
                if any(isinstance(v, (int, float)) for v in vals):
                    rec[key] = {"med": med(vals), "p95": p95(vals)}

        raw = next((p for p in (work / "frames.rgba", work / "frames.rgba.partial") if p.exists()), None)
        if raw and not a.no_images:
            size = a.w * a.h * 4
            count = raw.stat().st_size // size
            rec["images"] = count
            with raw.open("rb") as f:
                for i in range(count):
                    px = np.frombuffer(f.read(size), dtype=np.uint8).reshape(a.h, a.w, 4)
                    Image.fromarray(px[:, :, :3].copy()).save(a.out / f"{a.tag}_{safe}_f{i:02d}.jpg", quality=92)
                    if i == 0:
                        rec["meanRGB_f0"] = [round(float(px[:, :, c].mean()), 1) for c in range(3)]
            raw.unlink()  # raw frames are large; the JPEGs are kept
        with results.open("a", encoding="utf-8") as f:
            f.write(json.dumps(rec) + "\n")
        print(json.dumps({k: rec.get(k) for k in ("id", "exit", "wall_s", "frames_written", "images", "stderr_flags", "meanRGB_f0")}))


if __name__ == "__main__":
    main()
