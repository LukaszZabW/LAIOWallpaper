# Fidelity run: every scene in the library, on the host

Date: 2026-12-08. Run on this PC with a test host (its own config, log and data folder) on the MSI monitor (DISPLAY2,
1920×1080). The installed host kept running on the other monitors throughout, so load times include that load.
How to rerun it: [tools/fidelity/README.md](../../tools/fidelity/README.md).

Conditions: WebWallGL 3.2.0 (with the [local patch](../../src/LAIOWallpaper.Host/web/vendor/webwallgl/VERSION.md)),
default quality (no anti-aliasing, particles and effects high), 30 fps, mouse input off, Now Playing off, no sound
playing. Each scene was picked through the Wallpapers menu, so it ran as a fresh pick does. A plain scene runs on its
project's defaults, because WE's saved settings are only copied in with the settings panel's button. A preset runs
with the preset's own values.

## Verdict

**All 170 scenes load and run.** That is 153 Workshop scenes and presets, 1 of your own projects and WE's 16 built-in
projects. No scene failed, timed out or drew black. Most look like their previews. Two host problems turned up and
were fixed during the run (below). The differences that remain are in the renderer, not the host: three in WE's 3D-model
scenes, and four whose cause hasn't been traced.

| Measure | Result |
|---|---|
| Running | 170 of 170 |
| Load time (page found → first frame) | median 329 ms, 90th percentile 699 ms, slowest 1435 ms |
| Frame rate after 10 s | 30 fps in every scene (the cap) |
| Renderer warnings or errors | 13 scenes (after the fixes; 20 before). Their common causes are listed below |
| Black at 10 s | none |

## Fixed during the run

1. **Loose projects couldn't find WE's shared files.** WE's built-in projects and your own (`myprojects`) aren't
   packed into a `scene.pkg`. They name shaders and materials that WE resolves from its own `assets` folder
   (`shaders/genericimage2.frag`, `common_fragment.h`, `materials/particle/smoke/smoke2.tex` and others). The media
   host was a plain folder mapping, so all of those answered 404, and the renderer used its built-in substitutes.
   The 17 loose projects asked for missing files 41 times for `genericimage2.frag` alone.
   **Fix:** for a project without `scene.pkg`, the host answers the media host itself. It serves files from the
   project folder first, then from WE's `assets` folder, and nothing outside those two. Packaged scenes keep the
   folder mapping. After the fix the only 404 left is `smoke2_normal.tex` in `tv4a-got`, a file WE doesn't ship
   either (its file is `smoke2normal.tex`). The same holds behind a web page: Neon Sunset as the Trakt page's
   background had 30 media requests, all 200, with no CORS errors.
   **Visible effect:** smaller than expected. Only Shimmering Particles changed. Its bokeh was all orange and is now
   multi-coloured, closer to the preview, though paler. The other loose scenes look the same as before, because
   WebWallGL's substitutes for these shaders were already close.
   Later (2026-12-09), with WebWallGL's own shader headers back in front of WE's (VERSION.md item 15), it draws
   golden bokeh again. That is what WE itself draws in a test window; the preview image is not what WE renders.
2. **A preset's picture settings weren't applied.** "Eyes black" (3470413879) is a black-and-white preset of a colour
   scene. WE stores its look as `wec_*` picture values (saturation 0 and so on), and the menu ignored them when you
   picked the preset, so it rendered in colour. Picking a wallpaper also kept the previous wallpaper's picture and
   volume. **Fix:** picking a preset applies its picture values, and picking any wallpaper resets the per-wallpaper
   picture, volume and frame rate.

## Still different from Wallpaper Engine

Confirmed by eye against the previews after the fixes:

| Scene | What differs | Likely cause |
|---|---|---|
| Razer Vortex (built-in) | No green Razer logo, and no green/cyan colour cycle: a dark hex vortex | 3D model scene (`models/*.json`) with a tint effect: WebWallGL's model path |
| Arsenal (built-in) | The wooden floor is nearly black; only the pistol and bullets catch light | 3D model lighting |
| Fantastic Car (built-in) | The paint is duller, with weaker reflections | 3D model reflections |
| Audiophile (built-in) | No bars | Audio-driven: no sound was playing during the run, so this is inconclusive |
| Shimmering Particles (built-in) | Pale pastel bokeh, against the preview's saturated pink and purple | Fixed 2026-12-09: golden bokeh like WE's own render (the preview differs from WE); circles about half WE's size |
| Retro (built-in) | A tan background with a dark vignette, against the preview's cream | Not traced. The stripes and halftone dots match |
| Neon Sunset (built-in) | The mountains are solid blue, against the preview's magenta wireframe. The sun and the grid match | Not traced |
| Demon Core (built-in) | The core is a flat, bright orange, against the preview's dark, shaded one | Not traced (3D model?) |

The rest of the low preview scores are not rendering faults. The preview is cropped differently, shows another
moment of an animation, or uses the author's settings rather than the project defaults used here. "Trust Me On That" (3019118699) has strong
camera motion, so any single frame scores low.

## Signals, and how to read them

The analysis ([analyze.py](../../tools/fidelity/analyze.py)) flags a scene for review. A flag is not a verdict.

| Flag | Scenes | What it turned out to mean |
|---|---|---|
| `warnings` | 13 | See the next table. None stopped a scene from drawing |
| `unlike-preview` | 21 | The lowest eighth by similarity to the author's preview (≤ 0.498), so always about 21. The table above lists the real differences found by eye |
| `static` | 18 | No change between two captures 1 s apart. All 18 are still pictures in their previews too (mouse and sound were off, so cursor and audio effects didn't move) |
| `late` | 2 | Mountains (2518584315): the sky brightens slowly. Demon Core: the fire flows. Slow animation in both, not late loading |

Renderer warnings, by how many scenes show each:

| Warning (WebWallGL's own text, translated) | Scenes | Meaning |
|---|---|---|
| `[S4]` projection not explicitly orthographic: skip the layer footprint model, fall back to the global tier | 8 | A performance-tier choice. Nothing visible |
| Scripts disabled: skipped 1 | 1 (Gothic, 3441177664) | WebWallGL skipped one SceneScript. The host doesn't turn scripts off, and the cause hasn't been traced |
| Font failed to load `fonts/Herculanum-Regular.ttf` (fell back to sans-serif) | 1 (Avatar, 2987718139) | A macOS font that isn't in the project or in WE's assets. WE falls back too |
| Animation link has a dangling parent (made independent): color → radius | 1 (Mountains) | An animation link the renderer ignores |
| Text clipped by the canvas: `label_coins`, `label_top` | 1 (Dino Run, built-in) | The score labels overflow their text box |

## What the run doesn't cover

- **Mouse and sound.** Cursor effects, parallax and audio visualisers were off. Audio-reactive scenes need a run
  with music playing.
- **Side-by-side with WE.** The comparison is with the authors' previews, not with WE's own output on this PC. Only
  Jinx has been measured against WE pixel by pixel (see the patch note above).
- **Web and video wallpapers.** Only scenes and presets were run.
