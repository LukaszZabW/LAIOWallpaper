# Spike 1: web wallpaper behind the desktop icons, measured

Date: 2026-12-08. Everything below was **run on this PC**:
- Windows 11 24H2 build 26100.9711
- **WebView2 runtime 158.0.4370.61**
- three monitors, all at 100% scale (dpr 1):
  - DISPLAY1, primary: 2560×1440 at 180 Hz
  - DISPLAY2 and DISPLAY3: 1920×1080 each

The host is a minimal C# WinForms app, about 400 lines ([tools/spike1/DeskHost](../../tools/spike1/DeskHost)). It runs one WebView2 per monitor, all sharing one `CoreWebView2Environment`. Tooling and how to rerun it: [tools/spike1/README.md](../../tools/spike1/README.md).

Tags are the same as in the [feasibility report](../LAIOWallpaper-feasibility.md#how-to-read-this): [V] verified here, [I] inference, [U] untested.

## Verdict

**Spike 1 passes.** The approach of a WebView2 behind the icons, from a small host of our own, works on this machine's 24H2 desktop.

| Requirement | Result |
|---|---|
| Attach behind icons, one window per monitor | ✅ All 3 monitors attached and loaded in 0.25–0.65 s, in the correct z-order. The pixels really show on the desktop |
| Trakt Revampt as the wallpaper | ✅ Loads unchanged from `http://<LAN server>:6060`. Navigation takes 50–400 ms |
| Explorer killed and restarted | ✅ Automatic. Wallpapers were back about 1.2–1.6 s after the kill. The pages reload, so state is lost |
| Mouse: move and click | ✅ Delivered via posted messages (verified on a probe page) |
| Mouse: wheel | ✅ after one fix. The posted-message route delivered nothing; the **DevTools-protocol route works and scrolls natively** |
| Occlusion throttling under Progman (spike 4) | ✅ **No throttling.** Pages stay `visible` at 180 fps even when covered, so **the host must pause wallpapers itself** |
| Cost (Trakt) | 1 monitor: 576 MB working set, 1.3% GPU. 3 monitors: 793 MB, 3.2% GPU. **Each extra monitor adds about 110 MB**, not a full browser |

## 1. Attach on the 24H2 desktop [V]

The `--diag` run reads Explorer's window tree.
- **Progman:** exstyle `0x00200080` (`WS_EX_NOREDIRECTIONBITMAP`). It spans the virtual desktop, 4480×2160 at 0,−699.
- **Its children** are `SHELLDLL_DefView` (the icons, layered) and `WorkerW`.

This is the "raised desktop" layout the feasibility report §10 describes.

Steps per monitor:
1. Strip the frame styles and set `WS_CHILD`.
2. Add `WS_EX_LAYERED` and alpha 255 **before** `SetParent(progman)`.
3. Call `SetWindowPos` after DefView, mapping monitor bounds to Progman's client coordinates.
4. Push WorkerW to the bottom.

Resulting z-order: **DefView → our 3 windows → WorkerW** [V].

**Pixels on screen.** I sampled a 40×40 region of empty desktop on the primary monitor while showing a solid `#f0f` page.

| Run | Reading |
|---|---|
| Desktop before the host started | 21,18,20 |
| Host running | **220,92,246** |
| After the host exited | 19,16,18; Explorer repaints the old wallpaper |

The colour is not 255,0,255 because Chromium colour-manages sRGB to the monitor profile. The same page in WebView2 in an ordinary top-level window reads exactly 220,92,246; a plain GDI window reads 255,0,255. **Nothing is blending over the wallpaper** [V].

## 2. Visibility and throttling (spike 4) [V]

`probe.html` reports once a second: `visibilityState`, `document.hasFocus()`, rAF fps and viewport.
- On all three monitors, across every run: `visible` and **about 180 fps**, the 1920×1080 secondaries included. That suggests rAF follows the primary display's clock [I]. The viewports are correct: 2560×1440 and 1920×1080 at dpr 1.
- The same holds when ordinary windows fully cover the monitor.

Chromium doesn't detect wallpaper occlusion under Progman. That is good, because it won't freeze. It is also bad: **nothing throttles automatically.**
- Pausing on fullscreen, game, lock or covered states is entirely the host's job (`TrySuspend`, which needs `IsVisible=false`, per the feasibility report §10). The suspend path itself was **not exercised** [U].
- Plain web pages render at the display rate (180 Hz here), and WebView2 has no frame cap for arbitrary pages. For Trakt that cost is small (§5). Scene layers cap themselves via WebWallGL's `fps`.

## 3. Mouse input [V]

Mechanism: Raw Input with `RIDEV_INPUTSINK` on a hidden controller window. For each event, `WindowFromPoint` under the cursor must be a desktop window (`SysListView32`, `SHELLDLL_DefView`, `WorkerW`, or a Progman descendant). The event then goes to the WebView of the monitor under the cursor.

Synthetic input was sent only at points the test confirmed were empty desktop:

| Input | Route | Result |
|---|---|---|
| 30 mouse moves | `PostMessage(WM_MOUSEMOVE)` → `Chrome_RenderWidgetHostHWND` | ✅ Page saw 26 `pointermove` (host forwarded 32; Chromium coalesces) |
| 2 left clicks, one on the probe's button | `PostMessage(WM_LBUTTONDOWN/UP)` | ✅ 2 down, 2 up, 1 button `click` at the exact coordinate |
| Wheel | `PostMessage(WM_MOUSEWHEEL)` | ❌ **0 page events** (host forwarded 1) |
| Wheel | DevTools protocol `Input.dispatchMouseEvent` type `mouseWheel` | ✅ **4 of 4 delivered**. A tall test page scrolled natively, `scrollY` 0 → 120 → 240 |

- **Why the posted wheel fails is a hypothesis, not tested.** Chromium reroutes wheel messages to the window under the cursor, which is Explorer's icon list. The DevTools-protocol route sidesteps that and produces trusted input. The feasibility report's preferred route, `CompositionController.SendMouseInput`, would also work [I]. It needs visual hosting, which this spike didn't build.
- **Focus.** Through 6 wheel notches the OS foreground window stayed on the user's own app (a different process). **The wallpaper does not steal focus** [V]. Inside the page, `document.hasFocus()` turns true after DevTools-protocol input. That is Chromium's internal page focus, with no visible effect.
- **Trakt specifically.**
  - **Scroll:** the current Trakt wallpaper page has **no scrollable elements** at 2560×1440 (`scrollHeight == innerHeight`; no element with overflow). So "scroll inside Trakt" doesn't apply today. Native scrolling was proven on the test page.
  - **Click:** I didn't click inside Trakt, so as not to touch live data. Clicks are **verified on the probe page only**.

**Known gaps** [U]/[I]:
- **Icons are not hit-tested.** A click on a desktop *icon* is still `SysListView32` and so is also forwarded to the wallpaper. The real host must hit-test icons (cross-process `LVM_HITTEST`, or UI Automation) or forward only on empty desktop.
- **No button state on moves**, so drag isn't supported. Right-click is forwarded but untested.
- No keyboard input.
- Not tested with the desktop as the foreground window (Lively's rule; the feasibility report §10).

## 4. Explorer restart recovery [V]

Two triggers:
- a **500 ms watchdog**: Progman gone, or a wallpaper no longer parented to it, starts a "wait for the new desktop, then rebuild" sequence
- **`TaskbarCreated`**, with an Explorer PID comparison so that a DPI change doesn't cause a rebuild

| Run | Explorer back | Detected | Rebuilt + loaded | Wallpapers back after kill |
|---|---|---|---|---|
| Probe page, 3 monitors | 158 ms (Windows restarts it itself) | +0.62 s (watchdog tick) | 0.63 s | **about 1.25 s** |
| Trakt, 3 monitors (a second host process running at the same time) | same | +0.04 s, then 0.53 s waiting for the new desktop | 1.02 s | **about 1.6 s** |
| Solid colour, primary, pixel-sampled | same | watchdog | 0.46 s | **black at +1 s, wallpaper pixels back at +2 s** |

- The new Progman had the same 24H2 layout. After the rebuild the z-order was correct (DefView → wallpapers → WorkerW) and probe reports resumed as `visible` at 180 fps.
- **`TaskbarCreated` arrived about 2 s after the kill**, after the watchdog had already rebuilt. The PID comparison correctly avoided a second rebuild. **The watchdog is the signal that matters**; `TaskbarCreated` is a backup.
- **Pages reload on recovery.** The rebuild recreates the WebViews, so the probe showed a gap of about 2.7 s and Trakt reloads from scratch. A production host could try re-parenting the existing windows instead of recreating them [U].
- **Bug found and fixed:** the watchdog could tick during the host's own shutdown, see its wallpapers as "orphaned" and try to rebuild. It is now stopped in `OnFormClosing`.

## 5. Cost: Trakt in this host vs Wallpaper Engine [V]

Measured with [tools/spike1/sample.ps1](../../tools/spike1/sample.ps1): 15 one-second samples after a 15 s warm-up.
- GPU is 3D-engine utilisation attributed to the processes.
- The host set is DeskHost plus its `msedgewebview2` processes.
- The WE set is `wallpaper32` plus `webwallpaper64` (CEF).

| Run | Processes | GPU 3D | VRAM | Working set | Private | CPU (of 16 threads) |
|---|---|---|---|---|---|---|
| **WE as currently configured:** Trakt on Monitor0 (CEF), **plus** an mp4 on Monitor2, plus `wallpaper32` | 6 | 0.7% | 359 MB | 519 MB | 409 MB | 1.0% |
| **Host, Trakt, primary only** (uncapped, 180 Hz) | 7 | 1.3% | 99 MB | **576 MB** | 340 MB | 0.9% |
| **Host, Trakt on all 3 monitors** | 9 | 3.2% | 226 MB | **793 MB** | 478 MB | 2.2% |

- **The WE row is not like-for-like.** It includes a video wallpaper on another monitor and WE's frame cap, so it doesn't support a GPU conclusion. It shows the same order of magnitude: CEF in WE and WebView2 in our host both cost about 0.5 GB for one Trakt page.
- **Each extra monitor adds about 110 MB** working set (about 70 MB private) with a shared environment. That is one more renderer process, because the browser, GPU and utility processes are shared. **This corrects spike 2 §5**, which assumed each monitor added the full ~0.5 GB Chromium baseline.
- GPU for three uncapped Trakt pages is 3.2% of an RTX 5070 Ti, so it's not a concern. A page-level frame cap, or pausing hidden monitors, would cut it further.

## 6. What spike 1 did not cover [U]

- The **legacy (pre-24H2) WorkerW path**. The code exists but this machine only has the 24H2 layout.
- **Mixed DPI.** All monitors were at 100%. The host declares PerMonitorV2 but scaling wasn't exercised.
- **Explorer staying dead** for longer than about 0.5 s. The wait loop exists; a long outage wasn't tested.
- **Pausing and suspending under Progman** (`TrySuspend`), fullscreen and game detection, lock and unlock, sleep and resume, GPU device loss.
- Monitor hot-plug and resolution changes. A `WM_DISPLAYCHANGE` rebuild exists but wasn't tested.
- Drag, right-click, keyboard, and icon hit-testing (see §3).
- Long-run stability and memory growth over hours.
- Visual hosting (`CompositionController`), which is needed only for the native-layer compositing option.
