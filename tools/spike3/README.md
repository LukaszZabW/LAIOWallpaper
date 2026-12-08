# Spike 3 tooling: Wallpaper Engine scenes in OWE (offline renderer)

Results: [docs/research/spike3-owe-results.md](../../docs/research/spike3-owe-results.md).

The renderer is `wpe-render.exe` from [isshiki-works/wallpaper-engine-baker](https://github.com/isshiki-works/wallpaper-engine-baker) `engine/`. It is a Windows CMake fork of waywallen/open-wallpaper-engine, licensed GPL-2.0-only. Spike 3 built commit `f4d5146` (release 2.1.2). It is an **offline** renderer: it takes a job file and writes frames to disk. It doesn't present to a window.

| File | Purpose |
|---|---|
| `build.ps1` | Builds `wpe-render.exe` inside a baker checkout. Follows the repo's `SOURCE.md`, plus four fixes (below) |
| `thirdparty.py` | Runs only the renderer's third-party CMake stage and copies `glslang.exe` to where FFmpeg's build looks for it |
| `nvheaders.py` | Fetches only the pinned nv-codec-headers tarball (MIT, headers only), checked against the repo's own SHA256 |
| `run.py` | Writes a job per scene, runs `wpe-render render --job`, converts the raw RGBA read-back to JPEGs and appends timings and diagnostics to `results.jsonl`.<br>Options:<br>• `--warmup/--frames/--stride`<br>• `--props <json>` (user properties)<br>• `--epoch-now`: the scene clock starts at the current time, not 2000-01-01<br>• `--sample`: every frame drawn, with a 64×36 GPU read-back, for cost runs |
| `compare.py` | WE vs WebWallGL (spike 2 captures) vs OWE: mean RGB, mean \|diff\| from WE, and a three-way image per scene |
| `motion3.py` | Provence: per-region temporal SD (puppet, foliage) and a transients image (wind streaks) for the three renderers |
| `perf.ps1` | Cost run (all frames drawn) with 1 s samples of GPU 3D %, VRAM, working set and private bytes. Derives GPU ms per frame |
| `out/` | Frames, logs and results (git-ignored). Comparison images go to `docs/research/spike3-img/` (git-ignored) |

## Build

```powershell
git clone https://github.com/isshiki-works/wallpaper-engine-baker.git <dir>
```

```powershell
tools/spike3/build.ps1 -Baker <dir>
```

The scripts download hash-pinned upstream toolchains and sources (llvm-mingw 22, CMake, Ninja, FFmpeg 8.1.2, dav1d, glslang and others) into `<dir>\.tools` and `<dir>\.deps`. Nothing is installed machine-wide. The first build takes about 10 minutes on a 5800X3D.

**Four fixes the documented order (SOURCE.md) needs on a fresh machine:**
1. `scripts/fetch-pkgconf.py` must run; SOURCE.md doesn't list it.
2. `<dir>\.tools\tmp` must exist. The FFmpeg build points `TMP` there without creating it, so clang fails with "unable to make temporary file".
3. FFmpeg's build copies `glslang.exe` from `build\native22\bin`, which only exists after a renderer build. `thirdparty.py` builds the renderer's third-party stage first.
4. The renderer includes `ffnvcodec/dynlink_loader.h` from `.deps\ffmpeg-encoder-gpl2\sources\nv-codec-headers`, which only the (unlisted) encoder fetch provides. `nvheaders.py` fetches just that.

## Run

```powershell
python -I tools/spike3/run.py --baker <dir> --out tools/spike3/out --tag long --warmup 600 --frames 1200 --stride 30 --props '{\"camerashake\": false}' 3771397959
```

```powershell
tools/spike3/perf.ps1 -Baker <dir> -Out tools/spike3/out -Frames 9000 -Tag perf4k
```
