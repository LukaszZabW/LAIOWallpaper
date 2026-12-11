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
// Widget fields: widget ("title", "artist", "song" = title · artist, "lyrics", "lyricsNext"), x and y (the text's
// anchor, 0-1 across and down the scene), size (point size in scene pixels), behind, style, align ("left", "center",
// "right"), width (0-1 of the scene: longer text wraps), color ("r g b", 0-1), alpha (0-1).
(() => {
  const KINDS = ["title", "artist", "song", "lyrics", "lyricsNext"];

  // The text script of widget i. WE calls update() every frame for a text layer's "text" value and shows what it
  // returns; applyUserProperties() gets the page's setProperties() values.
  // Text longer than the box gets a smaller point size (down to half), estimated from its length: WebWallGL clips text
  // at the box edge rather than wrapping it. A point is about 3.4 scene pixels high in WebWallGL; a character is up to
  // ~2.4 points wide (measured on a monospaced font; proportional fonts are narrower, so they shrink a little early).
  const script = (i, baseAlpha, size, boxWidth) => `'use strict';
const KEY = 'laio_w${i}', BASE = ${baseAlpha}, FADE = 0.35, SIZE = ${size}, BOX = ${boxWidth};
const fit = t => Math.max(SIZE * 0.5, Math.min(SIZE, BOX / Math.max(1, t.length * 2.4)));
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
    if (fade === 0 || shown === '') { shown = want; fade = 0; thisLayer.pointsize = fit(shown); }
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
      align: ["left", "center", "right"].includes(w.align) ? w.align : "center",
      behind: typeof w.behind === "string" ? w.behind : null, style: typeof w.style === "string" ? w.style : null,
      color: typeof w.color === "string" ? w.color : null, alpha: typeof w.alpha === "number" ? num(w.alpha, 1, 0, 1) : null,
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
      const alpha = w.alpha ?? (typeof base.alpha === "number" ? base.alpha : 1);
      const o = Object.assign(base, {
        id: ++id, name: `LAIO ${w.widget}`, visible: true,
        // WE's scene space: origin at the bottom left, y up.
        origin: `${(w.x * W).toFixed(3)} ${((1 - w.y) * H).toFixed(3)} 0`,
        scale: "1 1 1", angles: "0 0 0", pointsize: w.size,
        size: `${(w.width * W).toFixed(1)} ${(w.size * 6).toFixed(1)}`,
        horizontalalign: w.align, verticalalign: "center", padding: 0,
        alpha: 0, text: { value: "", script: script(i, alpha, w.size, w.width * W) },
      });
      if (w.color) o.color = w.color;
      let at = w.behind ? objects.findIndex(x => x && x.name === w.behind) : -1;
      if (at < 0) at = objects.length;
      objects.splice(at, 0, o);
      notes.push(`${w.widget}: ${tpl ? `styled like "${tpl.name}"` : "no text layer to copy"}, ${at < objects.length - 1 ? `before "${objects[at + 1].name}"` : "on top"}`);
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
        switch (w.widget) {
          case "title": return song.title || "";
          case "artist": return song.artist || "";
          case "song": return [song.title, song.artist].filter(Boolean).join("  ·  ");
          case "lyrics": return line(at);
          case "lyricsNext": return line(at + 1);
        }
        return "";
      });
    };
    const push = () => {
      const t = texts(), changed = {};
      t.forEach((v, i) => { if (v !== last[i]) { last[i] = v; changed[`laio_w${i}`] = v; } });
      if (Object.keys(changed).length) inst.setProperties(changed);
    };
    setInterval(push, 100);
    return {
      update(d) { song = d; anchor = performance.now() - (+d.age || 0); push(); },
      state: () => ({ widgets: widgets.length, playing: !!song?.playing, sync: song?.sync || null, lines: song?.lines?.length || 0, shown: last.map(v => v ? v.length : 0) }),
    };
  }

  window.LaioSceneWidgets = { wrapSource, attach, patchScene, clean };
})();
