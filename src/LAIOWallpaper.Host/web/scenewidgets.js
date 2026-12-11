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
// set in capitals in short staggered rows; its words pop in one by one across the line's time (Spotify gives line
// times only, so the words are spread by length), the block slowly zooms while the line lasts, and the biggest row
// takes the next colour of "colors" on each line. Fields: x, y (the block's centre), width (0-1), size (the base point
// size; rows are bigger or smaller), font (an installed font, e.g. "Impact"), colors (CSS colours: the first for every
// word, the list in turn for each line's biggest row), behind, effectsFrom, angle, alpha.
(() => {
  const KINDS = ["title", "artist", "song", "lyrics", "lyricsNext", "lyricsPop"];

  // The text script of widget i. WE calls update() every frame for a text layer's "text" value and shows what it
  // returns; applyUserProperties() gets the page's setProperties() values.
  const script = (i, baseAlpha) => `'use strict';
const KEY = 'laio_w${i}', BASE = ${baseAlpha}, FADE = 0.35;
let want = '', shown = '', fade = 0;
export function applyUserProperties(p) {
  if (!p || !(KEY in p)) return;
  let v = p[KEY];
  if (v && typeof v === 'object' && 'value' in v) v = v.value;
  want = v == null ? '' : String(v);
}
export function update(value) {
  const dt = Math.min(0.1, engine.frametime || 1 / 30);
  if (want !== shown) {
    fade = Math.max(0, fade - dt / FADE);
    if (fade === 0 || shown === '') { shown = want; fade = 0; }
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
      const at = lines.length ? lineAt(lines, ms) : -1;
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
          case "lyrics": return line(at);
          case "lyricsNext": return line(at + 1);
        }
        return "";
      }
    };
    const push = () => {
      const t = texts(), changed = {};
      t.forEach((v, i) => { if (v !== last[i]) { last[i] = v; changed[`laio_w${i}`] = v; } });
      if (Object.keys(changed).length) inst.setProperties(changed);
    };
    setInterval(push, 100);
    widgets.forEach((w, i) => { if (w.widget === "lyricsPop") popLayer(w, i, () => song, () => song ? song.progressMs + (performance.now() - anchor) : 0); });
    return {
      update(d) { song = d; anchor = performance.now() - (+d.age || 0); push(); },
      state: () => ({ widgets: widgets.length, playing: !!song?.playing, sync: song?.sync || null, lines: song?.lines?.length || 0, shown: last.map(v => v ? v.length : 0) }),
    };
  }

  // A "lyricsPop" widget: lays out the line playing and draws it into its layer (window.__laioCanvas[laio_k<i>]).
  function popLayer(w, i, getSong, nowMs) {
    const POP = 150, FPS = 30;
    const family = `"${w.font || "Impact"}", Impact, "Arial Black", sans-serif`;
    const colors = w.colors.length ? w.colors : ["#FFD60A", "#FFFFFF", "#FF5FA2"];
    const meas = document.createElement("canvas").getContext("2d");
    let cur = null, key = "", lineNo = 0, drawn = false, lastBump = 0;
    const layer = { frame: 0, draw };
    (window.__laioCanvas ??= {})[`laio_k${i}`] = layer;

    // Rows of at most two words or ~13 letters; sizes vary by row; rows above the widest one align to its right edge,
    // rows below to its left, like stacked edit captions.
    function layout(text, t0, t1, W, H) {
      const words = text.toLocaleUpperCase().split(/\s+/).filter(Boolean);
      const rows = [];
      for (const word of words) {
        const r = rows[rows.length - 1];
        if (r && r.length < 2 && (r.join(" ") + " " + word).length <= 13) r.push(word); else rows.push([word]);
      }
      const base = w.size * 3.4, pattern = [0.78, 1.25, 0.9, 1.1];
      let out = rows.map((r, k) => ({ words: r, px: base * pattern[k % pattern.length] }));
      const widthOf = (r, px) => { meas.font = `${px}px ${family}`; return meas.measureText(r.words.join(" ")).width; };
      // Room for the slow zoom (6%) and the pop (words start 50% bigger) inside the layer's box.
      for (const r of out) { r.w = widthOf(r, r.px); if (r.w > W * 0.82) { r.px *= W * 0.82 / r.w; r.w = widthOf(r, r.px); } }
      const lh = r => r.px * 0.95;
      let total = out.reduce((a, r) => a + lh(r), 0);
      if (total > H * 0.78) { const f = H * 0.78 / total; for (const r of out) { r.px *= f; r.w = widthOf(r, r.px); } total *= f; }
      const big = out.reduce((b, r, k) => (r.w > out[b].w ? k : b), 0), bw = out[big].w;
      let y = -total / 2 + out[0].px * 0.08, letters = 0, all = words.join("").length || 1;
      const span = Math.min(Math.max(400, t1 - t0), 650 * words.length + 400) * 0.8;
      const placed = [];
      out.forEach((r, k) => {
        y += lh(r);
        let x = k === big ? -bw / 2 : k < big ? bw / 2 - r.w : -bw / 2;
        meas.font = `${r.px}px ${family}`;
        const space = meas.measureText(" ").width;
        for (const word of r.words) {
          const ww = meas.measureText(word).width;
          placed.push({ text: word, x, y: y - r.px * 0.12, w: ww, px: r.px, t: t0 + span * letters / all,
            color: k === big ? colors[lineNo % colors.length] : colors[0] });
          letters += word.length; x += ww + space;
        }
      });
      return { words: placed, t0, t1 };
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
      if (k !== key) { key = k; lineNo++; cur = layout(text, t0, t1, W, H); }
      return cur;
    }

    function draw(ctx, W, H) {
      const st = current(W, H);
      drawn = !!st;
      if (!st) return;
      const ms = nowMs();
      const zoom = 1 + 0.06 * Math.min(1, Math.max(0, (ms - st.t0) / Math.max(1, st.t1 - st.t0)));
      ctx.save();
      ctx.translate(W / 2, H / 2); ctx.scale(zoom, zoom);
      ctx.textBaseline = "alphabetic"; ctx.textAlign = "left";
      for (const wd of st.words) {
        const p = (ms - wd.t) / POP;
        if (p < 0) continue;
        const e = Math.min(1, p), s = 1 + 0.5 * Math.pow(1 - e, 3);
        ctx.save();
        ctx.globalAlpha = Math.min(1, e * 1.8);
        ctx.translate(wd.x + wd.w / 2, wd.y - wd.px * 0.35); ctx.scale(s, s);
        ctx.font = `${wd.px}px ${family}`;
        ctx.shadowColor = "rgba(0,0,0,0.45)"; ctx.shadowBlur = wd.px * 0.12; ctx.shadowOffsetY = wd.px * 0.04;
        ctx.fillStyle = wd.color;
        ctx.fillText(wd.text, -wd.w / 2, wd.px * 0.35);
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
