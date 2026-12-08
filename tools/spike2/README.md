# Spike 2 tooling: WebWallGL vs Wallpaper Engine

These are throwaway measurement tools, not product code. The results are in [docs/research/spike2-webwallgl-results.md](../../docs/research/spike2-webwallgl-results.md).

| File | Purpose |
|---|---|
| `server.mjs` | Local HTTP server on 127.0.0.1:8787. It serves:<br>• WebWallGL (point `WEBWALLGL_DIR` at an extracted `npm pack webwallgl@3.2.0`)<br>• Workshop items under `/wp/<id>/` and WE default projects under `/wp/default/<name>/`<br>• WE's `assets` folder through WebWallGL's `/api/local-assets` contract<br>It also collects `POST /report` and `POST /shot/<name>` into `out/`. Set `NO_ASSETS=1` to hide WE's assets. |
| `harness.html` | Loads each wallpaper in WebWallGL, records load time, frame rate, JS heap and diagnostics, and saves screenshots. Query parameters:<br>• `ids`, `w`, `h`, `secs`, `fps`, `tag`<br>• `assets=off\|fonts\|lazy\|all`<br>• `frames=1` (one capture per second), `shot1=1`, `shotw`<br>• `props=<json>` (user properties)<br>• `audio=synth` (fake spectrum), `media=null` (no simulated Now Playing) |
| `Wv2Host/` | A minimal WinForms + WebView2 host. Usage: `Wv2Host.exe <url> <width> <height>`. It exits when the page title starts with `DONE`. |
| `sample.ps1` | Once a second it samples per-process GPU 3D utilisation, dedicated VRAM, working set and CPU. `-Mode wv2` measures the spike's WebView2 processes; `-Mode we` measures `wallpaper32.exe`. |
| `motion.py` | Builds temporal standard-deviation and transient maps from frame series, to compare which regions animate. |

The Wallpaper Engine reference frames were captured with:

```
wallpaper32.exe -control openWallpaper -file <project.json> -playInWindow "spike2ref" -width 1920 -height 1080
```

followed by `PrintWindow(hwnd, PW_CLIENTONLY | PW_RENDERFULLCONTENT)`. The window is closed with `-control closeWallpaper -location "spike2ref"`.
