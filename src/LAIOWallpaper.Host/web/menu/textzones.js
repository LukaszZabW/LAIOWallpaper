// LAIOWallpaper: the text areas editor. Over a picture of the scene or video (as its monitor shows it) the user draws the
// zones where the song's title, artist and lyrics appear (web/scenezones.js): drag to move, corners to resize, the
// round handle to turn. The side panel lists the areas and shows the picked one's settings in tabs (Area, Look, and
// for lyrics Styles, grouped by look, and Motion); a style can be tried on its own on the wallpaper. Every change shows
// on the wallpaper at once ("textzonesapply", with outlines and, if asked, made-up lyrics); Save keeps it
// ("textzonessave"), Cancel puts the saved zones back ("textzonesclose").
// Layer names come from Workshop authors: they only ever go into textContent and option text. The picture is
// accepted only as a data: JPEG or PNG.
"use strict";

const TextZones = (() => {
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const SVG = "http://www.w3.org/2000/svg";
  const svg = (tag, attrs = {}) => { const e = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
  const SHOW = { lyrics: "Lyrics", title: "Song title", artist: "Artist", song: "Title · artist" };
  const FONTS = ["Impact", "Arial Black", "Bahnschrift", "Segoe UI Black", "Segoe UI", "Consolas", "Georgia", "Trebuchet MS", "Comic Sans MS"];
  const STYLE_LABEL = { classic: "Classic", side: "Side word", oneword: "One word", karaoke: "Karaoke", outline: "Outline", glitch: "Glitch", typewriter: "Typewriter", giant: "Giant", neon: "Neon", cinema: "Cinema", echo: "Echo", stacked: "Stacked", ribbon: "Ribbon", orbit: "Orbit", western: "Western", sticker: "Sticker", tracking: "Tracking", drip: "Drip", marker: "Marker", shatter: "Shatter", wide: "Wide", spread: "Spread", headline: "Headline", kinetic: "Kinetic", split: "Split", negative: "Negative", afterburn: "Afterburn", mosaic: "Mosaic", magnet: "Magnet", manga: "Manga", scrawl: "Scrawl", ransom: "Ransom note", chalk: "Chalk", stardust: "Stardust", slash: "Slash", tunnel: "Tunnel", gravity: "Gravity", credits: "Credits", parallax: "Parallax", vhs: "VHS", elastic: "Elastic", soundwave: "Soundwave", notebook: "Notebook", rebus: "Rebus", weather: "Weather", map: "Map", polaroid: "Polaroid", vertical: "Vertical (Japanese, Chinese)" };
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

  // An area's place, size and angle as the wallpaper reads them (scenezones.js clean): a missing or odd value is its
  // default there, so an area saved without an angle (or a size) is drawn where the wallpaper shows it.
  const num = (v, d, lo, hi) => (typeof v === "number" && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  const geo = z => ({ x: num(z.x, 0.5, 0, 1), y: num(z.y, 0.5, 0, 1), w: num(z.w, 0.4, 0.02, 1), h: num(z.h, 0.2, 0.02, 1), angle: num(z.angle, 0, -180, 180) });
  const view = () => ed.data.info.view;
  const toImg = (sx, sy) => [(sx - view().x0) / (view().x1 - view().x0) * ed.iw, (sy - view().y0) / (view().y1 - view().y0) * ed.ih];
  const toScene = (ix, iy) => [view().x0 + ix / ed.iw * (view().x1 - view().x0), view().y0 + iy / ed.ih * (view().y1 - view().y0)];
  const sizeImg = z => { const g = geo(z); return [g.w / (view().x1 - view().x0) * ed.iw, g.h / (view().y1 - view().y0) * ed.ih]; };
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
        // (a style tried on its own: that area shows only it, a new one each line, with made-up lyrics)
        const solo = ed.solo, zones = solo ? ed.zones.map(z => z === solo.zone ? { ...z, styles: [solo.style], mix: "line" } : z) : ed.zones;
        const r = await host.call("textzonesapply", { device: ed.device, zones, editing: true, demo: ed.demo || !!solo, keywords: ed.keywords });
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
      const G = geo(z), [cx, cy] = toImg(G.x, G.y), [w, h] = sizeImg(z), on = i === ed.sel;
      const g = svg("g", { transform: `translate(${cx} ${cy}) rotate(${-G.angle})`, class: "zz" + (on ? " on" : "") + " k-" + z.show });
      const body = svg("rect", { x: -w / 2, y: -h / 2, width: w, height: h, class: "zz-body" });
      body.addEventListener("pointerdown", e => start(e, i, "move"));
      const label = svg("text", { x: -w / 2 + 6, y: -h / 2 + 16, class: "zz-label" });
      label.textContent = `${i + 1}. ${SHOW[z.show]}`; // as the panel lists them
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
    if (ed.sel !== i) { ed.sel = i; stopSolo(); draw(); renderPanel(); }
    const z = ed.zones[i], G = geo(z), p0 = pointer(e), c0 = toImg(G.x, G.y), s0 = sizeImg(z), a0 = G.angle;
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
    if (ed.solo) n.push(`Trying ${STYLE_LABEL[ed.solo.style] || ed.solo.style} on its own, with made-up lyrics. Not saved: Stop (or another tab) goes back.`);
    ed.note.replaceChildren(...n.map(t => el("div", "dr-note", t)));
  }

  // The styles by look, for picking them (a style the wallpaper has that isn't here goes under Other); a line each,
  // shown when the pointer rests on it.
  const STYLE_GROUPS = [
    ["Clean", ["classic", "side", "karaoke", "outline", "typewriter", "cinema", "stacked", "headline", "marker", "credits", "tracking", "wide", "chalk"]],
    ["Bold", ["oneword", "giant", "echo", "western", "sticker", "spread", "split", "manga", "scrawl", "ransom", "slash", "elastic", "shatter"]],
    ["Glow and retro", ["neon", "glitch", "vhs", "drip", "afterburn", "negative", "ribbon", "mosaic"]],
    ["Motion and space", ["orbit", "kinetic", "magnet", "tunnel", "gravity", "parallax", "stardust", "soundwave"]],
    ["Pictures", ["notebook", "rebus", "weather", "map", "polaroid"]],
    ["Japanese and Chinese", ["vertical"]],
  ];
  const STYLE_INFO = {
    classic: "Rows of mixed sizes; words pop, slide or zoom in.", side: "The first word stands up the left side, the rest beside it.",
    oneword: "One big word at a time, slammed in.", karaoke: "The line shows dim; each word lights up as it's sung.",
    outline: "Outlines that fill from the left.", glitch: "Words land with a jittering red and cyan split.",
    typewriter: "Typed letter by letter on strips of tape.", giant: "One giant word filling the area.",
    neon: "Words light up like flickering neon tubes.", cinema: "A tiny spaced caption under one huge word.",
    echo: "One big word with outline copies rippling out.", stacked: "A small serif lead-in over one huge heavy word.",
    ribbon: "The line on a slanted coloured band.", orbit: "The line wrapped round a turning circle.",
    western: "Big slab-serif words with a hard shadow.", sticker: "Chunky rounded words with a thick outline, bouncing in.",
    tracking: "Serif words whose letters drift apart.", drip: "Glowing graffiti words dripping paint.",
    marker: "Brush-marker capitals written on from the left.", shatter: "Words fly together from shards and burst apart.",
    wide: "Thin capitals spaced far apart, coming into focus.", spread: "A few heavy words punched in across the area.",
    headline: "Heavy italic capitals cut in as a tight block.", kinetic: "A poster that builds one row at a time.",
    split: "Two halves of each word meet.", negative: "A tinted stencil; the wallpaper shows through the letters.",
    afterburn: "A heavy italic word slides in with trailing copies.", mosaic: "Words on dark and tinted tiles.",
    magnet: "The words drift towards the line's strongest word.", manga: "A tilted word bursting on a halftone field.",
    scrawl: "One word at a time in tall hand-lettered letters on a pale cut-out, jittering like hand animation; the chorus throws paint on it.",
    ransom: "Every letter cut from another magazine and slapped down one by one.", chalk: "Dusty chalk capitals, wiped off with an eraser as the line ends.",
    stardust: "Specks gather into words and scatter at the end.", slash: "A diagonal cut reveals each word.",
    tunnel: "Words approach from the distance and fly past.", gravity: "Words drop into rows, bounce and lift away.",
    credits: "Rows roll upward like film credits.", parallax: "Two layers of rows drifting apart.",
    vhs: "Words on worn tape: scanlines and colour bleed.", elastic: "A rounded word springs wide and settles.",
    soundwave: "A word over bars of the music's live sound.",
    notebook: "Handwritten notes, with little drawings in the margin for the words that have one: a heart by \"love\", a calendar by \"Friday\".",
    rebus: "Now and then a word becomes its picture: I ♥ you. Only on lines with something to draw.",
    weather: "Now and then the words bring their weather over the whole area: rain, snow, embers, hearts, stars, the sun.",
    map: "Now and then, when the line travels, a dotted route drawn under it: a car driving, a plane flying, a pin at the place sung.",
    polaroid: "Now and then the line lands as an instant photo: a drawing of what is sung, the words written under it.",
    vertical: "Japanese or Chinese only: columns read top to bottom.",
  };
  const TABS = { lyrics: [["area", "Area"], ["look", "Look"], ["styles", "Styles"], ["motion", "Motion"]], other: [["area", "Area"], ["look", "Look"]] };
  const newZone = show => show === "lyrics" ? { widget: "zone", show, x: 0.5, y: 0.45, w: 0.5, h: 0.35, angle: 0, size: 56 }
    : { widget: "zone", show, x: 0.5, y: show === "title" ? 0.82 : 0.88, w: 0.5, h: 0.06, angle: 0, size: show === "title" ? 32 : 18, shadow: true };

  function renderPanel() {
    const body = ed.body, scroll = body.scrollTop, same = ed.shown === `${ed.sel}/${ed.tab}`;
    body.replaceChildren();
    // The areas, to pick one; adding one; the keyword list.
    const bar = el("div", "zed-areas");
    ed.zones.forEach((z, i) => {
      const c = el("button", "chip" + (i === ed.sel ? " on" : ""), `${i + 1}. ${SHOW[z.show]}`);
      c.addEventListener("click", () => { pick(i); });
      bar.append(c);
    });
    const kwb = el("button", "chip kw" + (ed.sel === KW ? " on" : ""), "Keywords");
    kwb.title = "Words that get their own colour and effect in the lyrics";
    kwb.addEventListener("click", () => pick(KW));
    bar.append(kwb);
    body.append(bar);
    const add = el("div", "zed-add");
    add.append(el("span", "zed-add-l", "Add an area:"));
    for (const [show, label] of [["lyrics", "Lyrics"], ["title", "Title"], ["artist", "Artist"]]) {
      const b = el("button", "btn small", "+ " + label);
      b.addEventListener("click", () => { ed.zones.push(newZone(show)); ed.tab = "area"; pick(ed.zones.length - 1, true); });
      add.append(b);
    }
    body.append(add);
    if (ed.sel === KW) { keywordPanel(body); keep(scroll, same); return; }
    const z = ed.zones[ed.sel];
    if (!z) {
      body.append(el("div", "dr-note", ed.zones.length ? "Pick an area above, or click one on the picture." : "No text areas yet. Add one, then drag it where you want it."));
      keep(scroll, same); return;
    }
    const tabs = TABS[z.show === "lyrics" ? "lyrics" : "other"];
    if (!tabs.some(([k]) => k === ed.tab)) ed.tab = "area";
    const tb = el("div", "zed-tabs"); tb.setAttribute("role", "tablist");
    for (const [k, label] of tabs) {
      const t = el("button", "zed-tab" + (k === ed.tab ? " on" : ""), label);
      t.setAttribute("role", "tab"); t.setAttribute("aria-selected", String(k === ed.tab));
      t.addEventListener("click", () => { if (ed.tab === k) return; ed.tab = k; stopSolo(); renderPanel(); });
      tb.append(t);
    }
    body.append(tb);
    const set = (k, v, panel) => { if (v === "" || v == null) delete z[k]; else z[k] = v; changed(panel); };
    ({ area: areaTab, look: lookTab, styles: stylesTab, motion: motionTab })[ed.tab](body, z, set);
    keep(scroll, same);
  }
  // The same area and tab drawn again keeps where the panel was scrolled to; another starts at the top.
  function keep(scroll, same) { ed.shown = `${ed.sel}/${ed.tab}`; ed.body.scrollTop = same ? scroll : 0; }
  function pick(i, add) { if (ed.sel === i && !add) return; ed.sel = i; stopSolo(); if (add) changed(); else { draw(); renderPanel(); } }

  function areaTab(body, z, set) {
    const { sliderRow, selectRow } = Settings.ui, info = ed.data.info;
    body.append(selectRow("Shows", Object.entries(SHOW), z.show, v => set("show", v, true)));
    if (!info.flat) { // a scene's layers (a video has none: its text is on top)
      body.append(selectRow("Depth", [["", "On top of everything"], ...info.layers.map(l => [l.name, `Behind “${l.name}”`])], z.behind || "",
        v => set("behind", v, false), "Behind a layer: that layer and the ones above it draw over the text."));
      body.append(selectRow("Effects", [["", "None"], ...info.layers.filter(l => l.effects > 0).map(l => [l.name, `Like “${l.name}”`])], z.effectsFrom || "",
        v => set("effectsFrom", v, false), "Copies a layer's effects (such as a music-driven colour split) onto the text."));
    }
    body.append(sliderRow("Angle", geo(z).angle, { min: -180, max: 180, step: 1, format: x => `${x}°`, hint: "Or turn it with the round handle on the picture (Shift: no snapping)." },
      x => { z.angle = x; draw(); apply(); }));
    if (z.show === "lyrics" && ed.zones.filter(x => x.show === "lyrics").length > 1) {
      const ho = selectRow("Next area", [["", "Hand over"], ["teleport", "Teleport"], ["cut", "Cut"]], z.handover || "", v => set("handover", v || null, false));
      ho.title = "With several lyrics areas, when the next lines go on to another area: Hand over keeps these lines here, their words leaving one by one as the new ones come in there; Teleport glitches them out with a streak of light to the new area; Cut takes them away at once.";
      body.append(ho);
    }
    body.append(el("div", "dr-note", "Drag the area to move it, its corners to resize it. Arrow keys nudge it (Shift: further), Delete removes it."));
    const acts = el("div", "zed-acts");
    const dup = el("button", "btn", "Duplicate");
    dup.addEventListener("click", () => {
      const c = JSON.parse(JSON.stringify(z)), G = geo(z); c.x = Math.min(1, G.x + 0.03); c.y = Math.min(1, G.y + 0.03);
      ed.zones.push(c); pick(ed.zones.length - 1, true);
    });
    const del = el("button", "btn danger", "Remove this area");
    del.addEventListener("click", () => removeSel());
    acts.append(dup, del);
    body.append(acts);
  }

  function lookTab(body, z, set) {
    const { sliderRow, switchRow, selectRow } = Settings.ui, info = ed.data.info, lyr = z.show === "lyrics";
    const fonts = [["", lyr ? "Each style's own" : "Segoe UI"], ...info.fonts.map(f => [f, `${f.split("/").pop()} (wallpaper)`]), ...FONTS.map(f => [f, f])];
    if (z.font && !fonts.some(([v]) => v === z.font)) fonts.push([z.font, z.font]);
    body.append(selectRow("Font", fonts, z.font || "", v => set("font", v, false)));
    body.append(sliderRow(lyr ? "Text size" : "Largest size", z.size || (lyr ? 56 : 32), { min: 8, max: 160, step: 1, format: x => `${x} pt` },
      x => set("size", x, false)));
    if (lyr) {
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
    } else {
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
    body.append(selectRow("Behind the text", [["", "Nothing"], ["halo", "Dark glow around the letters"], ["cloud", "Soft dark cloud"]], z.backdrop || "",
      v => set("backdrop", v, true), "Makes the text easy to read on bright parts of the wallpaper."));
    if (z.backdrop) body.append(sliderRow("Darkness", z.backdropStrength ?? 70, { min: 10, max: 100, step: 5, format: x => `${x}%` },
      x => set("backdropStrength", x === 70 ? null : x, false)));
  }

  // The styles, by look, each to tick, with All and None for every group and for the lot. Every one ticked is stored as
  // none (so styles added later join in); none ticked keeps the area's last choice until one is.
  function stylesTab(body, z, set) {
    const { selectRow } = Settings.ui, info = ed.data.info, all = info.styles, beat = new Set(info.beatStyles || []);
    const known = new Set(STYLE_GROUPS.flatMap(([, n]) => n));
    const groups = [...STYLE_GROUPS.map(([g, n]) => [g, n.filter(x => all.includes(x))]), ["Other", all.filter(x => !known.has(x))]].filter(([, n]) => n.length);
    ed.ticked ??= new Map();
    let chosen = ed.ticked.get(z);
    if (!chosen) { chosen = new Set(z.styles && z.styles.length ? z.styles.filter(n => all.includes(n)) : all); ed.ticked.set(z, chosen); }
    const store = () => { if (chosen.size) set("styles", chosen.size === all.length ? null : all.filter(n => chosen.has(n)), false); refresh(); };
    body.append(selectRow("Change style", [["shape", "Follow the song"], ["line", "Every line"], ["song", "Every song"]], z.mix || "shape", v => set("mix", v === "shape" ? null : v, false),
      "Follow the song: its shape decides (verses calmer, the chorus bigger). Every line: a new style each line. Every song: one style per song."));
    const top = el("div", "zst-top");
    const count = el("span", "zst-count");
    const allB = el("button", "btn small", "All"), noneB = el("button", "btn small", "None");
    allB.addEventListener("click", () => { all.forEach(n => chosen.add(n)); store(); });
    noneB.addEventListener("click", () => { chosen.clear(); refresh(); });
    top.append(count, allB, noneB);
    body.append(top);
    const warn = el("div", "dr-note zst-warn");
    body.append(warn);
    const boxes = new Map(), heads = [];
    ed.open ??= new Set(groups.map(([g]) => g));
    for (const [g, names] of groups) {
      const sec = el("div", "zst-group" + (ed.open.has(g) ? " open" : ""));
      const head = el("div", "zst-head");
      const fold = el("button", "zst-fold"); fold.setAttribute("aria-expanded", String(ed.open.has(g)));
      fold.append(el("span", "zst-caret", "▸"), el("span", null, g));
      fold.addEventListener("click", () => { ed.open.has(g) ? ed.open.delete(g) : ed.open.add(g); sec.classList.toggle("open"); fold.setAttribute("aria-expanded", String(ed.open.has(g))); });
      const gc = el("span", "zst-n");
      const ga = el("button", "btn small", "All"), gn = el("button", "btn small", "None");
      ga.addEventListener("click", () => { names.forEach(n => chosen.add(n)); store(); });
      gn.addEventListener("click", () => { names.forEach(n => chosen.delete(n)); chosen.size ? store() : refresh(); });
      head.append(fold, gc, ga, gn);
      const list = el("div", "zst-list");
      for (const name of names) {
        const row = el("div", "zst-style");
        const lab = el("label");
        const cb = el("input"); cb.type = "checkbox";
        cb.addEventListener("change", () => { cb.checked ? chosen.add(name) : chosen.delete(name); chosen.size ? store() : refresh(); });
        lab.append(cb, el("span", null, (STYLE_LABEL[name] || name).replace(/ \(.*\)$/, ""))); // (the group says what Vertical is for)
        lab.title = (STYLE_INFO[name] || "") + (beat.has(name) ? " Made for the beat (♪): with every style ticked, it's used only while the Beat is on (Motion tab)." : "");
        if (beat.has(name)) lab.append(el("span", "zst-beat", "♪"));
        const pv = el("button", "zst-try" + (ed.solo && ed.solo.style === name ? " on" : ""), ed.solo && ed.solo.style === name ? "Stop" : "Try");
        pv.title = "Show only this style on the wallpaper for now, with made-up lyrics (not saved)";
        pv.addEventListener("click", () => { if (ed.solo && ed.solo.style === name) stopSolo(); else { ed.solo = { zone: z, style: name }; apply(); note(); } refresh(); });
        row.append(lab, pv);
        list.append(row);
        boxes.set(name, { cb, pv });
      }
      sec.append(head, list);
      body.append(sec);
      heads.push([names, gc]);
    }
    function refresh() {
      for (const [n, { cb, pv }] of boxes) {
        cb.checked = chosen.has(n);
        const on = !!(ed.solo && ed.solo.style === n); pv.classList.toggle("on", on); pv.textContent = on ? "Stop" : "Try";
      }
      for (const [names, gc] of heads) gc.textContent = `${names.filter(n => chosen.has(n)).length}/${names.length}`;
      count.textContent = `${chosen.size} of ${all.length} styles`;
      const beatOff = z.sound === false || z.beat === "off";
      warn.textContent = !chosen.size ? "Tick at least one style. Until then the area keeps the ones it had."
        : chosen.size === all.length && beatOff && beat.size ? "The Beat is off (Motion tab), so the styles marked ♪ sit out. They join if you turn it on, or untick any style to choose them yourself." : "";
      warn.hidden = !warn.textContent;
    }
    refresh();
  }

  function motionTab(body, z, set) {
    const { sliderRow, switchRow, selectRow } = Settings.ui;
    body.append(sliderRow("Show early", z.lead ?? 250, { min: -500, max: 1500, step: 50, format: x => `${x} ms`, hint: "Raise it if the lyrics come late, lower it if early." },
      x => set("lead", x === 250 ? null : x, false)));
    const held = selectRow("Held words", [["off", "Off"], ["", "Normal"], ["big", "Big"]], z.held || "", v => set("held", v || null, false),
      "A word the singer holds grows, gets heavier and glows, each style in its own way; it lets go with a flash.");
    body.append(held);
    body.append(switchRow("Move with the music", z.sound !== false, v => set("sound", v ? null : false, true),
      "In the loud parts of a song the words lean to the tint; the beat and music breaks need it too."));
    if (z.sound !== false) {
      body.append(selectRow("Beat", [["off", "Off"], ["", "Subtle"], ["strong", "Strong"]], z.beat || "", v => set("beat", v || null, false),
        "Once the beat settles, one word moves with the music in the style's own way. Strong takes up to every second beat. Calm music gets gentler accents and ballads skip them."));
      body.append(selectRow("Music breaks", [["off", "Off"], ["leave", "Leave on the beat"], ["", "Leave and come back"]], z.breaks || "", v => set("breaks", v || null, false),
        "When the singing stops for a while and the music plays on: the line's words leave one by one on the music's beat, and come back in their places as others leave, until the singing is back."));
    }
  }

  function removeSel() { stopSolo(); ed.zones.splice(ed.sel, 1); ed.sel = Math.min(ed.sel, ed.zones.length - 1); changed(); }
  // A style tried on its own (Try): only in what the wallpaper is shown, never in the areas kept.
  function stopSolo() { if (!ed || !ed.solo) return; ed.solo = null; apply(); note(); }

  // ---------------------------------------------------------------- keywords

  const KW = -2; // ed.sel when the keyword list is showing
  const EFFECT_LABEL = { none: "Colour only", glow: "Glow", flicker: "Flicker (fire)", pulse: "Heartbeat", big: "Big punch", shake: "Shake",
    rise: "Hover", fall: "Rain", rainbow: "Rainbow", glitch: "Glitch" };
  function keywordPanel(body) {
    const { selectRow } = Settings.ui;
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
      const del = el("button", "btn zkw-del", "✕"); del.title = "Remove this keyword";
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

    ed = { device, data, zones, keywords: Array.isArray(data.keywords) ? data.keywords : [], sel: zones.length ? 0 : -1, tab: "area", solo: null, demo: false, migrated, reload: false, root, svg: s, body, note: noteBox, iw: 0, ih: 0 };
    img.onload = () => {
      ed.iw = img.naturalWidth; ed.ih = img.naturalHeight;
      s.setAttribute("viewBox", `0 0 ${ed.iw} ${ed.ih}`);
      frame.style.aspectRatio = `${ed.iw} / ${ed.ih}`;
      frame.style.setProperty("--ar", String(ed.iw / ed.ih));
      draw();
    };
    img.src = pic;
    s.addEventListener("pointerdown", () => pick(-1));
    dcb.addEventListener("change", () => { ed.demo = dcb.checked; apply(); });
    save.addEventListener("click", doSave);
    cancel.addEventListener("click", () => close());
    document.addEventListener("keydown", onKey, true);
    note(); renderPanel(); apply();
  }

  function onKey(e) {
    if (!ed) return;
    if (e.key === "Escape") { e.stopPropagation(); close(); return; }
    if (/^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(document.activeElement?.tagName || "")) return;
    const z = ed.zones[ed.sel];
    if (!z) return;
    if (e.key === "Delete") { removeSel(); e.preventDefault(); }
    const step = e.shiftKey ? 0.01 : 0.002, d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (d) { const G = geo(z); z.x = Math.min(1, Math.max(0, G.x + d[0])); z.y = Math.min(1, Math.max(0, G.y + d[1] * 16 / 9)); changed(false); e.preventDefault(); }
  }

  async function doSave() {
    try {
      clearTimeout(applyTimer);
      const device = ed.device;
      const r = await host.call("textzonessave", { device, zones: ed.zones, keywords: ed.keywords });
      host.toast(r && r.reloaded ? "Saved. The wallpaper is reloading." : "Saved");
      teardown();
      if (Settings.device === device) Settings.open(device, true); // its summary of the areas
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
  return { init, open, _migrate: migrate, _groups: STYLE_GROUPS, _labels: STYLE_LABEL, _info: STYLE_INFO };
})();
