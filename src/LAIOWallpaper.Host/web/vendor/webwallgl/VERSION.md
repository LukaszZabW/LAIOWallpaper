WebWallGL 3.2.0 from npm (`npm pack webwallgl@3.2.0`), MIT licence (see LICENSE).
Only the browser global build is vendored. Update by replacing webwallgl.global.min.js and this note, then re-apply the
local patch below (a find → replace on the minified file; minified names may differ in a new version).

## Local patch (2026-12-08)

**Text brightness above 1.** WE draws a (non-HDR) text layer in its own colour: Jinx's clock (Workshop 2745810856,
colour 0.38 0.45 1, `brightness` 2.39) is exactly that colour in WE (100,117,255 measured). WebWallGL multiplied the
colour by the brightness and clipped, so blue turned near-white (228,253,255). Brightness below 1 still dims.

`c=n.brightness!==void 0?n.brightness:1;t.font=n.font;` → `c=n.brightness!==void 0?Math.min(1,n.brightness):1;t.font=n.font;`

Checked before/after on Jinx (alone and behind the Trakt page), Neutron Star (1311951951), A Lonely Winter
(1851524277), Snow (2084207616) and Provence (3771397959).

## Local patch: particle turbulence (2026-12-08, not yet released)

Measured on Jinx (2745810856): WE on the Lenovo against the test host on the MSI, both 1920×1080 and 30 fps. Each side
was recorded in 6 s clips, with every ember tracked frame to frame (four clips each). Jinx's blue embers use
`turbulentvelocityrandom` (offset −0.5, scale 0.1, no speeds) and a `turbulence` operator (x only, speed 100–150).

| | WE | Before | After |
|---|---|---|---|
| Rise (px/s, up) | 35 | 0 (embers stayed in a band at the bottom) | 35 |
| Speed along the path (px/s) | 47 | 28, back and forth | 50 |
| Lean right of vertical | 28° (23–32° per clip) | sideways only | 17° (6–34° per clip) |
| Sideways push, RMS (px/s²) | 5.8 | — | 13.1 |

1. **`turbulentvelocityrandom` defaults and direction.** WebWallGL defaulted the speed to 0–0, so a file without
   `speedmin`/`speedmax` gave no velocity at all. It also used a raw noise vector as the direction. Every open
   reimplementation (OWE, wsr, wpe-core, MirageWallpaper) agrees on WE's defaults: speed 100–250, scale 1, phase max
   0.1, timescale 1, forward (0, 1, 0). The direction is `forward` turned by `offset` plus the noise angle × `scale`/2.
   That predicts Jinx's measured lean (29° from offset −0.5, ± 9°) and speed.
   - Defaults:
     `scale:Ee(a.scale,.1),…speedMin:Ee(a.speedmin,0),speedMax:Ee(a.speedmax,0),phaseMax:Ee(a.phasemax,0),timeScale:Ee(a.timescale,0),`
     → `scale:Ee(a.scale,1),…speedMin:Ee(a.speedmin,100),speedMax:Ee(a.speedmax,250),phaseMax:Ee(a.phasemax,.1),timeScale:Ee(a.timescale,1),forward:en(a.forward,[0,1,0]),`
   - Direction: `g=rh(s.x*f.scale+f.offset,…);s.vx+=g[0]*m,…` → `g=rh(s.x*.1,s.y*.1,…),tvF=f.forward,tvA=Math.atan2(…)*Math.max(f.scale*.5,0)+f.offset,…;s.vx+=(tvF[0]*tvC-tvF[1]*tvS)*m,…`
2. **`turbulence` operator.** WebWallGL added each particle's random phase to the noise coordinate unscaled, so each
   particle got an unrelated, almost fixed push. The embers flew in straight lines at scattered angles. The
   reimplementations add the phase plus time × timescale to the position and scale the sum. Neighbours are then pushed
   alike, and the field drifts. The default timescale for flat scenes is 20; Jinx doesn't set one.
   - `const a=c.timeScale||1,l=rh(e.bx*c.scale,e.by*c.scale,this.simTime*c.scale*a+e.turbPhase,…)`
     → `const a=e.turbPhase+this.simTime*c.timeScale,l=rh((e.bx+a)*c.scale,(e.by+a)*c.scale,(e.bz+a)*c.scale,…)`
   - `timeScale:Ee(a.timescale,1)` → `timeScale:Ee(a.timescale,20)` (turbulence only)
3. **The speed override scales turbulence too**, as it scales the other velocities (OWE does the same):
   `s.turbSpeed=_n(f.speedMin,f.speedMax),` → `s.turbSpeed=_n(f.speedMin,f.speedMax)*l,`

4. **`alphafade` defaults (fog that "teleports").** Jinx's fog (`fog1`) is a handful of huge sprites, 1,100–2,500 px
   on screen, each living 3–5 s, with an `alphafade` that sets no times. WebWallGL defaulted to fade-in 0.1 and
   fade-out 0.9, so each fog patch appeared and vanished in about 0.4 s. WE's defaults (OWE and wpe-core agree) are
   0.5 and 0.5: a slow swell over the sprite's whole life. Both read the values the same way, as fractions of the
   lifetime; only the defaults differed. Measured on 1/4-scale frames blurred to fog alone: the typical largest
   one-frame change in a 40 px block was 0.39–0.48 grey levels before, 0.29–0.34 after, and 0.27 in WE.
   - `this.ops.alphaFade={fadeIn:Ee(a.fadeintime,.1),fadeOut:Ee(a.fadeouttime,.9)}` → `…(a.fadeintime,.5),fadeOut:Ee(a.fadeouttime,.5)}`

5. **`sizechange` end value defaults to 0**, as in OWE and wpe-core (WebWallGL: 1, no change). Jinx's embers
   (`starttime` 0.7, nothing else) now shrink away over the last 30% of their life, as WE's do.
   - `startValue:Ee(a.startvalue,1),endValue:Ee(a.endvalue,1)}` → `startValue:Ee(a.startvalue,1),endValue:Ee(a.endvalue,0)}` (sizechange)

### Ember size and colour (2026-12-08)

Measured with test scenes run in WE (`-playInWindow`, captured with PrintWindow) and in the test host (screencast as
PNG). Sizes that matched WE, and were left alone: a plain sprite, the layer's object scale (2× scale draws a 2× dot in
WE too), the override `size` on its own, and `sizerandom` (uniform in both).

6. **`sizechange` applies the instance size override again.** WE multiplies the size override in at birth and again in
   each `sizechange` ramp. WallpaperMachine's parity test pins this (size 40, override 3, two ramps of 0.5:
   40 × 3 × (0.5 × 3)² = 270). Jinx's embers (override 0.55) are drawn at 0.30 of their file size in WE, not 0.55.
   - `s*=c.startValue+(c.endValue-c.startValue)*l}` → `s*=(c.startValue+(c.endValue-c.startValue)*l)*(this._ov.size||1)}`
   - Checked in WE: size 100 with override 0.5 drew 49.9 with no ramp, 24.9 with one, 11.9 with two. WebWallGL keeps
     only the last `sizechange` of a file, so two ramps still draw 25 here. 299 layers in 29 scenes have a size
     override and a `sizechange`.
7. **A colour override tints a particle file's own colours instead of replacing them.** When the file has a
   `colorrandom`, WE shifts each particle's colour in HSV by (override − the file's middle colour). In a scene older than
   version 5 it then multiplies by the override. WebWallGL replaced the colour. In WE, Jinx's static embers measured
   red 12–13, green 47–90 (one value per particle) and blue 255. The rule predicts 12, 44–97 and 255. The same scene
   saved as version 5 measured red 52–58, green 87–163 in WE: shifted, not multiplied. A file with no colour of its
   own still takes the override as its colour. In the library, 481 particle layers in 69 scenes have a colour override
   on a `colorrandom` file. Only Ghost of Tsushima and tv4a-got are version 5.
   - New method `_laioTint(s,c)` after `reapplyOverride(){this._applyOverride()}`; the spawn's
     `if(this._ov.color&&(s.baseR=this._ov.color[0],…),s.r=s.baseR` → `if(this._laioTint(s,a.color),s.r=s.baseR`
   - The scene version reaches the particle system:
     `V=new _o.ParticleSystem(Re.gl,H,R,P);` → `…;V.laioSceneVersion=Number(ce&&ce.version)||0;` (`ce` is the parsed
     scene.json)
   - Only `colorrandom` is handled. WE also shifts `hsvcolorrandom`, `colorlist` and `colorchange` colours
     (WallpaperMachine), which WebWallGL still replaces.
8. **The box emitter's `directions` scales the spawn box**, as in every reimplementation. Jinx's ember emitter
   (`directions` 1 0.1 0) spawns in a thin band in WE; WebWallGL used the whole 512×256 box.
   - `const f=e.distanceMax||[0,0,0],h=e.distanceMin;s.x=c[0]+_n(-f[0],f[0])+(h?h[0]:0),…` →
     `…,d=e.directions||[1,1,1];s.x=c[0]+(_n(-f[0],f[0])+(h?h[0]:0))*d[0],…` (same for y and z)
9. **No invented fade.** A particle file with neither `alphafade` nor `alphachange` was faded in over the first 10% of
   each particle's life and out over the last 15%. WE doesn't fade those: a test particle living 1000 s was at full
   brightness after 12 s in WE and at 12% here. Jinx's rain is such a file, which fits WE showing more, brighter
   streaks (see below). 52 layers in 28 scenes.
   - `else!i.alphaChange&&!this.ropeRenderer&&(r<.1?o*=r/.1:r>.85&&(o*=(1-r)/.15));if(i.alphaChange)` → `if(i.alphaChange)`

Jinx's embers, WE against the test host (width at half the blue contrast, quartiles in brackets):

| | WE | Before 6–8 | After 6–8 |
|---|---|---|---|
| Width | 4.5 px [3.0 … 6.3] | 7.4 px [5.4 … 9.7] | 5.0 px [3.9 … 6.4] |
| Brightest pixel | 139 | 178 | 144 |
| Blue contrast | 127 | 74 | 110 |

Checked against WE itself (WE in a `-playInWindow` test window, the test host before and after 6–9, one frame each)
on LUNA (2538824307), Shining Stars (2465494225), Arcane Ekko Jinx (3373497063), The River (2314514188), Sealed
(2504353624), Ghost of Tsushima (3579005074, version 5), tv4a-got (version 5) and Freedom (3095386366):
- **LUNA:** the stars were large white sparkles and are now small points, as in WE (size override × `sizechange`).
- **Unchanged within frame-to-frame noise:** the rest.
- **tv4a-got:** its smoke columns are dark in WE and square brownish puffs here, before and after. That's the scene's
  own smoke material (it names a normal map WE doesn't ship either), not these patches.

**Measuring colour:** the screencast returns the MSI's display colour space, not the page's sRGB values. A swatch of
(0, 0, 255) reads (0, 68, 245), and (10, 60, 217) reads (2, 80, 209). WE's window capture is raw. Compare colours
by painting WE's values into the page as swatches and reading them back the same way. The earlier "paler"
numbers were partly this, and the JPEG screencast also halved the chroma resolution (WE's frames re-encoded the same
way: 4.5 → 5.9 px). `--force-color-profile=srgb` on the test host made the swatches read back black; not pursued.

Tried before the above and dropped: sprite size without the object scale (WE does scale sprites with the layer) and
no mipmaps for single-level textures (no change).

The gem flare ("Magic sparkle", size 0.9, colour override, `sizechange`) is now blue like WE's instead of whitish
(it was listed as several times brighter and whiter). Its area above 200 is close: 501 px against WE's 575 (before: 641).

**Still different:** the sideways push is about 2.3× WE's. That swings the lean from clip to clip, where WE's stays
near 28°. The cause hasn't been found. WE's noise function is unknown, and no principled factor explains 2.3.
WebWallGL's turbulence defaults for speed (0) and mask (1 1 1) were left as they were. The reimplementations use
500–1000 and 1 1 0 for flat scenes, but other values for 3D ones, and WebWallGL doesn't know which kind it has here.

### Sprite-sheet row order (2026-12-08)

10. **Particle sprite sheets play their rows top to bottom.** The vertex shader treats a frame's `ov` as measured from
    the bottom of the texture (`v = 1 − (ov + (1 − uv.y)·sv)`). But WE's frame records, WebWallGL's own stand-in sheets
    and the `sequencemultiplier` grid all measure `y` from the top. So an 8×8 sheet played row 7, 6, … 0: smooth for
    eight frames, then a jump to an unrelated row. Jinx's fog (`fog1`, 64 frames of 128×128) jumped every 8/64 of
    each sprite's life, which is why it seemed to pop in and out instead of drifting. Only the choice of cell changes;
    a sprite keeps the same orientation inside its cell.
    - `this.texFrames=r.map(l=>({ou:l.x/i,ov:l.y/s,…}))` → `…ov:1-(l.y+l.height)/s,…`
    - `e.push({ou:c/i,ov:o/i,su:1/i,sv:1/i})` → `e.push({ou:c/i,ov:1-(o+1)/i,su:1/i,sv:1/i})`

    These were measured on the MSI against WE in a test window:
    - **One fog sprite living 64 s (one frame a second):** WE changes steadily. Before the fix, ours changed by 0.1
      grey per 0.25 s within a row and 0.6–0.8 for about a second every 8 s. After it, ours changes a steady 0.1 the
      whole time, and its frames match WE's frame for frame.
    - **Jinx's fog layer alone, 12 s:** this counts 40×40 blocks whose brightness changed by more than 2 grey within
      1/3 s. WE: 259. Before the fix: 906. After it: 231. The 99th percentile is now 1.66 against WE's 1.71
      (before: 2.42).

    Particle sheets are common in the library: fog1/fog3, fire1/fire2, smoke2, debris1, rain1, snow, leaves and
    lightning appear in dozens of scenes. Image layers' sprite sheets take a different path and are unchanged.

### Perspective particles (2026-12-09)

11. **Particle layers with `flags` bit 4 are drawn in perspective.** WE places such a particle at depth z (local z ×
    the layer's z scale, plus its origin z) around the centre of the view, scaled by k = D / (D − z), position and
    size alike. D = 0.9163 × half the visible view height, in scene units. In WebWallGL's particle matrix `e`, the
    centre is (−e[12]/e[0], −e[13]/e[5]) and D = 0.9163/|e[5]|. A particle closer than 0.05 D to the eye is skipped
    (WE still drew one at z = 0.95 D, k ≈ 20). Plain, trail/stretched and material-shader sprites all go through it,
    and the draw counts now use the number of sprites written instead of the number alive.
    - constructor: `this.worldSpace=(Ee(n.flags,0)&1)!==0` → `…,this.laioPersp=(Ee(n.flags,0)&4)!==0,this.laioSeq=…`
    - layer sync: keeps the layer's z scale as `this.laioSZ`
    - render: `B(x,y)` → `B(x,y,z)` returning null when too close; `S(size)` → `S(size,z)`

    Measured in a WE test window with a test scene of five sprites at known depths plus a flat reference:
    - 1920×1080 scene: D = 495, and every sprite's k matched it; 1053×700 scene in a 1936×1119 window: D = 281.
    - Daenerys (1742314338) and Game of Thrones Dragons (1743070205): the ash and embers now spread and grow like WE's
      instead of sitting as a small flat cluster. Ash uses a layer z scale of −8.46, which is why the scale is needed.
    - Jinx rain: streak length p90 39 px against WE's 37.
    - 59 library scenes use it (Jinx, River, Sealed, Freedom, Tsushima, the Witcher scenes, Neutron Star, …).

### Particle textures as WE samples them (2026-12-09)

12. **WE's frame grid.** WE's particle shader ignores the per-frame records. It takes the first frame's width and
    height (in UV) and steps through a uniform grid: u = frac(frame × w), v = floor(frame × w) × h. WebWallGL used the
    records, which disagree with it in 14 of WE's 52 built-in sheets: they wrap one frame early (leaves1–10, bubble1
    and jellyfish1 list 5 to a row where 6 fit, rosepetals 4 where 5 fit, explosion1 11 where 12 fit). All but
    explosion1 then run off the texture, and WebWallGL dropped those records and drew grids of small dots instead:
    Tsushima's (3579005074) leaves. The other 38 sheets' records match the grid to the pixel.
    - the `.tex` parser: when the records fail its bounds check and are all unrotated, one size and one image, they
      are rebuilt on the grid instead of dropped
    - `setTexture`: `texFrames` is always built on the grid (so explosion1 changes too; no library scene uses it)
13. **`sequencemultiplier` repeats the animation.** WE feeds the shader life × sequencemultiplier, so a sheet loops
    that many times per particle life. WebWallGL used it only to invent a seq × seq grid for textures without frames;
    WE draws such a texture whole. `frameCount` is now 1 there and the invented grid is gone (this affects `beam_1`
    with sequencemultiplier 2 in Dragons, Jill Valentine and The Last of Us 2). The library uses 2–30: the bird
    sheets loop 10, 25 or 30 times per life, so a 25 s bird with 30 now flaps 1.2 times a second (measured: 16
    frames in 0.85 s) instead of once in its whole life.
14. **Two-channel (RG88) particle textures.** WE samples them as `rrrg`: white-ish colour from red, alpha from green.
    The particle shader took the RG8 texture as is, so the sprite was orange (red + green) and opaque. 51 of WE's
    particle textures are RG88 (beams, hoses, swirls, …). The texture's `rg88` and `albedoR8` flags now reach the
    particle system (`setTexture` didn't get either), and `u_albedoR8` 2 means RG88.
    - `vec3 albedoRgb = u_albedoR8 == 1 ? vec3(1.0) : t.rgb;` → `… : u_albedoR8 == 2 ? t.rrr : t.rgb;` (alpha: `t.g`)
    - Dragons' vapor alone on black: WE a grey wisp; before an orange blocky ribbon; now grey like WE's. Our rope is
      still made of visible straight pieces where WE's is smooth (`subdivision` 3 isn't applied).

Checked against WE: Tsushima (single leaves now), Witcher 3 (1615231668), Harvest (2242785975), Jinx and Dragons.
Jinx's fog alone, 12 s: no block jumps (WE none either), largest block change per frame 0.61 against WE's 0.54.

### 3D scenes, bloom and blend modes (2026-12-09)

Compared with WE test-window captures of WE's own 3D projects (Arsenal, Fantastic Car, Demon Core, DNA Fragment,
Neon Sunset, Razer Vortex, Ricepod) and Eren End (3077602738). Debug builds replaced single shader lines (light
direction, lightmap, normals, ambient) to find each cause.

15. **WebWallGL's rebuilt shader headers win over WE's.** Since the host serves WE's `assets` folder to loose projects,
    WE's own `common_vertex.h` replaced WebWallGL's rebuilt one, and with it the upstream fix F37: HLSL fills
    `mat3(t, b, n)` by rows, GLSL by columns, so `BuildTangentSpace` must be transposed. Without it the tangent-space
    light direction lay in the surface, and Arsenal's floor and the guns' upper faces were black. A `.h` that WebWallGL
    has rebuilt (`common*.h`) now comes from WebWallGL; other files still come from the project, then WE's assets.
    Packaged scenes always used the rebuilt headers.
    - `H=C?fr(C):KE[R]??…` → `H=R.endsWith(".h")&&KE[R]!=null?KE[R]:C?fr(C):KE[R]??…`
16. **`ddy` points down the screen.** HLSL's `ddy` grows downwards, GLSL's `dFdy` upwards; the translation now negates
    it. Neon Sunset's mountains (flat-shaded from screen derivatives) were blue where WE's are magenta.
    - `nn(u,"ddy",v=>"dFdy("+v+")")` → `nn(u,"ddy",v=>"(-dFdy("+v+"))")`
17. **`g_LightsColorRadius` carries colour × intensity**, as in WallpaperMachine and penguin-engine (WebWallGL: colour
    alone). Demon Core's light has intensity 0.67.
    - `Ca[O*4+ee]=pe` → `Ca[O*4+ee]=ge`
18. **Models get the scene's ambient as it is.** WebWallGL multiplies `ambientcolor` by π (capped at 1) for every lit
    draw. WE's generic model shaders don't: Demon Core's unlit side is exactly its ambient 0.30 in WE, and was 0.94 here,
    so the core was flat bright red instead of dark red. Model draws now pass the raw ambient; 2D lit layers keep π.
    - `function Yc(…,te)` gets a 13th parameter `mdl`; `Ec(!0,Ro)` → `mdl?Ro:Ec(!0,Ro)`; the model draw passes 1.
19. **LDR bloom like WE's.** WE blurs the thresholded quarter-size image with a 13-tap gaussian (σ ≈ 2.3 taps,
    taps 8 screen pixels apart: ±48 px). WebWallGL took ±8 nearly equal taps 12 px apart (±96 px), so glow spread twice
    as far: Eren End's lit face became a white blob, and Demon Core's yellow background bled into the core. Non-HDR bloom
    now uses 6 taps each side, 2 quarter-size texels apart, with gaussian weights (`u_Sigma` 2.33). WE's quarter-size
    buffer is 8-bit, so the thresholded value × strength stops at 1; it now does here too. HDR bloom is unchanged.
    - `lightMap = max(vec3(0.0), albedo * u_Strength);` → `lightMap = min(vec3(1.0), max(vec3(0.0), albedo * u_Strength));`
    - Measured on a 16 px white dot on black (a test project, `bloomstrength` 1–10, `bloomthreshold` 0–0.75, 14
      settings in WE). A simulation of WE's shaders with that clamp fits all 14 within 0.4 levels; without it WE's glow
      stops growing above strength 2 and the simulation's doesn't. Our host gives the simulated values at its own
      geometry (24 against 24.3 two pixels out). Before, the glow was flat to ±96 px instead of fading out by 48.
    - Library LDR-bloom scenes moved toward WE's mean brightness: Snow (2084207616) 100.2 → 96.2 (WE 89.6), Eren End
      57.1 → 51.4 (WE 52.9), Daenerys unchanged (99, WE 94).
20. **Blend mode 6 is Lighten.** WebWallGL drew it as additive. WE's is `mix(A, max(A, B), opacity)`; WebWallGL's own
    backdrop shader already has it, so a mode-6 layer drawn on its own now goes through that shader (inside a
    composition it stays additive). Eren End's "eye small" layer (alpha 0.22) added a bright spot to the face.
    - `Yd`: `!S1[e]` → `!S1[e]||e===6`
21. **Reflections.** The mirrored render had no depth buffer, so a car's meshes covered each other in draw order and
    only the wheels showed in Fantastic Car's floor. It now has one, leaves out the reflecting meshes themselves (a
    layer only when all its meshes reflect; WebWallGL already skips reflecting meshes in that pass), and clips
    at the mirror plane with an oblique near plane (WebGL has no clip planes): the depth row of the view-projection
    becomes 0.02 × (0, −1, 0, 0) − its w row, so whatever lies above the floor after mirroring (the dome's base ring)
    is cut away. The red car now shows in the floor as in WE.
22. **Particles in 3D scenes face the camera.** In a perspective scene WebWallGL handed the particle shader the camera
    matrix but positions with y flipped as in 2D and z dropped, and the shader laid sprites flat in the world's XY
    plane: DNA Fragment's hexagons were edge-on slivers and Neon Sunset's 990 stars invisible. Positions are now
    projected on the CPU and drawn camera-facing in a square-unit screen space, size × f / w, with f the projection's
    focal term (`projection[5]`). DNA's hexagons look the same size as WE's over eight frames; Neon's stars show.
23. **A project's own full-screen model covers the screen.** A model JSON with `"fullscreen": true` (Neon Sunset's
    `models/cloudsbg.json`, the sky) has a shader that writes clip-space positions itself. WebWallGL only knew WE's
    `models/util/fullscreenlayer` and `projectlayer`, so it drew this one as an ordinary image: its material ran in a
    buffer of the editor size (1147 × 791) and the result was placed at the layer's origin, which in a 3D scene is
    the camera's own position, so nothing showed. Such a layer is now marked when its model is read, its buffer is
    the canvas size, and the result is drawn over the whole screen in the layer's place in the draw order.
    - model loading: `R?.fullscreen&&!P.isPostProcess&&(P.laioFull=!0)`; in the layer draw `A.laioFull&&(te=ee,Pe=ge)`
      and no size reduction; the composite matrix becomes `diag(2, 2, 1, 1)` for such a layer
    - Neon's sky against WE: mean colour of three sky areas within 1 level, the horizon glow within 9. Neon Sunset is the
      only project in the library with such a model.

Checked after these: the 3D projects above, plus Attack on Titan, Daenerys, Dragons, Provence, Tyrion, Ricepod and
the other loose default scenes (Beach, Deep Space, Dino Run, Eagle Flag, Razer Bedroom, Retro): no change beyond
noise except Shimmering Particles, which went from a rainbow of blobs to golden bokeh like WE's. Same build before
and after, on the 23 library scenes with a mode-6 layer, LDR bloom or a light of intensity ≠ 1, plus Jinx and tv4a:
only LDR-bloom scenes changed beyond frame-to-frame noise. No `scene.pkg` in the library carries a `.h`.

### Sprite trails (rain) like WE's (2026-12-09)

Measured on a one-emitter test project (black, 1920×1080), changing one setting at a time from a plain emitter to Jinx's
rain, in WE's test window and here: streaks above 12/255, total light, colour and peak per streak, 6 frames each.

24. **Trail length uses the texture's shape.** WE's shader makes a trail size × min(maxlength, speed × length) long
    *times the texture's height/width*. WebWallGL left that ratio out, so with WE's 32 × 128 drop the streaks were half
    as long: 60 px against WE's 118 on the plain emitter (the visible part is about 40% of the quad in both). Now 119.
    - `U(_e[0],_e[1],Ze,We,je,…)` → `U(_e[0],_e[1],Ze+Math.PI,We,je*(this.texAspectY||1),…)` (`texAspectY` is half the
      height/width ratio, the same scale the plain sprite uses)
25. **The trail texture runs the other way.** WE's drop is brightest at its leading (lower) end and fades toward the
    tail; ours was brightest near the top and faded downward. The trail quad is turned 180° (the `+Math.PI` above).
26. **Particle textures are sampled with 4× anisotropic filtering.** The drop is squeezed 6× across and stretched
    lengthwise, and plain mipmapping blurs it by the larger factor both ways: a wide, dim streak (peak 131 against WE's
    178). WE's own drop texture has mipmaps too (6 levels), so this isn't "no mipmaps": without mipmaps ours was sharper
    than WE (peak 221). 4× fits WE best: peak 179 against 178; with Jinx's tint and opacity the colour is equal
    (13, 15, 30) and so is the peak (20). 16× is slightly sharper than WE. Only the particle texture gets it.
    - `o.bindTexture(o.TEXTURE_2D,this.texture.glTex),` + `EXT_texture_filter_anisotropic`, `TEXTURE_MAX_ANISOTROPY` 4

Results:
- Jinx's three rain emitters alone (the earlier test project): 228 streaks a frame against WE's 209 (before: 74), light
  2.0–2.4 a frame against WE's 2.2–2.5 apart from WE's spikes (before: 0.9–1.0), colour 13, 16, 31 against 14, 16, 32.
  In the wallpaper itself the rain now looks like WE's.
- Each step on the test project, now: plain, perspective, depth spread, 5–30% opacity, Jinx's tint and its overrides
  all within run-to-run noise of WE. Light totals are noisy (a drop close to the camera can double a frame).
- 42 library scenes use sprite trails (WE's ember, rain and starfield presets and a few of their own). Attack on Titan,
  Mikasa Rain (2388252422), Neutron Star, Anime Samurai Girl, sjesta v2 and The Last of Us 2 against WE: Mikasa's rain
  is closer to WE's (more visible streaks), the others look the same at full size.

### Wallpaper options shown in text (2026-12-09)

Found on Pixels (3122339805): its countdown dates (read by a script) followed the user's settings, but the countdown
names and cities (text layers bound to an option) and the time differences (hidden text layers a script reads) kept
the wallpaper's defaults, at load and when changed from the menu.

27. **Text layers bound to an option take its value.** WebWallGL resolves `{"user": …}` bindings when it parses the
    scene, from project.json's defaults; the user's values are applied after (`n1`, also for every later change), and
    that pass refreshes visibility, colour, alpha, brightness, scale, radius and volume bindings but not text. It now
    sets the layer's text too (and the text other scripts read with `getLayerText`).
    - `const H=Hr(L.visible);H&&H in R&&(C.visibleSelf=` gets
      `const LT=Hr(L.text);LT&&LT in R&&C.isText&&(C.text=String(L.text?.value??""),Do.set(C.name||"",C.text));` before it
28. **A text option keeps the user's value even when its default looks like a number.** A binding takes the user's
    value only when it has the same kind as the default; "+1" counted as a number and a text option's value as text, so
    Pixels' time difference never changed. A `textinput` option's string value is always taken now.
    - `return Od(t.value)===Lk(n)?n.value:t.value}` → `…===Lk(n)||n.type==="textinput"&&typeof n.value=="string"?n.value:t.value}`

Results on Pixels: name, city and time difference set at load and changed live (as the menu does) all show, e.g.
London at −1 h and Sydney at +10 h on the next day. The only other library scene with a text-bound option is
Stranded (2582757782); its text layer (black, 25%, shown only in its "Scene" mode 5) isn't visible here with its
default text either, so that is unchanged and still unverified.

### Media events, one per script (2026-12-09)

29. **Each script gets its own copy of a media event.** WebWallGL converted an event once and handed the same object to
    every script. Pixels' album cover script tests `if(event.state = MediaPlaybackEvent.PLAYBACK_PLAYING)` (one `=`), so
    it wrote PLAYING into that object, and the scripts after it (the black cover hider, "No audio playing.") saw
    PLAYING when nothing played: a magenta square (the untextured cover, tinted) and no text. WE gives each script its
    own event. `Lg` no longer caches the copy in `Bg`.
    - `let e=Bg.get(t);if(e)return e;e={...t};` → `let e={...t};`, and `return Bg.set(t,e),e}` → `return e}`

Result on Pixels with nothing playing: "No audio playing." and no cover, as in WE (before: the cover and no text).
Paused and playing were already the same as WE (title, artist, tinted cover, "Paused").

### Pictures for image options (2026-12-09)

The host's menu now sets WE's image options ("scenetexture"); the host gives the page each picture as an address on
its own images host (see the host README). WebWallGL already loaded such a picture when the option changed, but:

30. **A picture can come from a full https:// address.** User-file textures were fetched only relative to the
    scene's own folder (`${M.key}/…`). An `https://` value is now used as it is; and an animated GIF's image is
    loaded with `crossOrigin="anonymous"` so WebGL may upload it (the host sends `Access-Control-Allow-Origin: *`).
    - `const R=`${M.key}/…`,C=` → `const R=/^https:\/\//i.test(P)?P:`${M.key}/…`,C=`;
      `const W=new Image;W.decoding="async";` → `…W.crossOrigin="anonymous",W.decoding="async";`
31. **Layers show the chosen picture.** The settings reach a scene just after its layers are built, so a layer whose
    material names the option (`usertextures` slot 0) had already taken its own texture; the picture was loaded under
    the option's name but nothing drew it. A layer now remembers its option (`laioUserTex`) and switches to the
    picture when it loads, and back to its own texture when the option is cleared.
    - first-slot `usertextures` entry → `P.laioUserTex={name:oe}`; in `ym`, after `Zn(b)`: set `textureName=b`
      (remembering the old one), and on an empty value: restore it

Results: Pixels' three custom images set at load and from the menu, a PNG and an animated GIF (its middle window
tints it magenta by its own option), and cleared back to the scene's own animation. Retro Room's TV ("TV Screen" =
Custom Square Res) shows a picture too; its slots are meant for videos, which WebWallGL can't load as user files.

### Text opacity applied once (2026-12-10)

32. **A text layer's opacity counted twice.** The text was drawn into its image with the layer's alpha
    (`drawTextLayer(…, {alpha: J.alpha})`), and that image was then drawn with the layer's alpha again, so 0.25 came
    out as 0.06. Stranded's "Custom Text" (black, alpha bound to Reflection Strength, 0.25 by default) darkened the
    water by 5% instead of 25% and couldn't be seen; WE shows a clear dark word. The image is now drawn opaque and the
    layer's alpha applied once (a shadow keeps its 0.75 of it).
    - `Zt.drawTextLayer(ve,zn,{font:_C,color:J.textColor,alpha:J.alpha,` → `…alpha:1,`

Results (Stranded, Reflection = Custom Text; word pixels against the same frame without text): strength 0.25 went
from 0.94 of the background to 0.82, 0.5 from 0.80 to 0.64 (expected 0.75 and 0.5; the water ripple moves the
letters between captures); strength 1 unchanged. Pixels' widgets (opaque text) unchanged. Not matched: WE draws
the word about 60 px (of 1080) lower than this, and its whole frame darker; the darker frame is item 33; the word's position is below.

### Ambient light as the scene sets it (2026-12-10)

33. **Lit layers took the ambient colour times π.** `Ec` scaled the scene's `ambientcolor` by π (capped at 1) for
    lit image layers and their light shader, but WE's image and particle shaders (`genericimage2/3/4`,
    `genericparticle`, `genericropeparticle`) all use `g_LightAmbientColor` as it is: `ambient * albedo`. A scene
    with a dim ambient (Stranded 0.302, Mountains 0.3) came out near full brightness plus its lights. Models
    already got the plain value. Scenes with ambient 1 (sjesta v2) are unchanged by the cap either way.
    - `function Ec(t,e){…Math.min(1,Math.max(.001,Number(n[0])||0)*Math.PI),…}` → the same without `*Math.PI`

Results: only three library scenes have lit layers (`LIGHTING: 1`). Stranded at 30 s, median brightness by ring from
the centre outward, WE / before / after: centre 105 / 147 / 102, ring 0.5 25 / 47 / 25, corners 15 / 34 / 15; frame
median 23.3 / 45.7 / 23.3. Mountains: frame mean 126 / 191 / 110; before, its sky and planet were washed out white,
and now they're pink and visible as in WE. This also matches spike 3, where OWE got Stranded's lighting right and
WebWallGL was "far too bright".

Not matched, Stranded's custom text: WE's word is 51 px (of 1080) lower than ours and slightly bigger (about 3%
wider and 8% taller; WE's grab was 1936×1119, so this isn't a clean measurement). Its ink centre
is at 487, ours at 436, and the layer's box centre is at 455 (origin y 1250, size 719, `verticalalign` center,
padding 32, `pointsize` 150). WebWallGL puts the canvas "middle" baseline on the box centre, which puts the ink 0.06 em
above it (19 px at 1080); WE's is 32 px below it. WE's placement rule wasn't found: estimates from Arial's metrics
(a line box of ascent plus descent, with or without the line gap) put the ink near the box centre, not below it.
Other alignments couldn't be compared without repacking the scene, so it's left as is.

### Videos for image options (2026-12-10)

34. **An image option can take a video.** User files (`Na`) loaded only pictures and GIFs, so a slot meant for a video
    (Retro Room's "Custom Video", used through a blend effect's second texture) couldn't show one. A file ending in
    .mp4, .webm, .m4v or .mov now plays in a hidden, muted, looping `<video>`. Each new frame
    (`requestVideoFrameCallback`) is uploaded into the slot's own texture, saving and restoring the bound texture, so
    any slot shows it: a layer's own texture or an effect's. Frames are scaled to at most 2048 px on the long side.
    The video pauses and resumes with the scene (`videoPairs`), plays again when the page shows after being hidden
    (a suspended page pauses its media), and is removed when the option changes (`videoCtl.stop`, which the option
    change already calls) or the scene is disposed (`videoTextures`).
    - in `Na`, before the GIF branch: `if(/\.(mp4|webm|m4v|mov)(\?|$)/i.test(P)){…return Q}`

Results: Retro Room with TV Screen = Custom Square Res and a 1280×720 test clip: the clip plays inside the TV and
moves from frame to frame. Clearing the option removes the video element and brings back the scene's own texture;
setting it again plays it again. Pixels' PNG and animated GIF options load as before.

### Audio as WE gives it, and particle control points (2026-12-10, Spider-Man: Across the Spider-Verse, 2987520959)

35. **The host's spectrum is used as it comes.** The host's 64 bands (`audioBridge`, pump in `Yn`) went through an
    automatic gain (`rm().gainFor`: the loudest band raised toward 0.92, up to 12×) and the 16 and 32 bands were the
    averages of groups of 64. WE's 16 and 32 bands are the maximum of each group (measured: probe bars for 32 and 64
    bands drawn side by side in WE agreed to 0.002 on average), and WE has no such gain: a gain fitted on one half of
    a 30 s recording predicted the other half's levels (within 7% per band). The host now matches WE's levels itself
    (see the host's `AudioSpectrum`), so the gain would only distort them.
    - in `Yn`'s pump: `const G=R.gainFor(L.left,L.right,H,W);` → `const G=1;`
    - its group helper `P`: `G+=H[Q];L[W]=G/(ae-ie)` → `G=Math.max(G,H[Q]);L[W]=G`
    (WebWallGL's own system-audio path `Y3` and the simulated stream are unchanged; the host doesn't use them.)

36. **Control points: worldspace, instance positions, and a limited reach.** Three things a particle system's control
    points do in WE that WebWallGL didn't:
    - `flags` bit 2 (WE's "Worldspace") places the point in the scene, not relative to the system: `_cpPos` converts
      it with `worldToLocal`.
    - A layer's `instanceoverride` `controlpointN` sets that point's position (it was stored and never read).
    - A `controlpointattract` with no `threshold` acted on every particle, however far. WE's own assets write
      9999, 20000 or 99999 when they want that, so an unset one isn't unlimited; it is now 500. That is the
      distance at which Spider-Man's birds behave as in WE (linux-wallpaperengine uses 1000, halved to 500).
    - `controlpoint` maps add `worldSpace:(Ee(s.flags,0)&2)!==0`; `_cpPos` reads `this._ov["controlpoint"+e]`;
      the attract default `Ee(a.threshold,0)` → `Ee(a.threshold,500)`.

Results:
- Spider-Man's birds (three repelling points at the ledge's height, worldspace, positioned by the layer) were thrown
  20,000 units off screen; now the flock crosses the bottom of the screen left to right. In 70 pairs of frames grabbed
  from WE and from here at the same time, it is in the same place in each pair.
- Audio, with the host's new levels: the probe's 64 bars here and in WE, grabbed together on the same music, now
  correlate 0.62 per bar and frame (before: −0.04). Each group of 8 bands has about WE's average (low 0.32 / WE 0.27,
  top 0.54 / 0.41).
- Spider-Man's colour split (the bass of the 16 bands, `smoothstep(0.5, 1)`) is on in 43% of frames here and 46% in
  WE, from 87% against WE's 77%. It now flicks with the kick drum, as in WE, instead of staying on.
- Still different: WE's bars swing 1.3 to 2.2 times as far from frame to frame. A wider swing took the averages below
  WE's, and the averages were kept.

37. **Mouse parallax moves each layer by its distance from the centre, in every scene.** WebWallGL had two formulas.
    "legacy" shifts every layer of a depth by the same amount, and that amount is zero with the cursor in the middle.
    "mirage" shifts a layer by (its anchor − the scene centre + the cursor term) × depth × amount, so layers far from
    the centre move even with the cursor centred. Only one workshop scene used mirage; now every scene does
    (`Sv`), unless a scene sets `parallaxFormula` itself.
    - **Found on** Spider-Man's audio bars. WE draws two bar groups hanging under the ledge, and we hid them behind
      it. With parallax off, both renders lined up within 1 px.
    - **Measured** with a probe scene: circles at depths 0.32, 0.12, 1.0 and 0 at different distances from the
      centre, and audio bar layers at 0.32. WE's cursor was copied into our page.
      - With legacy, circles at the same depth were 66 px apart from each other (−39.8 to +25.7) against WE.
      - With mirage, every layer of a depth is off by the same amount; vertically that is 0.0 to 0.1 px.
      - Bar layers move exactly like image layers at the same depth.
    - **Library check.** On five parallax scenes from the library (Friends, Mountains, Freedom, Mikasa, House of the
      Dragon), mirage was as close to WE as legacy or closer every time (mean difference 26.7/26.6, 27.9/28.2,
      14.6/15.3, 15.1/15.5, 12.6/12.7).
    - **Still different:** horizontally WE sits 18 px further at depth 0.32, the same for every layer of a depth. That
      is the cursor term: WE's cursor was outside its test window and the x mapping used in the test is a guess.

### Animated lights (2026-12-10, Mountains 2518584315)

38. **A light's radius and intensity can be animated.** WebWallGL animated a light's colour but not its `radius` or
    `intensity`: they stayed at the saved value. Mountains' centre light stayed at intensity 2 while WE fades it to
    about 0, and two lights kept radius 930 while WE grows them to about 4000. So our centre was too bright and our
    left side too dark.
    - Changes:
      - `radius` and `intensity` were added to the animated fields (`objectAnimations`).
      - A light's `radius` writes to `lightRadius`, the field the light code reads (`G`).
    - In the library, only Mountains and sjesta v2 animate these. No other object field is animated without
      support.

Results: Mountains, both renderers started together, mean difference over 12×9 regions inside the frame:

| | Before | After |
|---|---|---|
| Region difference | 25.5–25.9 | 2.7–3.7 |
| Mean RGB | 136/104/110 | 145/121/127 |
| WE's mean RGB | 145/121/128 | 145/121/127 |

- **Scene time matters.** WE's own frame darkens from 142 to 133 (red) over 35 s as the light colours animate. So these
  comparisons only hold when both start together.
- **sjesta v2:** the green light in the bottom-left now pulses in both renderers on the 4 s cycle; before, ours
  stayed green. The two starts were about 1 s apart, so the phases differ.
- **Not matched, sjesta v2:** our bottom-left corner is redder than WE's even when the green light is low
  (R 130–145 against 83–90). It goes away when our light shafts are hidden. WE's test window dropped those
  shafts, and that window turned out to drop particles on its own; see "Particles in WE's test window can't be
  trusted" below.

### Animations without keyframes (2026-12-10, rainbow skull 2361320655)

39. **An animation with no keyframes keeps the saved value.** The skull's hue-shift `speed` carries an `animation`
    block with options but no `c0` channel; WE uses its `value` (0.2) and cycles the hue at about 72°/s. Our
    controller returned an empty list, so the speed was 0 and the hue stood still.
    - Change: the controller's `applyTo` returns the base value when there are no channels.
    - It's the only such animation in the library.
    - Result, both renderers started together: WE's hue moves 360 → 67 → 139 → 197° across four pairs and ours
      204 → 268 → 337 → 35°. That's the same rate; the 2 s phase gap is the start time. Before, ours stayed at 250°.

### Cloud speed from the compiled declaration (2026-12-10, Shiganshina 2408570055)

40. **A setting declared in both shader stages takes its default from the declaration that's compiled.** WE's
    clouds effect declares `g_CloudSpeeds` twice:
    - in the vertex shader as a `vec2`, default `0.01 -0.02` (used when `PERSPECTIVE` is 0);
    - in the fragment shader as a `vec4`, default `0.01 0.01 -0.02 -0.02`, inside the `#if PERSPECTIVE` branch.

    Our annotation reader ignores `#if`, so the fragment default won, and the vec2 got `0.01 0.01`. The second
    cloud layer drifted at +0.01 instead of −0.02.
    - Change: `wwMergeAnn` merges both stages' annotations. When both declare the same setting on the same uniform
      with different types, it keeps the one whose type matches the compiled uniform.
    - Scope: across WE's assets and the library, only the clouds shader (both of its versions) declares a setting
      this way. Nine library scenes rely on the default speed.
    - How it was found: with the clouds frozen (speed `0 0`) ours matched WE (difference 0.2). The gap was all
      drift. A test effect that paints `g_Time` showed both clocks run from the start, about 1.7 s apart.

| Scene, both started together | Before | After |
|---|---|---|
| Shiganshina (2408570055) | 8.1 | 3.3 |
| Mikasa (2299870684) | 7.1 | 2.8 |
| Cloudy forest (1269545194) | 4.2 | 4.3 (sets its own speed; the gap is start time only, see below) |

The rest after the fix is the 1.7 s start gap.

**Cloudy forest (2026-12-11):** one image and the older clouds shader with an explicit speed (`0.02 -0.02`), so the
default above doesn't apply. Frozen (speed `0 0`) it matches WE (0.4). Over a 12-pair sequence, every WE frame
matches our frame about 2.5 pairs (≈2.2 s) later at 1.0–1.3, the same lag from start to end. A speed difference would
make that lag drift. Nothing to change.

### Particles in WE's test window can't be trusted (2026-12-10)

The particle findings from earlier on 2026-12-10 rested on single launches of WE's `-playInWindow` test window.
Repeated launches show that this window drops particles itself, so those findings are withdrawn and the renderer is
unchanged for them.

**Repeat test:** WE only, 8 launches each, every frame measured.
- **Probe scene:** five `sphererandom` systems, 3840×2160, systems at the left, right and centre.
  - The result held within a launch.
  - In 2 launches every system was drawn. In 6, everything left of the scene's centre line was missing: both left
    systems, and the left half of the centre one.
  - Speed and colour keys didn't decide it. The earlier "no speed keys" probe sat on the left and its speed-0 twin on
    the right.
- **Attack on Titan (2900121895):** WE draws the leaves, which our first sweep frame had missed. Left-half movement in
  WE was about 5,000 changed pixels in 5 launches and about 1,000 in 3; ours was 6,500–14,700 in every launch.

**Earlier findings now unreliable:**
- sjesta v2 (2894296965): fog and light shafts missing in WE. This was the red bottom-left corner.
- Spider-Man (2987520959): light shafts missing in WE.
- WE's preview shaft "only at the top edge".
- "Emitter type" and "speed keys" results.

**The authors' previews show these systems**: 千百度 (2297567710) shows its light shafts and Attack on Titan its
leaves.

**Not explained:** sjesta's candles and magic pulse (spritetrail and refract materials) were drawn on the left in
every launch. Mikasa's ash (1858185932) was absent in WE in both launches, including from the original package.
Nothing here was checked in WE's real wallpaper mode.

**What decides the drop (2026-12-11):** black test projects, WE's test window only, 4–8 launches per setting.
- **Blending.** Systems with `normal` blending were drawn in every launch (20 of 20). `additive` and `translucent`
  systems went missing in most launches. The missing area changes per launch: the left half, the bottom half, a
  diagonal piece (the shape a half-drawn full-screen quad would leave), or everything. Systems sharing a material
  usually go together; a system with another material can be drawn in the same area.
- **Not the window:** asked for 1920×1080 the window comes out 1936×1119 (a title bar and border added). Without
  `-borderless`, or sized to come out at exactly 1920×1080, it drops the same way. Resizing after launch restarts
  the scene and picks a new missing area.
- **Not the capture:** a plain copy of the window's screen area matches PrintWindow's copy.
- **Not the colour keys** (none, `min` only, `min` and `max`).
- **Not the user's own WE running alongside:** with it quit, 9 of 10 launches still dropped.
- Corner markers can't flag a bad launch: drawn with `normal` blending they always show, and the missing area
  differs per material.
- **WE's real wallpaper mode does it too.** With the user's OK, the probe was loaded as WE's wallpaper on the LEN
  monitor (screen copy; PrintWindow returns black there) and the user's wallpaper put back afterwards. Without a
  background, 4 loads drew different sets of blended systems. With an opaque solid layer under everything, the
  additive systems were still missing in 3 of 4 loads, so it isn't the frame's alpha.

So on this PC WE itself skips blended particle systems at random when a wallpaper loads. What a viewer sees in WE
changes from load to load. Ours draws them every time, which is what the authors' previews show. Particle
comparisons can only use loads where WE drew the system in question, and a missing system in one WE frame proves
nothing.

**Snow (2084207616, 2026-12-11):** with each system on its own, the whole gap (3.4–4.6) is the two `Fog` systems
(wind-blur, sprite trails 1500–2400 units wide, alpha 0.02, emitters off-screen left at x −1157 and −797). Everything
else, water effects included, is within 0.2. WE drew no fog in 5 launches; ours adds up to 17 levels in bands along
the top and bottom. A black test project with one copy of that system, run in several directions, showed WE's light
stopping at the centre column (or drawn left of it in one launch), the same half-screen drop as above. No direction
rule held up, so sprite trails are unchanged. The author's preview is brighter than WE's frame where ours adds the
fog (top right 99 against 94, ours 106), which suggests WE draws it outside the test window. Settled the same day
on the real desktop: switching Snow's `Fog` option in WE's wallpaper mode visibly changes the picture, so WE does
draw the fog there, and ours is right to. Snow's gap is the test window's. How closely our fog's strength and shape
match WE's is not measured: the test window can't show it.

### Image-layer shaders use WE's texture coordinates (2026-12-11, Water effect 13 820654165)

Found by a sweep of 24 library scenes not compared before, with particle systems hidden in both renderers (WE drops
blended particles at random, see above). 22 were within 2 of WE and 14 within 0.5. Retro Room (2388299037, 14.5)
pulses with WE's strength and period, about 2.5 s later: shifted 3 frames it scores 2.6, so it's the start gap.

41. **A layer's own shader samples every texture in WE's container coordinates.** WE gives an image layer's quad
    texture coordinates up to image/container of its first texture (1920/2048 × 1080/2048 here) and samples every
    texture with them, padding included. Ours uploads each texture cropped to its image and used 0–1 over the image.
    Water effect 13's `flowimage` shader reads its flow mask (800×600 in a 1024 container) with the picture's
    coordinates and adds offsets in those units, so ours put the flow in other places and moved the picture half as
    far vertically. Now, for a layer's own non-generic material only (the `layerMaterial` pass), the vertex shader
    divides `a_TexCoord` by texture 0's container/image ratio and each `texSample2D(g_TextureN, uv)` (and `…Lod`)
    multiplies `uv` by texture N's ratio. Effects and WE's generic materials are unchanged.
    - New `wwContainerUv(src, stage)`, run by the shader translator `T1` when the combos carry `WW_CONTAINER_UV`
      (set only for `layerMaterial` passes, so these compile and cache apart). Uniforms `u_wwCR0..7`, set after the
      pass uniforms from `declaredWidth / wwImgW` (`wwImgW`/`wwImgH` are now kept on each loaded texture), 1 when
      unknown.
    - How it was found: with the flow off ours matched (1.8), with it frozen the gap stayed (8.3), so it was place,
      not time. An offline render of the shader with both readings: container coordinates matched WE (11.7, against
      a floor of 10.1 with no flow), image coordinates matched ours (8.9, floor 8.3).
    - The rewrite only runs when the vertex shader declares `attribute vec2 a_TexCoord`, so a shader never gets
      the texture half without the coordinate half.
    - Not done: past the image, WE samples the container's padding (zeros in these textures); ours clamps or
      repeats. `g_TextureNResolution` is still the uploaded size twice in these passes (`cloudsbg` uses only its
      `.z/.w` aspect, which is right).

Layers this applies to (renderer rule: material shader not `generic`, `sprite`, `flat` or `genericimage*`): in the
library, Water effect 13 and Simple Visualizer's tint (2565546272). In WE's default projects: Beach (`flowimage`,
`swayimage`), Deep Space (`flowimage`, 4 textures), Eagle Flag (`flag`), Neon Sunset (`cloudsbg`), Retro (`retro`).

| Scene | Before | After |
|---|---|---|
| Water effect 13 (820654165) | 8.2 | 2.3 (flow off: 1.8) |
| Simple Visualizer (2565546272) | — | 0.2 |
| Beach / Eagle Flag / Neon Sunset / Retro (defaults) | 3.7 / 2.3 / 6.1 / 1.0 | 3.3 / 2.4 / 6.1 / 1.0 |
| Deep Space (default), flow frozen | 8.2 | 9.6 (see below) |
| Jinx with gemstone, Witcher 3, Arcane Jinx Purple/Blue | 0.2, 0.6, 1.6 | 0.2, 0.7, 1.9 (noise ±0.5) |

Deep Space's score went up, but its detail now follows WE's. The correlation of fine detail (frame minus a 12 px
blur) with WE's went from 0.09 to 0.77 (Water effect 13, frozen: 0.06 to 0.95). Ours was already 5–15 levels darker
than WE nearly everywhere before the change. That gap, probably in how its translucent flow layers blend over the
base, is not looked into.

## Tried and dropped (measured against WE on Jinx, 1920×1080)

- **Particle instance override `rate` as an emission multiplier** instead of WebWallGL's layer time scale. WE's editor
  calls it "Playback rate", and WE's gem flares change smoothly over time, which fits the time-scale reading.
- **A first, guessed perspective for `flags` bit 4** (depth scaling with an assumed eye distance) made Jinx's rain
  streaks 43 px against WE's 30 and dropped. Item 11 replaces it with WE's measured eye distance.

## Still different on Jinx (causes not found)

- WE draws drops that pass very close to the camera up to about 1000 px long; WebWallGL drops a particle that close
  (it is culled within 5% of the eye distance), so its longest streaks stop around 430 px.
- Attack on Titan's large glowing embers may be rounder here than WE's short ovals (one frame; a shape measure over all
  embers found no difference).
- One-shot emitters burst after a layer's `starttime` fast-forward instead of during it (Freedom's halos).

## Still different in 3D scenes

- Fantastic Car's glass is darker than WE's, and Razer Vortex's red glow is a little tighter.
- Two library scenes WE wouldn't open in a test window (Night Life 2196943201, Cyberpunk Girl 2235507313) changed
  with item 19 (mean brightness −3) and weren't compared.
- Shimmering Particles (a 2D scene) draws its bokeh circles about half WE's size.

## Local patch: a text script's `thisLayer.alpha` (2026-12-11)

WE lets a text layer's script fade it with `thisLayer.alpha`. WebWallGL's text `thisLayer` wires only `text`,
`pointsize` and `font` through to the layer; `alpha` became a plain field the renderer never reads, so a script could
not fade its own text (LAIOWallpaper's scene widgets, scenewidgets.js, fade between lines this way). One accessor is
added next to the `font` one, reading and writing the layer's own `alpha` (which the renderer already draws with):

`…k.textFont=N,_.font=N},enumerable:!0,configurable:!0});` → the same, followed by
`Object.defineProperty(c,"alpha",{get:()=>typeof k.alpha=="number"?k.alpha:1,set:I=>{k.alpha=Number(I)||0},enumerable:!0,configurable:!0});`

Checked on Spider-Man: Across the Spider-Verse (2987520959): a widget text layer fades in and out; the scene's own
clock layer (no alpha in its script) is unchanged.


## Local patch: a text background that fits the text (2026-12-11)

`drawTextLayer` (`ek`): WE's `opaquebackground` fills the whole text box. A layer with a number `laiobackgroundfit`
(not a WE key; only LAIOWallpaper's scene widgets set it) gets a background that spans only its lines, padded by
that many pixels (60% of it above and below), clamped to the box: a caption box that follows the text's length.
Read in the layer parse as `textBackgroundfit` next to `textOpaquebackground` and passed on in the one
`drawTextLayer` call. Scenes without the key draw exactly as before.
The layer's `color` also tints the whole text image (box included), so a widget with a box keeps `color` white and
gives its text colour as `laiotextcolor` ("r g b", parsed like `color` into `textLaiocolor`), which only the letters
are drawn in.

## Local patch: a text layer the page draws (2026-12-11)

For LAIOWallpaper's moving lyrics. A text layer with the non-WE key `laiocanvas` (a name; parsed as `laioCanvas`) is
drawn by `window.__laioCanvas[name].draw(ctx, boxW, boxH)` instead of `drawTextLayer`, on the same canvas (cleared,
scaled to the layer's box, margin applied), so it keeps its place in the layer stack and the layer's effects. It is
redrawn and re-uploaded whenever `window.__laioCanvas[name].frame` changes (part of the layer's cache key), so the
page redraws only while something moves. Layers without the key are untouched.
