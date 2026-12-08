# LAIOWallpaper: feasibility study

Date: 2026-12-08 · Companion file: [research/provence-pkg-analysis.md](research/provence-pkg-analysis.md) (byte-level analysis of the Provence package and your Workshop library)

## How to read this

Every claim carries one of these tags:
- **[V]** verified. Read from your files or machine, or seen and traced in project source code, with the path cited.
- **[P]** present in source (a parser or keyword was found) but not traced end to end, so it may be incomplete.
- **[C]** claimed by a README or issue, not checked in code.
- **[I]** inference or estimate.
- **[U]** unknown or untested.

**Update 2026-12-08: all four Phase 0 spikes have been run** on this PC:
- [research/spike2-webwallgl-results.md](research/spike2-webwallgl-results.md): WebWallGL vs Wallpaper Engine
- [research/spike1-desktop-host-results.md](research/spike1-desktop-host-results.md): web behind the icons, plus the occlusion check
- [research/spike3-owe-results.md](research/spike3-owe-results.md): OWE (offline renderer) vs WE and WebWallGL

Their findings override the static assessments in §5–§10.

> **Spike 2 in one line:** Provence renders essentially like WE, puppet included. All 168 scenes in your library load at the frame cap with 0 errors. GPU cost is on a par with WE (3.3% vs 2.5% at 4K/30). Memory is about 5–12× WE's (0.55–1.2 GB vs ~0.1 GB). Known misses: light-based scenes, sparser wind trails, and audio effects that need host-supplied spectrum data.
>
> **Spike 1 in one line:** A roughly 400-line C# host puts Trakt behind the icons on all 3 monitors via the 24H2 path, with your Trakt code unchanged. It survives an Explorer kill, back in about 1.2–1.6 s, with the pages reloaded. Moves and clicks arrive; the wheel works once it is sent via the DevTools protocol. Chromium does **not** throttle under Progman, so the host must pause wallpapers itself. Cost: 0.58 GB for one monitor and 0.79 GB for three.
>
> **Spike 3 in one line:** OWE builds on Windows (with 4 build fixes) and renders Provence with WE's exact mean colour. The puppet animates and the wind streaks match WE. It fixes WebWallGL's Stranded lighting and renders 165 of 168 scenes (all 152 Workshop scenes). GPU cost is at parity; memory is about 0.3 GB for Provence vs WebWallGL's 1.2 GB. It has three single-scene defects of its own. What was tested is an **offline** renderer, so OWE as a live wallpaper is still unbuilt.

---

## TL;DR

1. **Feasible. Your premise is easier than you think on the web side and harder on the scene side.**
   - Trakt Revampt today is a 40-line WE page that redirects to `http://<LAIOServer>:6060` and uses **no** Wallpaper Engine API [V]. Any Chromium surface behind the icons reproduces it with **zero changes** to Trakt.
   - Scene rendering is where all the risk lies.
2. **Don't fork Lively. Build a small new host and borrow Lively's techniques, not its code.**
   - Lively is GPL-3.0 and its maintainer left in Oct 2026 [V].
   - Its wallpaper types are a closed enum with no plugin API [V].
   - Its "app" wallpaper type, the only way to plug in a renderer, has empty Pause/Play implementations [V].
3. **Scene renderer: start in the browser, keep native as a fallback.**
   - **WebWallGL** (MIT, WebGL2, embeddable npm library) handles every Provence feature in code [V] and lives in the same runtime as Trakt. It is the cheapest MVP path.
   - **open-wallpaper-engine (OWE)** (GPL-2.0-only, Vulkan) is the most complete and accurate implementation [V/C]. A Windows build of its core already exists [V]. It is the accuracy and performance ceiling and costs about 4–8 weeks to embed [I]. *Spike 3 measured its offline renderer:* accuracy equal to or better than WebWallGL, GPU at parity, about a quarter of the memory [V].
   - **linux-wallpaperengine** would render Provence visibly wrong. Its puppets are static meshes only [V], so the girl would not animate.
4. **"Independent of Wallpaper Engine and Steam" holds for web content only.**
   - Provence needs WE's proprietary `assets` folder: generic shaders, `solidlayer`, and built-in particle textures [V].
   - OWE and LWE require that folder. WebWallGL substitutes approximations unless you point it at the folder [V].
   - You can drop *running* WE. You keep the install and the Steam Workshop for content.
5. **The 367 MB "4K scene" is 97% MP3 audio** (356 MB, including one 259 MB ambience file) [V].
   - The graphics are about 11 MB, and every "custom" shader is identical to a stock WE effect, ignoring line endings [V].
   - Provence's GPU load is light. Its memory load is a trap: WebWallGL reads files whole, including audio [V].

---

## 1. Is a personalised Wallpaper Engine alternative technically feasible?

**Yes.** The pieces break down like this:

| Piece | Status |
|---|---|
| Rendering a web page behind desktop icons | Solved problem. Lively ships it, including the Windows 11 24H2 layout [V] |
| Mouse interaction with that page | Solved: Raw Input plus message forwarding [V] |
| Multi-monitor, pause-on-fullscreen, Explorer restart recovery | Solved; reference code exists [V] |
| WE scene rendering | Several independent open-source implementations exist, but **all are under 1–2 years old, have one or two main authors, and publish no compatibility rate** [V]. Feasible, with accuracy to be measured |
| Running without WE installed | Not for scenes (assets folder, see TL;DR 4) |

## 2. Recommended architecture

The preliminary plan was C#/.NET, Win32 Progman/WorkerW, WebView2, a WE scene renderer, a WPF config UI, HTTP/WebSocket to LAIOServer, and JSON/SQLite. Most of it stands. Four changes:

1. **Composite inside Chromium first, not with stacked windows.**
   - Use one WebView2 per monitor, showing a local "stage" page that stacks layers as DOM elements:
     - a WebWallGL `<canvas>` (scene)
     - `<video>`/`<img>` (video and static wallpapers)
     - `<iframe>` or `<webview>`-style frames (Trakt, LAIO widgets)
   - Chromium composites all of it on the GPU in one swap chain.
   - You get layer order, opacity, blend modes, transitions and per-layer pointer routing almost for free, in a technology you already use.
   - Stacked child windows can't blend per-pixel without `UpdateLayeredWindow`, which costs a system-memory copy every frame [V]. That rules it out at 4K/240 Hz.
2. **Make the config UI a web page, not WPF.**
   - Serve it from the host's local HTTP API, or from LAIOServer.
   - Remote configuration (a stated future goal) then comes for free.
   - The host shrinks to a headless tray process. You don't maintain a second UI stack.
3. **Give the host a local control API** (HTTP + WebSocket on `127.0.0.1`).
   - GameManager, LAIOServer and scripts push events ("game started", "now watching X") instead of the host polling heuristics.
   - This is also the hook for rules ("time of day → scene").
4. **Keep the renderer swappable behind a layer interface.**
   - A "native swapchain layer" (OWE in its own process, composited with DirectComposition under the WebView2 visual) is a Phase 3 option, not an MVP dependency.

```
LAIOServer (Ubuntu) ──HTTP/WS──┐
GameManager / scripts ─────────┤  localhost control API
                               ▼
LAIOWallpaper.Host (C# .NET 9, tray, no UI framework beyond a NotifyIcon)
  ├─ DesktopAttach      Progman/WorkerW incl. 24H2 layered path, Explorer-restart recovery
  ├─ MonitorManager     PerMonitorV2 DPI, hot-plug, per-monitor profiles (JSON)
  ├─ InputBridge        Raw Input → WebView2 (PostMessage or CompositionController.SendMouseInput)
  ├─ PlaybackPolicy     fullscreen/game/lock/idle → pause per monitor (TrySuspend + page event)
  ├─ Library            scans Steam workshop/431960, extracts scene.pkg → cache dir
  └─ one WebView2 per monitor (shared CoreWebView2Environment)
        stage.html  (served via virtual host mapping)
          ├─ layer: scene   (WebWallGL canvas, loose extracted folder, setFps cap)
          ├─ layer: video/image
          ├─ layer: Trakt Revampt (iframe → LAIOServer :6060)
          └─ layer: LAIO widgets (iframes / web components)
Config UI = web page (local API or LAIOServer)
[Phase 3 option] OWE renderer.exe ──shared D3D11 texture──► DirectComposition visual under WebView2
```

**Language choice.** C#/.NET 9 is a reasonable host language:
- WebView2's first-class SDKs are .NET and C++.
- Lively's reference code is C#, and you can call Win32 through CsWin32.

Rust/Tauri is viable too (there is a working 24H2 WorkerW crate, `tauri-plugin-widgets`) [V]. But wry doesn't expose `CompositionController` well, and that limits the Phase 3 native compositing option [I].

**Storage.** JSON config is enough. SQLite earns its place only once you keep history or rules.

## 3. Reusable open-source projects

Licences were checked via the GitHub API on 2026-12-08 [V].

| Project | Licence | Status | Reuse as |
|---|---|---|---|
| **oneincase/webwallgl** | MIT | Created 2026-09-04, ~463 commits, essentially one author, very active (pushed 2026-12-07), 25★ | **MVP scene renderer.** npm ESM/UMD library, `mount(el,{source})`, `setFps`, `pushPointer`, `setProperties`, `pause/resume` [V] |
| **waywallen/open-wallpaper-engine** | GPL-2.0-only | Successor to catsout's renderer, ~770 commits since 2026-06, 301★ | **Accuracy and performance reference / Phase 3 renderer.** Upstream builds on Linux only, with an exotic toolchain (custom `lito` build tool, Clang 22) [V] |
| **isshiki-works/wallpaper-engine-baker** (`engine/`) | Engine GPL-2.0-only; C# app MIT | A **Windows x64 CMake fork of OWE** (`wpe-render.exe`, offline renderer: pkg → frames/video) [V] | Proves OWE runs on Windows. Fastest way to see Provence rendered by OWE. Could bake video loops |
| **Almamu/linux-wallpaperengine** | GPL-3.0 | Mature (2018–), 4.8k★, 310 open issues | Reference only. Linux-only stack; static puppets, no child particles, camera shake parsed but unused [V] |
| **karmanya007/Diorama** | MIT / Apache-2.0 | Rust + wgpu, Windows-native, ~7 weeks old, 5★ | Permissive native alternative to watch. Its accuracy figures are self-reported [C] |
| **lively-community/lively** | GPL-3.0 | 20k★; last release v2.2.1 (2025-09); maintainer handed off to Sketches srl in 2026-10 [V] | **Technique reference:** `WinDesktopCore.cs` (attach/24H2/recovery), `Playback.cs` (pause heuristics), `RawInputMsgWindow` (input) |
| notscuffed/RePKG | MIT | Stable extractor | Optional. You don't need it: a ~20-line PKG parser read all 23 PKG versions in your library [V] |
| VanemKrAu/win-wallpaper-engine | **No licence** (all rights reserved) | 9 commits over two days in 2026-07, 0★ | **Not usable.** It draws one texture at a time in a normal window. No scene composition, no desktop attach [V] |

## 4. Build from scratch vs fork Lively vs combine libraries

**Recommendation: a new small host plus existing renderer libraries.**

Why not fork Lively [V unless marked]:
- **Licence.** The whole app becomes GPL-3.0. That is fine for personal use, but it's a lifetime constraint.
- **Governance.** The original maintainer left. The new owner's Store build reportedly contains telemetry that isn't in the public source [C, issue #3353]. GitHub releases lag the Store by more than a year.
- **No extension point.** `WallpaperType` is a closed enum and player paths are hard-coded. Adding a scene type means editing core, settings and UI across a WPF + WinUI 3 + .NET Framework 4.7.2 WinForms-players codebase.
- **You'd discard most of it.** The gallery, customisation UI and its many players are things you don't want. The parts you do want (attach, input, pause) are a few hundred lines of well-documented Win32 technique.

Why not from scratch everywhere: writing your own WE scene renderer means re-implementing WE's shader dialect, the particle system, puppet skinning and SceneScript. That is what OWE and WebWallGL already spent thousands of commits on.

**Estimated host size [I]:** 2–4k lines of C# for attach, input, monitors, pause policy, tray, library scan, control API and stage page.

## 5. How reliable are the existing PKG renderers?

None publishes a compatibility rate. Ranked by evidence quality:

| | Puppets (bones/MDLA) | `ropetrail` | Child particles | Camera shake | SceneScript | Needs WE assets | Evidence |
|---|---|---|---|---|---|---|---|
| **OWE** | ✅ full skeletal; MDLV ≤23, MDLA ≤6, IK [P]. MDLS has no upper version gate, so Provence's MDLS0004 takes the v3+ code path [V]. **Spike 3: v4 parses and the puppet animates [V]** | ✅ [P] | ✅ [P] | ✅ [P] | ✅ QuickJS-ng [V] | Yes [V] | Large test corpus (732 packages cited for the texture parser); 144 issues, mostly closed |
| **WebWallGL** | ✅ MDLV0004–0023, **MDLS0004 explicitly**, MDLA0006 skinning [V]; comment claims 938 puppets checked [C] | ✅ [P] | ✅ incl. event children [P] | ✅ [P] | ✅ `new Function` sandbox, needs `unsafe-eval` [V] | No (approximates; optional real assets) [V] | Regression notes tied to dozens of Workshop IDs; **no public side-by-side comparison with WE**; internal docs private |
| **LWE** | ❌ static mesh only, MDLV0021/0023 [V] | ⚠️ present, open freeze bug #682 | ❌ parsed, not rendered [P] | ❌ parsed, unused [P] | ⚠️ QuickJS, open bugs #732/#546 | Yes | 4.8k★ but 310 open issues |

Risks shared by all three:
- **Bus factor of one.**
- **WE format drift.** Each WE update can add new format versions, and you'd be riding someone else's reverse engineering.
- **Provenance.** WebWallGL's comments cite GPL linux-wallpaperengine down to C++ line numbers [V]. Whether code was copied or only studied is unknown. That matters only if you redistribute.

**What your library actually demands** (survey of all 169 scenes in your WE install; details in the [package analysis](research/provence-pkg-analysis.md#shaders-and-effects-across-the-whole-we-install-survey-2)) [V]:
- Packages **freeze shaders at publish time.** 737 shader files carry *older variants* of stock effects (45 scenes have their own waterwaves, for example). A renderer has to translate each package's own copy, not substitute a modern version. Both WebWallGL and OWE do translate the package copy [P]. WebWallGL's per-effect patches might not fit the older variants [U].
- Genuinely custom shaders are rarer than expected: **17 of 152 Workshop scenes (11%)**.
- About 89% of your library is stock effects (current or frozen), stock particles and images. That is what every renderer is built for.
- **Audio-reactive content is real:** 61 shader files read `g_AudioSpectrum`, and the Workshop *Simple_Audio_Bars* effect appears in 11 scenes. A browser renderer can't capture system audio by itself. WebWallGL takes a host-supplied `AudioSource.snapshot()` of 64 bins per channel [V], so the host has to supply it with WASAPI loopback capture and an FFT.
- 9 scenes contain standalone 3D models and 3 contain lights. These are corners nobody has verified.

## 6. Can Provence realistically be rendered?

> **Measured (spike 2): yes, in WebWallGL.** It matches WE's composition (mean RGB within 1 level). The puppet, foliage, bokeh, keyframes, parallax and camera shake all animate. It loads in about 1.5 s with 0 warnings. Wind `ropetrail` streaks are sparser and flatter than in WE. The table below is the original static assessment.

Provence is **a near-worst case for your library**, not a typical one:
- It is one of only 2 PKGV0024 packages in your 152 scenes.
- It is **the only scene that uses the newest puppet format** (MDLV0023/MDLS0004/MDLA0006) [V].
- Everything else about it is mainstream:
  - stock effects: foliagesway, reflection, waterwaves, shake, twirl, opacity, blur
  - common texture formats: DXT5, RGBA8888, R8, RG88
  - sprite and ropetrail particles
  - keyframes and parallax

Two difficulty levels apply (from `project.json` defaults):
- **Default look:** no text, fonts or SceneScript. The clock is off by default and Day/Date are its children; falling leaves are off.
- **All options on:** adds the SceneScript clock/date with custom fonts, plus leaf particles that use built-in WE textures.

| Renderer | Default look | All options | Basis |
|---|---|---|---|
| OWE | ✅ **Measured (spike 3): matches.** Mean colour identical to WE; the puppet animates; wind streaks as dense as WE's | Not run | Offline renderer, 1936×1119 [V] |
| WebWallGL | **Likely close**, with possible small differences in WE built-in pieces unless you give it your WE `assets` folder | Likely (leaf textures approximated) | Every feature present in source [P]; MDLS0004 named explicitly [V]; not run [U] |
| LWE | **Visibly wrong**: the character doesn't animate and there's no camera shake | Also missing the falling-leaf child system (`leaves3` → `leaves3b`) | Static puppets [V]; other gaps [P] |

Practical note: WebWallGL reads the whole `scene.pkg` into an `ArrayBuffer` (`source.ts:301`). Its loose-folder mode is no better: it fetches **each file whole** and caches it (`source.ts:250`), so the 259 MB MP3 still lands in RAM [V]. Expect hundreds of MB for Provence's audio alone [I]. **The fix belongs to you, not WebWallGL:** the stage page plays a scene's `sound` objects itself through streaming `<audio>` elements, with volume bound to the same user properties, and hands WebWallGL a copy of the scene with sounds removed. Alternatively, transcode the ambience tracks to short Opus loops at import.

## 7. Browser-based or native scene renderer?

| | Browser (WebWallGL in WebView2) | Native (OWE process + DirectComposition) |
|---|---|---|
| Integration effort | Days [I]: it's an npm library in the page you already need | 4–8 weeks [I]: real-time loop, Vulkan→D3D11 shared texture with keyed mutex/fence, input/audio IPC, frame pacing |
| Compositing with web layers | Trivial (same DOM) | DirectComposition tree; feasibility under Progman **unverified** [I], needs a spike |
| Accuracy | Good per source, unmeasured; built-ins approximated by default | Best available, unmeasured |
| Performance | WebGL2 → ANGLE → D3D11; Chromium frame scheduling; JS GC | Vulkan native; lowest overhead |
| Licence | MIT | GPL-2.0-only (fine for personal use; keep as a separate process) |
| Dependency risk | One author, 3 months old | Exotic toolchain upstream; Windows fork maintained separately |

**Recommendation: browser for the MVP, native only if the Provence spike shows an accuracy or performance gap you care about.** The layer abstraction keeps that switch cheap.

> **After spikes 2 and 3 [V]:** the recommendation stands, with a clearer case for Phase 3.
> - **GPU:** at parity across WE, WebWallGL and OWE.
> - **Accuracy:** OWE is equal or better. It gets lighting right where WebWallGL fails (Stranded), draws WE's density of wind streaks, and has none of WebWallGL's stray widgets. It has three single-scene defects of its own.
> - **Memory:** OWE uses about 0.3 GB for Provence vs WebWallGL's 1.2 GB (WE 0.1 GB).
> - **The catch:** the 4–8 weeks in the table are still unspent. What runs on Windows today is OWE's **offline** renderer, with no presentation, pacing or desktop integration.
> - **So:** WebWallGL for the MVP. OWE first as the **bake-to-video tier** (it works today) and for scenes WebWallGL gets wrong. Embed it live in Phase 3 if memory or accuracy justifies it.

**Third tier worth having:** for non-interactive scenes, **bake to a video loop** (the baker tool already does pkg → video [V]). Play it with hardware HEVC/AV1 decode, which costs very little GPU. You lose mouse parallax and live clocks.

## 8. Can interactive web content and animated scenes be composited efficiently?

**Yes, in one Chromium page** [I, based on standard Chromium GPU compositing]:
- The scene `<canvas>` and DOM/iframe overlays are GPU layers composited by the browser. No read-back, no extra copies.
- Pointer routing:
  - Overlay elements take clicks.
  - `pointer-events:none` regions let the pointer fall through.
  - A window-level listener forwards coordinates to `handle.pushPointer()` for scene parallax [V API].

Gotchas:
- **Mixed content.** If the stage page is served over `https://` virtual-host mapping, an `http://LAN:6060` iframe is blocked. Serve the stage over an `http://` virtual host or proxy Trakt through the host [I].
- **Framing headers.** Trakt must not send `X-Frame-Options`/`frame-ancestors`. Next.js doesn't by default [I], and you control it anyway.
- **Transparency limits.** WebView2 `DefaultBackgroundColor` accepts only alpha 0 or 255 [V]. That is fine for a full-screen stage, and only matters for the native-layer option.
- **Native-layer option.** It needs WebView2 visual hosting (`CompositionController` + DirectComposition) with a transparent background above a D3D swap chain visual. Microsoft documents parenting your own `WS_EX_LAYERED` window (alpha 0xFF) under Progman for "DX blt presents" [V]. Flip-model/DComp inside it is **unverified**, so it needs a spike.

## 9. Performance disadvantages vs Wallpaper Engine

> **Measured (spike 2, Provence at 4K):**
> - **GPU:** WebWallGL 3.3% at 30 fps vs WE 2.5% at 30 fps (WE with MSAA ×2). 6.7% at 60 fps. 10% uncapped at 180 fps.
> - **Memory:** WebWallGL uses **1.2 GB working set** (7 WebView2 processes, about 0.37 GB of it buffered audio) vs **0.1 GB** for `wallpaper32.exe`. On a light scene it's 0.55 GB vs 0.1 GB.
> - **Conclusion:** GPU is not a concern. Memory per WebView2 instance is the cost to design around: one instance spanning monitors, streaming audio from the stage page, and recycling instances.

Estimates [I] until the spikes measure them:
- **Memory overhead:** each WebView2 adds a renderer process. One shared environment means one browser and one GPU process per user data folder [V].
  - Three monitors give three renderers: expect a few hundred MB more than WE's single native process.
  - Lively has an open WebView2 memory-leak issue (#3143) [V]. Plan a periodic renderer recycle.
- **Translation layers:** WebGL2 goes through ANGLE to D3D11, plus JS/GC jitter. Irrelevant for Provence-class scenes on an RTX 5070 Ti; possibly relevant for heavy particle scenes.
- **Frame rate:** `requestAnimationFrame` follows the display refresh rate [I]. **On your 180–240 Hz displays you burn 3–4× the GPU for nothing unless you cap it.** Use `setFps(30–60)` per layer.
- **Provence's actual cost:**
  - Several 4K full-screen effect passes, each about 8.3 Mpx. A 4K RGBA8 render target is about 33 MB, so a chain of about 10 is about 330 MB of VRAM [I].
  - A handful of small layers and about 10 particle systems.
  - Comfortably within budget at 60 fps [I].
  - The real cost is RAM for audio, unless you stream it (see §6).
- **Memory per monitor, measured in spike 1 [V]:** one shared environment, Trakt page, working set:
  - 1 monitor: 576 MB
  - 3 monitors: 793 MB, so **each extra monitor adds about 110 MB**
- **Occlusion throttling, measured in spike 1 [V]:** under Progman, Chromium **never** throttles. Pages stay `visible` at 180 fps even when covered by other windows. Nothing to disable, but nothing pauses automatically either: pausing is the host's job (§10).

## 10. Windows-specific challenges

- **24H2 layered desktop (you are on 24H2 build 26100.9711) [V].**
  - Progman now has `WS_EX_NOREDIRECTIONBITMAP`.
  - The icon view (`SHELLDLL_DefView`) is a layered child of Progman, and WorkerW sits below it.
  - Microsoft's guidance: create your own `WS_EX_LAYERED` child under Progman, between DefView and WorkerW, with `SetLayeredWindowAttributes(255)` set **before** `SetParent`.
  - Lively implements this (`WinDesktopCore.cs`, commits 234a8bf/862ebd7).
  - Keep the legacy `0x052C` + sibling-WorkerW path as a fallback.
  - 25H2 has an open attach failure report (Lively #3339).
  - **Spike 1 [V]:** this recipe works here. All 3 monitors attach in 0.25–0.65 s with z-order DefView → wallpapers → WorkerW, and the pixels show on the desktop.
- **Explorer restart.**
  - `TaskbarCreated` also fires on DPI changes, so compare the `Shell_TrayWnd` PID to tell a crash from a DPI change.
  - Also hook `EVENT_OBJECT_DESTROY` on WorkerW and re-check after session unlock [V Lively].
  - **Spike 1 [V]:**
    - A 500 ms watchdog (is Progman gone, or a wallpaper orphaned?) recovered from an Explorer kill in about 1.2–1.6 s.
    - `TaskbarCreated` arrived about 2 s after the kill, after the rebuild, so treat it as a backup signal.
    - The WebViews are recreated, so the pages reload.
- **Mouse input.**
  - The wallpaper sits under the icons and gets no input.
  - Use Raw Input (`RIDEV_INPUTSINK`), not `WH_MOUSE_LL` (system-wide latency, and Windows kills hooks that time out).
  - Forward only when the desktop is the foreground window [V Lively].
  - Prefer `CompositionController.SendMouseInput` (supported API) over posting to Chromium's internal `Chrome_WidgetWin_1` (works, unsupported) [V].
  - The wheel and keyboard are commonly broken in Lively (#3042), so plan to test them.
  - **Spike 1 [V]:**
    - **Moves and clicks:** posted to `Chrome_RenderWidgetHostHWND`, they arrive.
    - **Wheel:** a posted `WM_MOUSEWHEEL` never arrives. Sent through the DevTools protocol (`Input.dispatchMouseEvent`), it arrives and scrolls natively.
    - **Focus:** the wallpaper does not take the foreground.
    - **Still to do:** icons aren't hit-tested (a click on an icon also reaches the wallpaper), and drag, right-click and keyboard are untested.
- **DPI and your actual displays.** When I checked [V], Windows reported the primary display as **2560×1440 at 180 Hz** (EDID id `XMI27B…`, apparently a 27" panel) plus two 1920×1080 screens. **The 4K/240 Hz MO32U24 was not active.** A Parsec virtual display adapter is also installed; virtual displays show up as monitors, so filter them out. Either way, declare **PerMonitorV2**, or surfaces render blurry or wrongly sized on scaled displays (Lively #3175).
- **Mixed refresh rates.** 180–240 Hz primary plus 60 Hz secondaries. One WebView2 per monitor keeps each one's vsync independent [I].
- **Fullscreen and game detection.**
  - `SHQueryUserNotificationState` (`QUNS_RUNNING_D3D_FULL_SCREEN` catches only exclusive fullscreen; borderless needs the window-covers-monitor test with cloaked/tool windows excluded) [V].
  - Better: let GameManager tell the host.
- **Suspending properly.**
  - `TrySuspend` requires the WebView to be `IsVisible=false` [V]. Pause = notify the page, hide, then suspend.
  - Lively freezes the GPU process with `DebugActiveProcess`. Don't copy that; it's a blunt instrument.
- **Others:**
  - GPU device loss after sleep or driver update (recreate the WebView2).
  - LAIOServer unreachable at boot (keep your existing retry-then-redirect logic in the stage).
  - WebView2 runtime auto-updates.
  - Win+D and virtual desktops.
  - HDR on the OLED (Lively has open HDR issues #2499/#1091) [V].

## 11. Licensing

Not legal advice. GPL obligations bite on **distribution**. **Purely personal use triggers essentially none** of them.

| Combination | Result |
|---|---|
| Your host (any licence) + WebWallGL (MIT) | ✅ No constraints beyond keeping the MIT notice |
| Your host + OWE/baker engine (GPL-2.0-only) **as a separate process over IPC** | ✅ Generally regarded as separate works |
| Your host + OWE **linked into the same process** | Host must be GPL-2.0-compatible if distributed |
| Mixing code from LWE (GPL-3.0) and OWE (GPL-2.0-**only**) | ❌ **Incompatible licences.** You can't merge their code |
| Fork of Lively | Whole app GPL-3.0 |
| WE `assets` folder, Workshop content | Proprietary / creator-owned. Read from the local install at runtime; **never bundle or redistribute** |
| WebView2 runtime | Microsoft redistributable ✅ |
| win-wallpaper-engine | No licence means all rights reserved ❌ (and not useful anyway) |

If you ever publish LAIOWallpaper, the clean shape is: an MIT host, WebWallGL in-page, an optional OWE renderer shipped as a separate GPL binary with its source, and no WE assets included.

## 12. Realistic MVP and roadmap

Effort is in evening- or week-sized units [I].

**Phase 0: spikes (1–2 weekends). Each one is a go/no-go.**
1. ✅ **Done 2026-12-08**, see [spike 1 results](research/spike1-desktop-host-results.md). Trakt itself has nothing to scroll today, so scrolling was proven on a test page; clicks were verified on the probe page only. *Original plan:* **Web behind icons.** A minimal C# host with one window per monitor attached via the 24H2 path, and WebView2 → your Trakt URL. Kill and restart Explorer and confirm it recovers. Click and scroll inside Trakt. Measure RAM/GPU.
2. ✅ **Done 2026-12-08**, see [spike 2 results](research/spike2-webwallgl-results.md). *Original plan:* **Provence in WebWallGL.** Extract the pkg to a folder, open WebWallGL's demo page in Edge at 4K, and load the folder. Compare a screenshot against WE at the same moment. Measure FPS, GPU, RAM and VRAM at `setFps(60)`. Then run the **representative test set** from the [package analysis](research/provence-pkg-analysis.md#representative-test-set-for-the-spikes):
   - Avatar 2987718139 (most custom shaders, 32 scripts)
   - Jinx 2745810856 and Harvest 2242785975 (audio bars)
   - Pixels 3122339805 (49 scripts)
   - Stranded 2582757782 (lights)
   - Neutron Star 1311951951 and 4K Cloudy forest 1269545194 (PKGV0001)
   - the loose default project Ricepod

   69 of your 152 scenes are PKGV0001–0011, below the PKGV0012–0023 range WebWallGL says it has tested, so the old ones matter.
3. ✅ **Done 2026-12-08**, see [spike 3 results](research/spike3-owe-results.md). OWE matches WE on Provence, puppet included, and renders 165 of 168 scenes. *Original plan:* **Provence in OWE.** Build `wpe-render.exe` from the baker fork and render frames of Provence. Watch the puppet specifically, because of the MDLS0004 path. Compare them with WE and with spike 2. This decides whether native is worth Phase 3.
4. ✅ **Done 2026-12-08** (in spike 1): Chromium doesn't throttle under Progman, even when covered. The host must pause wallpapers itself. *Original plan:* **Occlusion check.** In spike 1, confirm Chromium doesn't throttle under Progman.

**Phase 1: MVP (about 2–4 weeks)**
- Host: attach, recovery, PerMonitorV2, Raw Input → WebView2, tray, autostart (Task Scheduler at logon), crash restart (watchdog or scheduled task).
- Stage page per monitor with layers: scene (WebWallGL), video, image, web (Trakt).
- Per-monitor JSON profiles.
- Library: scan `workshop/content/431960`, read `project.json`, extract `scene.pkg` to cache, map user properties to UI.
- Playback policy: pause on fullscreen, lock and idle; per-monitor FPS caps.
- Web config page.

**Phase 2: LAIO integration (2–3 weeks)**
- Localhost control API (HTTP + WS), with a LAIOServer push channel.
- Rules engine: time of day, Trakt "now watching", GameManager "game running" → profile switch.
- OLED care:
  - slow pixel drift of static overlays
  - dimming after idle (`GetLastInputInfo`)
  - black on lock
  - avoid static pure-white UI
- Resource telemetry (per-process RAM/GPU) on the config page.

**Phase 3: optional, driven by spike 3**
- An OWE-based native renderer process plus a DirectComposition layer, *or* a baked-video tier for heavy scenes.
- *Spike 3:* the bake tier is ready now. `wpe-render` already renders any scene in your library offline [V]. GPU H.264/HEVC/AV1 encode options are in its job format, but weren't exercised [P]. The live native layer still needs its real-time loop and presentation written [I].

**Phase 4: widgets and AI**
- Daily digest, local AI and dynamic content as additional web layers.

## 13. Better approaches or technologies not yet considered

- **Composite in Chromium, not in Win32** (§2). This is the single biggest simplification.
- **A web config UI on LAIOServer** instead of WPF. Remote config comes free.
- **An event-driven control API** that GameManager and LAIOServer call, instead of heuristics only.
- **Baked video loops** for scenes where interactivity doesn't matter. Hardware decode makes them the cheapest possible animated wallpaper.
- **Extract-to-cache plus stage-owned audio** for packages, so scene audio streams instead of sitting in RAM (§6).
- **Let the host own system signals and push them into every page:**
  - the audio spectrum, from WASAPI loopback (feeds WebWallGL's `setAudio`)
  - Now Playing, from Windows' `GlobalSystemMediaTransportControlsSessionManager` (feeds WebWallGL's `setMedia`, and is a free signal for Trakt/LAIO rules such as "something is playing")
- **WE's 16 default projects** in `projects/defaultprojects` are loose-folder scenes, 12 of them with custom shaders. They make a ready-made regression set, but they are WE-owned, so use them locally only.
- **Use Lively as a test oracle,** not a codebase: run it side by side to compare attach, pause and input behaviour.
- **Watch, don't adopt yet:** Diorama (permissive Rust/wgpu, Windows-native) could become the cleanest native option if it matures.

---

### Evidence pointers

Clones and extraction live in the session scratchpad and are not durable. Re-clone to verify.
- WebWallGL: `renderer/vendor/we-scene/pkg/container.js` (no PKG version gate), `render/mdl-parse.js` (MDLV0023/MDLS0004/MDLA0006), `render/particles.js` (ropetrail), `src/api/source.ts:382` (whole-pkg `arrayBuffer()`).
- OWE: `src/Scene/Pkg/Parse/Puppet/MdlParser.cpp` (version-gated MDLV/MDLS/MDLA), `src/Scene/Script/Script.cpp` (QuickJS-ng), `SceneMaterialBuilder.cpp:292` (needs WE assets).
- LWE: `src/WallpaperEngine/Render/Objects/CImage.cpp:441-461` (accepts only MDLV0021/0023 and reads the mesh; no skeleton/animation).
- Lively: `src/Lively/Lively/Core/WinDesktopCore.cs` (24H2 attach, recovery), `src/Lively/Lively/Core/Suspend/Playback.cs`, `src/Lively/Lively.Models/Enums/WallpaperType.cs` (closed enum), `src/Lively/Lively/Core/Wallpapers/ExtPrograms.cs` (the app type's Pause/Play bodies are entirely commented out).
- Microsoft 24H2 guidance relayed in lively-community/lively#2074. WebView2 docs: hosting modes, `DefaultBackgroundColor`, `TrySuspend`, process model.
