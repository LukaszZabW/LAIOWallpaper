# Spike 2: WebWallGL vs Wallpaper Engine, measured

Date: 2026-12-08. Everything below was **run on this PC**:
- RTX 5070 Ti, driver 621.14, Windows 11 24H2 26100.9711
- **WebView2 runtime 158.0.4370.61**, the engine LAIOWallpaper would use, through a minimal WinForms host
- WebWallGL **3.2.0** from npm (`renderDpr: 1`, WE `assets` folder supplied through `localAssets: "lazy"`)
- Wallpaper Engine **2.8.42**, running as `wallpaper32.exe` with your settings: 30 fps cap, MSAA ×2, post-processing "ultra"

Tooling: [tools/spike2](../../tools/spike2/README.md). Comparison images are in `docs/research/spike2-img/`. That folder is git-ignored because the screenshots are of creator-owned Workshop art.

## Verdict

**WebWallGL passes spike 2 for Provence, with one minor and one notable caveat.**
- The static composition is nearly identical: mean RGB 71/60/50 in WE vs 70/59/50 in WebWallGL.
- Everything that should move moves:
  - the puppet (hair, legs, shirt)
  - foliage sway
  - bokeh, including its child systems
  - wind `ropetrail` streaks
  - keyframed leaves
  - parallax and camera shake
- It loads in 1.3–2.0 s with **zero warnings or errors** and holds 60 fps at 4K using about 7% of the GPU.
- **Minor caveat:** the wind streaks are sparser and flatter than in WE.
- **Notable caveat:** memory. WebView2 plus WebWallGL uses roughly 0.5 GB for a light scene and 1.2 GB for Provence, against about 0.1 GB for `wallpaper32.exe`.

Across the 8-item test set, **6 of 8 match WE closely** once a real audio spectrum is fed in. The two failures are a light-based scene, which renders far too bright, and a wallpaper-owned UI widget that WE hides.

Across your **whole library (168 scenes), all load and render at the frame cap with zero errors** (§4).

## 1. Provence fidelity (WE vs WebWallGL, 1936×1119, camera shake off)

| Check | Result | Evidence |
|---|---|---|
| Static composition: layers, bars, vignette, flares, colour | ✅ Matches. Mean RGB 71.1/60.2/50.4 vs 70.1/59.4/49.8 | `provence-side-by-side.jpg` |
| Puppet animation (MDLV0023/MDLS0004/MDLA0006) | ✅ Animates in both: hair, legs and shirt edges show the same motion pattern. Temporal SD in the girl region 1.70 (WE) vs 2.03 (WebWallGL) | `provence-motion-maps.png` |
| Foliage sway (3× foliagesway + masks) | ✅ Both. Left foliage moves somewhat more in WebWallGL (SD 3.59 vs 2.19); right side is similar (1.99 vs 2.30) | same |
| Bokeh particles, including parent/child systems | ✅ Both | same |
| Wind `ropetrail` streaks | ⚠️ Present, but over 40 s WebWallGL drew about 4 streaks vs about 10 in WE, on flatter paths. Part of this may be warm-up: WebWallGL starts with zero particles, while WE had been running for minutes and streaks live 10–13 s. Not conclusive | `provence-transients-40s.png` |
| Keyframed falling leaf | ✅ Correct in both. It's a one-shot intro (`mode: single`, frames 0–70 at 10 fps). WebWallGL replays it on every load; WE had already played it | scene.json |
| Load time / diagnostics | 1.3–2.0 s; 0 warnings, 0 errors | results.jsonl |

## 2. Test set (WE left, WebWallGL right, at 1936×1119)

| Item | Why chosen | Result |
|---|---|---|
| Avatar 2987718139 | 11 custom shaders, 32 scripts | ✅ Close. WebWallGL shows an "Avatar's Love (Lofi Version)" widget that WE hides; it stays even with media disabled, so it belongs to the wallpaper. **Cause unknown.** One font (`Herculanum-Regular.ttf`) is missing everywhere, so WE falls back too |
| Jinx 2745810856 | Audio bars, PKGV0024 | ✅ Close once a spectrum is supplied. The clock text works |
| Harvest 2242785975 | Audio bars, PKGV0013 | ✅ Close once a spectrum is supplied (rainbow slightly weaker) |
| Pixels 3122339805 | 49 SceneScripts | ✅ Mostly. Clocks, calendar, number grid and countdowns all work; audio and eyes panels work once a spectrum is supplied. The log panel shows fewer lines and `null` in one column, so some host-info scripting APIs are stubbed |
| Stranded 2582757782 | Lights | ❌ **Lighting wrong.** Far brighter and bluer (mean \|diff\| 23.7; blue channel 100 vs 55), and a few small coloured particles are missing |
| Neutron Star 1311951951 | PKGV0001, oldest format | ✅ Close |
| 4K Cloudy forest 1269545194 | PKGV0001 | ✅ Close |
| Ricepod (WE default project) | Loose folder, 12 custom shaders | ✅ Close |

**Audio** (`audio-before-after.jpg`). WebWallGL's default audio source is a placeholder, so audio-bar effects render nothing until the host supplies `setAudio({snapshot})` with 64 bins per channel. With a synthetic spectrum they render correctly. **The host must provide WASAPI loopback capture plus an FFT.** This was planned anyway.

**Now Playing.** WebWallGL's default *simulated* media source can surface fake track info. Pass `media: null`, or feed real Windows media-session data.

## 3. Performance (Provence; one WebView2 instance vs `wallpaper32.exe`)

GPU is the 3D-engine utilisation of the RTX 5070 Ti attributed to the process(es). Each figure is a 15–20 s average.

| Run | Frame rate | GPU 3D | VRAM | Working set | CPU (of 16 threads) |
|---|---|---|---|---|---|
| **WE**, Provence, 3840×2141, your 30 fps / MSAA ×2 | 30 (WE cap) | **2.5%** | 575 MB (263 MB idle baseline) | **101 MB** | 0.2% |
| **WebWallGL**, Provence, 3840×2160, 30 fps cap | 30.0 (min 29.6) | 3.3% | 590 MB | **1,219 MB** (7 processes) | 0.8% |
| WebWallGL, Provence, 4K, 60 fps cap | 60.0 | 6.7% | 590 MB | 1,217 MB | 1.1% |
| WebWallGL, Provence, 4K, uncapped | **180** (= display refresh) | 10.1% (max 19%) | 353 MB | 1,227 MB | 2.7% |
| WE, Cloudy forest, 4K, 30 fps | 30 | 0.8% | 521 MB | 96 MB | 0.1% |
| WebWallGL, Cloudy forest, 4K, 30 fps | 30 | 0.8% | 297 MB | 548 MB | 0.4% |

What this means:
- **GPU cost is at parity.** At the same 30 fps, WebWallGL uses 3.3% vs WE's 2.5%, with no MSAA in WebWallGL. Uncapped it reaches 180 fps on about 10% of the GPU, so 4K/60 has large headroom.
- **Memory is the real cost.**
  - About 0.5 GB is Chromium/WebView2 baseline per renderer: 7 processes, measured on a light scene.
  - Provence adds about 0.7 GB, because WebWallGL buffers its 356 MB of MP3s in the JS heap (371 MB heap vs 45 MB for the forest).
  - WE streams audio and stays near 100 MB.
  - **Stage-owned streaming audio (feasibility report §6) is therefore a must-do, not an optimisation.**
- `requestAnimationFrame` keeps firing at 180 Hz even when the library caps rendering at 30. CPU cost is small (0.8%), but a host that truly pauses should use the WebView's own suspend (`TrySuspend`), not just the fps cap.

## 4. Library-wide sweep (all 152 Workshop scenes + 16 WE default projects)

Settings: 1280×720, 30 fps cap, 3 s per scene, synthetic audio spectrum, `media: null`.

| Measure | Result |
|---|---|
| Loaded and rendered a first frame | **168 / 168** (no mount errors, no timeouts) |
| Held the 30 fps cap | **168 / 168** |
| Error-level diagnostics | **0** |
| Scenes with any warning | 12. Their causes:<br>• 8: perspective camera, so WebWallGL skips a per-layer load-tuning model (performance only)<br>• 2: dangling animation parent link<br>• 1: missing author font<br>• 1: one script skipped by the sandbox (3441177664)<br>• 2 text layers clipped (arcade-style scenes) |
| Load time | median 245 ms, p90 668 ms, max 1.75 s |
| JS heap | median 89 MB, max 489 MB (audio-heavy scenes) |
| Visual check | Contact sheet of all 168. Every tile shows real content; the 3 darkest are dark by design. Spot checks against the authors' preview images match, including an intentionally upside-down city (2987520959) |

**What this does and doesn't prove.**
- **Proved:** the parser, the shader translator and the scene assembly hold up across your entire library, PKGV0001 through PKGV0024 and loose projects included. Nothing crashes, stalls or comes up blank.
- **Not proved:** pixel accuracy for the 160 scenes outside the test set. Section 2 shows the kind of differences that exist, such as lighting in Stranded. Expect a handful of scenes per hundred with a visible difference, rather than a handful that work.

## 5. What spike 2 did not cover

- Desktop attachment, input forwarding and Explorer recovery: that is spike 1.
- Several monitors at once. The figures above are for one WebView2 instance. *Corrected by [spike 1](spike1-desktop-host-results.md#5-cost-trakt-in-this-host-vs-wallpaper-engine):* with a shared environment, each additional monitor adds about 110 MB (one renderer process), not the full Chromium baseline. That figure is for a light page, plus whatever the scene itself holds.
- Long-run stability and memory growth over hours.
- OWE: covered in [spike 3](spike3-owe-results.md). OWE matches or beats WebWallGL on accuracy (it fixes Stranded's lighting and the wind-streak density) and uses about a quarter of the memory on Provence, but it was tested only as an offline renderer.
