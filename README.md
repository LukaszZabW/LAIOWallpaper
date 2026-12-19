# LAIOWallpaper

Animated desktop wallpapers for Windows, from your Wallpaper Engine library, drawn by LAIOWallpaper's own renderer.
It can also show the song Spotify plays and its lyrics, as moving text placed on a scene or video.

- **Wallpapers:** scenes and videos from Wallpaper Engine's Workshop and your own projects, a different one on each
  monitor, with playlists, a schedule, and each wallpaper's own settings.
- **Lyrics on the wallpaper:** text areas you place on a scene or video show the song title, the artist, or the lyrics, in 41
  moving styles that change with the song. A word the singer holds grows and glows as it's held, and each style
  reacts to the beat in its own way. When the singing pauses and the music plays on, the words leave on the beat and come back in
  their places as others leave, until the singer is back. Words such as colours, fire, rain or love light up in their own colour
  and effect, and you can add your own.
- **Lighter on the PC:** it pauses behind fullscreen apps and games, can dim or pause while you're away, and has
  per-monitor OLED care.
- **Optional:** a web page (a dashboard, say) shown over a monitor's wallpaper, and a local control API for scripts.

## What you need

- **Windows 10 or 11** (64-bit).
- **Wallpaper Engine** from Steam: its wallpapers are the library, and scenes use its shared files. It's found
  wherever Steam keeps it. Don't let Wallpaper Engine itself run at the same time, or both draw on the desktop.
- **.NET 9 Desktop Runtime (x64)**, from [dotnet.microsoft.com](https://dotnet.microsoft.com/download/dotnet/9.0).
  Setup tells you if it's missing.
- **WebView2 Runtime**, which Windows 11 already has. On Windows 10, get it from
  [Microsoft](https://developer.microsoft.com/microsoft-edge/webview2/) if wallpapers stay black.
- For lyrics: **Spotify** with **[Spicetify](https://spicetify.app)**.

## Install

1. Unzip `LAIOWallpaper-1.1.0.zip` anywhere.
2. Double-click **`Setup.cmd`**. Or, in a terminal in that folder:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File .\Setup.ps1
   ```
   Add `-Startup` to start it with Windows (also a switch in its settings).

   Typing just `.\Setup.ps1` fails with "not digitally signed": Windows doesn't run PowerShell scripts that came from
   the internet. `Setup.cmd` and the line above run it once without changing that setting.

It installs for your Windows user only, at `%LOCALAPPDATA%\LAIOWallpaper\app`, and adds **LAIOWallpaper** to the Start
menu. The first start opens the **Wallpapers** menu: pick a monitor at the top, then a wallpaper.

Later on, double-click the tray icon (in the taskbar's corner) or use the Start menu entry to open the menu again.
The gear at the top right holds the program settings.

**Updates:** when the program starts and finds a newer version, it downloads, checks and installs it by itself, then
starts again (the wallpapers go away for a few seconds). A version that comes out while it runs is announced in a
notification: click it, the tray menu's **Update to…** or **Update** under Program settings → Updates. Switch off
**Update by itself when the program starts** there to always be asked. Unzipping a new release and running
`Setup.cmd` works too.

## Lyrics from Spotify

1. Set up Spicetify for your Spotify ([its guide](https://spicetify.app/docs/getting-started)).
2. In the unzipped folder, double-click **`extension\install-extension.cmd`**. Spotify restarts with the extension.
3. In the Wallpapers menu, set a scene or video on a monitor, open its **Settings**, choose **Edit text areas…**, and
   add **+ Lyrics** (or a title or artist). Drag it where you want it. **Preview with made-up lyrics** shows how it
   moves without music; **Save** keeps it. The text areas stay with that wallpaper, in playlists too. On a scene they
   can also sit behind its layers and take its effects; on a video they're on top.

The extension only talks to LAIOWallpaper on this PC (`http://127.0.0.1:7651`) and to Spotify for the lyrics.
**Program settings → Spotify and lyrics** shows whether Spotify is sending, and can switch songs off.

Each Spotify update undoes Spicetify, and with it the extension. LAIOWallpaper notices: when Spotify runs without
the extension, it shows a notification and a note in **Program settings → Spotify and lyrics**. Click either, and it
applies Spicetify again for you (`spicetify backup apply`, putting the extension back if it's missing). Spotify
restarts once.

**Translate lyrics in other languages** (off by default) shows translations of lyrics sung in another language,
such as Japanese, Korean or Spanish. Pick the language under **Translate into**, and under **Show** how:
- **Under each word** (the default): each word's own meaning under it, word for word (星が → the stars), moving
  with it. Where a word can mean more than one thing, the meaning that fits its line's translation is picked. This is for lyrics in another script than yours, such as Japanese, Korean, Chinese or Russian.
  Other lyrics, and styles whose words stand in columns or on a ring, show the whole line under the lyrics instead.
- **Under the lyrics:** the whole line's translation, which reads better.

Both are styled to go with each lyrics style. Translations come from Google Translate, which needs no key. Paste a DeepL API key (free at
[deepl.com/pro-api](https://www.deepl.com/pro-api)) to use DeepL instead.

Under **Visual personality**, try **Impact** or **Dream** to see a change right away. **Automatic** learns
from a full play and applies the profile the next time the song plays. Use a lyric area with sound and Beat on.
**Follow the song** also lets the profile influence the choice of styles. The measurements stay on your PC.
You can pause learning, forget the current song, or turn the personality effect off independently.

To take the extension out again, run `extension\install-extension.cmd -Remove` in a terminal.

## What goes online

- **LRCLIB** ([lrclib.net](https://lrclib.net)): to time each word, LAIOWallpaper asks for the song by title, artist
  and length. It also uses LRCLIB to find timed lines for songs whose Spotify lyrics have none. Switch it off under
  **Program settings → Look up when each word is sung**; lines then come in at the song's pace.
- **Spotify's lyrics**: fetched by the extension inside Spotify, with Spotify's own sign-in, as Spotify's lyrics view
  does.
- **Google Translate or DeepL**: only with **Translate lyrics in other languages** on (it's off by default), and only
  for songs whose lyrics are in another language. Each song's lyrics are sent once, and with **Under each word** its
  words one by one as well (a word already translated for another song isn't sent again). The translations stay on
  your PC.
  Google's free endpoint needs no key. DeepL is used instead when you give it your DeepL key.
- **GitHub**: when it starts and then once a day, LAIOWallpaper asks this repository's releases whether a newer
  version is out. A version found at start is downloaded and installed by itself; one found later is only announced
  in the tray until you click **Update**. Under **Program settings → Updates**, **Update by itself when the program
  starts** switches the automatic install off, and **Check for updates** stops asking GitHub at all.
- **Web pages and a song server**: only if you set them up.

Nothing else is sent anywhere. Lyrics and song titles are never written to the log.

## Remove

Double-click **`Uninstall.cmd`**. This removes the program, its Start menu entry and its start-with-Windows entry. Add `-RemoveSettings` to delete the
settings (`%APPDATA%\LAIOWallpaper`) and logs too (in a terminal: `Uninstall.cmd -RemoveSettings`). Windows shows its own wallpaper again.

## Build from source

You need the .NET 9 SDK.

- `tools\install.ps1` builds and installs over a running copy.
- `tools\release.ps1` makes the zip in `dist\`.
- `src\LAIOWallpaper.Host\config.example.json` explains every setting in the config file.
- `docs\lyrics-styles.md` describes the lyric styles, marks and keywords.

## Licence

LAIOWallpaper is released under the MIT licence (see `LICENSE`).

## Credits

Scenes are drawn with WebWallGL (MIT licence; its notice ships in `app\web\vendor\webwallgl\LICENSE`). LAIOWallpaper is
not made by or affiliated with Wallpaper Engine, Steam, Spotify or Spicetify. Workshop wallpapers belong to their
creators and are never included.
