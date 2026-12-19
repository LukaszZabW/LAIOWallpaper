// LAIOWallpaper: Wallpapers menu. Talks to the host over window.chrome.webview:
//   call(cmd, args) -> {id, cmd, args}; the host answers {id, ok, result | error}.
//   The host also pushes {event: "library", data} when the library folders change, and {event: "state", data}
//   when a playlist changes a monitor's wallpaper, and {event: "update", data} when an update check or download moves on, and {event: "spicetify", data} when Spotify
//   can or can't send (Program settings' Spicetify note).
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
  playlists: [],
  stateAt: 0,         // when the monitors' state arrived (playlist countdowns run from it)
  selecting: false,   // picking wallpapers for a playlist
  picked: [],         // their keys, in the order picked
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
      S.scanned = true; // the host sends the list when a scan finishes
      setLibrary(m.data, true);
      render();
    } else if (m && m.event === "state") {
      applyState(m.data);
      followDrawer();
      render();
    } else if (m && m.event === "update") {
      Program.onUpdate(m.data);
    } else if (m && m.event === "spicetify") {
      Program.onSpicetify(m.data);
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
  S.playlists = st.playlists || [];
  S.stateAt = Date.now();
  S.scanned = !!st.libraryScanned || S.scanned;
  S.weFound = st.weFound !== false;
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
  renderSelectBar();
  Playlists.refresh();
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
  const pageHost = () => { let h = m.entry.url; try { h = new URL(m.entry.url).host; } catch { } return h; };
  if (!m.entry) {
    line.append(el("span", null, "Showing the Windows wallpaper."));
  } else if (isWeb(m) && !m.entry.playlist) {
    let host = m.entry.url; try { host = new URL(m.entry.url).host; } catch { }
    line.append(el("span", null, "Web page "), el("b", null, host));
    if (m.entry.background) {
      line.append(el("span", null, "with background"), el("b", null, (it && it.title) || "(not in the library)"));
      line.append(settingsButton(m));
      const btn = el("button", "btn", "Remove background");
      btn.addEventListener("click", () => run(() => call("clear", { device: m.device, what: "background" }), "Background removed"));
      line.append(btn);
    } else line.append(el("span", null, "with its own background"));
  } else if (m.entry.playlist) {
    const pl = m.entry.playlist;
    if (isWeb(m)) {
      const page = el("div", "d-line");
      page.append(el("span", null, "Web page "), el("b", null, pageHost()), el("span", null, "with its background from a playlist"));
      d.append(page);
    }
    line.append(el("span", null, "Playlist"), el("b", null, pl.name));
    const next = el("button", "btn", "Next");
    next.addEventListener("click", () => run(() => call("playlistnext", { device: m.device }), "Next wallpaper"));
    const plSet = el("button", "btn", "Playlist settings");
    plSet.addEventListener("click", () => Playlists.open(pl.name));
    const stop = el("button", "btn danger", "Stop playlist");
    stop.addEventListener("click", () => run(() => call("playliststop", { device: m.device }), "The playlist stopped; this wallpaper stays"));
    line.append(next, plSet, stop);
    d.append(line);
    const now = el("div", "d-line");
    now.append(el("span", null, "Now:"), el("b", null, (it && it.title) || "(not in the library)"),
      el("span", "d-sub", `(${pl.position > 0 ? pl.position : "?"} of ${pl.count})`));
    const left = el("span", "d-sub pl-left");
    left.dataset.until = String(S.stateAt + pl.nextIn * 1000);
    left.dataset.waiting = pl.waiting ? "1" : "";
    now.append(left, el("span", "d-sub", `· ${pl.order === "inOrder" ? "in order" : "shuffled"}`));
    now.append(settingsButton(m));
    d.append(now);
    tickCountdown();
    d.append(el("div", "d-hint", isWeb(m)
      ? "Click a wallpaper to put it behind the page instead (the playlist stops), or a playlist to play that one. Each change reloads the page behind a fade."
      : "Click a wallpaper to show it instead (the playlist stops), or a playlist to play that one."));
    return;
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

// "next in 42 min", counted down locally between state updates.
function tickCountdown() {
  for (const s of document.querySelectorAll(".pl-left")) {
    if (s.dataset.waiting) { s.textContent = "· waits while paused"; continue; }
    const secs = Math.max(0, Math.round((+s.dataset.until - Date.now()) / 1000));
    s.textContent = "· next in " + (secs < 60 ? `${secs} s` : secs < 5400 ? `${Math.round(secs / 60)} min` : `${Math.round(secs / 3600 * 10) / 10} h`);
  }
}
setInterval(tickCountdown, 1000);

function settingsButton(m) {
  const b = el("button", "btn primary", "Settings");
  b.addEventListener("click", () => Settings.open(m.device));
  return b;
}

function matches(i) {
  if (S.type !== "all" && S.type !== "playlists" && i.type !== S.type) return false;
  if (S.selecting && !["scene", "video", "preset"].includes(i.type)) return false;
  if (!S.q) return true;
  const hay = (i.title + " " + i.tags.join(" ") + " " + (TYPE_LABEL[i.type] || "") + " " + i.source).toLowerCase();
  return S.q.split(/\s+/).every(w => hay.includes(w));
}

function renderGrid() {
  const grid = $("grid");
  const m = selected();
  if (S.type === "playlists" && !S.selecting) {
    const n = S.playlists.length;
    $("count").textContent = n ? `${n} playlist${n === 1 ? "" : "s"}` : "No playlists yet";
    $("unsupportedCount").textContent = "";
    grid.replaceChildren(Playlists.cards());
    return;
  }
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
    if (cur && cur.key === i.key && !S.selecting) t.classList.add("current");
    const pickedAt = S.selecting ? S.picked.indexOf(i.key) : -1;
    if (pickedAt >= 0) t.classList.add("picked");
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
    if (pickedAt >= 0) badges.append(el("span", "badge now", `✓ ${pickedAt + 1}`));
    badges.append(el("span", "badge", TYPE_LABEL[i.type] || i.type));
    if (cur && cur.key === i.key) badges.append(el("span", "badge now", "On this monitor"));
    if (S.fresh.has(i.key) || now - i.added < 2 * DAY) badges.append(el("span", "badge new", "New"));
    thumb.append(badges);
    t.append(thumb);

    const meta = el("div", "meta");
    meta.append(el("div", "title", i.title));
    meta.append(el("div", "sub", i.supported ? [i.source, ...(i.type === "preset" && i.note ? [i.note] : i.tags.slice(0, 2))].join(" · ") : i.note || "Can't play yet"));
    t.append(meta);
    if (i.supported) t.addEventListener("click", () => S.selecting ? pick(i) : assign(i));
    frag.append(t);
  }
  if (!shown.length) frag.append(el("div", "empty", S.library.length ? "Nothing matches."
    : !S.scanned ? "Reading the wallpaper library…"
    : !S.weFound ? "Wallpaper Engine wasn't found. LAIOWallpaper shows the wallpapers you have in Wallpaper Engine (on Steam): install it and subscribe to some on its Workshop, or add a folder of wallpapers in Program settings (the gear), under Wallpaper folders."
    : "No wallpapers yet. Subscribe to some on Wallpaper Engine's Workshop (they show up here by themselves), or add a folder of wallpapers in Program settings (the gear), under Wallpaper folders."));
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
    followDrawer();
  } catch (e) {
    toast(e.message || String(e), true);
  }
  render();
}

// The monitor's wallpaper may have changed under an open settings drawer: reopen it for what's there now.
function followDrawer() {
  if (!Settings.device) return;
  const m = S.monitors.find(x => x.device === Settings.device);
  if (m && currentItem(m)) Settings.open(m.device, true); else Settings.close();
}

// ---------------------------------------------------------------- picking wallpapers for a playlist

function startSelect() {
  S.selecting = true; S.picked = [];
  if (S.type === "playlists") setType("all");
  toast("Click wallpapers to pick them, then add them to a playlist");
  render();
}

function endSelect() { S.selecting = false; S.picked = []; render(); }

function pick(i) {
  const at = S.picked.indexOf(i.key);
  if (at >= 0) S.picked.splice(at, 1); else S.picked.push(i.key);
  renderGrid(); renderSelectBar();
}

function renderSelectBar() {
  const bar = $("selbar");
  bar.hidden = !S.selecting;
  $("selectBtn").hidden = S.selecting;
  if (!S.selecting) return;
  const n = S.picked.length;
  $("selCount").textContent = n ? `${n} wallpaper${n === 1 ? "" : "s"} picked` : "Pick wallpapers to add";
  const sel = $("selTarget");
  const keep = sel.value;
  sel.replaceChildren();
  for (const p of S.playlists) { const o = el("option", null, p.name); o.value = "pl:" + p.name; sel.append(o); }
  const o = el("option", null, "New playlist…"); o.value = "new"; sel.append(o);
  if ([...sel.options].some(x => x.value === keep)) sel.value = keep;
  $("selName").hidden = sel.value !== "new";
  if (!$("selName").value) $("selName").value = nextName();
  $("selAdd").disabled = !n;
}

function nextName() {
  for (let k = S.playlists.length + 1; ; k++) { const n = `Playlist ${k}`; if (!S.playlists.some(p => p.name.toLowerCase() === n.toLowerCase())) return n; }
}

async function addPicked() {
  const sel = $("selTarget").value;
  const name = sel === "new" ? $("selName").value.trim() : sel.slice(3);
  if (!name) { toast("Give the playlist a name.", true); return; }
  if (sel === "new" && S.playlists.some(p => p.name.toLowerCase() === name.toLowerCase())) { toast(`There's already a playlist called "${name}".`, true); return; }
  try {
    const r = await call("playlistadd", { name, keys: S.picked, device: S.sel });
    applyState(r.state);
    toast(`${r.created ? "Made" : "Added to"} "${name}": ${r.added} wallpaper${r.added === 1 ? "" : "s"}` + (r.skipped ? `, ${r.skipped} already in it or can't go in a playlist` : ""));
    S.selecting = false; S.picked = []; $("selName").value = "";
    setType("playlists");
    Playlists.open(name);
  } catch (e) { toast(e.message || String(e), true); }
  render();
}

function setType(t) {
  S.type = t;
  for (const x of $("filters").querySelectorAll("button")) x.classList.toggle("on", x.dataset.type === t);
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
  b.addEventListener("click", () => { setType(b.dataset.type); renderGrid(); });
}
$("selectBtn").addEventListener("click", startSelect);
$("selCancel").addEventListener("click", endSelect);
$("selAdd").addEventListener("click", addPicked);
$("selTarget").addEventListener("change", renderSelectBar);
document.addEventListener("keydown", e => { if (e.key === "Escape" && S.selecting && $("drawer").hidden) endSelect(); });

Settings.init({ call, toast });
Program.init({ call, toast });
TextZones.init({ call, toast });
Playlists.init({ call, toast, apply: applyState, render, selected, preview, startSelect, state: () => S });

(async () => {
  try { applyState(await call("state")); }
  catch (e) { toast(e.message || String(e), true); }
  render();
})();
