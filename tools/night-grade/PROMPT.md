# Handoff: night version of the "Mikasa Rain" wallpaper

You are continuing work on a **night version of a Wallpaper Engine scene**. The night version was made by
regrading the scene's background picture and changing a few effect colours in its scene.json. It works, and its
look has been approved in direction ("real night, not just darker"). **Your job is to improve how it looks.** Read
everything below before you change anything.

## Context

- **LAIOWallpaper** (repo `C:\GitHubPrivate\LAIOWallpaper`) is the user's own wallpaper host. It renders Wallpaper
  Engine (WE) scenes in WebView2 with a bundled WebGL renderer (WebWallGL) and reads WE's library from disk. It can
  load packed scenes (`scene.pkg`) and loose project folders (`scene.json` next to its files).
- **Original:** Workshop item 2388252422, "Mikasa Rain - Attack On Titan Final Season", at
  `C:\Program Files (x86)\Steam\steamapps\workshop\content\431960\2388252422`. **Never modify this folder.**
  The user's installed host shows it as the background of monitor XMI27B2.
- **Night copy (the deliverable):**
  `C:\Program Files (x86)\Steam\steamapps\common\wallpaper_engine\projects\myprojects\mikasa_rain_night`.
  This is a loose WE project. It appears in LAIOWallpaper's Wallpapers menu under "My projects" as
  "Mikasa Rain (Night) - Attack On Titan Final Season". WE's editor can open it too.
- **Scripts** are in `C:\GitHubPrivate\LAIOWallpaper\tools\night-grade\`: `pkg.py`, `tex.py`, `grade2.py`,
  `test-host-config.json`. They are not committed. Commit nothing unless the user asks.
- The art belongs to the Workshop author. Keep extracted pictures and captures out of git and don't publish them.

## The scene (from its scene.json)

Camera: 3834×2156 orthographic. Objects, in order:

1. **"Screenshot 1"**: the whole picture. Material `materials/Screenshot 1.json` uses shader `genericimage2`
   with texture `materials/Screenshot 1.tex`. Mikasa crouches by a gravestone in the rain. A blurred tree is on the
   left, blurred gravestones are behind her, and the original sky is grey and overcast. The picture has four
   effects:
   - `clouds`: blend mode 0, so `mix(albedo, cloudColor, cloud*mask)`. It paints drifting clouds over the sky
     through mask `masks/clouds_mask_…`. Uniforms: `colorstart`, `colorend`. Toggled by user property `clouds`.
   - `pulse`: the "background lightning". It is audio-driven (`AUDIOPROCESSING` 3: the bass band, both channels,
     `audioamount` 0.5, so the pulse peaks at 0.5). Blend mode 9 is add, so the result is
     `A*tintlow + pulse*A*tinthigh`, and the flash peaks at `A*(1 + 0.5*tinthigh)`. It uses mask
     `masks/pulse_mask_…` (the sky plus the gaps between the far gravestones). Toggled by `backgroundlightning`.
     It reacts to **any** system audio, music included.
   - `waterripple`: rain ripples on the gravestone and arm, through `masks/waterripple_mask_…`.
   - `shake`: hidden.
2. Three "Rain perspective" particle systems (`particles/presets/rainperspective.json`). They draw additive
   white drops with no colour initializer.
3. Two "Rain sliding over glass" systems and one "Rain drips hit the glass" system
   (`particles/workshop/2098184293/…`, toggled by `raindropsonglass`). Two textures have CJK names
   (`未标题-1.tex`, `未标题-2.tex`), so copy files with Unicode-safe tools.
4. A rain-and-thunder MP3 loop.

`project.json` has the bool properties `raindropsonglass`, `clouds` and `backgroundlightning`, plus
`schemecolor`. scene.json binds to them, so keep them.

## File formats (verified)

- **scene.pkg**: a length-prefixed version string (`PKGV0012`), a uint32 entry count, then per entry a
  length-prefixed name, a uint32 offset and a uint32 size, then the data. Use `pkg.py unpack <pkg> <dir>`. Its
  `pack()` writes `PKGV0001` in sorted order. Pass the original version and keep the original order if you ever
  repack; the loose folder doesn't need repacking.
- **.tex** (this scene's): `TEXV0005`, `TEXI0001`, then 7 uint32s (format 0, flags 2, texture 4096×4096,
  image 3834×2156, …) in the first 46 bytes. Then `TEXB0003`, an image count of 1, FreeImage format 13 (PNG), a mip
  count of 7, and per mip `w,h,0,0,size` followed by a **PNG** (RGB). The mips are 3834×2156, 1917×1078, 958×539,
  479×269, 239×134, 119×67 and 59×33.
  - `tex.read_mips()` and `tex.write_tex()` round-trip the original byte-for-byte (checked).
  - When writing new pixels: keep the 46-byte header, write all 7 mips at exactly those sizes, use RGB PNG.
  - The masks are the same container: a 1917×1078 PNG inside a 2048 texture.

## What was done

**scene.json in the night copy** (text edits; the rest is untouched):
- `clearcolor` "0.7 0.7 0.7" → "0.05 0.06 0.08"
- clouds `colorstart` → "0.19 0.24 0.34", `colorend` → "0.22 0.265 0.37". They were light grey-blue; they would
  have repainted daytime clouds over the night sky.
- pulse: added `"tinthigh" : "1.6 1.7 2.0"`, for a cool lightning flash of about 1.8–2× at peak. 3.5–4.5 flashed
  to near daylight on every music beat.

**project.json:**
- New title and description.
- `workshopid` and `workshopurl` removed.
- `visibility` private, `preview.jpg` (a 640×360 still), a darker `schemecolor`.

**The picture: `grade2.py <dir>`.** `<dir>` must contain `orig_bg.png` (mip 0 of the original
Screenshot 1.tex) and `mask_clouds.png`, `mask_pulse.png` and `mask_waterripple.png` (mip 0 of the three masks).
The script writes `night2_bg.png` plus preview crops. It works in linear light (gamma 2.2):

1. **Tone curve.** Darks fall about 4×, bright sky about 9×, plus extra crushing of deep blacks.
2. **Leg guard.** A hand-placed soft ellipse round Mikasa's lit leg and arms keeps their highlights brighter.
   The guard uses the same curve in the darks, so it has no edge.
3. **Night colour ramp by output brightness.** Indigo shadows, steel-blue mids, pale cyan highlights. 24% of the
   original hue is kept. The result is renormalised so brightness comes only from the tone curve.
4. **Sky.** A brightness-only weight blends to a saturated deep blue that keeps the cloud texture. It is lighter
   towards the horizon.
5. **Procedural moon.** Disc and halo at (0.63 W, 0.075 H), radius 0.02 W, between the tree and the gravestone,
   veiled by the original cloud texture. It is gated to sky pixels (brightness × sky masks), so it sits behind her
   hair. The moving clouds effect drifts over it at runtime, which looks good.
6. **Moon key light.** Pixels near the moon (head, shoulders, gravestone top) get up to 1.7×.
7. **Thin moonlit rim.** Applied where foreground meets sky, only near the moon.
8. **Wet highlights.** A small-radius high-pass, applied off-sky only, tinted cyan.
9. **Vignette.**

The resulting PNG goes into `materials/Screenshot 1.tex` as 7 mips (resized with cv2 INTER_AREA, PNG level 9).

### Lessons

- **Halos.** A first version built the sky from the masks, which are half-res and soft, and left halos. The cause
  was that mid-bright edge pixels came out *brighter* than the sky beside them. It is now fixed by
  - making the sky weight depend on brightness only, and
  - restricting the high-pass "wet highlight" term to sharp, non-sky detail. Otherwise the bright side of every
    soft edge lights up.

  Check any new pass by sampling pixel rows across the tree edge (around y=560, x=1500–1760 at full res) and
  viewing 100% crops, not just a 1280 thumbnail.
- **Foreground detection by sharpness fails.** The flat cel shading on her coat measures no sharper than the
  blurred background gravestones. There is **no reliable foreground/depth matte**. That is the main thing
  blocking better relighting.
- **Wide light wrap and depth haze looked bad** (glowing outlines, a foggy flat image) and were removed.

## How to check a change: render in LAIOWallpaper, not just the PNG

The user's installed host runs from `%LOCALAPPDATA%\LAIOWallpaper\app` and covers monitors XMI27B2 and LEN66D6.
**Don't touch it or its config** (`%APPDATA%\LAIOWallpaper\config.json`). Monitor **MSI1462** (DISPLAY2,
1920×1080) is free for a separate test host.

1. Start a test host. Use `tools/night-grade/test-host-config.json`, which shows the night project on MSI1462 with
   input off. Give it its own log and data folder, and enable DevTools on port 9333:
   ```bash
   cd src/LAIOWallpaper.Host/bin/Release/net9.0-windows10.0.19041.0
   WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333 ./LAIOWallpaper.exe \
     --config <test-host-config.json> --log <scratch>/host.log --data <scratch>/wv2 --devtools --menu
   ```
2. Capture frames:
   ```bash
   node tools/fidelity/run.mjs --out <scratch>/cap --monitor MSI1462 --log <scratch>/host.log \
     --only "1:mikasa_rain_night,0:2388252422" --again
   ```
   This writes 3 JPEGs per scene (3 s, 4 s, 10 s) to `<out>/img/` and errors and fps to `results.jsonl`. The last
   run had 30 fps, no exceptions and no failed requests. The original logs a harmless 404 for a loose
   `scene.json` probe.
3. Stop **only** the test host. Its command line contains your scratch path; find the PID with
   `Get-CimInstance Win32_Process`. Leave the two processes running from `%LOCALAPPDATA%` alone.

## Not tested

- The lightning with real audio playing. The test stream was simulated.
- Wallpaper Engine itself.
- The installed build of the host. Testing used the repo's Release build.

## Ideas to improve (pick by impact; ask the user before big art changes)

1. **A real foreground matte.** Make an alpha matte for Mikasa and the near gravestone, with a segmentation model
   (e.g. SAM or rembg) or by hand. It would allow:
   - a proper moonlit rim along the whole silhouette,
   - depth haze or mist on the background gravestones and tree only,
   - separate grading of foreground and background,
   - replacing the hand-placed leg ellipse.
2. **A better moon.**
   - A textured or slightly crescent disc instead of a flat procedural one.
   - Or move it to its **own image layer** above the background and under the clouds effect, so it can be
     toggled, positioned and given glow without re-baking. Scene `bloom`/`hdr` are currently off.
3. **More directional moonlight.** Light from the moon's direction on the gravestone's left face, her hair top and
   her shoulders, using a matte or a normal estimate.
4. **Rain.** Add a colorrandom or colour initializer, or lower the alpha, for slightly cool, moonlit drops.
   Judge in a rendered frame: it is additive on a dark background.
5. **Lightning.** Verify with real audio. Consider making each flash brief and cool-white, and lighting the whole
   scene a little, not just the sky mask. That would need a second pulse effect with a wider mask.
6. **A warm accent** (a distant lantern or window glow) for contrast. This changes the content, so ask the user
   first.
7. **A "night" toggle instead of a separate project.** Possibly a user property that switches between the day and
   night textures.

Keep the user informed in short plain updates. Show before/after renders. The look is their call.
