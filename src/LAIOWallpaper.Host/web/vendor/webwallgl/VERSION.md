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

## Tried and dropped (measured against WE on Jinx, 1920×1080)

- **Particle instance override `rate` as an emission multiplier** instead of WebWallGL's layer time scale. WE's editor
  calls it "Playback rate", and WE's gem flares change smoothly over time, which fits the time-scale reading.
- **Perspective for particle layers with `flags` bit 4** (depth scaling around the view centre). WE's rain streaks
  average 30 px, the same as unpatched WebWallGL; with the patch they averaged 43 px and fewer drops showed.

## Still different on Jinx (causes not found)

- Each gem flare ("Magic sparkle", additive, colour override 0.18 0.52 0.81) is several times brighter and whiter.
- Rain shows about 375 visible streaks a frame in WE against about 220 here, and WE's drops are brighter and bluer.
