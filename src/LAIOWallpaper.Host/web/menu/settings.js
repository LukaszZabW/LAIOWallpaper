// LAIOWallpaper: per-wallpaper settings drawer. Built from the wallpaper's project.json properties (sent by the host)
// plus the host's extras (frame rate, volume, picture). Every change goes to the host at once and shows on the
// desktop live; the host checks the values, keeps only those that differ from the defaults and saves shortly after.
// Labels come from Workshop authors (they may contain HTML): they are turned into plain text and only ever set as
// textContent. Conditions ("tattooglowtype.value == 1") are evaluated by a small parser here, never with eval.
"use strict";

const Settings = (() => {
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  let ctx = null;            // { device, data (host's answer), values: {key: value} }
  let queued = null, inflight = false;
  let host = null;           // { call, toast, onChanged }
  const KNOWN = { ui_browse_properties_scheme_color: "Scheme color" };

  // ---------------------------------------------------------------- text

  function plain(s) {
    if (s == null) return "";
    s = String(s);
    if (/^ui_[a-z0-9_]+$/i.test(s)) {
      if (KNOWN[s]) return KNOWN[s];
      const t = s.replace(/^ui_(browse_properties_|editor_properties_)?/i, "").replace(/_/g, " ");
      return t.charAt(0).toUpperCase() + t.slice(1);
    }
    if (!/[<&]/.test(s)) return s.trim();
    // DOMParser documents are inert: no scripts run and nothing is fetched.
    const doc = new DOMParser().parseFromString(s.replace(/<br\s*\/?>/gi, " "), "text/html");
    return (doc.body.textContent || "").replace(/\s+/g, " ").trim();
  }

  // ---------------------------------------------------------------- conditions

  function tokenize(src) {
    const out = [];
    const re = /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(===|!==|==|!=|<=|>=|&&|\|\||[!<>()])|([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*))/y;
    let m, i = 0;
    while (i < src.length) {
      re.lastIndex = i;
      if (!(m = re.exec(src))) { if (/^\s*$/.test(src.slice(i))) break; throw new Error("bad condition"); }
      i = re.lastIndex;
      if (m[1] != null) out.push({ k: "v", v: +m[1] });
      else if (m[2] != null) out.push({ k: "v", v: m[2].slice(1, -1) });
      else if (m[3] != null) out.push({ k: "op", v: m[3] });
      else if (m[4] != null) out.push(m[4] === "true" ? { k: "v", v: true } : m[4] === "false" ? { k: "v", v: false } : { k: "id", v: m[4] });
    }
    return out;
  }

  function looseEq(a, b) {
    if (typeof a === typeof b) return a === b;
    if (a == null || b == null) return a == null && b == null;
    if (typeof a === "boolean") return looseEq(+a, b);
    if (typeof b === "boolean") return looseEq(a, +b);
    if (typeof a === "number" && typeof b === "string") return b.trim() !== "" && a === +b;
    if (typeof a === "string" && typeof b === "number") return a.trim() !== "" && +a === b;
    return false;
  }

  function evaluate(src, lookup) {
    const t = tokenize(src);
    let i = 0;
    const peek = () => t[i], take = () => t[i++];
    const isOp = v => peek() && peek().k === "op" && peek().v === v;
    function primary() {
      const x = take();
      if (!x) throw new Error("bad condition");
      if (x.k === "v") return x.v;
      if (x.k === "id") { const [name, field] = x.v.split("."); return field === "value" || field == null ? lookup(name) : undefined; }
      if (x.v === "!") return !primary();
      if (x.v === "(") { const v = or(); if ((take() || {}).v !== ")") throw new Error("bad condition"); return v; }
      throw new Error("bad condition");
    }
    function rel() {
      let a = primary();
      while (peek() && peek().k === "op" && ["==", "!=", "===", "!==", "<", ">", "<=", ">="].includes(peek().v)) {
        const op = take().v, b = primary();
        a = op === "==" || op === "===" ? looseEq(a, b) : op === "!=" || op === "!==" ? !looseEq(a, b)
          : op === "<" ? +a < +b : op === ">" ? +a > +b : op === "<=" ? +a <= +b : +a >= +b;
      }
      return a;
    }
    function and() { let a = rel(); while (isOp("&&")) { take(); const b = rel(); a = !!a && !!b; } return a; }
    function or() { let a = and(); while (isOp("||")) { take(); const b = and(); a = !!a || !!b; } return a; }
    const v = or();
    if (i !== t.length) throw new Error("bad condition");
    return !!v;
  }

  const visible = p => {
    if (!p.condition) return true;
    try { return evaluate(p.condition, k => ctx.values[k]); } catch { return true; } // unreadable: show it
  };

  // ---------------------------------------------------------------- colours

  const toHex = rgb => {
    const p = String(rgb || "").trim().split(/\s+/).map(Number);
    if (p.length < 3 || p.some(x => !Number.isFinite(x))) return "#000000";
    return "#" + p.slice(0, 3).map(x => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, "0")).join("");
  };
  const fromHex = hex => [1, 3, 5].map(i => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4)).join(" ");

  // ---------------------------------------------------------------- sending

  function send(change) {
    // Coalesce while a request is out: a dragged slider sends its latest value, never a backlog.
    queued = queued ? { ...queued, ...change, props: { ...queued.props, ...change.props } } : change;
    if (!inflight) flush();
  }

  async function flush() {
    if (!queued || !ctx) return;
    const c = queued; queued = null; inflight = true;
    const device = ctx.device, path = ctx.data.path;
    try {
      const data = await host.call("set", { device, path, ...c, props: c.props && Object.keys(c.props).length ? c.props : undefined });
      if (ctx && ctx.device === device) ctx.data = data;
    } catch (e) {
      host.toast(e.message || String(e), true);
      if (ctx && ctx.device === device) await open(device, true); // show what is really set
    } finally {
      inflight = false;
      if (queued) flush();
    }
  }

  // ---------------------------------------------------------------- building

  function refreshVisibility() {
    for (const row of $("drBody").querySelectorAll(".row[data-key]")) {
      const p = ctx.data.props.find(x => x.key === row.dataset.key);
      if (p) row.hidden = !visible(p);
    }
  }

  function sliderRow(label, value, { min, max, step, precision, format, hint }, onInput) {
    const row = el("div", "row");
    const lab = el("label", null, label);
    const box = el("div", "slider");
    const input = el("input"); input.type = "range"; input.min = min; input.max = max; input.step = step; input.value = value;
    const id = "s" + Math.random().toString(36).slice(2); input.id = id; lab.htmlFor = id;
    const out = el("output");
    const show = () => { out.textContent = format ? format(+input.value) : (+input.value).toFixed(precision ?? 0); };
    show();
    input.addEventListener("input", () => { show(); onInput(+input.value); });
    box.append(input, out);
    row.append(lab, box);
    if (hint) row.append(el("div", "hint", hint));
    return row;
  }

  function switchRow(label, checked, onChange, hint) {
    const row = el("div", "row");
    const lab = el("label", null, label);
    const sw = el("span", "switch");
    const input = el("input"); input.type = "checkbox"; input.checked = !!checked; input.setAttribute("role", "switch");
    input.id = "w" + Math.random().toString(36).slice(2); lab.htmlFor = input.id;
    input.addEventListener("change", () => onChange(input.checked));
    sw.append(input, el("span"));
    row.append(lab, sw);
    if (hint) row.append(el("div", "hint", hint));
    return row;
  }

  /** options: [[value, label], ...] */
  function selectRow(label, options, value, onChange, hint) {
    const row = el("div", "row");
    const lab = el("label", null, label);
    const sel = el("select"); sel.id = "c" + Math.random().toString(36).slice(2); lab.htmlFor = sel.id;
    for (const [v, text] of options) {
      const opt = el("option", null, text); opt.value = v;
      if (v === value) opt.selected = true;
      sel.append(opt);
    }
    sel.addEventListener("change", () => onChange(sel.value));
    row.append(lab, sel);
    if (hint) row.append(el("div", "hint", hint));
    return row;
  }

  function propRow(p) {
    const label = plain(p.text) || p.key;
    const v = ctx.values[p.key];
    const set = val => { ctx.values[p.key] = val; refreshVisibility(); send({ props: { [p.key]: val } }); };
    let row;
    switch (p.type) {
      case "group": row = el("div", "dr-group", label); return row;
      case "text": row = el("div", "dr-note", label); return row;
      case "bool": {
        row = el("div", "row");
        const lab = el("label", null, label);
        const sw = el("span", "switch");
        const input = el("input"); input.type = "checkbox"; input.checked = !!v; input.setAttribute("role", "switch");
        input.id = "p_" + p.key; lab.htmlFor = input.id;
        input.addEventListener("change", () => set(input.checked));
        sw.append(input, el("span"));
        row.append(lab, sw);
        break;
      }
      case "slider": {
        const min = p.min ?? 0, max = p.max ?? 100, step = p.step ?? (p.fraction ? 0.01 : 1);
        const precision = p.precision ?? (p.fraction ? 2 : 0);
        row = sliderRow(label, +v, { min, max, step, precision }, set);
        break;
      }
      case "color": {
        row = el("div", "row");
        const lab = el("label", null, label);
        const input = el("input"); input.type = "color"; input.value = toHex(v);
        input.id = "p_" + p.key; lab.htmlFor = input.id;
        input.addEventListener("input", () => set(fromHex(input.value)));
        row.append(lab, input);
        break;
      }
      case "combo": {
        row = el("div", "row");
        const lab = el("label", null, label);
        const sel = el("select"); sel.id = "p_" + p.key; lab.htmlFor = sel.id;
        for (const o of p.options || []) {
          const opt = el("option", null, plain(o.label) || String(o.value));
          opt.value = String(o.value);
          if (String(o.value) === String(v)) opt.selected = true;
          sel.append(opt);
        }
        sel.addEventListener("change", () => set(sel.value));
        row.append(lab, sel);
        break;
      }
      case "textinput": {
        row = el("div", "row");
        const lab = el("label", null, label);
        const input = el("input"); input.type = "text"; input.value = v == null ? "" : String(v); input.spellcheck = false;
        input.id = "p_" + p.key; lab.htmlFor = input.id;
        input.addEventListener("change", () => set(input.value));
        row.append(lab, input);
        break;
      }
      case "scenetexture": {
        // A picture or video of your own: Windows' file dialog (host "pickimage"); the setting keeps the file's path.
        row = el("div", "row");
        const lab = el("label", null, label);
        const box = el("div", "img-pick");
        const name = el("span", "img-name");
        const choose = el("button", "btn", "Choose…");
        const clear = el("button", "btn", "Clear");
        choose.id = "p_" + p.key; lab.htmlFor = choose.id;
        const show = val => {
          const file = String(val || "").split(/[\\/]/).pop();
          name.textContent = file || "None"; name.title = val || ""; clear.hidden = !val;
        };
        choose.addEventListener("click", async () => {
          let path = null;
          try { path = await host.call("pickimage", { current: ctx.values[p.key] || "" }); }
          catch (e) { host.toast(e.message || String(e), true); return; }
          if (path) { show(path); set(path); }
        });
        clear.addEventListener("click", () => { show(""); set(""); });
        show(v);
        box.append(name, choose, clear);
        row.append(lab, box);
        break;
      }
      default: {
        row = el("div", "row off");
        row.append(el("div", "lbl", label), el("span", "pill", "Can't change here yet"));
      }
    }
    row.dataset.key = p.key;
    row.hidden = !visible(p);
    return row;
  }

  function render() {
    const d = ctx.data;
    $("drKicker").textContent = d.type === "scene" ? "Scene settings" : "Video settings";
    $("drTitle").textContent = d.title;
    $("drTitle").title = d.title;
    const body = $("drBody");
    body.replaceChildren();

    const editable = d.props.filter(p => p.type !== "group");
    if (d.type === "scene") {
      body.append(el("div", "dr-sec", "Wallpaper"));
      if (!editable.length) body.append(el("div", "dr-note", "This wallpaper has no settings of its own."));
      for (const p of d.props) body.append(propRow(p));
    }

    if (d.textZones) { // a scene or video set on the monitor itself
      body.append(el("div", "dr-sec", "Text on wallpaper"));
      const row = el("div", "row wide");
      const b = el("button", "btn", "Edit text areas…");
      const device = ctx.device;
      b.addEventListener("click", () => TextZones.open(device));
      // What its areas show now (the saved ones), as a line under the button.
      const names = { lyrics: "Lyrics", title: "Song title", artist: "Artist", song: "Title · artist" }, a = d.textAreas || [];
      const have = a.length ? `${a.length} area${a.length > 1 ? "s" : ""}: ${a.map(x => names[x] || x).join(", ")}. ` : "No text areas yet. ";
      row.append(b, el("div", "hint", have + "Where the song's title, artist and lyrics appear, and how they look."));
      body.append(row);
    }

    body.append(el("div", "dr-sec", "Playback"));
    if (d.fps != null)
      body.append(sliderRow("Frame rate", d.fps, { min: 10, max: 144, step: 1, format: x => `${x} fps`, hint: "Lower saves power. Wallpaper Engine's default is 30." },
        x => send({ fps: x })));
    body.append(sliderRow("Sound volume", d.volume, { min: 0, max: 100, step: 1, format: x => x === 0 ? "Muted" : `${x}%`,
      hint: "The wallpaper's own sound (e.g. rain). Audio visualisers hear it too." }, x => send({ volume: x })));

    body.append(el("div", "dr-sec", "Picture"));
    const pic = { ...d.picture };
    const pct = x => x === 50 ? "—" : `${x > 50 ? "+" : ""}${(x - 50) * 2}%`;
    for (const [k, label] of [["brightness", "Brightness"], ["contrast", "Contrast"], ["saturation", "Saturation"], ["hue", "Hue"]]) {
      body.append(sliderRow(label, pic[k], { min: 0, max: 100, step: 1, format: k === "hue" ? x => x === 50 ? "—" : `${Math.round((x - 50) * 3.6)}°` : pct },
        x => { pic[k] = x; send({ picture: { ...pic } }); }));
    }

    const foot = $("drFoot");
    foot.replaceChildren();
    if (d.weAvailable) {
      const b = el("button", "btn", "Use Wallpaper Engine's settings");
      b.title = "Copy what you set for this wallpaper in Wallpaper Engine";
      b.addEventListener("click", () => action("importwe", "Copied Wallpaper Engine's settings"));
      foot.append(b);
    }
    const r = el("button", "btn", "Reset to defaults");
    r.addEventListener("click", () => action("reset", "Back to the wallpaper's defaults"));
    foot.append(r);
  }

  async function action(cmd, done) {
    if (!ctx) return;
    const device = ctx.device;
    try {
      ctx.data = await host.call(cmd, { device, path: ctx.data.path });
      ctx.values = Object.fromEntries(ctx.data.props.map(p => [p.key, p.value]));
      render();
      host.toast(done);
    } catch (e) { host.toast(e.message || String(e), true); }
  }

  async function open(device, quiet) {
    try {
      const data = await host.call("settings", { device });
      ctx = { device, data, values: Object.fromEntries(data.props.map(p => [p.key, p.value])) };
      claimDrawer("wallpaper");
      render();
      $("drawer").hidden = false;
      if (!quiet) $("drClose").focus();
    } catch (e) {
      host.toast(e.message || String(e), true);
      close();
    }
  }

  function close() {
    if (!ctx) return; // the drawer may be showing the program settings
    ctx = null; queued = null;
    $("drawer").hidden = true;
  }

  // The drawer is shared with the program settings (program.js): whoever opens it says so, the other lets go.
  function claimDrawer(owner) { document.dispatchEvent(new CustomEvent("laio-drawer", { detail: owner })); }
  document.addEventListener("laio-drawer", e => { if (e.detail !== "wallpaper") { ctx = null; queued = null; } });

  function init(h) {
    host = h;
    $("drClose").addEventListener("click", close);
    document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("drawer").hidden) close(); });
  }

  return {
    init, open, close,
    get device() { return ctx && ctx.device; },
    get path() { return ctx && ctx.data.path; },
    ui: { el, sliderRow, switchRow, selectRow, claimDrawer }, // shared with program.js
    _evaluate: evaluate, _plain: plain, // for tests
  };
})();
