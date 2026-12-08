# Spike 1 tooling: web wallpaper behind the desktop icons

Results: [docs/research/spike1-desktop-host-results.md](../../docs/research/spike1-desktop-host-results.md).

| File | Purpose |
|---|---|
| `DeskHost/` | Minimal C# host (net9.0-windows, WinForms, WebView2 SDK 1.0.4370.26).<br>• One borderless WebView2 window per monitor, attached under Progman (24H2 layered path; legacy WorkerW fallback)<br>• Shared `CoreWebView2Environment`<br>• Explorer-restart recovery (500 ms watchdog + `TaskbarCreated`)<br>• Raw Input mouse forwarding |
| `probe.html` | Full-screen test page. Shows and POSTs, once a second: visibility, focus, rAF fps, viewport and pointer/click/wheel counts |
| `server.mjs` | Serves `probe.html` on `http://127.0.0.1:8788` and appends POST `/report` bodies to `out/results.jsonl` |
| `sample.ps1` | Samples GPU 3D %, VRAM, working set, private bytes and CPU. `-Mode host` measures DeskHost plus its WebView2 processes; `-Mode we` measures `wallpaper32` plus `webwallpaper64` |
| `out/` | Logs and CSVs (git-ignored) |

## Build and run

```powershell
dotnet build tools/spike1/DeskHost -c Release
```

```powershell
node tools/spike1/server.mjs
```

```powershell
tools/spike1/DeskHost/bin/Release/net9.0-windows/DeskHost.exe --url "http://127.0.0.1:8788/probe.html?m={m}" --monitors all --seconds 60 --log tools/spike1/out/host.log
```

DeskHost arguments:
- `--url <url>`: the page to show. `{m}` is replaced with the monitor index.
- `--monitors all|primary|0,2`: which monitors get a wallpaper.
- `--seconds N`: exit after N seconds; `0` runs until killed.
- `--log <file>`: append log lines to this file.
- `--diag`: print Explorer's desktop window tree and exit.
- `--noinput`: turn off mouse forwarding.

The WebView2 user-data folder is `udf/` next to the exe.

Notes:
- **Wheel input goes through the DevTools protocol** (`Input.dispatchMouseEvent`), because a posted `WM_MOUSEWHEEL` never reaches the page. Moves and clicks are posted to `Chrome_RenderWidgetHostHWND`.
- Each wheel event also logs the page's scroll state and the OS foreground window. That is spike instrumentation and would be removed in a real host.
- **Icons are not hit-tested.** A click on a desktop icon is also forwarded to the wallpaper.
