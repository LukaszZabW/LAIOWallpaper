# Spike 3: Wallpaper Engine scenes in OWE (open-wallpaper-engine), measured

Date: 2026-12-08. Everything below was **run on this PC**: RTX 5070 Ti and Windows 11 24H2, against the same WE references and WebWallGL captures as [spike 2](spike2-webwallgl-results.md).

**Renderer.** `wpe-render.exe`, built from source from [isshiki-works/wallpaper-engine-baker](https://github.com/isshiki-works/wallpaper-engine-baker), commit `f4d5146` (release 2.1.2).
- `engine/` is a Windows CMake fork of waywallen/open-wallpaper-engine. It forked from upstream at `b866e8e` and is licensed GPL-2.0-only.
- Vulkan, with the WE `assets` folder read from the local install.
- **It is an offline renderer:** job in, frames out. It does not present to a window or sit on the desktop.

Tooling and the build recipe: [tools/spike3](../../tools/spike3/README.md). Comparison images are in `docs/research/spike3-img/`, which is git-ignored because it holds creator-owned art.

Tags as in the [feasibility report](../LAIOWallpaper-feasibility.md#how-to-read-this): [V] verified here, [I] inference, [U] untested.

## Verdict

**OWE renders your library at least as faithfully as WebWallGL, at similar GPU cost and a fraction of the memory.** It is the right Phase 3 renderer. It is not a drop-in MVP renderer, because what was tested here is an offline tool, not a live wallpaper.

| Question | Result |
|---|---|
| Does it build on Windows? | ✅ About 10 minutes from a clean checkout, after **4 fixes** to the documented build order (§5) [V] |
| Provence | ✅ Mean colour identical to WE (71.2/60.2/50.4). **The puppet animates.** Wind streaks match WE's density, which WebWallGL's didn't [V] |
| Test set (8 scenes) | ✅ Lighting in **Stranded is right**, where WebWallGL's was far too bright. The Avatar "Now Playing" widget is absent, as in WE. ⚠️ Stranded's moon is missing, Jinx shows a glowing tattoo, and Pixels shows a stray "false" [V] |
| Whole library | ✅ **165 of 168 scenes render** (all 152 Workshop scenes, 13 of 16 WE defaults). The 3 failures are WE samples [V] |
| GPU cost (Provence, 4K) | 0.96 ms per frame, about 2.9% at 30 fps. **At parity** with WE (2.5%) and WebWallGL (3.3%); the measurements can't separate the three [V/I] |
| Memory (Provence, 4K) | **322 MB working set / 708 MB private**, vs WebWallGL 1,219 MB working set and WE 101 MB [V] |

## 1. Provence (3771397959), 1936×1119, camera shake off, 20 s warm-up

| Check | WE | WebWallGL (spike 2) | OWE | Evidence |
|---|---|---|---|---|
| Mean RGB, still frame | 71.2/60.1/50.4 | 70.4/59.5/49.9 | **71.2/60.2/50.4** | `3771397959-3way.jpg` |
| Puppet (MDLV0023 / **MDLS0004** / MDLA0006) | animates | animates | ✅ **Animates.** OWE logs `read puppet: mdlv: 23, nmdls: 4, mdla: 6, bones: 5, anims: 1`. Motion sits on hair, shirt edges, legs and feet, the same pattern as WE | `provence-motion-3way.png` |
| Temporal SD, girl / left foliage / right foliage / whole frame | 1.70 / 2.19 / 2.30 / 1.31 | 2.03 / 3.59 / 1.99 / 1.81 | 2.38 / 3.45 / 2.44 / 1.85 | same |
| Wind `ropetrail` streaks in 40 s | about 10 | about 4 | **about 11** (warm), **about 7** cold start | `provence-transients-3way.png`, `provence-transients-owe-cold-vs-warm.png` |
| Objects / errors | | 0 warnings | 30/30 nodes attached, 59 passes, **0 renderer and 0 script errors** | `result.json` |

- The MDLS0004 risk flagged in the feasibility report §5 doesn't materialise. Version 4 parses and skins.
- **Streaks:** even started cold, OWE draws more streaks than WebWallGL did. Warm-up explains only part of WebWallGL's shortfall; its particle emission differs too.

## 2. Test set (WE / WebWallGL / OWE, 1936×1119, OWE at about 10 s with the real clock)

**Noise floor.** Per-pixel differences from WE are a weak measure here. WE's own two Provence captures differ by **15.3** per pixel, because of animation phase. Gaps below about 15 don't separate renderers, so the table leads with what you can see.

| Scene | Why chosen | OWE result | \|diff\| vs WE: WebWallGL / OWE |
|---|---|---|---|
| Avatar 2987718139 | 11 custom shaders, 32 scripts | ✅ Close. **No stray "Avatar's Love" widget**, matching WE (WebWallGL showed it) | 7.2 / 4.8 |
| Jinx 2745810856 | audio bars | ⚠️ Clock right. **An arm tattoo glows bright cyan**, unlike WE; cause unknown. Audio bars not tested (no audio input offline) | 2.4 / 2.5 |
| Harvest 2242785975 | audio bars | ✅ Scene close. Audio bars not tested | 11.4 / 8.1 |
| Pixels 3122339805 | 49 SceneScripts | ✅ Mostly. Clocks, calendar and world clock are right, and the log panel is fully populated (WebWallGL showed `null`s). ⚠️ A stray large **"false"** text overlays the log panel; panel selection differs (the wallpaper varies it) | 9.5 / 12.6 |
| Stranded 2582757782 | lights | ✅ **Lighting and colour right** (WebWallGL: far too bright and blue). ⚠️ **The moon layer is missing**, and white flakes replace WE's sparse coloured particles; cause unknown | **23.8 / 6.8** |
| Neutron Star 1311951951 | PKGV0001 | ✅ Close | 4.3 / 1.6 |
| 4K Cloudy forest 1269545194 | PKGV0001 | ✅ Close | 6.9 / 7.8 |
| Ricepod (WE default) | loose project, 12 custom shaders | ✅ Close (scene file `ricepod.json`, named in project.json) | 3.1 / 1.7 |

**Clock caveat.** The offline renderer's scene clock starts at 2000-01-01 by default, so Pixels and Jinx at first showed 00:00 on 1 January. Rendered with the real time (`epoch_ms`), they are right. Every defect above persists with the real clock.

**What counts.** OWE fixes WebWallGL's one hard failure (Stranded's lighting) and its stray widget. It has three visible defects of its own, each in a single scene. Both renderers are close on the other scenes; this method can't rank them there.

## 3. Whole library (all Workshop scenes + WE default projects), 1280×720, 2 s warm-up, real clock

| Measure | WebWallGL (spike 2) | OWE |
|---|---|---|
| Scenes attempted | 168 | 168 scenes (plus 2 Corsair **web** wallpapers, which are not scenes and are excluded) |
| Rendered a frame | 168 | **165**: **152 of 152 Workshop**, 13 of 16 defaults |
| Failures | none | 3 WE samples:<br>• `audiophile` and `techno`: "wallpaper layer 0 already belongs to scene node 1"<br>• `shimmering_particles`: needs `particle.geom`, a geometry shader the WE assets folder doesn't provide |
| Script errors | 1 script skipped by the sandbox | **0** |
| Blank or uniform images | none | **none**. The contact sheet (`sweep-contact.jpg`) shows real content in all 165 tiles |
| Time per scene, offline | load median 245 ms | process run median 0.66 s, max 2.1 s (including load and 90 simulated frames) |

As with spike 2, this proves the parser, shader translation and scene assembly hold up. It doesn't prove pixel accuracy for the scenes outside the test set.

## 4. Cost (Provence and Cloudy forest at 3840×2160)

**Method.** 9,000 frames, **all drawn**. The result file confirms 9,000 drawn and 0 skipped, with a 64×36 GPU-downsampled read-back so read-back doesn't dominate. The process was sampled once a second. GPU ms per frame = average GPU 3D busy share × wall time ÷ frames.

| Run | Offline throughput | GPU busy | **GPU ms per frame** | → at 30 fps | VRAM | Working set | Private |
|---|---|---|---|---|---|---|---|
| OWE, Provence | 641 fps | 62% | **0.96** (a shorter run gave 0.77) | about 2.9% | 427 MB | **322 MB** | 708 MB |
| OWE, Cloudy forest | 1,533 fps | 49% | **0.32** | about 1.0% | 270 MB | 247 MB | 496 MB |
| *WE, Provence (spike 2)* | 30 fps cap, MSAA ×2 | 2.5% | ≈0.83 | 2.5% | 575 MB | 101 MB | |
| *WebWallGL, Provence (spike 2)* | 30 fps cap / uncapped 180 | 3.3% / 10.1% | ≈1.1 / ≈0.56 | 3.3% | 590 MB | 1,219 MB | |

- **GPU: parity, not separable.** All three spend roughly 0.5–1.1 ms per Provence frame at 4K. Utilisation isn't linear with load: WebWallGL's own figure halves between 30 fps and uncapped. OWE was measured at heavy load, so its live cost at 30 fps is an estimate [I].
- **CPU-bound offline.** OWE's GPU was only 49–62% busy at 640–1,500 fps. Scene simulation, not the GPU, limits offline throughput. At 30–60 fps that is irrelevant.
- **Memory is the real difference** [V]:
  - OWE uses about 0.3 GB working set (0.7 GB private) for Provence. It decodes audio but doesn't hold all 356 MB of MP3 in a JS heap.
  - WebWallGL uses 1.2 GB; WE uses 0.1 GB.
  - OWE's figures include offline-only buffers (read-back, frame writer), so a live OWE would likely use less [I].

## 5. Building it (for the record)

The documented order in `SOURCE.md` fails on a fresh machine. These four fixes are scripted in [tools/spike3/build.ps1](../../tools/spike3/build.ps1):
1. `scripts/fetch-pkgconf.py` isn't listed but is required.
2. The FFmpeg build sets `TMP` to `.tools\tmp` without creating it.
3. FFmpeg's build needs `glslang.exe` from a renderer build that runs later. Fix: build the renderer's third-party stage first.
4. The renderer includes nv-codec-headers, which only the unlisted encoder fetch provides. Fix: fetch just that pinned tarball.

**What gets downloaded.** Hash-pinned upstream inputs only (llvm-mingw 22, CMake 4.4, Ninja, FFmpeg n8.1.2 source, dav1d, glslang, Vulkan headers and loader source, QuickJS-ng, FreeType and others). They go into the checkout's `.tools`/`.deps`; nothing is installed system-wide. The scratch checkout comes to about 2.3 GB.

## 6. What spike 3 did not cover [U]

- **OWE as a live wallpaper.** Presenting to a window or swapchain under Progman, real-time frame pacing, pause and suspend, and live clock updates all depend on the upstream real-time path or a host of our own. The baker fork ships only the offline renderer. The feasibility report's Phase 3 shape (OWE in its own process, composited under WebView2 through DirectComposition or a shared texture) is still unbuilt.
- **Audio-reactive effects.** The offline renderer takes no live audio input, so Jinx's and Harvest's audio bars were not tested. A live host would feed the same WASAPI spectrum as for WebWallGL.
- **Mouse parallax and cursor effects.** The job format accepts a pointer timeline, but it wasn't used.
- Pixel accuracy beyond the 8-scene test set, and long-run stability.
- **Licensing.** GPL-2.0-only applies only if you distribute. Run OWE as a separate process (feasibility report §11).
