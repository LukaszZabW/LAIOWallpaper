# LAIOWallpaper host (M1)

Replaces Wallpaper Engine for web and video wallpapers. It shows one WebView2 per configured monitor, attached behind the desktop icons. It needs no Steam and makes no changes to Trakt Revampt.

**Stack:** C# / .NET 9 / WinForms, WebView2 SDK 1.0.4370.26 (runtime 158). This is the same approach spike 1 proved; see [spike 1 results](../../docs/research/spike1-desktop-host-results.md).

## What it does

| | |
|---|---|
| **Web monitors** | Opens a URL, such as the Trakt Revampt widget page.<br>• **Server down at start:** shows a local "waiting for the server" page and checks `{origin}/favicon.ico` every 5 s. Loads the page as soon as the server answers.<br>• **Server goes down later:** after 3 failed checks it keeps the current page and reloads it when the server returns, so a redeploy is picked up. |
| **Video monitors** | Plays a local video file muted and looped. `path` can also be a Wallpaper Engine video project (its folder or `project.json`). The file's folder is mapped to a private host name; no server is involved. |
| **Scene monitors** (preview of M2) | Render a Wallpaper Engine scene (`.pkg` or loose project) with [WebWallGL 3.2.0](web/vendor/webwallgl/VERSION.md), vendored, MIT.<br>• `path` is the project folder, `project.json` or `scene.pkg`.<br>• `properties` sets the scene's user properties; `fps` defaults to 30.<br>• The project folder and WE's `assets` tree are served by the host itself (folder mapping plus `/api/local-assets`), with no local server.<br>• **No audio spectrum yet**, so audio bars stay flat. Music isn't played, and the whole soundtrack is still loaded into memory (spike 2). Both are M2 work. |
| **Monitor matching** | By EDID model id from the monitor's device path, e.g. `XMI27B2`, or by `primary` or `DISPLAYn`. Model ids stay the same across re-plugging; Windows' `DISPLAYn` numbers don't. Monitors not in the config keep the Windows wallpaper. |
| **Mouse** | Moves, left clicks (with double-click counts) and the wheel reach the page while the cursor is over the desktop.<br>• **How:** they're injected with the DevTools protocol, not posted window messages. Posted moves lose `:hover` at once, because the real cursor is over Explorer's window (measured).<br>• **Icons:** a press on a desktop icon stays with Explorer until the button is released. Explorer's icon list is asked via `LVM_HITTEST`, so clicking, double-clicking and dragging icons work as usual.<br>• **Right clicks** always go to Explorer.<br>• The page's own context menu is off. |
| **Links** | The page can only navigate within its own server. Links matching `openExternally` (default `spotify:` and `https://open.spotify.com/`) open in Spotify or the default browser. Everything else is blocked and logged. There is never a "launch app?" dialog hidden under the icons. |
| **Pause** | Suspends a monitor's page (WebView2 `TrySuspend`, memory target low) while a fullscreen window is in front on it. Maximized windows don't count, matching WE's default. Also pauses everything while the session is locked, or from the tray. Mouse capture is switched off while nothing needs it. |
| **Recovery** | **Explorer restart:** a 500 ms watchdog plus `TaskbarCreated` re-attach everything.<br>**Display change:** same monitors means the windows move; different monitors means a rebuild.<br>**Crashes:** a crashed or hung renderer reloads that monitor; a dead browser process rebuilds with a new environment. |
| **Tray icon** | Reload, Pause, Rebuild, Reload config (switch wallpapers without restarting), Open config, Open log, Exit. |

## Configure

Copy [`config.example.json`](config.example.json) to `%APPDATA%\LAIOWallpaper\config.json` and edit it. Comments are allowed.

To find each monitor's model id:

```powershell
LAIOWallpaper.exe --diag
```

The ids go to `%LOCALAPPDATA%\LAIOWallpaper\logs\host.log`, one `display` line per monitor. The same run also checks the icon hit-test (`icon hit-test: N distinct icon(s)`).

## Build and run

```powershell
dotnet build src/LAIOWallpaper.Host -c Release
```

```powershell
src/LAIOWallpaper.Host/bin/Release/net9.0-windows/LAIOWallpaper.exe
```

Optional arguments:

| Argument | Meaning |
|---|---|
| `--config <file>` | Config file to use instead of the default |
| `--log <file>` | Log file to write instead of the default |
| `--data <dir>` | WebView2 profile folder; default `%LOCALAPPDATA%\LAIOWallpaper\WebView2` |
| `--devtools` | Allow DevTools |
| `--install-startup` | Start with Windows (HKCU `Run` key), using the other arguments given |
| `--uninstall-startup` | Remove that startup entry |

Only one instance runs at a time.

**Quit Wallpaper Engine first,** or give the host only the monitors WE leaves empty. Both draw behind the icons, and the host logs a warning when `wallpaper32.exe` is running.

## Verified on this PC (2026-12-08, Trakt on the spare MSI monitor while WE kept the others)

| Check | Result |
|---|---|
| **Trakt page** | Loads in 0.8 s at 1920×1080, `devicePixelRatio` 1. The background video plays. |
| **Hover reveal** | A DevTools mouse move over the bottom-right slides the Trakt card in, and it stays (checked after 7 s). Moving off the page clears it. Posted `WM_MOUSEMOVE`, the spike 1 method, lost hover at once, which is why input now goes through DevTools. |
| **Spotify link with a trusted click** | Clicking "View Last Movie Soundtrack" opened the panel. Clicking a song link reached the host's guard as `spotify:track:…` and was blocked, because this run had an empty allowlist. With the default allowlist it opens in Spotify. |
| **Clock** | The deployed server sends an empty `.hero-clock-container`: in curl's HTML, in this host, and in an ordinary browser. It's a server-side matter, not the host's. |
| **Server down → up → down → up**<br>(stand-in server on 127.0.0.1) | Offline page, then the page within 1 s of the server answering. While the server was down the page stayed and the outage was detected after 2 checks; it reloaded when the server returned. |
| **Blocked links** | Navigation to another site and `window.open` were both blocked and logged |
| **mp4 video monitor** (32 MB `ingame.mp4`) | Plays at 1920×1080 and loops past its end |
| **Pause** | A fullscreen window on that monitor paused the page within 1 s; closing it resumed playback |
| **Icon hit-test** | Found all 78 desktop icons; about 0.5 ms per check |
| **Scene: Provence** (3771397959) | Loads in 1.5 s and runs at the 30 fps cap |
| **WE video project folder** (3546488314, black rain) | Resolved through `project.json` and plays |
| **Cost, Trakt only** | 7 processes, 619 MB working set, 330 MB private, 0.8% CPU (16 threads) |

**Not yet verified with the real mouse and desktop:**
- the raw-input path itself: tests injected the same DevTools events directly
- clicking, double-clicking and dragging icons with the wallpaper behind them
- an Explorer restart on this build: the attach order changed from spike 1 and the icon check re-opens Explorer, so test a restart followed by an icon click
- layout on the 2560×1440 primary in place of WE
