# Provence (Workshop 3771397959): package analysis

Done on 2026-12-08 with a small parser written for this investigation (not RePKG or any third-party tool). Everything here comes from reading the bytes in
`C:\Program Files (x86)\Steam\steamapps\workshop\content\431960\3771397959\scene.pkg`
and comparing them with the local Wallpaper Engine 2.8.42 install. **Verified** means it was read from the file. **Inferred** means it is an interpretation of what was read. Nothing was rendered.

## Container

| Property | Value | Status |
|---|---|---|
| Magic | `PKGV0024` | Verified |
| Entries | 92 | Verified |
| Size | 367,195,293 bytes | Verified |
| Header layout | `u32 len + "PKGVxxxx"`, `u32 count`, then `count ×` (`u32 len + path`, `u32 offset`, `u32 size`), then data | Verified. The same 20-line parser read all 23 PKG versions found in your library (PKGV0001 to PKGV0024), so the container format itself has not changed in a way that matters. |

### What the 367 MB is actually made of

| Type | Files | Size | Notes |
|---|---|---|---|
| `.mp3` | 3 | **356.4 MB (97%)** | One 259 MB "Coffee in a Cozy Summer Garden" ambience file, an 86 MB one-hour cicada recording, and the 10.7 MB "Summer Breeze" music track |
| `.tex` | 23 | 10.5 MB | Textures |
| `.json` | 47 | 0.08 MB | Scene, models, materials, effects, particles |
| `.frag` / `.vert` | 8 / 8 | 0.03 MB | Shaders |
| `.mdl` | 1 | 0.14 MB | Puppet mesh, skeleton and animation |
| `.otf` | 2 | 0.04 MB | Quicksand-Bold, Anurati-Regular |

**Implication.** This is not a "367 MB 4K scene". It is roughly 11 MB of graphics plus 356 MB of looping audio. Any renderer that reads the whole package into memory, and then copies each audio file into a Blob, will hold 700 MB or more of RAM for this one wallpaper. The fix is to extract the package once to a cache folder and stream the audio from disk.

## Textures (all `TEXV0005` / `TEXI0001`)

| Texture | Format | Image size | Container |
|---|---|---|---|
| `Fond2` (background) | DXT5 (fmt 4) | 3870×2160 (padded to 3904×2176) | TEXB0004 |
| `Fille` (character) | RGBA8888 (fmt 0) | 1853×1328 | TEXB0004 |
| `Gemini_Generated_Image…` (foreground foliage) | DXT5 | 673×371 | TEXB0004 |
| 12× `masks/*` (foliagesway, reflection, waterwaves, opacity, shake) | R8 (fmt 9) / RG88 (fmt 8) | 926×664 to 1935×1080 | TEXB0004 |
| Particle and lens-flare sprites (`workshop/2820123291`, `2888067659`, `2188505192`) | RGBA8888 | 50×50 to 512×512 | TEXB0003 |

There is no video texture, no BC7 and no sprite sheet. Every format here is a common, well-supported case: DXT5, RGBA8888, R8 and RG88.

## Scene: 30 objects (claim confirmed)

The orthographic projection is 3840×2160. The camera is a fixed 2D camera.

| # | Object | Kind | What it uses |
|---|---|---|---|
| 31 | Fond2 | image | **foliagesway ×3**, **reflection ×2** |
| 161 | Solide | image (`models/util/solidlayer.json`, **a built-in WE asset**) | opacity |
| 28 | Fille | image + **puppet** (`Fille_puppet.mdl`, animation layer 586) | **waterwaves ×3**, opacity, **shake** |
| 32, 35, 244 | 3 sounds | sound, loop | Volume bound to user properties `cicadas`, `birdssummerambiance`, `summerbreeze` |
| 44, 45 | Foreground foliage ×2 | image | blurprecise, foliagesway, **parallaxDepth 1.1** |
| 86, 93 | Feuilles 3 ×2 | particle (`leaves3`) | **Hidden by default** (`fallingleaves = false`) |
| 98, 110 | wind-blur / wind-sharp | particle | **`ropetrail` renderer**, turbulence |
| 122, 278 | Wind particles ×2 | particle | sprite, turbulence |
| 157, 822, 214, 215 | Leaves and leaf shadows ×4 | image | **Keyframe animation** on origin/scale, twirl |
| 274, 279 | Lens flares ×2 | image | parallaxDepth 2 and 10 |
| 263, 268, 271, 275 | Bokeh hex/circle ×4 | particle, with a parent/child hierarchy | sprite |
| 168, 169 | Black bars ×2 | solidlayer | Bound to user property |
| 228 | Vignette | solidlayer | opacity |
| 151, 162, 172 | Clock / Day / Date | **text + SceneScript** | Custom fonts, blur. **Hidden by default** (`clockdayq = false`; Day and Date are children of Clock) |

Scene-wide settings (`general`):
- `cameraparallax: true` (amount 0.02, mouse influence 0.5)
- `camerashake` bound to a user property
- `bloom: false`, `hdr: false`
- Clear colour enabled

### Checking the preliminary list against the file

| Claimed | Result |
|---|---|
| JSON scene definitions | ✅ Verified |
| Textures | ✅ Verified (23) |
| **Custom shaders** | ⚠️ **Mostly wrong.** All 14 packaged effect shaders are **identical (ignoring line endings)** to the stock shaders in `wallpaper_engine/assets/effects/*/shaders`. The one "workshop" blur differs from stock by a single line. They are stock effects bundled into the package, not hand-written shaders, which makes them much easier to support. |
| Particle systems | ✅ Verified: 10 systems, including `ropetrail`. Bokeh Cir is attached to Bokeh Hex through the scene's object hierarchy (`parent`). The only particle-level child system is `leaves3` → `leaves3b` (falling leaves, off by default) |
| Puppet animations | ✅ Verified: **`MDLV0023` + `MDLS0004` + `MDLA0006`**. This is the newest puppet format, and **Provence is the only wallpaper in your 152-scene library that uses it.** |
| Audio files | ✅ Verified (3 MP3s, 97% of the package) |
| Fonts | ✅ Verified (2 OTF) |
| Mouse parallax | ✅ Verified (`cameraparallax`, plus `parallaxDepth` on 4 layers) |
| Animated vegetation | ✅ Verified (`foliagesway` with masks) |
| **Water reflections and waves** | ❌ **Probably a misreading of the effect names.** The preview GIF shows a girl lying on a car's boot under trees. There is no water in the scene. `waterwaves` is applied to the *character*, almost certainly for hair or dress ripple. `reflection` is applied to the background, most likely for glints on the car paint. |
| Clock and date widgets | ✅ Verified, but **turned off by default** |

### Dependencies outside the package (from the WE install)

The package is **not self-contained**. Rendering it exactly requires these files from Wallpaper Engine's proprietary `assets` folder:
- shaders `genericimage2`, `genericimage4`, `genericparticle`
- `models/util/solidlayer.json`
- particle textures `particle/nature/leaves3`, `particle/nature/leaves5`, `particle/debris/debris1`

The `shaders/blobsSM40/*.dxs` files next to the package are WE's compiled Direct3D bytecode cache (`SHDV0069` + `DXBC`). They are useless to any non-D3D renderer and can be ignored.

### Two difficulty levels

- **Default look:** image layers with 7 stock effects, puppet animation, sprite and ropetrail particles, keyframes, parallax, camera shake and 3 looping sounds. **No text, fonts or SceneScript are needed.**
- **All options on:** adds falling-leaf particles that use built-in textures, plus the clock/day/date text driven by SceneScript.

## Your Workshop library (174 items, surveyed the same way)

- Types: 152 scene, 15 video, 5 web, 2 untyped.
- PKG versions span PKGV0001 to PKGV0024. The container is not the hard part.
- Puppets: 5 scenes. MDL versions MDLV0013/0017/0019/0023. **Provence is the only MDLV0023.**
- Scene features:

| Feature | Scenes |
|---|---|
| SceneScript | 36 |
| Text layers | ~30 |
| Sound | ~62 |
| Compose/fullscreen layers | ~28 |
| `ropetrail` | ~21 |
| `spritetrail` | ~44 |
| Bloom | 19 |
| Camera parallax | 14 |
| Camera shake | 5 |
| HDR | 2 |
| Lights | ~3 |

  The `~` counts come from string matching and are approximate. The others come from parsing the JSON.
- Texture formats across the library: RGBA8888 (991), R8 (229), RG88 (57), DXT5 (19), DXT1 (4), DXT3 (1). There is no BC7, and TEXB0004 video containers are rare (64 textures).
- Audio-reactive usage: see the shader survey below (61 shader files read `g_AudioSpectrum`).

## Shaders and effects across the whole WE install (survey 2)

**Scope.**
- All 152 Workshop scene packages.
- The 16 loose-folder default projects shipped with WE (`projects/defaultprojects`).
- Your own scene `projects/myprojects/tv4a-got`.

That is 169 scenes in total. Every shader file was compared against all 488 stock shader files in `wallpaper_engine/assets`, ignoring line endings and trailing whitespace. Everything in this section is [V] unless marked.

**There are no other `.pkg` files anywhere in the WE install.** The default projects are loose folders containing `scene.json`, `materials/`, `models/` and `scripts/`. Two web projects are wrapped in a pkg-less folder too.

### What the scenes are built from

| Object type | Count across 169 scenes |
|---|---|
| Image layers | 911 |
| Particle systems | 846 |
| Text layers | 188 |
| Sound objects | 86 |
| Standalone 3D model objects | 29, in 9 scenes |
| Lights | 9 |
| Other | 5 |

Geometry shaders: none, in any scene.

### Effects

- WE ships **46 stock effects**. The library uses **67 distinct effects**: the stock ones plus **31 Workshop-authored effects**, found in **29 scenes**.
- The top 12 effects are all stock and cover most of what you'd see:

| Effect | Scenes using it |
|---|---|
| waterwaves | 55 |
| waterripple | 48 |
| shake | 47 |
| pulse | 41 |
| waterflow | 37 |
| godrays | 35 |
| foliagesway | 25 |
| shine | 24 |
| opacity | 16 |
| clouds | 15 |
| tint | 14 |
| blur | 12 |

- The most common Workshop effects:

| Workshop effect | Scenes using it | Note |
|---|---|---|
| **Simple_Audio_Bars** | **11** | Audio-reactive |
| blurprecise variant | 9 | |
| dot_matrix_mobile_fix | 4 | |
| waterripple / opacity variants | 4 each | |
| crt_scan_line | 3 | |
| bokeh_blur | 3 | |

### The important finding: packages freeze shaders at publish time

- Of 1,592 shader files inside scenes, **726 are identical to today's stock files**.
- **737 share a stock file's name but differ.** These are *older versions of stock effects* captured when the wallpaper was published. One example is `waterwaves.frag` in Workshop item 1436122087 (PKGV0022): its uniforms, combos and `#include`s differ from the current stock version in 85 lines.
  - 45 scenes carry their own variant of waterwaves.
  - 43 carry a variant of waterripple.
  - 40 carry a variant of pulse.
- **Only 129 files are genuinely new shaders.** They sit in **17 of your 152 Workshop scenes (11%)** and in 12 of the 16 default projects. Ricepod has the most (12 files), followed by:
  - Avatar: The Last Airbender (2987718139): 11
  - Witcher 4 Ciri (3383485185): 8
  - Ghost of Tsushima (3579005074): 8

**Why this matters for choosing a renderer.**
- A renderer **must compile the shader copy inside each package** rather than substitute a hand-written "native" version of each effect. Hand-written versions would break on the hundreds of frozen older variants.
- Both WebWallGL and OWE translate the package's own shader files [P]. WebWallGL also has per-effect patches for waterwaves, shake, foliagesway and blur [V, earlier source read]. Those patches only help if they still fit the older variants, which is [U] until tested.
- The generic built-in shaders (`genericimage*`, `genericparticle`) come from WE's `assets`, not from packages. WebWallGL reimplements those natively, and that is a different risk.

### Shader constructs a translator has to handle

Counts of files containing each construct, across the 866 non-identical shader files:

| Construct | Files |
|---|---|
| `g_Time` | 375 |
| HLSL-style `mul()` | 250 |
| Fixed-size arrays | 137 |
| Loops | 119 |
| **`g_AudioSpectrum`** (audio-reactive) | **61** |
| `texSample2DLod` | 16 |
| Derivatives (`ddx`/`fwidth`) | 11 |
| Mouse position (`g_PointerPosition`) | 11 |
| `inverse`/`transpose` | 9 |

Most of this is ordinary for a GLSL ES 3.0 target. `mul()` and the `texSample*` macros are what WE's dialect translation exists for.

### Representative test set for the spikes

| Why it's in the set | Item |
|---|---|
| Newest puppet format, worst case | Provence 3771397959 (PKGV0024) |
| Most custom shaders, plus a heavy SceneScript day/night cycle (32 scripts) | Avatar: The Last Airbender 2987718139 (PKGV0021) |
| Audio bars (needs system audio input) | Jinx with gemstone 2745810856 (PKGV0024); Harvest 2242785975 (PKGV0013) |
| SceneScript-heavy | Pixels 3122339805 (PKGV0022, 49 scripts) |
| Lights | Stranded 2582757782 (PKGV0022) |
| Oldest format (PKGV0001, possibly 3D models) | Neutron Star 1311951951; 4K Cloudy forest 1269545194 |
| Loose folder (no pkg) with 12 custom shader files | WE default project Ricepod |

## How Trakt Revampt runs in Wallpaper Engine today

The active WE web wallpaper is `projects/myprojects/trakt-live-updat/index-redirect.html`. It is a 40-line page that pings `http://<LAIOServer LAN IP>:6060` and calls `location.replace()` once the server answers. It does **not** use Wallpaper Engine's JavaScript API.
- The older `trakt-background` project registers `wallpaperPropertyListener`, but only for the scheme colour.
- **Conclusion: Trakt Revampt needs zero changes.** Any host that points a Chromium view at that URL reproduces today's setup.
