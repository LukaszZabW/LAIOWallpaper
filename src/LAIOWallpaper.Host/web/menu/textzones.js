// LAIOWallpaper: the text areas editor. Over a picture of the scene or video (as its monitor shows it) the user draws the
// zones where the song's title, artist and lyrics appear (web/scenezones.js): drag to move, corners to resize, the
// round handle to turn. Every change shows on the wallpaper at once ("textzonesapply", with outlines and, if asked,
// made-up lyrics); Save keeps it ("textzonessave"), Cancel puts the saved zones back ("textzonesclose").
// Layer names come from Workshop authors: they only ever go into textContent and option text. The picture is
// accepted only as a data: JPEG or PNG.
"use strict";

const TextZones = (() => {
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const SVG = "http://www.w3.org/2000/svg";
  const svg = (tag, attrs = {}) => { const e = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  const SHOW = { lyrics: "Lyrics", title: "Song title", artist: "Artist", song: "Title · artist" };
  const FONTS = ["Impact", "Arial Black", "Bahnschrift", "Segoe UI Black", "Segoe UI", "Consolas", "Georgia", "Trebuchet MS", "Comic Sans MS"];
  const STYLE_LABEL = { classic: "Classic", side: "Side word", oneword: "One word", karaoke: "Karaoke", outline: "Outline", glitch: "Glitch", typewriter: "Typewriter", giant: "Giant", neon: "Neon", cinema: "Cinema", echo: "Echo", stacked: "Stacked", ribbon: "Ribbon", orbit: "Orbit", western: "Western", sticker: "Sticker", tracking: "Tracking", drip: "Drip", marker: "Marker", shatter: "Shatter", wide: "Wide", spread: "Spread", headline: "Headline", kinetic: "Kinetic", split: "Split", negative: "Negative", afterburn: "Afterburn", mosaic: "Mosaic", magnet: "Magnet", manga: "Manga", stardust: "Stardust", slash: "Slash", tunnel: "Tunnel", gravity: "Gravity", credits: "Credits", parallax: "Parallax", vhs: "VHS", elastic: "Elastic", pendulum: "Pendulum", soundwave: "Soundwave", vertical: "Vertical (Japanese, Chinese)" };
  let host = null;
  let ed = null; // { device, data, zones, sel, demo, root, img, svg, panel, iw, ih, note }

  // ---------------------------------------------------------------- old widget entries -> zones

  const hex = rgb => {
    const p = String(rgb || "").trim().split(/\s+/).map(Number);
    if (p.length !== 3 || p.some(x => !isFinite(x))) return null;
    return "#" + p.map(x => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, "0")).join("");
  };
  // The anchors, alignment and box sizes of the older "title"/"artist"/"lyricsPop" entries, as zones.
  function migrate(list, W, H) {
    const out = [];
    for (const w of list) {
      if (!w || typeof w !== "object" || w.widget === "zone") continue;
      const kind = w.widget === "lyricsPop" || w.widget === "lyrics" ? "lyrics" : SHOW[w.widget] ? w.widget : null;
      if (!kind) continue;
      const size = +w.size || (kind === "lyrics" ? 56 : 32), width = +w.width || 0.6, a = (+w.angle || 0) * Math.PI / 180;
      let x = +w.x || 0.5, y = +w.y || 0.5, h;
      if (kind === "lyrics") h = w.widget === "lyricsPop" && w.height ? +w.height : (size * 3.4 * (w.widget === "lyricsPop" ? 4.6 : 2.8)) / H;
      else {
        h = size * 3.4 * 1.5 / H;
        // From the text's anchor to the zone's centre, along the text (alignment) and across it (vertical alignment).
        const ox = (w.align === "left" ? 1 : w.align === "right" ? -1 : 0) * width * W / 2;
        const oy = (w.valign === "top" ? 1 : w.valign === "bottom" ? -1 : 0) * h * H / 2;
        x += (ox * Math.cos(a) + oy * Math.sin(a)) / W;
        y += (-ox * Math.sin(a) + oy * Math.cos(a)) / H;
      }
      const z = { widget: "zone", show: kind, x, y, w: width, h, angle: +w.angle || 0, size };
      for (const k of ["behind", "effectsFrom", "font", "styles", "mix", "colors", "lead", "upper", "shadow", "sound"]) if (w[k] != null) z[k] = w[k];
      if (w.align && kind !== "lyrics") z.align = w.align;
      if (w.color && kind !== "lyrics") z.color = hex(w.color);
      if (typeof z.font === "string" && /^systemfont_/i.test(z.font)) delete z.font;
      out.push(z);
    }
    return out;
  }

  // ---------------------------------------------------------------- geometry (picture px <-> scene 0-1)

  const view = () => ed.data.info.view;
  const toImg = (sx, sy) => [(sx - view().x0) / (view().x1 - view().x0) * ed.iw, (sy - view().y0) / (view().y1 - view().y0) * ed.ih];
  const toScene = (ix, iy) => [view().x0 + ix / ed.iw * (view().x1 - view().x0), view().y0 + iy / ed.ih * (view().y1 - view().y0)];
  const sizeImg = z => [z.w / (view().x1 - view().x0) * ed.iw, z.h / (view().y1 - view().y0) * ed.ih];
  // Zone-local (x along the zone, y down it) to picture offsets, for an angle counter-clockwise in degrees, and back.
  const rot = (x, y, deg) => { const a = deg * Math.PI / 180; return [x * Math.cos(a) + y * Math.sin(a), -x * Math.sin(a) + y * Math.cos(a)]; };
  const unrot = (x, y, deg) => { const a = deg * Math.PI / 180; return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]; };
  const pointer = e => { const p = ed.svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; const q = p.matrixTransform(ed.svg.getScreenCTM().inverse()); return [q.x, q.y]; };

  // ---------------------------------------------------------------- live apply

  let applyTimer = 0, applying = false, again = false;
  function apply() {
    clearTimeout(applyTimer);
    applyTimer = setTimeout(async () => {
      if (!ed) return;
      if (applying) { again = true; return; }
      applying = true;
      try {
        const r = await host.call("textzonesapply", { device: ed.device, zones: ed.zones, editing: true, demo: ed.demo, keywords: ed.keywords });
        if (!ed) { applying = false; return; }
        // The wallpaper loads again with these areas (a new depth, effect or font file, or the first time): ask again
        // until it is up, so the note goes away and it gets the latest.
        ed.reload = !!(r && r.reloading);
        note();
        if (ed.reload) { clearTimeout(ed.retry); ed.retry = setTimeout(() => ed && apply(), 2500); }
      } catch (e) { host.toast(e.message || String(e), true); }
      applying = false;
      if (again) { again = false; apply(); }
    }, 60);
  }
  const changed = (panel = true) => { draw(); if (panel) renderPanel(); apply(); };

  // ---------------------------------------------------------------- the picture and the zones on it

  function draw() {
    const s = ed.svg;
    s.replaceChildren();
    ed.zones.forEach((z, i) => {
      const [cx, cy] = toImg(z.x, z.y), [w, h] = sizeImg(z), on = i === ed.sel;
      const g = svg("g", { transform: `translate(${cx} ${cy}) rotate(${-z.angle})`, class: "zz" + (on ? " on" : "") + " k-" + z.show });
      const body = svg("rect", { x: -w / 2, y: -h / 2, width: w, height: h, class: "zz-body" });
      body.addEventListener("pointerdown", e => start(e, i, "move"));
      const label = svg("text", { x: -w / 2 + 6, y: -h / 2 + 16, class: "zz-label" });
      label.textContent = SHOW[z.show];
      g.append(body, label);
      if (on) {
        for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          const hnd = svg("rect", { x: sx * w / 2 - 6, y: sy * h / 2 - 6, width: 12, height: 12, class: "zz-handle" });
          hnd.addEventListener("pointerdown", e => start(e, i, "size", sx, sy));
          g.append(hnd);
        }
        g.append(svg("line", { x1: 0, y1: -h / 2, x2: 0, y2: -h / 2 - 26, class: "zz-stem" }));
        const r = svg("circle", { cx: 0, cy: -h / 2 - 30, r: 7, class: "zz-handle round" });
        r.addEventListener("pointerdown", e => start(e, i, "turn"));
        g.append(r);
      }
      s.append(g);
    });
  }

  function start(e, i, mode, sx, sy) {
    e.preventDefault(); e.stopPropagation();
    if (ed.sel !== i) { ed.sel = i; draw(); renderPanel(); }
    const z = ed.zones[i], p0 = pointer(e), c0 = toImg(z.x, z.y), s0 = sizeImg(z), a0 = z.angle;
    const move = ev => {
      const p = pointer(ev);
      if (mode === "move") {
        const [x, y] = toScene(c0[0] + p[0] - p0[0], c0[1] + p[1] - p0[1]);
        z.x = Math.min(1, Math.max(0, x)); z.y = Math.min(1, Math.max(0, y));
      } else if (mode === "size") {
        // The opposite corner stays put.
        const [lx, ly] = unrot(p[0] - c0[0], p[1] - c0[1], a0);
        const ox = -sx * s0[0] / 2, oy = -sy * s0[1] / 2;
        const nw = Math.max(16, Math.abs(lx - ox)), nh = Math.max(12, Math.abs(ly - oy));
        const [dx, dy] = rot(ox + sx * nw / 2, oy + sy * nh / 2, a0);
        const [x, y] = toScene(c0[0] + dx, c0[1] + dy);
        z.x = x; z.y = y;
        z.w = Math.min(1, nw / ed.iw * (view().x1 - view().x0)); z.h = Math.min(1, nh / ed.ih * (view().y1 - view().y0));
      } else {
        let a = Math.atan2(-(p[0] - c0[0]), -(p[1] - c0[1])) * 180 / Math.PI;
        if (!ev.shiftKey) { const snap = Math.round(a / 15) * 15; if (Math.abs(a - snap) < 4) a = snap; }
        z.angle = Math.round(a * 10) / 10;
      }
      draw(); apply();
    };
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); renderPanel(); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  // ---------------------------------------------------------------- the side panel

  function note() {
    const n = [];
    const song = ed.data.song || {};
    if (!song.on && !song.server) n.push("Songs from Spotify are off (Program settings, the gear: Spotify and lyrics), so lyric areas stay empty except in the preview.");
    else if (song.on && song.heardSecondsAgo == null && !song.server)
      n.push("Not heard from Spotify yet. Lyric areas fill in when Spotify plays a song with the LAIOWallpaper extension installed; \"Preview with made-up lyrics\" shows them now.");
    if (ed.migrated) n.push("Your current text setup was turned into areas. Save to keep them (Cancel puts it back).");
    if (ed.reload) n.push("The wallpaper is loading again to show these areas…");
    ed.note.replaceChildren(...n.map(t => el("div", "dr-note", t)));
  }

  function renderPanel() {
    const { sliderRow, switchRow, selectRow } = Settings.ui;
    const body = ed.body;
    body.replaceChildren();
    const add = el("div", "zed-add");
    for (const [show, label] of [["lyrics", "+ Lyrics"], ["title", "+ Title"], ["artist", "+ Artist"]]) {
      const b = el("button", "btn", label);
      b.addEventListener("click", () => {
        const z = show === "lyrics" ? { widget: "zone", show, x: 0.5, y: 0.45, w: 0.5, h: 0.35, angle: 0, size: 56 }
          : { widget: "zone", show, x: 0.5, y: show === "title" ? 0.82 : 0.88, w: 0.5, h: 0.06, angle: 0, size: show === "title" ? 32 : 18, shadow: true };
        ed.zones.push(z); ed.sel = ed.zones.length - 1; changed();
      });
      add.append(b);
    }
    const kwb = el("button", "btn" + (ed.sel === KW ? " on" : ""), "Keywords");
    kwb.title = "Words that get their own colour and effect in the lyrics";
    kwb.addEventListener("click", () => { ed.sel = KW; draw(); renderPanel(); });
    add.append(kwb);
    body.append(add);
    if (ed.sel === KW) { keywordPanel(body); return; }
    if (ed.zones.length) {
      const chips = el("div", "zed-chips");
      ed.zones.forEach((z, i) => {
        const c = el("button", "chip" + (i === ed.sel ? " on" : ""), `${i + 1}. ${SHOW[z.show]}`);
        c.addEventListener("click", () => { ed.sel = i; draw(); renderPanel(); });
        chips.append(c);
      });
      body.append(chips);
    } else body.append(el("div", "dr-note", "No text areas yet. Add one, then drag it where you want it."));

    const z = ed.zones[ed.sel];
    if (!z) return;
    const set = (k, v, panel) => { if (v === "" || v == null) delete z[k]; else z[k] = v; changed(panel); };
    const info = ed.data.info;
    body.append(el("div", "dr-sec", "This area"));
    body.append(selectRow("Shows", Object.entries(SHOW), z.show, v => set("show", v, true)));
    if (!info.flat) { // a scene's layers (a video has none: its text is on top)
      body.append(selectRow("Depth", [["", "On top of everything"], ...info.layers.map(l => [l.name, `Behind “${l.name}”`])], z.behind || "",
        v => set("behind", v, false), "Behind a layer: that layer and the ones above it draw over the text."));
      body.append(selectRow("Effects", [["", "None"], ...info.layers.filter(l => l.effects > 0).map(l => [l.name, `Like “${l.name}”`])], z.effectsFrom || "",
        v => set("effectsFrom", v, false), "Copies a layer's effects (such as a music-driven colour split) onto the text."));
    }
    const fonts = [["", z.show === "lyrics" ? "Each style's own" : "Segoe UI"], ...info.fonts.map(f => [f, `${f.split("/").pop()} (wallpaper)`]), ...FONTS.map(f => [f, f])];
    if (z.font && !fonts.some(([v]) => v === z.font)) fonts.push([z.font, z.font]);
    body.append(selectRow("Font", fonts, z.font || "", v => set("font", v, false)));
    body.append(sliderRow(z.show === "lyrics" ? "Text size" : "Largest size", z.size || (z.show === "lyrics" ? 56 : 32), { min: 8, max: 160, step: 1, format: x => `${x} pt` },
      x => set("size", x, false)));
    body.append(sliderRow("Angle", z.angle || 0, { min: -180, max: 180, step: 1, format: x => `${x}°` }, x => { z.angle = x; draw(); apply(); }));
    body.append(selectRow("Behind the text", [["", "Nothing"], ["halo", "Dark glow around the letters"], ["cloud", "Soft dark cloud"]], z.backdrop || "",
      v => set("backdrop", v, true), "Makes the text easy to read on bright parts of the wallpaper."));
    if (z.backdrop) body.append(sliderRow("Darkness", z.backdropStrength ?? 70, { min: 10, max: 100, step: 5, format: x => `${x}%` },
      x => set("backdropStrength", x === 70 ? null : x, false)));
    if (z.show === "lyrics") {
      body.append(el("div", "dr-sec", "Lyrics"));
      const st = el("div", "zed-styles");
      const chosen = new Set(z.styles && z.styles.length ? z.styles : info.styles);
      for (const name of info.styles) {
        const lab = el("label", "zed-style");
        const cb = el("input"); cb.type = "checkbox"; cb.checked = chosen.has(name);
        cb.addEventListener("change", () => {
          cb.checked ? chosen.add(name) : chosen.delete(name);
          if (!chosen.size) { chosen.add(name); cb.checked = true; }
          set("styles", chosen.size === info.styles.length ? null : info.styles.filter(n => chosen.has(n)), false);
        });
        lab.append(cb, el("span", null, STYLE_LABEL[name] || name));
        st.append(lab);
      }
      body.append(st);
      body.append(selectRow("Change style", [["shape", "Follow the song"], ["line", "Every line"], ["song", "Every song"]], z.mix || "shape", v => set("mix", v === "shape" ? null : v, false)));
      const cols = el("div", "row");
      cols.append(el("span", "lbl", "Tints"));
      cols.title = "Lyrics are white; each song takes one of these as its tint (words come in in it, and the main word keeps it). White is left out.";
      const box = el("div", "zed-colors");
      const old = (z.colors || []).map(c => String(c).toUpperCase()).join() === "#FFD60A,#FF5FA2,#FFFFFF"; // the old default: not set
      // The engine's five tints when none are set (lyricsengine.js TINTS); a saved list shows all of its own (up to 8).
      const cur = (z.colors && z.colors.length && !old ? [...z.colors] : ["#7FB8FF", "#FF8FB1", "#B69CFF", "#7FE0C3", "#FFC26B"]).slice(0, 8);
      cur.forEach((c, k) => {
        const inp = el("input"); inp.type = "color"; inp.value = /^#[0-9a-f]{6}$/i.test(c) ? c : "#ffffff";
        inp.addEventListener("input", () => { cur[k] = inp.value.toUpperCase(); set("colors", cur.slice(), false); });
        box.append(inp);
      });
      cols.append(box);
      body.append(cols);
      const cov = switchRow("Tints from the cover", z.cover !== false, v => set("cover", v ? null : false, false));
      cov.title = "Each song takes the tint above that is nearest its cover's strongest colour, so the lyrics keep to this wallpaper and follow the song. With no tints of the area's own, the cover's colours themselves, made as light as the built-in ones. Covers with little colour don't change the tint.";
      body.append(cov);
      body.append(sliderRow("Show early", z.lead ?? 250, { min: -500, max: 1500, step: 50, format: x => `${x} ms`, hint: "Raise it if the lyrics come late, lower it if early." },
        x => set("lead", x === 250 ? null : x, false)));
      const held = selectRow("Held words", [["off", "Off"], ["", "Normal"], ["big", "Big"]], z.held || "", v => set("held", v || null, false));
      held.title = "A word the singer holds grows, gets heavier and lighter, and glows, each style in its own way; it lets go with a flash.";
      body.append(held);
      const snd = switchRow("Move with the music", z.sound !== false, v => set("sound", v ? null : false, true));
      snd.title = "In the loud parts of a song the words lean to the tint; the beat and music breaks need it too.";
      body.append(snd);
      if (z.sound !== false) {
        const beat = selectRow("Beat", [["off", "Off"], ["", "Subtle"], ["strong", "Strong"]], z.beat || "", v => set("beat", v || null, false));
        beat.title = "Once the beat settles, one word moves with the music in the style's own way. Strong takes up to every second beat. Calm music gets gentler accents and ballads skip them.";
        body.append(beat);
        const brk = selectRow("Music breaks", [["off", "Off"], ["leave", "Leave on the beat"], ["", "Leave and come back"]], z.breaks || "", v => set("breaks", v || null, false));
        brk.title = "When the singing stops for a while and the music plays on: the line's words leave one by one on the music's beat, and come back in their places as others leave, until the singing is back.";
        body.append(brk);
      }
      if (ed.zones.filter(x => x.show === "lyrics").length > 1) {
        const ho = selectRow("Next area", [["", "Hand over"], ["teleport", "Teleport"], ["cut", "Cut"]], z.handover || "", v => set("handover", v || null, false));
        ho.title = "With several lyrics areas, when the next lines go on to another area: Hand over keeps these lines here, their words leaving one by one as the new ones come in there; Teleport glitches them out with a streak of light to the new area; Cut takes them away at once.";
        body.append(ho);
      }
    } else {
      body.append(el("div", "dr-sec", "Text"));
      const cr = el("div", "row");
      cr.append(el("span", "lbl", "Colour"));
      const ci = el("input"); ci.type = "color"; ci.value = z.color && z.color.length === 7 ? z.color : "#ffffff";
      ci.addEventListener("input", () => set("color", ci.value.toUpperCase(), false));
      cr.append(ci);
      body.append(cr);
      body.append(selectRow("Alignment", [["left", "Left"], ["center", "Centre"], ["right", "Right"]], z.align || "center", v => set("align", v === "center" ? null : v, false)));
      body.append(switchRow("Capitals", !!z.upper, v => set("upper", v || null, false)));
      body.append(switchRow("Shadow", z.shadow !== false, v => set("shadow", v ? null : false, false)));
    }
    const del = el("button", "btn danger", "Remove this area");
    del.addEventListener("click", () => { ed.zones.splice(ed.sel, 1); ed.sel = Math.min(ed.sel, ed.zones.length - 1); changed(); });
    body.append(el("div", "zed-gap"), del);
  }

  // ---------------------------------------------------------------- keywords

  const KW = -2; // ed.sel when the keyword list is showing
  const EFFECT_LABEL = { none: "Colour only", glow: "Glow", flicker: "Flicker (fire)", pulse: "Heartbeat", big: "Big punch", shake: "Shake",
    rise: "Hover", fall: "Rain", rainbow: "Rainbow", glitch: "Glitch" };
  function keywordPanel(body) {
    const { selectRow } = Settings.ui;
    body.append(el("div", "dr-sec", "Keywords"));
    body.append(el("div", "dr-note", "When a lyric has one of these words, that word gets its colour and effect, in every style. " +
      "Separate words with commas; a * at the end matches any ending (burn* matches burning, burned). Changes show on the next line."));
    const changedKw = () => apply();
    ed.keywords.forEach((k, i) => {
      const box = el("div", "zkw");
      const words = el("input", "zkw-words"); words.type = "text"; words.value = k.words || ""; words.placeholder = "fire, burn*";
      words.addEventListener("input", () => { k.words = words.value; changedKw(); });
      const col = el("input"); col.type = "color"; col.value = k.color || "#ffffff"; col.title = "Colour";
      const keep = el("label", "zkw-keep"); const kc = el("input"); kc.type = "checkbox"; kc.checked = !k.color;
      keep.append(kc, el("span", null, "line's colours"));
      col.disabled = kc.checked;
      col.addEventListener("input", () => { k.color = col.value.toUpperCase(); changedKw(); });
      kc.addEventListener("change", () => { col.disabled = kc.checked; if (kc.checked) delete k.color; else k.color = col.value.toUpperCase(); changedKw(); });
      const fx = selectRow("Effect", Object.entries(EFFECT_LABEL), k.effect || "none", v => { if (v === "none") delete k.effect; else k.effect = v; changedKw(); });
      const del = el("button", "btn zkw-del", "✕"); del.title = "Remove";
      del.addEventListener("click", () => { ed.keywords.splice(i, 1); changedKw(); renderPanel(); });
      const top = el("div", "zkw-top"); top.append(words, del);
      const mid = el("div", "zkw-mid"); mid.append(col, keep);
      box.append(top, mid, fx);
      body.append(box);
    });
    const row = el("div", "zed-add");
    const addb = el("button", "btn", "+ Keyword");
    addb.addEventListener("click", () => { ed.keywords.push({ words: "", color: "#D9A514", effect: "glow" }); renderPanel(); ed.body.querySelector(".zkw:last-of-type .zkw-words")?.focus(); });
    const reset = el("button", "btn", "Starter set");
    reset.title = "Put back the keywords LAIOWallpaper comes with";
    reset.addEventListener("click", () => { ed.keywords = JSON.parse(JSON.stringify(ed.data.defaultKeywords || [])); changedKw(); renderPanel(); });
    row.append(addb, reset);
    // The starter set's entries none of whose words are in the list yet (new in a later version, or removed): added
    // at the end, leaving the list's own entries as they are.
    const wordsOf = k => String(k.words || "").split(",").map(w => w.trim().toLowerCase()).filter(Boolean);
    const have = new Set(ed.keywords.flatMap(wordsOf));
    const missing = (ed.data.defaultKeywords || []).filter(k => !wordsOf(k).some(w => have.has(w)));
    if (missing.length && JSON.stringify(ed.keywords) !== JSON.stringify(ed.data.defaultKeywords)) {
      const more = el("button", "btn", `+ ${missing.length} starter keyword${missing.length > 1 ? "s" : ""}`);
      more.title = "Add the starter keywords this list doesn't have yet (colours and more), keeping yours as they are";
      more.addEventListener("click", () => { ed.keywords.push(...JSON.parse(JSON.stringify(missing)).slice(0, Math.max(0, 100 - ed.keywords.length))); changedKw(); renderPanel(); });
      row.append(more);
    }
    body.append(row);
  }

  // ---------------------------------------------------------------- open / save / close

  async function open(device) {
    if (ed) return;
    let data;
    try { data = await host.call("textzones", { device }); }
    catch (e) { host.toast(e.message || String(e), true); return; }
    const pic = data.info && data.info.capture;
    if (typeof pic !== "string" || !/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(pic)) { host.toast("Couldn't get a picture of the wallpaper.", true); return; }
    const list = Array.isArray(data.list) ? data.list : [];
    let zones = list.filter(x => x && x.widget === "zone");
    const migrated = !zones.length && list.length > 0;
    if (migrated) zones = migrate(list, data.info.W, data.info.H);

    const root = el("div", "zed");
    const head = el("header", "zed-head");
    const titles = el("div", "dr-titles");
    titles.append(el("div", "dr-kicker", "Text areas"), el("h2", null, data.title));
    const demo = el("label", "zed-demo");
    const dcb = el("input"); dcb.type = "checkbox";
    demo.append(dcb, el("span", null, "Preview with made-up lyrics"));
    const save = el("button", "btn primary", "Save"), cancel = el("button", "btn", "Cancel");
    head.append(titles, demo, cancel, save);
    const stage = el("div", "zed-stage");
    const frame = el("div", "zed-frame");
    const img = el("img"); img.alt = "The wallpaper";
    const s = document.createElementNS(SVG, "svg");
    frame.append(img, s);
    stage.append(frame);
    const panel = el("aside", "zed-panel");
    const noteBox = el("div", "zed-notes"), body = el("div", "zed-body");
    panel.append(noteBox, body);
    const main = el("div", "zed-main");
    main.append(stage, panel);
    root.append(head, main);
    document.body.append(root);

    ed = { device, data, zones, keywords: Array.isArray(data.keywords) ? data.keywords : [], sel: zones.length ? 0 : -1, demo: false, migrated, reload: false, root, svg: s, body, note: noteBox, iw: 0, ih: 0 };
    img.onload = () => {
      ed.iw = img.naturalWidth; ed.ih = img.naturalHeight;
      s.setAttribute("viewBox", `0 0 ${ed.iw} ${ed.ih}`);
      frame.style.aspectRatio = `${ed.iw} / ${ed.ih}`;
      frame.style.setProperty("--ar", String(ed.iw / ed.ih));
      draw();
    };
    img.src = pic;
    s.addEventListener("pointerdown", () => { ed.sel = -1; draw(); renderPanel(); });
    dcb.addEventListener("change", () => { ed.demo = dcb.checked; apply(); });
    save.addEventListener("click", doSave);
    cancel.addEventListener("click", () => close());
    document.addEventListener("keydown", onKey, true);
    note(); renderPanel(); apply();
  }

  function onKey(e) {
    if (!ed) return;
    if (e.key === "Escape") { e.stopPropagation(); close(); return; }
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || "")) return;
    const z = ed.zones[ed.sel];
    if (!z) return;
    if (e.key === "Delete") { ed.zones.splice(ed.sel, 1); ed.sel = Math.min(ed.sel, ed.zones.length - 1); changed(); e.preventDefault(); }
    const step = e.shiftKey ? 0.01 : 0.002, d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (d) { z.x = Math.min(1, Math.max(0, z.x + d[0])); z.y = Math.min(1, Math.max(0, z.y + d[1] * 16 / 9)); changed(false); e.preventDefault(); }
  }

  async function doSave() {
    try {
      clearTimeout(applyTimer);
      const r = await host.call("textzonessave", { device: ed.device, zones: ed.zones, keywords: ed.keywords });
      host.toast(r && r.reloaded ? "Saved. The wallpaper is reloading." : "Saved");
      teardown();
    } catch (e) { host.toast(e.message || String(e), true); }
  }

  async function close() {
    if (!ed) return;
    const device = ed.device;
    clearTimeout(applyTimer);
    teardown();
    try { await host.call("textzonesclose", { device }); } catch { }
  }

  function teardown() {
    clearTimeout(ed.retry);
    document.removeEventListener("keydown", onKey, true);
    ed.root.remove();
    ed = null;
  }

  function init(h) { host = h; }
  return { init, open, _migrate: migrate };
})();
