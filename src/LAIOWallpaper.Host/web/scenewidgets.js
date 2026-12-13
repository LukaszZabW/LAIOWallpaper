// LAIOWallpaper scene widgets: text that becomes part of a Wallpaper Engine scene (the song playing, its lyrics).
//
// The host passes the widgets for this wallpaper ("sceneWidgets" in the config) in the page URL. Before WebWallGL reads
// the scene, wrapSource() adds one text layer per widget to its scene.json:
//   - it looks like one of the scene's own text layers ("style", by name; else the first text layer): its font,
//     colour, brightness, alpha, shadow. A scene without one falls back to a plain sans-serif.
//   - it sits in the layer stack right before the layer named "behind", so that layer and everything after it (a
//     building, a character) draws over it, and the scene's effects apply as to any layer. Without "behind" it is on top.
//   - its text comes from a small script that reads a user property (laio_w0, laio_w1, ...) and fades between values.
// attach() then sets those properties from the host's {t:"song"} messages: the song and line-timed lyrics from
// Spotify (the LAIOWallpaper extension, or a song server).
//
// Widget fields (x is where left-aligned text starts and right-aligned text ends): widget ("title", "artist", "song" = title · artist, "lyrics", "lyricsNext", "lyricsPop": the line
// playing as moving lettering, see below), x and y (the text's
// anchor, 0-1 across and down the scene), valign ("top": y is the top of the text and more lines go down; "bottom":
// they go up; "center", the default: both ways), size (point size in scene pixels), behind, style, align ("left", "center",
// "right"), width (0-1 of the scene: longer text wraps), rows (most lines, 1-4; text beyond ends in "…"), color
// ("r g b", 0-1), alpha (0-1), and for a look of its own: font (a font file in the scene or in WE's assets, e.g.
// "fonts/Lazer84.ttf", or an installed font by name, e.g. "Impact"), effectsFrom (a layer whose effects the text gets too, e.g. the scene's audio-reactive colour
// split), shadow (true/false), angle (degrees, counter-clockwise), brightness, upper (true: capitals), box (a
// background colour, "r g b": a caption box around the text) and boxPadding (its margin, in the text's height; 0.5).
//
// "lyricsPop" is drawn by this page rather than as WE text (a WebWallGL patch: a text layer with "laiocanvas" is drawn
// by window.__laioCanvas[name]), still in the scene's layer stack and with the layer's effects: the line playing as
// moving lettering, drawn by lyricsengine.js in one of its styles (classic, oneword, karaoke, outline, glitch,
// typewriter; docs/lyrics-styles.md). Fields: x, y (the block's centre), width (0-1), size (the base point size),
// font (an installed font or a scene font file), colors (CSS colours to pair up), styles (names to mix; all by
// default), mix ("shape", the default: the song's shape decides, "line": a style per line, "song": one per song), lead, behind, effectsFrom, angle, alpha.
(() => {
  let sceneWidth = 0; // the patched scene's width (scene px), for fitting text in attach()
  const KINDS = ["title", "artist", "song", "lyrics", "lyricsNext", "lyricsPop"];
  const hear = () => window.laioScene?.spectrum || null; // the sound the host sends the scene, for lyricsPop

  // The text script of widget i. WE calls update() every frame for a text layer's "text" value and shows what it
  // returns; applyUserProperties() gets the page's setProperties() values.
  // The page may send a point size with the text (laio_s<i>), to fit a one-line text to its box; it takes effect when
  // that text does.
  const script = (i, baseAlpha) => `'use strict';
const KEY = 'laio_w${i}', SKEY = 'laio_s${i}', BASE = ${baseAlpha}, FADE = 0.35;
let want = '', shown = '', fade = 0, wantSize = 0;
const raw = v => (v && typeof v === 'object' && 'value' in v ? v.value : v);
export function applyUserProperties(p) {
  if (!p) return;
  if (SKEY in p) wantSize = Number(raw(p[SKEY])) || 0;
  if (!(KEY in p)) return;
  const v = raw(p[KEY]);
  want = v == null ? '' : String(v);
}
export function update(value) {
  const dt = Math.min(0.1, engine.frametime || 1 / 30);
  if (want !== shown) {
    fade = Math.max(0, fade - dt / FADE);
    if (fade === 0 || shown === '') { shown = want; fade = 0; if (wantSize > 0) thisLayer.pointsize = wantSize; }
  } else if (shown !== '' && fade < 1) fade = Math.min(1, fade + dt / FADE);
  thisLayer.alpha = BASE * fade;
  return shown;
}`;

  // A widget's font as a CSS family: an installed font by name, or a font file of the scene's, which WebWallGL adds to
  // the page as "wefont_<id>_<file name>" once a text layer uses it. Null for none (or not loaded yet).
  function family(w) {
    if (!w.font || /^systemfont_/i.test(w.font)) return null;
    if (!/\.(ttf|otf)$/i.test(w.font)) return `"${w.font}"`;
    const tail = "_" + w.font.split("/").pop().replace(/[^a-zA-Z0-9]/g, "_");
    for (const f of document.fonts) if (f.family.replace(/"/g, "").endsWith(tail)) return `"${f.family.replace(/"/g, "")}"`;
    return null;
  }

  const num = (v, d, lo, hi) => (typeof v === "number" && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  const plain = v => (v && typeof v === "object" && !Array.isArray(v) && "value" in v ? v.value : v); // drop a {user, value} binding

  function clean(list) {
    return (Array.isArray(list) ? list : []).filter(w => w && KINDS.includes(w.widget)).slice(0, 8).map(w => ({
      widget: w.widget,
      x: num(w.x, 0.5, 0, 1), y: num(w.y, 0.5, 0, 1), size: num(w.size, 32, 4, 400), width: num(w.width, 0.6, 0.05, 1),
      height: typeof w.height === "number" ? num(w.height, 0.3, 0.05, 1) : null, // lyricsPop: the box's height (0-1 of the scene)
      rows: Math.round(num(w.rows, w.widget.startsWith("lyrics") ? 2 : 1, 1, 4)),
      align: ["left", "center", "right"].includes(w.align) ? w.align : "center",
      valign: ["top", "center", "bottom"].includes(w.valign) ? w.valign : "center",
      behind: typeof w.behind === "string" ? w.behind : null, style: typeof w.style === "string" ? w.style : null,
      color: typeof w.color === "string" ? w.color : null, alpha: typeof w.alpha === "number" ? num(w.alpha, 1, 0, 1) : null,
      font: typeof w.font === "string" && /^(fonts\/[^\\:]+\.(ttf|otf)|systemfont_[a-z]+|[A-Za-z0-9][A-Za-z0-9 -]{0,40})$/.test(w.font) ? w.font : null,
      effectsFrom: typeof w.effectsFrom === "string" ? w.effectsFrom : null,
      shadow: typeof w.shadow === "boolean" ? w.shadow : null,
      angle: num(w.angle, 0, -180, 180), brightness: typeof w.brightness === "number" ? num(w.brightness, 1, 0, 4) : null,
      upper: w.upper === true,
      // Lyrics show this much early (ms), for the time a position takes from Spotify to here.
      lead: num(w.lead, 250, -2000, 2000),
      box: typeof w.box === "string" && /^\s*[\d.]+\s+[\d.]+\s+[\d.]+\s*$/.test(w.box) ? w.box.trim() : null,
      boxPadding: num(w.boxPadding, 0.5, 0, 3),
      colors: (Array.isArray(w.colors) ? w.colors : []).filter(c => typeof c === "string" && /^#[0-9a-f]{3,8}$/i.test(c)).slice(0, 8),
      cover: w.cover !== false,
      // lyricsPop: the styles to mix (lyricsengine.js; all when none): picked by the song's shape, a new one each line,
      // or one per song.
      styles: (Array.isArray(w.styles) ? w.styles : typeof w.styles === "string" ? [w.styles] : [])
        .filter(n => typeof n === "string" && window.LaioLyrics?.styles[n]).slice(0, 16),
      mix: w.mix === "song" || w.mix === "line" ? w.mix : "shape",
    }));
  }

  // Adds the widget layers to a parsed scene.json (in place), then the text zones' (scenezones.js). Returns notes for
  // the diagnostics.
  function patchScene(scene, widgets, zones = []) {
    const objects = scene.objects || (scene.objects = []);
    const ortho = scene.general?.orthogonalprojection || { width: 1920, height: 1080 };
    const W = +ortho.width || 1920, H = +ortho.height || 1080;
    sceneWidth = W;
    let id = objects.reduce((m, o) => Math.max(m, +o.id || 0), 0);
    const texts = objects.filter(o => o && o.text != null);
    const notes = [];
    widgets.forEach((w, i) => {
      const tpl = (w.style && texts.find(o => o.name === w.style)) || texts[0] || null;
      const base = tpl ? JSON.parse(JSON.stringify(tpl)) : { font: "systemfont_segoeui", color: "1 1 1", brightness: 1, alpha: 1 };
      for (const k of ["parent", "attachment", "instance", "effects", "animationlayers", "config", "dependencies"]) delete base[k];
      for (const k of Object.keys(base)) base[k] = plain(base[k]);
      const pop = w.widget === "lyricsPop";
      const alpha = w.alpha ?? (pop ? 1 : typeof base.alpha === "number" ? base.alpha : 1);
      // A point is about 3.4 scene pixels high in WebWallGL; rows of 1.3 lines' height each, plus room for effects. The
      // box is centred on the anchor, so text that hangs from it (or stands on it) needs twice the height.
      const boxH = pop ? (w.height ? w.height * H : w.size * 3.4 * 4.6) : w.size * 3.4 * 1.3 * w.rows * (w.valign === "center" ? 1 : 2) + w.size * 2;
      const o = Object.assign(base, {
        id: ++id, name: `LAIO ${w.widget}`, visible: true,
        // WE's scene space: origin at the bottom left, y up. The origin is the text's anchor: "top" text hangs from it.
        origin: `${(w.x * W).toFixed(3)} ${((1 - w.y) * H).toFixed(3)} 0`,
        scale: "1 1 1", angles: "0 0 0", pointsize: w.size,
        // Text aligned left starts at the anchor and runs right (right: ends at it), so its box, centred on the anchor,
        // needs twice the width.
        size: `${(w.width * W * (w.align === "center" ? 1 : 2)).toFixed(1)} ${boxH.toFixed(1)}`,
        horizontalalign: w.align, verticalalign: w.valign, padding: 0,
        // WE's text box options: wrap a little inside the box (slanted and brush fonts reach past their measured
        // width), at most `rows` lines, "…" after the last.
        limitwidth: true, maxwidth: Math.round(w.width * W * 0.9), limitrows: true, maxrows: w.rows, limituseellipsis: true,
        alpha: 0, text: { value: "", script: script(i, alpha) },
      });
      if (pop) Object.assign(o, { laiocanvas: `laio_k${i}`, text: { value: " " }, alpha, color: "1 1 1", castshadow: false,
        verticalalign: "center", horizontalalign: "center", limitwidth: false, limitrows: false });
      else if (w.color) o.color = w.color;
      if (w.font && (!pop || /\.(ttf|otf)$/i.test(w.font))) o.font = w.font; // a font file on the pop layer: WebWallGL loads it for the page
      if (w.shadow != null) o.castshadow = w.shadow;
      if (w.brightness != null) o.brightness = w.brightness;
      // A caption box: WE's text background, fitted to the lines by a WebWallGL patch (laiobackgroundfit, in px).
      // The layer's colour tints the whole text image, box included: with a box it stays white and the letters get
      // the text colour (laiotextcolor, another patch).
      if (w.box) Object.assign(o, { opaquebackground: true, backgroundcolor: w.box, backgroundbrightness: 1,
        laiobackgroundfit: Math.max(1, w.size * 3.4 * w.boxPadding), laiotextcolor: o.color || "1 1 1", color: "1 1 1" });
      if (w.angle) o.angles = `0 0 ${(w.angle * Math.PI / 180).toFixed(5)}`;
      // Another layer's effects (WE's angles are radians, effects keep their user-property bindings, so a scene setting
      // that drives the original drives the copy too); every effect and pass gets a fresh id.
      // Not for left- or right-aligned text: WebWallGL's effect pass cuts such text where it starts.
      const from = w.effectsFrom && w.align === "center" && objects.find(x => x && x.name === w.effectsFrom);
      if (from && Array.isArray(from.effects) && from.effects.length) {
        o.effects = JSON.parse(JSON.stringify(from.effects));
        for (const e of o.effects) { e.id = ++id; for (const ps of e.passes || []) ps.id = ++id; }
      }
      let at = w.behind ? objects.findIndex(x => x && x.name === w.behind) : -1;
      if (at < 0) at = objects.length;
      objects.splice(at, 0, o);
      notes.push(`${w.widget}: ${tpl ? `styled like "${tpl.name}"` : "no text layer to copy"}, ${at < objects.length - 1 ? `before "${objects[at + 1].name}"` : "on top"}`
        + (w.effectsFrom ? `, effects of "${w.effectsFrom}": ${w.align !== "center" ? "not with left/right alignment" : o.effects ? o.effects.length : "none found"}` : ""));
    });
    if (window.LaioSceneZones) {
      const tpl = () => {
        const b = texts[0] ? JSON.parse(JSON.stringify(texts[0])) : { font: "systemfont_segoeui", brightness: 1 };
        for (const k of ["parent", "attachment", "instance", "effects", "animationlayers", "config", "dependencies"]) delete b[k];
        for (const k of Object.keys(b)) b[k] = plain(b[k]);
        return b;
      };
      notes.push(...window.LaioSceneZones.patch(scene, zones, tpl, () => ++id));
    }
    return notes;
  }

  // scene.pkg: "PKGVxxxx", entry count, then (name, offset, size) per entry, then the data (offsets from its start).
  // The patched scene.json goes at the end of the data and only its own entry changes, so no other offset moves.
  function patchPkg(buf, edit) {
    const dv = new DataView(buf), dec = new TextDecoder();
    let p = 0;
    const u32 = () => { const v = dv.getUint32(p, true); p += 4; return v; };
    const str = () => { const n = u32(); const s = dec.decode(new Uint8Array(buf, p, n)); p += n; return s; };
    str(); // version
    const count = u32(), entries = [];
    for (let i = 0; i < count; i++) { const name = str(); const at = p; entries.push({ name, at, off: u32(), size: u32() }); }
    const base = p, e = entries.find(x => x.name === "scene.json");
    if (!e) return buf;
    const patched = edit(new Uint8Array(buf, base + e.off, e.size));
    if (!patched) return buf;
    const out = new Uint8Array(buf.byteLength + patched.byteLength);
    out.set(new Uint8Array(buf), 0);
    out.set(patched, buf.byteLength);
    const odv = new DataView(out.buffer);
    odv.setUint32(e.at, buf.byteLength - base, true);
    odv.setUint32(e.at + 4, patched.byteLength, true);
    return out.buffer;
  }

  // A WebWallGL source whose scene.json (loose or in scene.pkg) has the widget layers added.
  // With no widgets or zones the scene is only read (scenezones.js notes its layers for the text editor).
  function wrapSource(source, list, report) {
    const widgets = clean(list), zones = window.LaioSceneZones ? window.LaioSceneZones.clean(list) : [];
    const edit = bytes => {
      try {
        const scene = JSON.parse(new TextDecoder().decode(bytes));
        report(patchScene(scene, widgets, zones));
        if (!widgets.length && !zones.length) return null;
        return new TextEncoder().encode(JSON.stringify(scene));
      } catch (e) { report([`scene.json not changed: ${e && e.message || e}`]); return null; }
    };
    return {
      ...source,
      async scenePkg(signal) { return patchPkg(await source.scenePkg(signal), edit); },
      async sceneDir(signal) {
        const dir = source.sceneDir ? await source.sceneDir(signal) : null;
        if (!dir) return dir;
        return { ...dir, async read(path, s) { const b = await dir.read(path, s); return path === dir.entry && b ? (edit(b) || b) : b; } };
      },
    };
  }

  const lineAt = (lines, ms) => window.LaioLyrics.lineAt(lines, ms);

  // Feeds the widget layers from {t:"song", playing, title, artist, progressMs, age, sync, lines:[{t, w}]} messages.
  function attach(inst, list) {
    const widgets = clean(list);
    if (!widgets.length) return null;
    let song = null, anchor = 0; // anchor: performance.now() at progressMs
    const hide = { on: false }; // the text editor takes its picture without these
    const last = widgets.map(() => null);
    const texts = () => {
      if (!song || !song.playing || hide.on) return widgets.map(() => "");
      const ms = song.progressMs + (performance.now() - anchor);
      const lines = song.sync === "LINE_SYNCED" && Array.isArray(song.lines) ? song.lines : [];
      const atFor = w => (lines.length ? lineAt(lines, ms + w.lead) : -1);
      const line = i => (i >= 0 && i < lines.length ? String(lines[i].w || "").replace(/♪/g, "").trim() : "");
      return widgets.map(w => {
        const v = pick(w);
        return w.upper ? v.toLocaleUpperCase() : v;
      });
      function pick(w) {
        switch (w.widget) {
          case "title": return song.title || "";
          case "artist": return song.artist || "";
          case "song": return [song.title, song.artist].filter(Boolean).join("  ·  ");
          case "lyrics": return line(atFor(w));
          case "lyricsNext": return line(atFor(w) + 1);
        }
        return "";
      }
    };
    // One-line text shrinks (to half its size at most) to fit its box before WE's "…" cuts it, measured in its font.
    const meas = document.createElement("canvas").getContext("2d");
    const fitSize = (w, text) => {
      const fam = text && w.rows === 1 && w.widget !== "lyricsPop" ? family(w) : null;
      if (!fam || !sceneWidth) return 0;
      meas.font = `${w.size * 3.4}px ${fam}`;
      const need = meas.measureText(text).width, room = w.width * sceneWidth * 0.86;
      return need > room ? Math.max(w.size * 0.5, w.size * room / need) : w.size;
    };
    const push = () => {
      const t = texts(), changed = {};
      t.forEach((v, i) => {
        if (v === last[i]) return;
        last[i] = v; changed[`laio_w${i}`] = v;
        const size = fitSize(widgets[i], v);
        if (size) changed[`laio_s${i}`] = size;
      });
      if (Object.keys(changed).length) inst.setProperties(changed);
    };
    setInterval(push, 100);
    const pops = widgets.map((w, i) => w.widget === "lyricsPop" ? popLayer(w, i, () => song, () => song ? song.progressMs + (performance.now() - anchor) + w.lead : 0, hide) : null).filter(Boolean);
    return {
      update(d) { song = d; anchor = performance.now() - (+d.age || 0); push(); },
      // Hides the text (it fades out in 0.35 s) or shows it again.
      hide(on) { hide.on = !!on; push(); for (const L of pops) L.frame++; },
      state: () => ({ widgets: widgets.length, playing: !!song?.playing, sync: song?.sync || null, lines: song?.lines?.length || 0, shown: last.map(v => v ? v.length : 0) }),
    };
  }

  // A "lyricsPop" widget: the line playing, drawn by lyricsengine.js into its layer (window.__laioCanvas[laio_k<i>]),
  // redrawn (a new frame value) at up to FPS while there is lyric to show, and once more to clear it.
  function popLayer(w, i, getSong, nowMs, hide) {
    const FPS = 30;
    const r = window.LaioLyrics.renderer({ size: w.size, family: () => family(w), colors: w.colors, styles: w.styles, mix: w.mix, audio: hear, cover: w.cover, lead: () => w.lead }, getSong, nowMs);
    let drawn = false, lastBump = 0;
    const layer = { frame: 0, draw: (ctx, W, H) => { drawn = hide.on ? false : r.draw(ctx, W, H); }, renderer: r };
    (window.__laioCanvas ??= {})[`laio_k${i}`] = layer;
    (function tick(now) {
      const song = getSong();
      const live = !!(song && song.playing && song.sync === "LINE_SYNCED" && song.lines?.length);
      if ((live || drawn) && now - lastBump >= 1000 / FPS) { lastBump = now; layer.frame++; }
      requestAnimationFrame(tick);
    })(performance.now());
    return layer;
  }

  window.LaioSceneWidgets = { wrapSource, attach, patchScene, clean };
})();
