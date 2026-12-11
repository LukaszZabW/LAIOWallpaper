// LAIOWallpaper scene widgets: text that becomes part of a Wallpaper Engine scene (the song playing, its lyrics).
//
// The host passes the widgets for this wallpaper ("sceneWidgets" in the config) in the page URL. Before WebWallGL reads
// the scene, wrapSource() adds one text layer per widget to its scene.json:
//   - it looks like one of the scene's own text layers ("style", by name; else the first text layer): its font,
//     colour, brightness, alpha, shadow. A scene without one falls back to a plain sans-serif.
//   - it sits in the layer stack right before the layer named "behind", so that layer and everything after it (a
//     building, a character) draws over it, and the scene's effects apply as to any layer. Without "behind" it is on top.
//   - its text comes from a small script that reads a user property (laio_w0, laio_w1, ...) and fades between values.
// attach() then sets those properties from the host's {t:"song"} messages: the song and line-timed lyrics from the
// Trakt server's Spotify feed.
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
// by window.__laioCanvas[name]), still in the scene's layer stack and with the layer's effects. The line playing is
// set in capitals in short rows; its words come in one by one across the line's time (Spotify gives line times only,
// so the words are spread by length) and the block slowly zooms while the line lasts. Each line varies: layout
// (stairs, mirrored stairs, centred, one big word, a word standing up the side), tilt, offset, entrance and colours
// (a pair from "colors" per line, sometimes swapped halfway; words land in a flash colour). Fields: x, y (the block's centre), width (0-1), size (the base point
// size; rows are bigger or smaller), font (an installed font, e.g. "Impact"), colors (CSS colours to pair up), behind, effectsFrom, angle, alpha.
(() => {
  let sceneWidth = 0; // the patched scene's width (scene px), for fitting text in attach()
  const KINDS = ["title", "artist", "song", "lyrics", "lyricsNext", "lyricsPop"];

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

  const num = (v, d, lo, hi) => (typeof v === "number" && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  const plain = v => (v && typeof v === "object" && !Array.isArray(v) && "value" in v ? v.value : v); // drop a {user, value} binding

  function clean(list) {
    return (Array.isArray(list) ? list : []).filter(w => w && KINDS.includes(w.widget)).slice(0, 8).map(w => ({
      widget: w.widget,
      x: num(w.x, 0.5, 0, 1), y: num(w.y, 0.5, 0, 1), size: num(w.size, 32, 4, 400), width: num(w.width, 0.6, 0.05, 1),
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
    }));
  }

  // Adds the widget layers to a parsed scene.json (in place). Returns notes for the diagnostics.
  function patchScene(scene, widgets) {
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
      const boxH = pop ? w.size * 3.4 * 4.6 : w.size * 3.4 * 1.3 * w.rows * (w.valign === "center" ? 1 : 2) + w.size * 2;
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
      if (w.font && !pop) o.font = w.font;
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
  function wrapSource(source, list, report) {
    const widgets = clean(list);
    if (!widgets.length) return source;
    const edit = bytes => {
      try {
        const scene = JSON.parse(new TextDecoder().decode(bytes));
        report(patchScene(scene, widgets));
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

  // Line-timed lyrics: the line playing at `ms` (the last one that has started), or -1 before the first.
  function lineAt(lines, ms) {
    let lo = 0, hi = lines.length - 1, at = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (lines[mid].t <= ms) { at = mid; lo = mid + 1; } else hi = mid - 1; }
    return at;
  }

  // Feeds the widget layers from {t:"song", playing, title, artist, progressMs, age, sync, lines:[{t, w}]} messages.
  function attach(inst, list) {
    const widgets = clean(list);
    if (!widgets.length) return null;
    let song = null, anchor = 0; // anchor: performance.now() at progressMs
    const last = widgets.map(() => null);
    const texts = () => {
      if (!song || !song.playing) return widgets.map(() => "");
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
    // One-line text shrinks (to half its size at most) to fit its box before WE's "…" cuts it: measured in the
    // scene's own font, which WebWallGL adds to the page as "wefont_<id>_<file name>".
    const family = w => {
      if (!w.font || /^systemfont_/i.test(w.font)) return null;
      if (!/\.(ttf|otf)$/i.test(w.font)) return `"${w.font}"`;
      const tail = "_" + w.font.split("/").pop().replace(/[^a-zA-Z0-9]/g, "_");
      for (const f of document.fonts) if (f.family.replace(/"/g, "").endsWith(tail)) return `"${f.family.replace(/"/g, "")}"`;
      return null;
    };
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
    widgets.forEach((w, i) => { if (w.widget === "lyricsPop") popLayer(w, i, () => song, () => song ? song.progressMs + (performance.now() - anchor) + w.lead : 0); });
    return {
      update(d) { song = d; anchor = performance.now() - (+d.age || 0); push(); },
      state: () => ({ widgets: widgets.length, playing: !!song?.playing, sync: song?.sync || null, lines: song?.lines?.length || 0, shown: last.map(v => v ? v.length : 0) }),
    };
  }

  // A "lyricsPop" widget: lays out the line playing and draws it into its layer (window.__laioCanvas[laio_k<i>]).
  // Every line looks different, chosen by a seed from the song and line number (so a reload shows the same): one of
  // five layouts, its own tilt and offset, one of three entrances, a colour pair, and sometimes a colour swap
  // halfway through. Words flash another colour as they land.
  // The words come in at singing pace (Spotify gives only when each line starts): about 0.28 s a word, weighted by
  // length, within 85% of the time until the next line. The block is measured by its ink (each word's real outline,
  // its entrance, shadow, the zoom and the tilt) and scaled down if it would not fit its layer.
  function popLayer(w, i, getSong, nowMs) {
    const POP = 160, FPS = 30, DEG = Math.PI / 180, POP_SCALE = 1.3, ZOOM = 0.06;
    const family = `"${w.font || "Impact"}", Impact, "Arial Black", sans-serif`;
    const colors = w.colors.length ? w.colors : ["#FFD60A", "#FF5FA2", "#FFFFFF"];
    const meas = document.createElement("canvas").getContext("2d");
    meas.textAlign = "center"; meas.textBaseline = "middle";
    let cur = null, key = "", drawn = false, lastBump = 0;
    const layer = { frame: 0, draw };
    (window.__laioCanvas ??= {})[`laio_k${i}`] = layer;

    const hash = s => { let h = 2166136261; for (let k = 0; k < s.length; k++) h = Math.imul(h ^ s.charCodeAt(k), 16777619); return h >>> 0; };
    const random = seed => () => { seed = (seed + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const widthAt = (text, px) => { meas.font = `${px}px ${family}`; return meas.measureText(text).width; };
    // A word's ink around its centre (as drawn: centred, middle baseline): [left, top, right, bottom].
    const inkOf = (text, px) => {
      meas.font = `${px}px ${family}`;
      const m = meas.measureText(text);
      return [-(m.actualBoundingBoxLeft || m.width / 2), -(m.actualBoundingBoxAscent || px * 0.45), m.actualBoundingBoxRight || m.width / 2, m.actualBoundingBoxDescent || px * 0.45];
    };
    // Rows of at most two words or ~13 letters.
    const rowsOf = words => {
      const rows = [];
      for (const word of words) {
        const r = rows[rows.length - 1];
        if (r && r.length < 2 && (r.join(" ") + " " + word).length <= 13) r.push(word); else rows.push([word]);
      }
      return rows;
    };

    function layout(text, t0, t1, W, H, seed) {
      const rnd = random(seed), pick = a => a[Math.floor(rnd() * a.length)];
      const words = text.toLocaleUpperCase().split(/\s+/).filter(Boolean);
      const base = w.size * 3.4;
      let style = pick(["stairs", "mirror", "center", "big", "side"]);
      if (style === "side" && (words.length < 3 || words[0].length > 8)) style = "center";
      if (style === "big" && words.length < 2) style = "center";
      let side = null, rows;
      if (style === "side") { side = words[0]; rows = rowsOf(words.slice(1)).map((r, k) => ({ words: r, f: [1.05, 0.8, 1.15, 0.9][k % 4] })); }
      else if (style === "big") {
        const at = words.reduce((b, x, k) => (x.length > words[b].length ? k : b), 0);
        rows = [...rowsOf(words.slice(0, at)).map(r => ({ words: r, f: 0.72 })), { words: [words[at]], f: 1.6, hero: true },
          ...rowsOf(words.slice(at + 1)).map(r => ({ words: r, f: 0.72 }))];
      } else rows = rowsOf(words).map((r, k) => ({ words: r, f: [0.78, 1.25, 0.9, 1.1][k % 4] }));
      for (const r of rows) { r.px = base * r.f; r.w = widthAt(r.words.join(" "), r.px); }
      const lh = r => r.px * 0.95;
      const total = rows.reduce((a, r) => a + lh(r), 0);
      const big = rows.reduce((b, r, k) => (r.hero || (!rows[b].hero && r.w > rows[b].w) ? k : b), 0), bw = rows[big].w;
      const c0 = Math.floor(rnd() * colors.length);
      const main = colors[c0], accent = colors[(c0 + 1) % colors.length];
      const flash = main.toUpperCase() === "#FFFFFF" ? colors[(c0 + 2) % colors.length] : "#FFFFFF";
      const entrance = pick(["pop", "pop", "slide", "zoom"]);
      // When each word comes in.
      const weight = x => x.length + 2, all = words.reduce((a, x) => a + weight(x), 0) || 1;
      const span = Math.min(Math.max(300, (t1 - t0) * 0.85), 280 * words.length + 200);
      let done = 0;
      const timeOf = word => { const t = t0 + span * done / all; done += weight(word); return t; };
      const placed = [];
      let sideItem = null;
      if (side) {
        const px = Math.min(base * 1.7, total * 0.98 / Math.max(1, widthAt(side, 1)));
        sideItem = { text: side, w: widthAt(side, px), px, rot: -90 * DEG, t: timeOf(side), color: accent, flash };
      }
      let y = -total / 2;
      rows.forEach((r, k) => {
        y += lh(r);
        let x = style === "center" || style === "big" || style === "side" ? -r.w / 2
          : (style === "stairs") === (k < big) ? bw / 2 - r.w : -bw / 2;
        const space = widthAt(" ", r.px);
        for (const word of r.words) {
          const ww = widthAt(word, r.px);
          placed.push({ text: word, cx: x + ww / 2, cy: y - r.px * 0.35, w: ww, px: r.px, rot: 0, t: timeOf(word),
            color: k === big && !side ? accent : main, flash });
          x += ww + space;
        }
      });
      if (sideItem) {
        const left = Math.min(...placed.map(p => p.cx - p.w / 2));
        sideItem.cx = left - base * 0.25 - sideItem.px * 0.42; sideItem.cy = 0;
        placed.push(sideItem);
      }
      // The ink of every word at its biggest moment (the pop's start, the slide's start), shadow included.
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of placed) {
        let [l, t, r, b] = inkOf(p.text, p.px);
        const grow = entrance === "pop" ? POP_SCALE : 1;
        [l, t, r, b] = [l * grow, t * grow, r * grow, b * grow];
        if (entrance === "slide") b += p.px * 0.6;
        const sh = p.px * 0.16;
        [l, t, r, b] = [l - sh, t - sh, r + sh, b + sh];
        // Rotated -90°: x' = y, y' = -x.
        const xs = p.rot ? [t, b] : [l, r], ys = p.rot ? [-r, -l] : [t, b];
        x0 = Math.min(x0, p.cx + Math.min(...xs)); x1 = Math.max(x1, p.cx + Math.max(...xs));
        y0 = Math.min(y0, p.cy + Math.min(...ys)); y1 = Math.max(y1, p.cy + Math.max(...ys));
      }
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, bw2 = (x1 - x0) / 2, bh2 = (y1 - y0) / 2;
      // Tilted and at full zoom, how far it reaches from its centre; then the scale that fits it in the layer.
      const tilt = (rnd() - 0.5) * 9 * DEG, c = Math.abs(Math.cos(tilt)), s = Math.abs(Math.sin(tilt));
      const reachX = (bw2 * c + bh2 * s) * (1 + ZOOM), reachY = (bw2 * s + bh2 * c) * (1 + ZOOM);
      const SAFE = 0.44, fit = Math.min(1, W * SAFE / reachX, H * SAFE / reachY); // 6% in from each edge: effects such as a colour split shift the picture by a few percent of the layer
      // Moved a little within what room is left.
      const jx = (rnd() - 0.5) * 2 * Math.max(0, W * SAFE - reachX * fit) * 0.6;
      const jy = (rnd() - 0.5) * 2 * Math.max(0, H * SAFE - reachY * fit) * 0.6;
      placed.sort((a, b) => a.t - b.t);
      return {
        words: placed, t0, t1, tilt, entrance, fit, cx, cy, jx, jy, main, accent,
        swapAt: t1 - t0 > 3500 && rnd() < 0.5 ? t0 + (t1 - t0) * 0.6 : Infinity,
      };
    }

    function current(W, H) {
      const song = getSong();
      if (!song || !song.playing || song.sync !== "LINE_SYNCED" || !Array.isArray(song.lines)) return null;
      const ms = nowMs(), at = lineAt(song.lines, ms);
      if (at < 0) return null;
      const text = String(song.lines[at].w || "").replace(/♪/g, "").trim();
      if (!text) return null;
      const t0 = song.lines[at].t, t1 = at + 1 < song.lines.length ? song.lines[at + 1].t : t0 + 5000;
      const k = `${song.title}\0${at}\0${t0}\0${W | 0}x${H | 0}`;
      if (k !== key) { key = k; cur = layout(text, t0, t1, W, H, hash(`${song.title}\0${song.artist}\0${at}`)); }
      return cur;
    }

    function draw(ctx, W, H) {
      const st = current(W, H);
      drawn = !!st;
      if (!st) return;
      const ms = nowMs();
      const zoom = 1 + ZOOM * Math.min(1, Math.max(0, (ms - st.t0) / Math.max(1, st.t1 - st.t0)));
      const swapped = ms >= st.swapAt;
      ctx.save();
      ctx.translate(W / 2 + st.jx, H / 2 + st.jy); ctx.rotate(st.tilt); ctx.scale(zoom * st.fit, zoom * st.fit);
      ctx.translate(-st.cx, -st.cy);
      ctx.textBaseline = "middle"; ctx.textAlign = "center";
      for (const wd of st.words) {
        const p = (ms - wd.t) / POP;
        if (p < 0) continue;
        const e = Math.min(1, p), out = 1 - Math.pow(1 - e, 3);
        let sc = 1, dy = 0;
        if (st.entrance === "pop") sc = 1 + (POP_SCALE - 1) * Math.pow(1 - e, 3);
        else if (st.entrance === "zoom") sc = 0.35 + 0.65 * out;
        else dy = (1 - out) * wd.px * 0.6;
        let color = wd.color;
        if (swapped) color = color === st.main ? st.accent : color === st.accent ? st.main : color;
        if (p < 1.6) color = wd.flash; // the word lands in a flash colour, then takes its own
        ctx.save();
        ctx.globalAlpha = Math.min(1, e * 1.8);
        ctx.translate(wd.cx, wd.cy + dy); ctx.rotate(wd.rot); ctx.scale(sc, sc);
        ctx.font = `${wd.px}px ${family}`;
        ctx.shadowColor = "rgba(0,0,0,0.45)"; ctx.shadowBlur = wd.px * 0.12; ctx.shadowOffsetY = wd.px * 0.04;
        ctx.fillStyle = color;
        ctx.fillText(wd.text, 0, 0);
        ctx.restore();
      }
      ctx.restore();
    }

    // Redraw (a new frame value) at up to FPS while there is lyric to show, and once more to clear it.
    (function tick(now) {
      const song = getSong();
      const live = !!(song && song.playing && song.sync === "LINE_SYNCED" && song.lines?.length);
      if ((live || drawn) && now - lastBump >= 1000 / FPS) { lastBump = now; layer.frame++; }
      requestAnimationFrame(tick);
    })(performance.now());
  }

  window.LaioSceneWidgets = { wrapSource, attach, patchScene, clean };
})();
