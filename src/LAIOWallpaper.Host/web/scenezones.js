// LAIOWallpaper text zones: areas of a scene where the song's title, artist or lyrics are drawn, set in the
// Wallpapers menu's text editor.
//
// A zone is one entry of the wallpaper's "sceneWidgets" list with widget "zone":
//   show: "lyrics", "title", "artist" or "song" (title · artist)
//   x, y: the zone's centre, 0-1 across and down the scene; w, h: its size, 0-1 of the scene; angle: degrees,
//     counter-clockwise
//   behind: a scene layer the zone sits behind (that layer and everything after it draw over it); default on top
//   effectsFrom: a scene layer whose effects the zone gets too (e.g. a music-driven colour split)
//   font: an installed font ("Impact") or a scene font file ("fonts/Lazer84.ttf"); size: the biggest point size
//     (about 3.4 scene px a point; text shrinks to fit the zone); color: a CSS colour (title, artist, song);
//     align: "left", "center", "right"; upper: capitals; shadow: true/false
//   backdrop: "halo" (a dark glow around the letters) or "cloud" (a soft dark cloud behind them), to read text on
//     bright parts of the wallpaper; backdropStrength: its darkness, 10-100 (70)
//   lyrics: styles, mix, colors, lead, as for "lyricsPop" (lyricsengine.js); cover: false (the song's cover doesn't
//     choose the tint; by default a colourful cover picks the zone's colour nearest its own, or with no colors set,
//     gives the tint itself); subtitles: false (no translation under the lyrics, with "Translate lyrics" on);
//     held: "off" or "big" (held words,
//     normal by default); beat: "off" or "strong" (words kick on the drum beat, subtle by default; needs sound);
//     breaks: "off" or "leave" (music breaks: a pause in the singing of 4 s or more with music playing; by default the
//     line's words leave on the music's strong beats and come back in their places as others leave, until the singing
//     is back; "leave": they only leave; "off": the line stays as it is; needs sound);
//     sound: false turns off what follows the music (the lean to the tint when loud, the beat, music breaks; on by
//     default: the sound the host sends the scene, lyricsengine.js listenerOf). With several lyrics zones a block (the
//     lines on screen together) stays in one, and the lyrics move on to another where it fits (areaPlan);
//     handover: "teleport" or "cut" (how a zone's block leaves when the next goes to another zone; by default it
//     stays and its words leave one by one as the new ones come in there; "teleport": they glitch out, with a streak
//     of light to the new zone; "cut": gone at once, as before).
//
// Every zone is drawn by this page on a canvas layer the size of the scene (a WebWallGL patch: a text layer with
// "laiocanvas" is drawn by window.__laioCanvas[name]). Zones with the same behind and effectsFrom share one layer, so
// a zone can move, resize, turn or change look while the scene runs ({t:"zones"} from the host); only a new depth,
// effect source or font file needs the scene loaded again.
//
// A video (video.html) has no layers: flat() sets the zones up as one layer of a given size, which that page draws on
// a canvas over the video. Depth, effects and font files don't apply there.
(() => {
  const DEG = Math.PI / 180;
  const SHOWS = ["lyrics", "title", "artist", "song"];
  const FADE = 350;
  const num = (v, d, lo, hi) => (typeof v === "number" && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  const str = (v, re) => (typeof v === "string" && (!re || re.test(v)) ? v : null);
  const FONT_RE = /^(fonts\/[^\\:]+\.(ttf|otf)|[A-Za-z0-9][A-Za-z0-9 -]{0,40})$/;
  const COLOR_RE = /^#[0-9a-f]{3,8}$/i;
  const isFile = f => !!f && /\.(ttf|otf)$/i.test(f);

  function clean(list) {
    return (Array.isArray(list) ? list : []).filter(z => z && z.widget === "zone" && SHOWS.includes(z.show)).slice(0, 12).map(z => ({
      widget: "zone", show: z.show,
      x: num(z.x, 0.5, 0, 1), y: num(z.y, 0.5, 0, 1), w: num(z.w, 0.4, 0.02, 1), h: num(z.h, 0.2, 0.02, 1),
      angle: num(z.angle, 0, -180, 180),
      behind: str(z.behind), effectsFrom: str(z.effectsFrom),
      font: str(z.font, FONT_RE), size: num(z.size, z.show === "lyrics" ? 56 : 32, 4, 400),
      color: str(z.color, COLOR_RE), align: ["left", "center", "right"].includes(z.align) ? z.align : "center",
      upper: z.upper === true, shadow: z.shadow !== false,
      styles: [...new Set((Array.isArray(z.styles) ? z.styles : []).filter(n => typeof n === "string" && window.LaioLyrics?.styles[n]))], // none: all
      mix: z.mix === "song" || z.mix === "line" ? z.mix : "shape",
      colors: (Array.isArray(z.colors) ? z.colors : []).filter(c => typeof c === "string" && COLOR_RE.test(c)).slice(0, 8),
      cover: z.cover !== false,
      lead: num(z.lead, 250, -2000, 2000),
      sound: z.sound !== false,
      held: ["off", "big"].includes(z.held) ? z.held : null,
      beat: ["off", "strong"].includes(z.beat) ? z.beat : null,
      breaks: ["off", "leave"].includes(z.breaks) ? z.breaks : null,
      handover: ["teleport", "cut"].includes(z.handover) ? z.handover : null,
      backdrop: ["halo", "cloud"].includes(z.backdrop) ? z.backdrop : null,
      backdropStrength: num(z.backdropStrength, 70, 10, 100),
    }));
  }

  const groupKey = z => (scene.flat ? "" : `${z.behind || ""}\0${z.effectsFrom || ""}`);

  // What patch() found and made, for attach() and the editor: the scene's size, its layers, the zone layers (one per
  // behind/effectsFrom pair) and the font files the page has.
  const scene = { W: 1920, H: 1080, layers: [], fonts: [], groups: [], loaded: new Set(), flat: false, viewSize: null };

  // No scene: every zone on one layer W x H, drawn by the page itself (window.__laioCanvas.laio_z0). viewSize():
  // [width, height] of what shows the layer, covered by it and centred, for the part of it the monitor shows.
  function flat(W, H, viewSize) {
    Object.assign(scene, { W, H, layers: [], fonts: [], groups: [{ key: "", behind: null, effectsFrom: null, font: null }], loaded: new Set(), flat: true, viewSize });
  }

  // Notes the scene's layers (always, for the editor), then adds the zone layers to a parsed scene.json (in place).
  // tpl(): a text layer object to start from; nextId(): a fresh object id. Returns notes for the diagnostics.
  function patch(sc, zones, tpl, nextId) {
    const objects = sc.objects || (sc.objects = []);
    const ortho = sc.general?.orthogonalprojection || { width: 1920, height: 1080 };
    scene.W = +ortho.width || 1920; scene.H = +ortho.height || 1080;
    scene.layers = objects.filter(o => o && typeof o.name === "string" && !o.name.startsWith("LAIO "))
      .map(o => ({ name: o.name, effects: Array.isArray(o.effects) ? o.effects.length : 0, text: o.text != null }));
    scene.fonts = [...new Set(objects.map(o => o && typeof o.font === "string" ? o.font : null).filter(isFile))];
    scene.groups = []; scene.loaded = new Set(scene.fonts);
    if (!zones.length) return [];
    const notes = [];
    for (const z of zones) {
      const k = groupKey(z);
      let g = scene.groups.find(x => x.key === k);
      if (!g) scene.groups.push(g = { key: k, behind: z.behind, effectsFrom: z.effectsFrom, font: null });
      if (!g.font && isFile(z.font)) g.font = z.font;
    }
    const layer = (name, canvas, font, w, h) => Object.assign(tpl(), {
      id: nextId(), name, visible: true, laiocanvas: canvas, text: { value: " " }, alpha: 1, color: "1 1 1", castshadow: false,
      origin: `${(scene.W / 2).toFixed(3)} ${(scene.H / 2).toFixed(3)} 0`, scale: "1 1 1", angles: "0 0 0", size: `${w} ${h}`,
      horizontalalign: "center", verticalalign: "center", padding: 0, limitwidth: false, limitrows: false, pointsize: 32,
    }, font ? { font } : {});
    scene.groups.forEach((g, i) => {
      // A font file on the layer: WebWallGL loads it for the page, and this page draws with it.
      const o = layer(`LAIO zones ${i}`, `laio_z${i}`, g.font, scene.W, scene.H);
      if (g.font) scene.loaded.add(g.font);
      const from = g.effectsFrom && objects.find(x => x && x.name === g.effectsFrom);
      if (from && Array.isArray(from.effects) && from.effects.length) {
        o.effects = JSON.parse(JSON.stringify(from.effects));
        for (const e of o.effects) { e.id = nextId(); for (const ps of e.passes || []) ps.id = nextId(); }
      }
      let at = g.behind ? objects.findIndex(x => x && x.name === g.behind) : -1;
      if (at < 0) at = objects.length;
      objects.splice(at, 0, o);
      notes.push(`zones ${i}: ${at < objects.length - 1 ? `before "${objects[at + 1].name}"` : "on top"}, effects of "${g.effectsFrom || ""}": ${o.effects ? o.effects.length : 0}`);
    });
    // Other font files: a tiny layer each, so WebWallGL loads them too.
    for (const f of new Set(zones.map(z => z.font).filter(isFile))) {
      if (scene.loaded.has(f)) continue;
      objects.push(layer(`LAIO font ${scene.loaded.size}`, "laio_none", f, 2, 2));
      scene.loaded.add(f);
    }
    return notes;
  }

  // A zone's font as a CSS family (a font file: the family WebWallGL gave it, once loaded), or null.
  function family(font) {
    if (!font) return null;
    if (!isFile(font)) return `"${font}"`;
    const tail = "_" + font.split("/").pop().replace(/[^a-zA-Z0-9]/g, "_");
    for (const f of document.fonts) if (f.family.replace(/"/g, "").endsWith(tail)) return `"${f.family.replace(/"/g, "")}"`;
    return null;
  }

  // The sound the host sends the scene (scene.html keeps the last spectrum), shared by every lyrics zone.
  const hear = () => window.laioScene?.spectrum || null;

  const hash = s => { let h = 2166136261; for (let k = 0; k < s.length; k++) h = Math.imul(h ^ s.charCodeAt(k), 16777619); return h >>> 0; };

  // Made-up lyrics for the editor's preview, so zones can be placed with no music playing.
  // Made-up lines with punctuation and repeats in, to show what they do, and a weekday and a time (Notebook's and Rebus's pictures).
  const DEMO_TEXT = ["this is where your lyrics go", "every line, (every line)", "picks a zone and a style!", "oh",
    "longer lines shrink to fit inside the zone they land in", "hey, hey, hey", "\"drag the zones around\" - right?", "yeah yeah yeah",
    "call me friday night at 3 a.m."];
  const demoSong = () => {
    const lines = []; let t = 600;
    for (let i = 0; i < 24; i++) { lines.push({ t, w: DEMO_TEXT[i % DEMO_TEXT.length] }); t += [2200, 1400, 2600, 1200, 3400, 1100, 2000, 1800][i % 8]; }
    return { playing: true, title: "Song Title", artist: "Artist Name", sync: "LINE_SYNCED", lines, progressMs: 0 };
  };

  // Draws the zones and keeps them current. Returns { update(song), set(list, opts), editor(cmd, args), state() }.
  function attach(inst, list) {
    let zones = clean(list);
    if (!scene.groups.length && !zones.length) return null;
    let song = null, anchor = 0, demo = null, editing = false, hidden = false, dirty = true;
    const layers = scene.groups.map((g, i) => {
      const L = { frame: 0, group: i, draw: (ctx, W, H) => drawGroup(i, ctx, W, H) };
      (window.__laioCanvas ??= {})[`laio_z${i}`] = L;
      return L;
    });
    const cur = () => (demo ? demo.song : song);
    const pos = z => {
      const s = cur();
      if (!s) return 0;
      if (demo) return (performance.now() - demo.at) % (s.lines[s.lines.length - 1].t + 3000) + z.lead;
      return s.progressMs + (performance.now() - anchor) + z.lead;
    };
    // Per zone: its group (layer), a lyrics renderer or the text it shows (and the one fading out).
    let state = [];
    function build() {
      const old = state;
      state = zones.map((z, i) => {
        let g = scene.groups.findIndex(x => x.key === groupKey(z));
        const missing = g < 0;
        if (missing) g = 0; // no layer at that depth until the scene loads again: shown on the first one meanwhile
        const prev = old[i];
        const same = prev && prev.z.show === z.show && JSON.stringify([prev.z.font, prev.z.size, prev.z.styles, prev.z.mix, prev.z.colors, prev.z.sound, prev.z.held, prev.z.beat, prev.z.breaks, prev.z.cover])
          === JSON.stringify([z.font, z.size, z.styles, z.mix, z.colors, z.sound, z.held, z.beat, z.breaks, z.cover]);
        // A renderer kept for the same look reads its clock through `clock`, so a new "Show early" (lead) applies at once.
        const clock = same && prev.clock ? prev.clock : { z };
        clock.z = z;
        const st = { z, g, missing, clock, shown: prev?.shown ?? "", from: prev?.from ?? "", at: prev?.at ?? 0 };
        if (z.show === "lyrics") st.r = same && prev.r ? prev.r : window.LaioLyrics.renderer(
          { size: z.size, family: () => family(z.font), colors: z.colors, styles: z.styles, mix: z.mix, audio: z.sound ? hear : null, held: z.held, beat: z.beat, breaks: z.breaks, cover: z.cover, subtitles: z.subtitles }, cur, () => pos(clock.z));
        return st;
      });
      dirty = true;
      zap = null;
    }
    let zap = null; // lyricZones()'s
    build();

    // Each block's zone, for the whole song (the same each time it plays, seeking too): a block stays in its zone and
    // the lyrics may go on to another (by a seed, never the same one) where it fits, but not at every such place, and
    // never after a single block there: after a pause (an empty or ♪ line) or as a part sung before starts or ends (a
    // chorus coming back, lyricsengine.js ref), 65 in 100 times; as the song's hook comes in, or on each block from the
    // 4th in one zone, 35 in 100 (most runs end by the 7th); after 8 blocks, surely. An empty block keeps the zone before it. (On a 3.5-minute song: 12
    // moves, against 21 when every such place moved it.)
    // Side words (lyricsengine.js sideOf: in brackets, or a quote ending a line) of a block that has other words too go
    // to another zone (side; for a run of blocks in one zone always the same one), where the lyrics aren't: not in a
    // block the lyrics have just moved in (the zone they left is still handing over). As the hook comes in (the first
    // block with it after one without), in a block with other words too and no side words, half the time (by a seed)
    // the lyrics don't move on there: the other zone echoes the hook's words instead, as they are sung (echo), and
    // lets them go as the block ends.
    let areaKey = "", areaOut = [];
    function areaPlan(s, lz) {
      const k = `${s.title}\0${s.artist}\0${s.lines.length}\0${s.lines[0].t}\0${lz.length}`;
      if (k === areaKey) return areaOut;
      const ch = lz[0].r.plan()?.chunks || [], n = lz.length, rep = c => c.ref != null;
      let z = hash(`${s.title}\0${s.artist}`) % n, run = 0, from = 0, pv = null, gap = false;
      areaOut = ch.map((cu, i) => {
        if (!cu.n) { gap = true; return { z, side: -1, echo: -1 }; }
        const echo = cu.hook && !pv?.hook && cu.hookRun && !cu.side && hash(`${s.title}\0e${i}`) % 100 < 50;
        if (pv && run >= 2 && !echo) {
          const roll = hash(`${s.title}\0c${i}`) % 100;
          const strong = gap || rep(cu) !== rep(pv), weak = (cu.hook && !pv.hook) || run >= 4;
          if (strong && roll < 65 || weak && roll < 35 || run >= 8) { z = (z + 1 + hash(`${s.title}\0${i}`) % (n - 1)) % n; run = 0; from = i; }
        }
        run++; pv = cu; gap = false;
        const free = run > 1 || i === 0, other = (z + 1 + hash(`${s.title}\0a${from}`) % (n - 1)) % n;
        return { z, side: free && cu.side ? other : -1, echo: echo && free ? other : -1 };
      });
      areaKey = k;
      return areaOut;
    }

    // What each lyrics zone shows (st.now: { ci, block; part, undefined for all of it, "main", "side" or "hook" }):
    // the block playing in its zone (areaPlan), its side words or the hook's echo in theirs. What a zone stops showing leaves where it is as
    // the new comes in (st.past; its zone's "handover", lyricsengine.js drawPast): a block whose lyrics went on to
    // another zone, side words that came to an end; the block after in the same zone, for the same part, takes over
    // as with one zone. With "teleport" a streak of light runs from the zone the lyrics left to the new one (zap).
    function lyricZones() {
      const s = cur();
      const lz = state.filter(st => st.r);
      if (!s || !s.playing || s.sync !== "LINE_SYNCED" || !s.lines?.length || !lz.length) { for (const st of lz) st.now = st.past = null; return; }
      const ci = lz[0].r.shownBlock();
      const plan = lz.length > 1 ? areaPlan(s, lz) : [], a = ci >= 0 && ci < plan.length ? plan[ci] : { z: 0, side: -1, echo: -1 };
      const want = new Map([[lz[a.z], { ci, part: a.side >= 0 ? "main" : undefined }]]);
      if (a.side >= 0) want.set(lz[a.side], { ci, part: "side" });
      else if (a.echo >= 0) want.set(lz[a.echo], { ci, part: "hook" });
      const kind = x => (x.part === "main" ? undefined : x.part); // the lyrics (all or main), or side words, or an echo
      for (const st of lz) {
        const was = st.now, now = want.get(st) || null;
        st.now = now;
        if (!was || now && was.ci === now.ci && kind(was) === kind(now)) continue;
        if (now && now.ci < was.ci) { st.past = null; continue; } // back in the song: nothing to hand over
        if (now && kind(was) === kind(now)) continue; // the next block, as with one zone
        const how = st.z.handover || "hand";
        if (was.ci < 0 || how === "cut") continue;
        st.past = { ci: was.ci, part: was.part, at: pos(st.z), how };
        if (how === "teleport" && !kind(was)) zap = { from: st, to: lz[a.z], t: performance.now() };
      }
    }
    const textOf = z => {
      const s = cur();
      if (!s || !s.playing) return "";
      const t = z.show === "title" ? s.title || "" : z.show === "artist" ? s.artist || "" : [s.title, s.artist].filter(Boolean).join("  ·  ");
      return z.upper ? t.toLocaleUpperCase() : t;
    };

    const meas = document.createElement("canvas").getContext("2d");
    // One line of text fitted to the zone: as big as `size` allows, smaller to fit the width and height (down to a
    // third), then cut with "…".
    function fitText(z, text, zw, zh, fam) {
      let px = Math.min(z.size * 3.4, zh * 0.78);
      meas.font = `${px}px ${fam}`;
      let w = meas.measureText(text).width;
      if (w > zw * 0.96) { const k = Math.max(1 / 3, zw * 0.96 / w); px *= k; meas.font = `${px}px ${fam}`; w = meas.measureText(text).width; }
      let t = text;
      while (w > zw * 0.96 && t.length > 1) { t = t.slice(0, -1); w = meas.measureText(t.trimEnd() + "…").width; }
      return { px, text: t === text ? t : t.trimEnd() + "…" };
    }
    function drawText(ctx, st, zw, zh, now) {
      const z = st.z, fam = family(z.font) || `"Segoe UI", sans-serif`;
      const e = Math.min(1, (now - st.at) / FADE);
      const one = (text, alpha) => {
        if (!text || alpha <= 0) return;
        const f = fitText(z, text, zw, zh, fam);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.font = `${f.px}px ${fam}`; ctx.textBaseline = "middle";
        ctx.textAlign = z.align;
        if (z.shadow) { ctx.shadowColor = "rgba(0,0,0,0.5)"; ctx.shadowBlur = f.px * 0.15; ctx.shadowOffsetY = f.px * 0.05; }
        ctx.fillStyle = z.color || "#FFFFFF";
        ctx.fillText(f.text, z.align === "left" ? -zw / 2 + zw * 0.02 : z.align === "right" ? zw / 2 - zw * 0.02 : 0, 0);
        ctx.restore();
      };
      one(st.from, 1 - e);
      one(st.shown, e);
      return e < 1;
    }

    // The part of a zone the monitor shows, where text goes: a scene wider or taller than the monitor is cropped
    // (only its middle shows), so text fitted to a zone that runs past the crop would be cut off or unseen. For zones
    // at 0, 90 or 180 degrees: the zone cut to the visible part (when at least 8 px of it shows); others as they are.
    // Returns [centre x, centre y, width, height] in the zone's own turn.
    function shownPart(z, W, H, v) {
      const zw = z.w * W, zh = z.h * H, cx = z.x * W, cy = z.y * H, a = ((z.angle % 180) + 180) % 180;
      const turned = Math.abs(a - 90) < 1;
      if (!turned && a > 1 && a < 179) return [cx, cy, zw, zh];
      const bw = turned ? zh : zw, bh = turned ? zw : zh;
      const l = Math.max(cx - bw / 2, v.x0 * W), r = Math.min(cx + bw / 2, v.x1 * W), t = Math.max(cy - bh / 2, v.y0 * H), b = Math.min(cy + bh / 2, v.y1 * H);
      if (r - l < 8 || b - t < 8) return [cx, cy, zw, zh];
      return [(l + r) / 2, (t + b) / 2, turned ? b - t : r - l, turned ? r - l : b - t];
    }

    // A zone with a backdrop is drawn on a canvas of its own first, its letters alone (no glow or shadow: spread out and
    // stacked, a glowing word's faint edges grew into a wide muddy cloud with its colour on top). A black copy of that,
    // spread out a little (halo) or a lot (cloud) and blurred, goes on the layer, and the text over it as without one.
    const offs = new WeakMap();
    const canvasOf = (st, k, w, h) => {
      let c = offs.get(st)?.[k];
      if (!c) { const m = offs.get(st) || {}; c = m[k] = document.createElement("canvas"); offs.set(st, m); }
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      const g = c.getContext("2d");
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.filter = "none"; g.clearRect(0, 0, w, h);
      return [c, g];
    };
    function withBackdrop(ctx, st, zw, zh, paint) {
      const z = st.z, m = ctx.getTransform(), s = Math.max(0.25, Math.hypot(m.a, m.b));
      const a = z.backdropStrength / 100, px = z.size * 3.4 * s; // the text's size, in canvas pixels
      const halo = z.backdrop === "halo";
      const spread = Math.max(1.5, px * (halo ? 0.05 : 0.2)), blur = Math.max(2, px * (halo ? 0.06 : 0.45));
      // Room around the zone for the dark part, which reaches past it (text can fill a zone).
      const pad = Math.ceil(spread + blur / Math.min(1, s) * (halo ? 6 : 2.2)), ow = Math.max(1, Math.ceil(zw * s)) + 2 * pad, oh = Math.max(1, Math.ceil(zh * s)) + 2 * pad;
      const [off, o] = canvasOf(st, "text", ow, oh);
      if (!Object.hasOwn(o, "shadowBlur")) for (const [k, v] of [["shadowBlur", 0], ["shadowColor", "transparent"]]) Object.defineProperty(o, k, { get: () => v, set() {} });
      o.setTransform(s, 0, 0, s, pad, pad);
      paint(o);
      const [sil, g] = canvasOf(st, "dark", ow, oh);
      g.filter = "brightness(0)"; // black, same alpha
      for (let k = 0, n = halo ? 8 : 12; k < n; k++) { const t = k / n * 2 * Math.PI; g.drawImage(off, Math.cos(t) * spread, Math.sin(t) * spread); }
      g.drawImage(off, 0, 0);
      const x = -pad / s, w = ow / s, h = oh / s;
      // The wide blurs are done at a quarter of the size: they look the same there and cost a fraction.
      const qw = Math.ceil(ow / 4), qh = Math.ceil(oh / 4);
      const soft = (from, k, px, times = 1) => {
        const [c, g] = canvasOf(st, k, qw, qh);
        g.filter = `blur(${(px / 4).toFixed(1)}px)`;
        for (let n = 0; n < times; n++) g.drawImage(from, 0, 0, qw, qh);
        return c;
      };
      ctx.save();
      const al = ctx.globalAlpha;
      if (halo) { // close to the letters, and fainter further out, so it has no edge
        ctx.globalAlpha = al * Math.min(1, a * 0.55); ctx.drawImage(soft(sil, "wide", blur * 4 / s), x, x, w, h);
        ctx.globalAlpha = al * Math.min(1, a * 0.9); ctx.filter = `blur(${(blur / s).toFixed(1)}px)`; ctx.drawImage(sil, x, x, w, h);
      } else { // thin letters leave little to blur, so a blurred copy stacked a few times fills the shape in first
        const dark = soft(soft(sil, "fill", spread * 0.7, 5), "wide", blur / s);
        ctx.globalAlpha = al * a * 0.95; ctx.drawImage(dark, x, x, w, h); ctx.drawImage(dark, x, x, w, h);
      }
      ctx.restore();
      paint(ctx); // the text itself, with its glow
    }

    function drawGroup(g, ctx, W, H) {
      if (hidden) return;
      lyricZones();
      const now = performance.now(), v = info().view;
      for (const st of state) {
        if (st.g !== g) continue;
        const z = st.z;
        if (editing) { // the zone as set
          const zw = z.w * W, zh = z.h * H;
          ctx.save();
          ctx.translate(z.x * W, z.y * H); ctx.rotate(-z.angle * DEG);
          ctx.setLineDash([zw / 60, zw / 90]); ctx.lineWidth = Math.max(2, W / 900);
          ctx.strokeStyle = st.missing ? "rgba(255,170,60,0.9)" : "rgba(255,255,255,0.75)";
          ctx.strokeRect(-zw / 2, -zh / 2, zw, zh);
          ctx.restore();
        }
        const [cx, cy, zw, zh] = shownPart(z, W, H, v);
        if (st.r ? !st.now && !st.past : !st.shown && !st.from) continue; // nothing to draw
        // Draws the zone's text with the zone's top left at 0, 0.
        const paint = c => {
          if (!st.r) { c.translate(zw / 2, zh / 2); drawText(c, st, zw, zh, now); }
          else {
            const p = st.past;
            if (p && !st.r.drawPast(c, zw, zh, p.ci, p.at, p.how, p.part)) st.past = null; // all gone
            if (st.now) st.r.draw(c, zw, zh, undefined, st.now.part);
          }
        };
        ctx.save();
        ctx.translate(cx, cy); ctx.rotate(-z.angle * DEG); ctx.translate(-zw / 2, -zh / 2);
        if (z.backdrop) withBackdrop(ctx, st, zw, zh, paint); else paint(ctx);
        ctx.restore();
      }
      if (zap && zap.to.g === g) { const e = (now - zap.t) / 420; if (e >= 1) zap = null; else drawZap(ctx, W, H, zap, e); }
    }
    // The teleport's streak of light (e: 0-1 over 420 ms): a bright head runs from the old zone's middle to the new
    // one's, its tail after it, with a flash where it leaves and one where it lands; in the new zone's colour.
    function drawZap(ctx, W, H, zp, e) {
      const a = zp.from.z, b = zp.to.z, x0 = a.x * W, y0 = a.y * H, dx = b.x * W - x0, dy = b.y * H - y0;
      const ease = t => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
      const h = ease(e / 0.75), t = ease((e - 0.2) / 0.8);
      const c = b.colors[1] || b.colors[0] || "#9FE8FF", wd = Math.max(3, Math.min(W, H) * 0.006);
      ctx.save();
      ctx.globalCompositeOperation = "lighter"; ctx.lineCap = "round"; ctx.shadowColor = c; ctx.shadowBlur = wd * 4;
      if (h - t > 0.002) {
        const g = ctx.createLinearGradient(x0 + dx * t, y0 + dy * t, x0 + dx * h, y0 + dy * h);
        g.addColorStop(0, "rgba(255,255,255,0)"); g.addColorStop(0.7, c); g.addColorStop(1, "#FFFFFF");
        ctx.strokeStyle = g; ctx.lineWidth = wd;
        ctx.beginPath(); ctx.moveTo(x0 + dx * t, y0 + dy * t); ctx.lineTo(x0 + dx * h, y0 + dy * h); ctx.stroke();
      }
      ctx.fillStyle = c;
      if (e < 0.35) { ctx.globalAlpha = 1 - e / 0.35; ctx.beginPath(); ctx.arc(x0, y0, wd * (2 + 6 * e / 0.35), 0, 2 * Math.PI); ctx.fill(); }
      if (e > 0.6) { const k = (e - 0.6) / 0.4; ctx.globalAlpha = 1 - k; ctx.beginPath(); ctx.arc(x0 + dx, y0 + dy, wd * (2 + 10 * k), 0, 2 * Math.PI); ctx.fill(); }
      ctx.restore();
    }

    // Text changes start a fade; lyrics redraw at up to 30 fps while a song with them plays.
    let lastBump = 0, live = false;
    (function tick(now) {
      for (const st of state) {
        if (st.r) continue;
        const t = textOf(st.z);
        if (t !== st.shown) { st.from = now - st.at < FADE ? "" : st.shown; st.shown = t; st.at = now; dirty = true; }
        if (now - st.at < FADE) dirty = true;
      }
      const s = cur();
      const lyr = !!(s && s.playing && s.sync === "LINE_SYNCED" && s.lines?.length && state.some(st => st.r));
      if ((dirty || lyr || live || editing) && now - lastBump >= 1000 / 30) {
        lastBump = now; dirty = false; live = lyr;
        for (const L of layers) L.frame++;
      }
      requestAnimationFrame(tick);
    })(performance.now());

    // The part of the scene the monitor shows (WebWallGL covers the canvas with the scene, centred), 0-1.
    // A picture of the scene without the zones, for the editor to draw on.
    async function capture() {
      hidden = true; for (const L of layers) L.frame++;
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 80))));
      try { return await snap(inst); } finally { hidden = false; dirty = true; }
    }

    return {
      update(d) { song = d; anchor = performance.now() - (+d.age || 0); dirty = true; },
      // New zones while the scene runs. Returns whether some need the scene loaded again (a new depth, effect source
      // or font file).
      set(list, opts = {}) {
        zones = clean(list);
        if ("editing" in opts) editing = !!opts.editing;
        if ("demo" in opts) demo = opts.demo ? { song: demoSong(), at: performance.now() } : null;
        build();
        return { reload: needsReload(zones) };
      },
      async editor(cmd) {
        if (cmd === "info") return { ...info(), capture: await capture() };
        return null;
      },
      state: () => ({ zones: zones.length, groups: scene.groups.length, playing: !!song?.playing, demo: !!demo, editing,
        lyrics: zones.filter(z => z.show === "lyrics").map(z => ({ held: z.held || "normal", beat: z.sound ? z.beat || "subtle" : "off", breaks: z.sound ? z.breaks || "words" : "off" })) }),
    };
  }

  // The monitor's picture of the scene as a JPEG data URL, at most 1280 px wide.
  async function snap(inst) {
    let r = await inst.captureAsync();
    if (!r) return null;
    if (r instanceof Blob) r = await createImageBitmap(r);
    else if (typeof r === "string") { const im = new Image(); im.src = r; await im.decode(); r = im; }
    const sw = r.width || r.naturalWidth, sh = r.height || r.naturalHeight, k = Math.min(1, 1280 / sw);
    const c = document.createElement("canvas"); c.width = Math.round(sw * k); c.height = Math.round(sh * k);
    c.getContext("2d").drawImage(r, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.85);
  }

  function needsReload(zones) {
    if (scene.flat) return false;
    return zones.some(z => !scene.groups.some(g => g.key === groupKey(z)) || (isFile(z.font) && !scene.loaded.has(z.font)));
  }
  // For the editor: the scene's size, its layers and fonts, the styles, and the part of the scene the monitor shows
  // (WebWallGL covers the canvas with the scene, centred), 0-1.
  function info() {
    const c = scene.viewSize ? null : document.querySelector("#stage canvas");
    const [cw, ch] = scene.viewSize ? scene.viewSize() : [c?.width || scene.W, c?.height || scene.H];
    const k = Math.max(cw / scene.W, ch / scene.H), vw = cw / k / scene.W, vh = ch / k / scene.H;
    return { W: scene.W, H: scene.H, flat: scene.flat, layers: scene.layers, fonts: scene.fonts, styles: Object.keys(window.LaioLyrics?.styles || {}), beatStyles: window.LaioLyrics?.beatStyles || [],
      view: { x0: (1 - vw) / 2, y0: (1 - vh) / 2, x1: (1 + vw) / 2, y1: (1 + vh) / 2 } };
  }

  window.LaioSceneZones = { clean, patch, flat, attach, info, snap, needsReload, scene, family };
})();
