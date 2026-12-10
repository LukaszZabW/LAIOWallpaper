// LAIOWallpaper: playlists in the Wallpapers menu. The "Playlists" filter shows one card per playlist (click: play it
// on the selected monitor), a card to start a new one and one to import Wallpaper Engine's. The drawer (shared with
// the wallpaper and program settings through Settings.ui) edits a playlist: name, timing, order and its wallpapers.
// Playlist names come from the user or Wallpaper Engine, titles from Workshop authors: textContent only.
"use strict";

const Playlists = (() => {
  const $ = id => document.getElementById(id);
  let host = null;      // { call, toast, apply(state), selected(), preview(key), startSelect() }
  let editing = null;   // name of the playlist in the drawer
  let confirmDelete = false;
  let we = null;        // names of Wallpaper Engine playlists not imported yet (null: not read yet)

  const ORDER = { shuffle: "shuffled", inOrder: "in order" };
  const find = name => (host.state().playlists || []).find(p => p.name.toLowerCase() === (name || "").toLowerCase());

  function minutes(m) {
    if (m < 1) return `${Math.round(m * 60)} s`;
    if (m < 60 || m % 60) return `${Math.round(m)} min`;
    return m === 60 ? "1 hour" : m % 1440 === 0 ? (m === 1440 ? "1 day" : `${m / 1440} days`) : `${m / 60} hours`;
  }
  const summary = p => `${p.items.length} wallpaper${p.items.length === 1 ? "" : "s"} · every ${minutes(p.minutes)} · ${ORDER[p.order]}`;

  // ---------------------------------------------------------------- cards (the "Playlists" filter)

  function cards() {
    const { el } = Settings.ui;
    const frag = document.createDocumentFragment();
    const m = host.selected();
    const playing = m && m.entry && m.entry.playlist && m.entry.playlist.name;
    for (const p of host.state().playlists || []) {
      const card = el("div", "tile pl");
      card.tabIndex = 0; card.setAttribute("role", "button");
      if (playing && playing.toLowerCase() === p.name.toLowerCase()) card.classList.add("current");
      const thumb = el("div", "thumb collage");
      const keys = p.items.filter(i => i.key).slice(0, 4);
      thumb.dataset.n = String(Math.max(1, keys.length));
      for (const i of keys) {
        const img = el("img"); img.loading = "lazy"; img.alt = ""; img.src = host.preview(i.key);
        img.addEventListener("error", () => img.replaceWith(el("div", "ph", (i.title[0] || "?").toUpperCase())));
        thumb.append(img);
      }
      if (!keys.length) thumb.append(el("div", "ph", (p.name[0] || "?").toUpperCase()));
      const badges = el("div", "badges");
      badges.append(el("span", "badge", "Playlist"));
      if (card.classList.contains("current")) badges.append(el("span", "badge now", "On this monitor"));
      thumb.append(badges);
      const gear = el("button", "pl-gear", "Settings");
      gear.addEventListener("click", e => { e.stopPropagation(); open(p.name); });
      thumb.append(gear);
      card.append(thumb);
      const meta = el("div", "meta");
      meta.append(el("div", "title", p.name));
      const bad = p.items.filter(i => !i.playable).length;
      meta.append(el("div", "sub", summary(p) + (bad ? ` · ${bad} can't play` : "")));
      card.append(meta);
      const play = () => playOn(p.name);
      card.addEventListener("click", play);
      card.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); play(); } });
      frag.append(card);
    }

    const add = el("button", "tile pl-new");
    add.append(el("div", "pl-plus", "+"), el("div", "title", "New playlist"), el("div", "sub", "Pick wallpapers in the library, then add them"));
    add.addEventListener("click", () => host.startSelect());
    frag.append(add);

    if (we === null) loadWe();
    else if (we.length) {
      const imp = el("button", "tile pl-new");
      imp.append(el("div", "pl-plus", "⇩"), el("div", "title", `Import ${we.length} from Wallpaper Engine`),
        el("div", "sub", we.join(", ")));
      imp.addEventListener("click", importWe);
      frag.append(imp);
    }
    return frag;
  }

  async function loadWe() {
    we = [];
    try { we = (await host.call("playlistswe")).names; } catch { }
    if (we.length) host.render();
  }

  async function importWe() {
    try {
      const r = await host.call("playlistimportwe");
      host.apply(r.state);
      we = null;
      host.toast(r.report.join(" · "), r.imported === 0);
    } catch (e) { host.toast(e.message || String(e), true); }
    host.render();
  }

  async function playOn(name, index) {
    const m = host.selected();
    if (!m) return;
    if (m.entry && m.entry.type === "web") { host.toast("A monitor with a web page can't play a playlist yet.", true); return; }
    try {
      host.apply(await host.call("playlistplay", { device: m.device, name, index: index ?? -1 }));
      host.toast(`Playing "${name}" on ${m.model || m.device}`);
    } catch (e) { host.toast(e.message || String(e), true); }
    host.render();
  }

  // ---------------------------------------------------------------- drawer

  async function set(change) {
    try {
      host.apply(await host.call("playlistset", { name: editing, ...change }));
      if (change.rename) editing = change.rename.trim();
    } catch (e) { host.toast(e.message || String(e), true); }
    host.render();
    if (editing) render();
  }

  function open(name) {
    editing = name; confirmDelete = false;
    Settings.ui.claimDrawer("playlist");
    render();
    $("drawer").hidden = false;
  }

  function close() {
    if (!editing) return;
    editing = null;
    $("drawer").hidden = true;
  }

  function render() {
    const { el, switchRow, selectRow } = Settings.ui;
    const p = find(editing);
    if (!p) { close(); return; }
    editing = p.name;
    $("drKicker").textContent = "Playlist";
    $("drTitle").textContent = p.name;
    $("drTitle").title = p.name;
    const body = $("drBody");
    const scroll = body.scrollTop;
    body.replaceChildren();

    const nameRow = el("div", "row");
    const lab = el("label", null, "Name");
    const input = el("input"); input.type = "text"; input.value = p.name; input.maxLength = 60;
    input.id = "plName"; lab.htmlFor = input.id;
    const commit = () => { const v = input.value.trim(); if (v && v !== p.name) set({ rename: v }); else input.value = p.name; };
    input.addEventListener("change", commit);
    input.addEventListener("keydown", e => { if (e.key === "Enter") input.blur(); });
    nameRow.append(lab, input);
    body.append(nameRow);

    const steps = [1, 2, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 360, 480, 720, 1440];
    if (!steps.includes(p.minutes)) steps.push(p.minutes);
    steps.sort((a, b) => a - b);
    body.append(selectRow("Change every", steps.map(m => [String(m), minutes(m)]), String(p.minutes), v => set({ minutes: +v })));
    body.append(selectRow("Order", [["shuffle", "Shuffle"], ["inOrder", "In order"]], p.order, v => set({ order: v })));
    body.append(switchRow("Keep counting while paused", p.countWhilePaused, v => set({ countWhilePaused: v }),
      "Off: time behind a game or while locked doesn't count. On: it does, and a change that falls due waits until the monitor shows again."));
    body.append(switchRow("Fade between wallpapers", p.fade, v => set({ fade: v }), "A short fade through black."));

    body.append(el("div", "dr-sec", `Wallpapers (${p.items.length})`));
    body.append(el("div", "dr-note", "Each keeps its own settings. To change them, show it now and use Settings on the monitor: the playlist remembers them."));
    const order = p.items.map((_, i) => i);
    const sel = host.selected();
    const showing = sel && sel.entry && sel.entry.playlist && sel.entry.playlist.name.toLowerCase() === p.name.toLowerCase() ? sel.entry.playlist.position - 1 : -1;
    p.items.forEach((it, i) => {
      const row = el("div", "row pl-item" + (it.playable ? "" : " off") + (i === showing ? " on" : ""));
      const name = el("div", "lbl");
      name.append(el("span", null, `${i + 1}. ${it.title}`));
      if (i === showing) name.append(el("span", "pl-now", " · showing"));
      if (!it.playable) name.append(el("span", "pl-note", it.key ? " · can't play yet" : " · not in the library"));
      const btns = el("div", "img-pick");
      const mk = (text, title, fn, disabled) => {
        const b = el("button", "btn", text); b.title = title; b.disabled = !!disabled;
        b.addEventListener("click", fn); btns.append(b); return b;
      };
      mk("Show now", "Show this one on the selected monitor", () => playOn(p.name, i), !it.playable);
      mk("↑", "Move up", () => { const o = [...order]; [o[i - 1], o[i]] = [o[i], o[i - 1]]; set({ items: o }); }, i === 0);
      mk("↓", "Move down", () => { const o = [...order]; [o[i], o[i + 1]] = [o[i + 1], o[i]]; set({ items: o }); }, i === p.items.length - 1);
      mk("✕", "Remove from the playlist", () => {
        if (p.items.length === 1) { host.toast("A playlist needs at least one wallpaper. Delete the playlist instead.", true); return; }
        set({ items: order.filter(x => x !== i) });
      });
      row.append(name, btns);
      body.append(row);
    });
    body.scrollTop = scroll;

    const foot = $("drFoot");
    foot.replaceChildren();
    const m = host.selected();
    const play = el("button", "btn primary", m ? `Play on ${m.model || m.device}` : "Play");
    play.disabled = !m;
    play.addEventListener("click", () => playOn(p.name));
    const del = el("button", "btn danger", confirmDelete ? "Click again to delete" : "Delete playlist");
    del.addEventListener("click", async () => {
      if (!confirmDelete) { confirmDelete = true; render(); return; }
      try { host.apply(await host.call("playlistdelete", { name: p.name })); host.toast(`Deleted "${p.name}"`); we = null; close(); }
      catch (e) { host.toast(e.message || String(e), true); }
      host.render();
    });
    foot.append(play, del);
  }

  /** The state changed (a step, an edit elsewhere): redraw an open playlist drawer. */
  function refresh() { if (editing) render(); }

  function init(h) {
    host = h;
    $("drClose").addEventListener("click", close);
    document.addEventListener("keydown", e => { if (e.key === "Escape" && editing) close(); });
    document.addEventListener("laio-drawer", e => { if (e.detail !== "playlist") editing = null; });
  }

  return { init, cards, open, close, refresh, playOn, minutes, get editing() { return editing; } };
})();
