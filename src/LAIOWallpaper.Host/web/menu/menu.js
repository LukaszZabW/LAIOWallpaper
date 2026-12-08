// LAIOWallpaper: Wallpapers menu. Talks to the host over window.chrome.webview:
//   call(cmd, args) -> {id, cmd, args}; the host answers {id, ok, result | error}.
//   The host also pushes {event: "library", data} when the library folders change.
// Titles, tags and notes come from Workshop authors: they only ever go into textContent, never into HTML.
"use strict";

const $ = id => document.getElementById(id);
const webview = window.chrome && window.chrome.webview;
const pending = new Map();
let seq = 0;

function call(cmd, args = {}) {
  if (!webview) return Promise.reject(new Error("Open this from the LAIOWallpaper tray icon."));
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    webview.postMessage({ id, cmd, args });
  });
}

const S = {
  monitors: [],
  library: [],
  sel: null,          // selected monitor (device name)
  type: "all",
  q: "",
  sort: "new",
  showUnsupported: false,
  applying: null,     // key being applied
  known: null,        // library keys seen when the menu opened
  fresh: new Set(),   // keys that appeared while the menu is open
};

const TYPE_LABEL = { scene: "Scene", video: "Video", preset: "Preset", web: "Web", unknown: "Unknown" };
const DAY = 86400000;
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const preview = key => "https://preview.laiowallpaper.example/" + encodeURIComponent(key);

// ---------------------------------------------------------------- data

if (webview) {
  webview.addEventListener("message", e => {
    const m = e.data;
    if (m && m.id != null && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      m.ok ? p.resolve(m.result) : p.reject(new Error(m.error || "failed"));
    } else if (m && m.event === "library") {
      setLibrary(m.data, true);
      render();
    } else if (m && m.event === "error") {
      toast(String(m.data), true);
    }
  });
}

function setLibrary(items, live) {
  if (S.known === null && items.length) S.known = new Set(items.map(i => i.key));
  else if (live && S.known) {
    const added = items.filter(i => !S.known.has(i.key));
    for (const i of added) { S.known.add(i.key); S.fresh.add(i.key); }
    if (added.length === 1) toast(`New in the library: ${added[0].title}` + (added[0].supported ? "" : " (can't play it yet)"));
    else if (added.length) toast(`${added.length} new wallpapers in the library`);
  }
  S.library = items;
}

function applyState(st) {
  S.monitors = st.monitors;
  setLibrary(st.library, false);
  if (!S.sel || !S.monitors.some(m => m.device === S.sel)) S.sel = (S.monitors.find(m => m.primary) || S.monitors[0] || {}).device;
}

const selected = () => S.monitors.find(m => m.device === S.sel);
const isWeb = m => m && m.entry && m.entry.type === "web";
// The library item a monitor shows: a web monitor's background, otherwise its own wallpaper.
const currentItem = m => !m || !m.entry ? null : isWeb(m) ? (m.entry.background && m.entry.background.item) : m.entry.item;

// ---------------------------------------------------------------- render

function render() {
  renderMonitors();
  renderDetail();
  renderGrid();
}

function renderMonitors() {
  const box = $("layout");
  box.replaceChildren();
  if (!S.monitors.length) return;
  const minX = Math.min(...S.monitors.map(m => m.x)), minY = Math.min(...S.monitors.map(m => m.y));
  const maxX = Math.max(...S.monitors.map(m => m.x + m.width)), maxY = Math.max(...S.monitors.map(m => m.y + m.height));
  const scale = Math.min(380 / (maxX - minX), 118 / (maxY - minY));
  box.style.width = Math.round((maxX - minX) * scale) + "px";
  box.style.height = Math.round((maxY - minY) * scale) + "px";
  for (const m of S.monitors) {
    const b = el("button", "mon");
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(m.device === S.sel));
    Object.assign(b.style, {
      left: Math.round((m.x - minX) * scale) + 2 + "px", top: Math.round((m.y - minY) * scale) + 2 + "px",
      width: Math.round(m.width * scale) - 4 + "px", height: Math.round(m.height * scale) - 4 + "px",
    });
    const it = currentItem(m);
    if (it && it.key) b.style.backgroundImage = `url("${preview(it.key)}")`;
    b.append(el("span", "m-name", (m.primary ? "Main · " : "") + (m.model || m.device)));
    b.append(el("span", "m-what", !m.entry ? "Windows wallpaper" : isWeb(m) ? "Web page" + (it ? " + background" : "") : (it && it.title) || m.entry.type));
    b.title = `${m.model || m.device} · ${m.width}×${m.height}`;
    b.addEventListener("click", () => { S.sel = m.device; if (Settings.device && Settings.device !== m.device) Settings.close(); render(); });
    box.append(b);
  }
}

function renderDetail() {
  const d = $("detail");
  d.replaceChildren();
  const m = selected();
  if (!m) { d.append(el("div", "d-hint", "No monitors found.")); return; }
  const title = el("div", "d-title", (m.primary ? "Main monitor" : "Monitor") + " · " + (m.model || m.device));
  title.append(el("span", "d-sub", `${m.width} × ${m.height}`));
  if (m.paused) title.append(el("span", "pill warn", "Paused"));
  d.append(title);

  const line = el("div", "d-line");
  const it = currentItem(m);
  if (!m.entry) {
    line.append(el("span", null, "Showing the Windows wallpaper."));
  } else if (isWeb(m)) {
    let host = m.entry.url; try { host = new URL(m.entry.url).host; } catch { }
    line.append(el("span", null, "Web page "), el("b", null, host));
    if (m.entry.background) {
      line.append(el("span", null, "with background"), el("b", null, (it && it.title) || "(not in the library)"));
      line.append(settingsButton(m));
      const btn = el("button", "btn", "Remove background");
      btn.addEventListener("click", () => run(() => call("clear", { device: m.device, what: "background" }), "Background removed"));
      line.append(btn);
    } else line.append(el("span", null, "with its own background"));
  } else {
    line.append(el("span", null, TYPE_LABEL[m.entry.type] || m.entry.type), el("b", null, (it && it.title) || "(not in the library)"));
    line.append(settingsButton(m));
    const btn = el("button", "btn danger", "Use Windows wallpaper");
    btn.addEventListener("click", () => run(() => call("clear", { device: m.device, what: "monitor" }), "Back to the Windows wallpaper"));
    line.append(btn);
  }
  d.append(line);
  d.append(el("div", "d-hint", isWeb(m)
    ? "Click a wallpaper to put it behind this page. The page and its widgets stay."
    : "Click a wallpaper to show it on this monitor."));
}

function settingsButton(m) {
  const b = el("button", "btn primary", "Settings");
  b.addEventListener("click", () => Settings.open(m.device));
  return b;
}

function matches(i) {
  if (S.type !== "all" && i.type !== S.type) return false;
  if (!S.q) return true;
  const hay = (i.title + " " + i.tags.join(" ") + " " + (TYPE_LABEL[i.type] || "") + " " + i.source).toLowerCase();
  return S.q.split(/\s+/).every(w => hay.includes(w));
}

function renderGrid() {
  const grid = $("grid");
  const m = selected();
  const cur = currentItem(m);
  const all = S.library.filter(matches);
  const usable = all.filter(i => i.supported);
  const shown = S.showUnsupported ? all : usable;
  shown.sort(S.sort === "title" ? (a, b) => a.title.localeCompare(b.title) : (a, b) => b.added - a.added);
  if (S.showUnsupported) shown.sort((a, b) => b.supported - a.supported);

  const counts = {};
  for (const i of S.library.filter(x => x.supported)) counts[i.type] = (counts[i.type] || 0) + 1;
  $("count").textContent = S.library.length
    ? Object.entries(counts).map(([t, n]) => `${n} ${(TYPE_LABEL[t] || t).toLowerCase()}${n === 1 ? "" : "s"}`).join(" · ")
      + (S.q || S.type !== "all" ? ` — ${usable.length} match${usable.length === 1 ? "" : "es"}` : "")
    : "";
  const nUnsupported = all.length - usable.length;
  $("unsupportedCount").textContent = nUnsupported ? `(${nUnsupported})` : "";

  const frag = document.createDocumentFragment();
  const now = Date.now();
  for (const i of shown) {
    const t = el("button", "tile");
    t.dataset.key = i.key;
    if (cur && cur.key === i.key) t.classList.add("current");
    if (S.applying === i.key) t.classList.add("applying");
    if (!i.supported) { t.disabled = true; t.title = i.note || "Can't play yet"; }

    const thumb = el("div", "thumb");
    if (i.preview) {
      const img = el("img");
      img.loading = "lazy"; img.decoding = "async"; img.alt = ""; img.src = preview(i.key);
      img.addEventListener("error", () => img.replaceWith(el("div", "ph", (i.title[0] || "?").toUpperCase())));
      thumb.append(img);
    } else thumb.append(el("div", "ph", (i.title[0] || "?").toUpperCase()));
    const badges = el("div", "badges");
    badges.append(el("span", "badge", TYPE_LABEL[i.type] || i.type));
    if (cur && cur.key === i.key) badges.append(el("span", "badge now", "On this monitor"));
    if (S.fresh.has(i.key) || now - i.added < 2 * DAY) badges.append(el("span", "badge new", "New"));
    thumb.append(badges);
    t.append(thumb);

    const meta = el("div", "meta");
    meta.append(el("div", "title", i.title));
    meta.append(el("div", "sub", i.supported ? [i.source, ...(i.type === "preset" && i.note ? [i.note] : i.tags.slice(0, 2))].join(" · ") : i.note || "Can't play yet"));
    t.append(meta);
    if (i.supported) t.addEventListener("click", () => assign(i));
    frag.append(t);
  }
  if (!shown.length) frag.append(el("div", "empty", S.library.length ? "Nothing matches." : "Reading the wallpaper library…"));
  grid.replaceChildren(frag);
}

// ---------------------------------------------------------------- actions

async function assign(item) {
  const m = selected();
  if (!m || S.applying) return;
  const cur = currentItem(m);
  if (cur && cur.key === item.key) { toast(`${item.title} is already on this monitor`); return; }
  S.applying = item.key;
  renderGrid();
  await run(() => call("assign", { device: m.device, key: item.key }),
    isWeb(m) ? `${item.title} is now behind the page` : `${item.title} is on ${m.model || m.device}`);
  S.applying = null;
  render();
}

async function run(fn, done) {
  try {
    applyState(await fn());
    toast(done);
    // The monitor's wallpaper may have changed under an open settings drawer: reopen it for what's there now.
    if (Settings.device) {
      const m = S.monitors.find(x => x.device === Settings.device);
      if (m && currentItem(m)) Settings.open(m.device, true); else Settings.close();
    }
  } catch (e) {
    toast(e.message || String(e), true);
  }
  render();
}

let toastTimer = 0;
function toast(msg, error) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.toggle("error", !!error);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, error ? 6000 : 3200);
}

// ---------------------------------------------------------------- controls

$("q").addEventListener("input", e => { S.q = e.target.value.trim().toLowerCase(); renderGrid(); });
$("q").addEventListener("keydown", e => { if (e.key === "Escape") { e.target.value = ""; S.q = ""; renderGrid(); } });
$("sort").addEventListener("change", e => { S.sort = e.target.value; renderGrid(); });
$("unsupported").addEventListener("change", e => { S.showUnsupported = e.target.checked; renderGrid(); });
for (const b of $("filters").querySelectorAll("button")) {
  b.addEventListener("click", () => {
    S.type = b.dataset.type;
    for (const x of $("filters").querySelectorAll("button")) x.classList.toggle("on", x === b);
    renderGrid();
  });
}

Settings.init({ call, toast });
Program.init({ call, toast });

(async () => {
  try { applyState(await call("state")); }
  catch (e) { toast(e.message || String(e), true); }
  render();
})();
