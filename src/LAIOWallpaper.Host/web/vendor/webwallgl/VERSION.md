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

**Still different:** the sideways push is about 2.3× WE's. That swings the lean from clip to clip, where WE's stays
near 28°. The cause hasn't been found. WE's noise function is unknown, and no principled factor explains 2.3.
WebWallGL's turbulence defaults for speed (0) and mask (1 1 1) were left as they were. The reimplementations use
500–1000 and 1 1 0 for flat scenes, but other values for 3D ones, and WebWallGL doesn't know which kind it has here.

## Tried and dropped (measured against WE on Jinx, 1920×1080)

- **Particle instance override `rate` as an emission multiplier** instead of WebWallGL's layer time scale. WE's editor
  calls it "Playback rate", and WE's gem flares change smoothly over time, which fits the time-scale reading.
- **Perspective for particle layers with `flags` bit 4** (depth scaling around the view centre). WE's rain streaks
  average 30 px, the same as unpatched WebWallGL; with the patch they averaged 43 px and fewer drops showed.

## Still different on Jinx (causes not found)

- Each gem flare ("Magic sparkle", additive, colour override 0.18 0.52 0.81) is several times brighter and whiter.
- Rain shows about 375 visible streaks a frame in WE against about 220 here, and WE's drops are brighter and bluer.
