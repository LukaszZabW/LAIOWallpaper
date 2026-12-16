# LAIOWallpaper host (M1, M2, M3 in progress)

Replaces Wallpaper Engine for web, video and scene wallpapers. It shows one WebView2 per configured monitor, attached behind the desktop icons. It needs no Steam. A web page can also have a scene or video drawn inside it, behind its own content (M2): that is how the Trakt Revampt widgets sit on a Wallpaper Engine scene and keep their frosted blur. A Wallpapers menu picks wallpapers from the folders Wallpaper Engine downloads to (M3).

**Stack:** C# / .NET 9 / WinForms, WebView2 SDK 1.0.4370.26 (runtime 158). This is the same approach spike 1 proved; see [spike 1 results](../../docs/research/spike1-desktop-host-results.md).

## What it does

| | |
|---|---|
| **Web monitors** | Opens a URL, such as the Trakt Revampt widget page.<br>• **Server down at start:** shows a local "waiting for the server" page and checks `{origin}/favicon.ico` every 5 s. Loads the page as soon as the server answers.<br>• **Server goes down later:** after 3 failed checks it keeps the current page and reloads it when the server returns, so a redeploy is picked up. |
| **Video monitors** | Plays a local video file, looped and muted unless it has a `volume`. `path` can also be a Wallpaper Engine video project (its folder or `project.json`). The file's folder is mapped to a private host name; no server is involved. |
| **Scene monitors** | Render a Wallpaper Engine scene (`.pkg` or loose project) with [WebWallGL 3.2.0](web/vendor/webwallgl/VERSION.md), vendored, MIT.<br>• A loose project (no `scene.pkg`) gets files it doesn't have, such as shared shaders and materials, from Wallpaper Engine's `assets` folder, as WE does.<br>• `path` is the project folder, `project.json` or `scene.pkg`.<br>• `properties` sets the scene's user properties; `fps` defaults to 30. Both, plus `volume` and `picture`, are easiest to set in the menu (see **Wallpaper settings**).<br>• The project folder and WE's `assets` tree are served by the host itself, with no local server. The scene page comes from `scene.laiowallpaper.example`, a host name the host answers by hand: WebWallGL asks for `/api/local-assets` on the page's own origin, and on a folder-mapped host WebView2 would answer that from the folder (404) before the host sees it.<br>• WebWallGL carries local fixes (text, particles, 3D models, bloom, reflections); they and the known differences from WE are in [VERSION.md](web/vendor/webwallgl/VERSION.md).<br>• Colours go to the screen unconverted (`--force-color-profile=srgb`), as with WE and the Windows desktop. On a wide-gamut monitor Chromium would otherwise convert them to the monitor's profile, and a scene's pure red came out orange next to the same scene in WE.<br>• Audio-reactive parts get the live spectrum (see **Audio**). A scene's own sounds (Jinx's rain) play only when its `volume` is above 0, and its whole `scene.pkg` is still loaded into memory (spike 2). |
| **Background inside a web page** | A web monitor's `background` (a scene or video, same fields as a monitor entry) is drawn inside the page, behind its widgets, so `backdrop-filter` blur still sees it.<br>• The host injects [`web/bridge.js`](web/bridge.js) into the page's own origin only. It offers `window.laio.background.mount(element)`; the page decides where it goes. Trakt Revampt's `WallpaperLayer` calls it and falls back to its video in a normal browser or if the scene fails.<br>• **A page that never calls `mount()`** (e.g. today's deployed Trakt) is adopted 1.5 s after load: its full-screen fixed `<video>` is paused and hidden and the background goes in the same layer.<br>• The page can't choose what is loaded: it only comes from the host's config. |
| **Audio** | What the speakers play, as Wallpaper Engine's 64 bands per channel: WASAPI loopback of the default output device, or the one chosen in the program settings (NAudio), 2048-point FFT, pushed to each scene 32 times a second (measured). Bands and levels are WE's, fitted side by side with WE on the same music: one 23 Hz bin per band up to band 29, then wider up to about 14 kHz; 0 to 1 over 60 dB, the treble boosted; no smoothing and no automatic gain. The 16 and 32 bands are the maximum of each group of the 64, as in WE ([VERSION.md](web/vendor/webwallgl/VERSION.md) item 35). Capture runs only while an unpaused scene needs it, follows a change of default device, and sends silence once instead of repeating it. |
| **Monitor matching** | By EDID model id from the monitor's device path, e.g. `XMI27B2`, or by `primary` or `DISPLAYn`. Model ids stay the same across re-plugging; Windows' `DISPLAYn` numbers don't. Monitors not in the config keep the Windows wallpaper. |
| **Mouse** | Moves, left clicks (with double-click counts) and the wheel reach the page while the cursor is over the desktop.<br>• **How:** they're injected with the DevTools protocol, not posted window messages. Posted moves lose `:hover` at once, because the real cursor is over Explorer's window (measured).<br>• **Icons:** a press on a desktop icon stays with Explorer until the button is released. Explorer's icon list is asked via `LVM_HITTEST`, so clicking, double-clicking and dragging icons work as usual.<br>• **Scenes** get the cursor too (WebWallGL `pushPointer`), on scene monitors and behind a web page, so cursor effects and mouse parallax work. Behind a page they follow the mouse over the widgets as well; leaving the desktop keeps the last position, like WE.<br>• **Right clicks** always go to Explorer.<br>• The page's own context menu is off. |
| **Links** | The page can only navigate within its own server. Links matching `openExternally` (default `spotify:` and `https://open.spotify.com/`) open in Spotify or the default browser. Everything else is blocked and logged. There is never a "launch app?" dialog hidden under the icons. |
| **Pause** | Suspends a monitor's page (WebView2 `TrySuspend`, memory target low) while a fullscreen window is in front on it. Maximized windows count only with `pauseWhenMaximized` (off, like WE's default); a maximized window is matched by the monitor it's on, since its rectangle leaves out the taskbar. With `pauseWhenOtherAppFocused` (off, like WE's default), every monitor pauses while another app has the focus: anything but the desktop, the taskbar, Start, Task View or this program's own windows, so clicking the desktop resumes them. Also pauses everything while the session is locked, or from the tray. Mouse capture is switched off while nothing needs it. |
| **Recovery** | **Explorer restart:** a 500 ms watchdog plus `TaskbarCreated` re-attach everything.<br>**Display change:** same monitors means the windows move; different monitors means a rebuild.<br>**Crashes:** a crashed or hung renderer reloads that monitor; a dead browser process rebuilds with a new environment. |
| **Wallpapers menu** | Tray icon → **Wallpapers…** (or double-click the icon). An ordinary window listing every wallpaper in Wallpaper Engine's folders: Workshop downloads, your own projects and WE's built-in ones.<br>• Pick a monitor in the layout at the top, then click a wallpaper. On a web monitor it goes **behind the page** (its `background`); on any other monitor it **replaces** what is there. "Use Windows wallpaper" or "Remove background" undo it.<br>• Scenes, videos and presets (a preset is its base wallpaper plus the preset's values) can play; web and application wallpapers are listed under "Show ones that can't play yet", with the reason.<br>• **New downloads show up live:** the folders are watched, so a wallpaper downloaded in Wallpaper Engine appears with a "New" badge a second or two later, menu open or not.<br>• Only the one monitor is rebuilt (about 50 ms for a scene); the others keep running.<br>• The change is saved to the config file at once (see **Configure**).<br>• The page can only ask for library items by key, so it can't load files from elsewhere; no wallpaper page can talk to the menu. |
| **Wallpaper settings** | In the Wallpapers menu, pick a monitor and press **Settings**. A side panel opens for what that monitor shows (or the background behind its page). Every change applies at once, with no reload.<br>• **Wallpaper** (scenes): the project's own properties from its `project.json`: colours, switches, sliders, lists and text, grouped and ordered as the author made them. Rows that depend on another setting ("only when Custom Text is chosen") show and hide with it. Image options (WE's "scene texture", e.g. Pixels' custom images, Retro Room's Custom Video) get **Choose…** (Windows' file dialog: PNG, JPG, GIF, WebP, BMP, or a video: MP4, WebM, M4V, MOV) and **Clear**; the config keeps the file's path, as WE does, and the scene loads it from `images.laiowallpaper.example`, which serves only files that wallpaper's settings name (videos in byte ranges). A video plays muted and looped, pauses with the wallpaper, and is drawn at most 2048 px on its long side. Web wallpapers' file options can't be picked yet.<br>• **Playback:** frame rate (scenes) and sound volume, muted by default. What a wallpaper plays also reaches the audio capture, so its own sound moves audio visualisers.<br>• **Picture:** brightness, contrast, saturation and hue, 50 = unchanged, as a CSS filter on the scene or video.<br>• **Use Wallpaper Engine's settings** (shown when WE has saved some for this wallpaper): copies its property values, and its brightness and saturation when they're switched on there, from WE's `config.json` (first monitor's). WE's files are only read.<br>• **Reset to defaults** clears everything back to the wallpaper's own values.<br>• Values are checked against the project before they're used: unknown keys are refused, sliders kept to their range. The config keeps only values that differ from the defaults (`properties`, `fps`, `volume`, `picture`), written 0.8 s after the last change, so an update to the wallpaper's defaults still takes effect.<br>• Autoplay: the host starts WebView2 with `--autoplay-policy=no-user-gesture-required`, because nobody ever clicks a wallpaper and Chromium would otherwise pause anything that plays with sound. |
| **Program settings** | The gear at the top right of the Wallpapers menu. Same live panel, for everything at once:<br>• **Startup:** Start with Windows, the HKCU `Run` entry `LAIOWallpaper` (read from the registry each time, not kept in the config); it starts the copy whose menu switched it on, with that copy's `--config`, `--log` and `--data`. When the entry starts another copy, the note says which.<br>• **Updates:** this version, and what the daily check of GitHub's latest release found (`checkForUpdates`, on by default; Check now). **Update by itself when the program starts** (`autoUpdate`, on by default) installs a newer version found by the check 30 s after start without asking, once per start; a failure only shows a notification. A newer one shows here, in the tray menu and as a notification; **Update** downloads it, checks its size and SHA-256, and the new version's exe swaps the program folder (`--apply-update`, see `Updates.cs`: a failed copy puts the old one back). Only the installed copy (`%LOCALAPPDATA%\LAIOWallpaper\app`) updates itself; others get the download page. The control API has `GET /api/update` (`?check=1`) and `POST /api/update`.<br>• **Performance:** frame rate for scenes that don't set their own (`defaultFps`, 30); WebWallGL's anti-aliasing, particles and post effects (`quality`).<br>• **Pausing:** behind fullscreen apps (`pauseWhenFullscreen`) and, optionally, behind maximized windows (`pauseWhenMaximized`) or whenever another app is focused (`pauseWhenOtherAppFocused`).<br>• **Sound:** mute all and a master volume that scales each wallpaper's own (`audio.muted`, `audio.volume`); which output audio visualisers listen to (`audio.device`, a Windows endpoint id; left out = the default output, followed when it changes; a device that's gone falls back to it); **Mute while other apps play sound** (`muteWhenOtherSound`, off by default): while some wallpaper has sound, four times a second the host reads the peak meter of every active output and of the audio sessions on one that is sounding (Core Audio directly, every object released at once: NAudio's wrappers leaked 26 handles a second here); a program heard above -40 dB for half a second (not Windows' system sounds, not the host's own WebView2) sets every wallpaper's volume to 0 until 3 s after it stops (a second's sound while the wallpapers themselves are heard). The note under the switch says so; the log names the likely program, a guess, since a program recording the output sounds exactly like what it records. Programs that record the output (the host's own visualiser capture, Discord, OBS) have a session that shows the mix, wallpapers included; while the wallpapers are heard, a session within a quarter of the output's level or the wallpapers' own is skipped as one, so they don't mute themselves (measured: Discord's session showed the wallpaper's exact level).<br>• **Now Playing** (`nowPlaying`, on by default): what is playing, from Windows' media sessions (Spotify, browsers, players; the one that is playing, before a paused one Windows calls current), goes to every scene as WebWallGL's media source: title, artist, album, cover, state and position (carried forward in the page between updates). Music widgets show it and their buttons control the player. Switching it reloads the scenes; with it off, scenes get no media source at all (WebWallGL would otherwise show a simulated song). Behind a web page this goes through `bridge.js`, so that page can read it too.<br>• The host checks every value (quality must be one of the choices, the device must be connected) and saves the file shortly after, like the wallpaper settings. WebView2 runs with `--disable-features=HardwareMediaKeyHandling`, so a wallpaper's own sound never appears as a Windows media session or takes the media keys.<br>• **Wallpaper folders** (`libraryFolders`): the folders the menu lists, each with its count; **Add folder…** (Windows' folder dialog), **Remove**, and **Use Wallpaper Engine's** to go back to the default (Workshop downloads, then WE's own and sample projects; the config then leaves `libraryFolders` out). A change rescans at once and watches the new folders. |
| **Playlists** | A scene or video monitor can rotate through a playlist, like Wallpaper Engine's. In the Wallpapers menu: the **Playlists** filter shows one card per playlist (click: play it on the selected monitor; **Settings** on the card), **New playlist** (starts **Select**: pick wallpapers in the library, then *Add to* a new or existing playlist) and **Import N from Wallpaper Engine** (WE's `config.json` is only read; delay in minutes, as WE's UI sets it, random order → shuffle, "update on pause" → keep counting; wallpapers that can't play here, such as web ones, are left out and listed; a playlist with the same name is skipped). The monitor line shows the playlist, what's on now ("3 of 11"), the countdown, **Next**, **Playlist settings** and **Stop playlist** (keeps what's on). The playlist panel: name, change every 1 min to 1 day, shuffle (never the same twice in a row) or in order, keep counting while paused (off: time behind a game or while locked doesn't count), fade, and its wallpapers (**Show now**, move, remove). Each wallpaper keeps its own settings: added from the monitor showing it, it takes that monitor's; changed in **Settings** while it plays, the change goes back into the playlist. Picking a wallpaper by hand stops the playlist. Stored as top-level `playlists` with `playlist` on the monitor entry, whose own fields are what it shows now, so a restart resumes there (the timer starts again). A change saves the config, then rebuilds that monitor: the old page fades to black and stays, the new window is placed under it, and once the new page reports its first frame (`laio-ready` from `scene.html` / `video.html`) the old one goes and the new one fades in. Web monitors can't play playlists yet (a change would reload the whole page). Tray: **Next wallpaper (playlists)**, shown while any monitor plays one. |
| **Tray icon** | Wallpapers…, Reload, Next wallpaper (only while a playlist plays), Pause, Rebuild, Reload config (switch wallpapers without restarting), Open config, Open log, Exit. |

## Configure

Copy [`config.example.json`](config.example.json) to `%APPDATA%\LAIOWallpaper\config.json` and edit it. Comments are allowed, **but the Wallpapers menu rewrites the file when you pick something and drops them.** Before its first save in a run it keeps the old file as `config.json.bak`. A save is checked by loading it back before it replaces the file.

The menu reads Wallpaper Engine's Workshop folder (`steamapps/workshop/content/431960`) and its `projects/myprojects` and `projects/defaultprojects`, found from `wallpaperEngineDir`. Set `libraryFolders` to use other folders instead.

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
src/LAIOWallpaper.Host/bin/Release/net9.0-windows10.0.19041.0/LAIOWallpaper.exe
```

Optional arguments:

| Argument | Meaning |
|---|---|
| `--config <file>` | Config file to use instead of the default |
| `--log <file>` | Log file to write instead of the default |
| `--data <dir>` | WebView2 profile folder; default `%LOCALAPPDATA%\LAIOWallpaper\WebView2` |
| `--devtools` | Allow DevTools |
| `--menu` | Open the Wallpapers menu at start |
| `--install-startup` | Start with Windows (HKCU `Run` key), keeping `--config`, `--log` and `--data`; also in Program settings |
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

## M2 checks (2026-12-08, MSI monitor, test host beside the installed one)

| Check | Result |
|---|---|
| **Provence inside the deployed Trakt page** (adopted) | Scene running 0.9 s after adoption (Jinx: 0.5 s); the page's video paused and hidden. Widgets stay on top. |
| **Blur over the scene** | Frosted card over the canvas: edge energy 1.78 with `backdrop-filter` vs 8.93 with it switched off, so the blur works on the scene. |
| **Cost, Trakt + Provence** | 1.45 GB working set, 1.63 GB private (the scene adds about 0.85 GB, mostly the whole `scene.pkg` in memory), 2.7% CPU |
| **Audio, Jinx** (2745810856) with music playing | The scene's own visualiser follows the music; 32 spectrum messages a second reach the page. The host process uses under 1% of one core for capture and FFT. |
| **Audio is the real feed, not WebWallGL's simulation** | With the host sending a fixed ramp, Jinx drew a static ramp, identical in two frames 1 s apart; with zeros, flat bars. (The library's diag line says "simulated stream" either way; it means nothing.) |
| **Audio and pause** | A fullscreen window on the MSI paused the page and switched loopback capture off; closing it resumed both. |
| **Cursor effects** (Jinx's tattoo glow, "mouse proximity") | Behind Trakt and on a scene monitor: with the cursor on her back the tattoo region was 12 to 21% brighter (per colour channel) than with the cursor in a corner, and the glow is plainly visible in snapshots. |
| **Mouse parallax** (Provence, amount 0.02) | Cursor left vs right changed the frame twice as much as 1 s of animation did; at this small amount no layer moved a whole pixel at half size. |
| **Trakt `WallpaperLayer` branch** (local `next dev`) | Inside the host: the page mounts the scene itself (not adopted), no `<video>` element is created, scene running in 0.8 s, clock on top. In an ordinary browser: no `window.laio`, so the video plays as before. |

## Menu checks (2026-12-08, test host, MSI monitor only)

| Check | Result |
|---|---|
| **Library scan** | 198 wallpapers in 3 folders, 186 playable (169 scenes, 16 videos, 1 preset), read in 62 to 78 ms. 184 previews shown; the other 2 have none. |
| **Behind the Trakt page** | Picking Provence set the monitor's `background`, kept the page URL, rebuilt the monitor in 109 ms, and the bridge loaded the scene. |
| **Monitor with no entry** | A video added a new entry matched by model (`MSI1462`); a scene then replaced it; "Use Windows wallpaper" removed it. The file on disk was right each time. |
| **A new download** | A Workshop scene copied into a watched folder while the menu was open: "New in the library" toast and a "New" badge within 4 s; clicked, it ran on the MSI 47 ms later. Removing the folder took it out of the list again. A web wallpaper copied in the same way got the toast with "(can't play it yet)". |
| **Preset and built-in scene** | The preset "Eyes black" ran as its base scene with its values and is shown under its own name; WE's built-in Audiophile ran too. |
| **Scene monitor assets** (bug found here) | Scene-only monitors had never loaded WE's shared assets: `/api/local-assets` went to the folder-mapped host and failed. From `scene.laiowallpaper.example` it answers 200 with 229 texture names. |

## Settings checks (2026-12-08, test host, MSI monitor only)

| Check | Result |
|---|---|
| **Live changes, Jinx** (2745810856) | Clock colour, tattoo glow type (a list), rain amount (a dragged slider: changes during one request are merged), 60 fps and brightness 70 (`brightness(1.4)` on the canvas) all applied at once. The file kept only those values. |
| **Host restart** | Same properties, frame rate and filter from the file; the clock colour in a capture matched within a few levels. |
| **Reset** | The entry went back to `match`, `type` and `path`; the scene showed its defaults at once. |
| **Behind the Trakt page** | A green clock, brightness 65 and volume 40 applied live and stayed after the page was reloaded; the rain plays unmuted from the reload on. |
| **Wallpaper Engine's values** | From WE's real config (3494514376): brightness 47 and saturation 51; the scheme colour matched the default, so it wasn't stored. From a stand-in WE folder (Jinx with a blue clock, rain 2, an option that doesn't exist and brightness 60): the three usable values were copied and the bad one skipped. Before that fix, one bad value failed the whole import. |
| **Video** (Into the Bliss) | Only Playback and Picture shown. Volume 20 and contrast/saturation applied; the video keeps playing with sound through volume changes. |
| **Sound, muted by default** | Jinx's rain is muted at load with no volume. On a fresh start with volume 60 its Web Audio context is running and the element plays; the host's own loopback spectrum summed about 50 with the rain and about 27 with it muted (other sound was playing), so it really reaches the speakers and the visualisers. Without the autoplay flag a video with volume above 0 was paused by Chromium (`NotAllowedError`); with it, it plays. |
| **Pause with sound on** (bug found here) | Suspending the page paused the scene's sound and nothing restarted it, not even WebWallGL's `resume()`. Now each page notes what was playing when it's hidden and plays it again when shown: on a scene monitor, a video monitor and behind the Trakt page, a fullscreen window stopped the sound for its 7 to 8 s and it went on afterwards. |
| **Conditions and text** (Stranded, 2582757782) | Choosing "Custom Text" showed its text and size rows; the text reached the scene and the file. |

## Program settings checks (2026-12-08, test host, MSI monitor only)

| Check | Result |
|---|---|
| **Frame rate** | Default 45: Jinx (no own frame rate) got it live; the scene's own stats said 45.0 fps. A reload kept it. |
| **Quality** | FXAA, particles low, post effects off reached `getQuality()` live. Particles off: frame-to-frame change 0.49 vs 1.18 with them high (the rain stops). An unknown value is refused. |
| **Master volume and mute** | Jinx at its own 60 and master 50 plays at 30; mute sent 0 and the rain element went muted; unmute brought 30 back. Behind the Trakt page too. |
| **Visualiser device** | Choosing the NVIDIA HDMI output restarted capture on it; "Default output" went back to the speakers. A device id that isn't connected is refused. |
| **Pause behind maximized windows** | Off: a maximized window on the MSI didn't pause it. On: paused within 1 s, resumed when it closed. |
| **Now Playing** (bug found here) | At first it followed the host's own WebView2: Jinx's rain had registered as a media session and taken over from Chrome. With `HardwareMediaKeyHandling` off it follows Chrome: title, artist, cover and state reach the scene, and the position moves on between updates. Off: the scene reloads with no media source (no simulated song); on: reloads with it. Behind the Trakt page the bridge gets the same feed, also after a reload. The media buttons weren't pressed (they would have controlled real playback). |
| **A music widget** (Pixels, 3122339805) | Its Audio panel drew the playing title, artist, cover and "Playing". With nothing playing it showed no title and no simulated song (the scene's own script keeps the last cover). |
| **Now Playing and pause** | Paused pages get no media updates; when shown again they ask the host and get the full state back, cover included (checked after a fullscreen pause: title and cover returned). |
| **Panel controls** | The Particles list, the maximized switch and a dragged master-volume slider, driven as DOM events, reached the host and the file. Wallpaper settings → gear → another monitor → Settings → Escape: each panel took the drawer over cleanly, and switching monitors leaves the program panel open. |

## Playlist checks (2026-12-10, test host, MSI monitor only)

| Check | Result |
|---|---|
| **Import** | The 3 WE playlists: wallpaper3 (11 of 11) and spid (2 of 2) came in; Trakt-Updater (2 web wallpapers) was skipped and reported. Importing again skipped all three. WE has no saved settings for any of these wallpapers, so carrying them over (the same reader as the Settings panel's Wallpaper Engine button) wasn't exercised here. |
| **Timer and shuffle** | At 12 s: three changes in a row, never the same one twice. A paused monitor (another app focused) didn't change for 35 s. |
| **Next, Show now, Stop, manual pick** | Each did what it says; a hand-picked wallpaper and **Stop playlist** cleared the monitor's `playlist`. |
| **Settings follow the wallpaper** | Volume 23 and 17 fps set on the current scene were in its playlist entry after **Next**. Provence at volume 31, added from the monitor showing it, came in at 31 (Samurai, added alongside, at its own default). "Eyes black" and its base scene in one playlist: settings changed while the preset played went to the preset's entry. |
| **In order, edits, deletes** | In order: 1 → 2 → 1. The current wallpaper removed from the playlist, then **Next**: the first one. Deleting a playing playlist left the monitor on its wallpaper. An entry whose folder is missing shows as "not in the library"; play skips it, **Show now** on it and **Next** with nothing else playable say so. |
| **Restart** | The host came back on the same wallpaper, still in the playlist. |
| **Fade** | Captured with `PrintWindow` on the desktop layer (it draws even when a window covers the monitor), every ~80 ms: brightness fell smoothly to 0, stayed black ~0.6 s, rose smoothly to the new scene; nothing else showed. Before the fix, the new window sat on top and showed a flat grey for about a second, then the scene popped in. A video reported its first frame in under 1 s. |
| **Menu** | Cards, the monitor line with its countdown, the panel (reorder, rename, Show now) and Select → new playlist, driven as DOM events. A timer change updated the open menu and its open Settings panel by itself. |
| **Not checked** | Two monitors playing playlists at once (only the MSI monitor is used for tests); **Keep counting while paused**; **Next** on a paused monitor (it changes without a fade); the tray's Next item (same code as Next). |

## Fidelity run (2026-12-08, test host, MSI monitor only)

All 170 scenes and presets in the library, scripted with [`tools/fidelity`](../../tools/fidelity/README.md). Full results: [docs/research/fidelity-run.md](../../docs/research/fidelity-run.md).

| Check | Result |
|---|---|
| **Every scene** | 170 of 170 running, none black. Load median 329 ms, 90th percentile 699 ms, slowest 1.4 s. 30 fps in every scene. |
| **Loose projects** (bug found here) | WE's built-in projects and `myprojects` name shaders and materials from WE's `assets` folder (`shaders/genericimage2.frag` and others); a plain folder mapping answered 404 and the renderer used substitutes (Shimmering Particles was all orange). A project without `scene.pkg` is now served by the host: project folder first, then WE's `assets`, nothing else. Re-run of the 17 loose scenes: no 404 for a file WE has. Neon Sunset behind the Trakt page: 30 media requests, all 200, no CORS errors. |
| **Presets** (bug found here) | "Eyes black" (3470413879), a black-and-white preset, drew in colour: the menu ignored the preset's `wec_*` picture values. Picking a preset now applies them; picking any wallpaper clears the previous one's picture, volume and frame rate. Re-run: grey, like its preview. |

## In daily use (2026-12-08, Wallpaper Engine closed)

The host runs the real desktop: Trakt on the 2560×1440 main monitor, `ingame.mp4` on the Lenovo.

Checked by hand with the real mouse:
- On the MSI monitor: hover, click, scroll, Spotify links, icon click, double-click and drag, right-click, plus scenes and Workshop videos from the library.
- On the main monitor: the Trakt layout matches WE, and hover, click, scroll, Spotify and icons all work.

| Check | Result |
|---|---|
| **Viewport** | 2560×1440 on the main monitor, `devicePixelRatio` 1 |
| **Explorer restart** (Explorer killed; Windows restarted it) | The watchdog caught it and both wallpapers were back 0.5 s after the new desktop appeared; Trakt showed 1 s later. `TaskbarCreated` arrived afterwards and was correctly ignored as the same Explorer. |
| **Bug found and fixed by that restart** | Reading `Form.Handle` on a window Explorer had destroyed made WinForms create a new handle. Its layout then called into the dead WebView2 controller and threw; the crash handler caught it. Every handle access now checks `IsAlive()` first. |
| **Explorer restart with the fix** | No errors. Both wallpapers were re-attached in 453 ms, and Trakt showed 1 s after Explorer went down. |
