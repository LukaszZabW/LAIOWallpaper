// LAIOWallpaper: program settings (the gear in the header). Same drawer as the wallpaper settings, shared through
// Settings.ui. Every change goes to the host at once ("setprogram"), which checks it, applies it to the running
// wallpapers and saves the config shortly after. Device names come from Windows and are only set as textContent.
"use strict";

const Program = (() => {
  const $ = id => document.getElementById(id);
  let host = null, data = null, open_ = false;
  let queued = null, inflight = false;

  const merge = (a, b) => {
    const r = { ...a };
    for (const [k, v] of Object.entries(b)) r[k] = v && typeof v === "object" && !Array.isArray(v) && a[k] && typeof a[k] === "object" ? { ...a[k], ...v } : v;
    return r;
  };

  function send(change) {
    // Coalesce while a request is out, as the wallpaper drawer does: a dragged slider sends its latest value only.
    queued = queued ? merge(queued, change) : change;
    if (!inflight) flush();
  }

  async function flush() {
    if (!queued) return;
    const c = queued; queued = null; inflight = true;
    try {
      const d = await host.call("setprogram", c);
      if (open_) { data = d; status(); }
    } catch (e) {
      host.toast(e.message || String(e), true);
      if (open_) await open(true); // show what is really set
    } finally {
      inflight = false;
      if (queued) flush();
    }
  }

  function status() {
    const o = $("prOther");
    if (o && data) {
      o.hidden = !data.muteWhenOtherSound;
      o.textContent = !data.otherSoundWatching ? "No wallpaper has sound right now, so there's nothing to mute."
        : data.otherSound ? "Muted now: another app is playing." : "Nothing else is playing: wallpapers have their sound.";
    }
    const s = $("prNow");
    if (!s || !data) return;
    if (!data.nowPlaying) s.textContent = "Off: scenes show no song.";
    else if (!data.playing) s.textContent = "Nothing is playing right now.";
    else s.textContent = `${data.playing.state === 1 ? "Playing" : data.playing.state === 2 ? "Paused" : "Stopped"}: ${data.playing.title}${data.playing.artist ? " — " + data.playing.artist : ""}`;
  }

  function render() {
    const { el, sliderRow, switchRow, selectRow } = Settings.ui;
    const d = data;
    $("drKicker").textContent = "LAIOWallpaper";
    $("drTitle").textContent = "Program settings";
    $("drTitle").title = "";
    const body = $("drBody");
    body.replaceChildren();

    body.append(el("div", "dr-sec", "Startup"));
    const st = d.startup || { on: false };
    body.append(switchRow("Start with Windows", st.on, v => send({ startup: v }),
      st.other ? `Windows starts another copy now (${st.other}). Switching on starts this one instead.`
        : "Shows your wallpapers when you sign in. Don't let Wallpaper Engine start too, or the two fight over the desktop."));
    body.append(switchRow("Restart after a crash", d.restartAfterCrash, v => send({ restartAfterCrash: v }),
      "A small helper starts the program again if it crashes or stops responding for a minute (at most 3 times in 10 minutes). Quit with the tray icon's Exit: ending it in Task Manager counts as a crash."));

    renderSchedule(body);

    body.append(el("div", "dr-sec", "Performance"));
    body.append(sliderRow("Frame rate", d.defaultFps, { min: 10, max: 144, step: 1, format: x => `${x} fps`,
      hint: "For scenes that don't have their own (each wallpaper's settings can still change it). Wallpaper Engine's default is 30." },
      x => send({ defaultFps: x })));
    const q = { ...d.quality };
    body.append(selectRow("Anti-aliasing", [["off", "Off"], ["fxaa", "FXAA (light)"], ["msaa2", "MSAA 2×"], ["msaa4", "MSAA 4×"]], q.antiAliasing,
      v => send({ quality: { antiAliasing: v } }), "Smoother edges, at some GPU cost."));
    const levels = [["off", "Off"], ["low", "Low"], ["medium", "Medium"], ["high", "High"]];
    body.append(selectRow("Particles", levels, q.particles, v => send({ quality: { particles: v } }), "Rain, snow, sparks and embers."));
    body.append(selectRow("Effects", levels, q.postProcessing, v => send({ quality: { postProcessing: v } }), "Bloom and other glow. Lower saves the most GPU."));

    body.append(el("div", "dr-sec", "Pausing"));
    body.append(switchRow("Pause behind fullscreen apps", d.pauseWhenFullscreen, v => send({ pauseWhenFullscreen: v }),
      "Games and fullscreen video: the monitor they cover stops drawing."));
    body.append(switchRow("Pause behind maximized windows", d.pauseWhenMaximized, v => send({ pauseWhenMaximized: v }),
      "Off keeps wallpapers running, as Wallpaper Engine does by default."));
    body.append(switchRow("Pause while another app is focused", d.pauseWhenOtherAppFocused, v => send({ pauseWhenOtherAppFocused: v }),
      "Every monitor stops drawing until you click the desktop or the taskbar. This menu doesn't count."));
    body.append(el("div", "dr-note", "Everything also pauses while the PC is locked, and from the tray icon. A paused wallpaper shows black."));

    body.append(el("div", "dr-sec", "When you're away"));
    const idle = d.idle || { minutes: 10, action: "keep" };
    body.append(selectRow("When nobody uses the PC", [["keep", "Keep running"], ["dim", "Dim the wallpapers"], ["pause", "Pause (black)"]], idle.action,
      v => send({ idle: { action: v } }), "Away means no mouse or keyboard input. Moving the mouse brings everything back."));
    body.append(sliderRow("Away after", idle.minutes, { min: 1, max: 60, step: 1, format: x => `${x} min` }, x => send({ idle: { minutes: x } })));

    body.append(el("div", "dr-sec", "OLED monitors"));
    for (const m of d.oled || []) body.append(switchRow(m.label, m.on, v => now({ oled: { match: m.match, on: v } })));
    body.append(el("div", "dr-note", "Ticked monitors go black while you're away (after the time above, whatever is chosen there), and their picture moves by a few pixels every few minutes, so nothing stays in one place for hours."));

    body.append(el("div", "dr-sec", "Sound"));
    const audio = { ...d.audio };
    body.append(switchRow("Mute all wallpapers", audio.muted, v => send({ audio: { muted: v } })));
    body.append(sliderRow("Master volume", audio.volume, { min: 0, max: 100, step: 1, format: x => `${x}%`,
      hint: "Scales every wallpaper's own volume (each starts muted until you give it one)." }, x => send({ audio: { volume: x } })));
    const devices = [["", "Default output (follows Windows)"], ...audio.devices.map(o => [o.id, o.name])];
    if (audio.device && !audio.devices.some(o => o.id === audio.device)) devices.push([audio.device, "A device that isn't connected"]);
    body.append(selectRow("Visualisers listen to", devices, audio.device || "", v => send({ audio: { device: v } }),
      "The output whose sound audio-reactive scenes follow."));
    body.append(switchRow("Mute while other apps play sound", d.muteWhenOtherSound, v => send({ muteWhenOtherSound: v }),
      "Spotify, a video, a game: wallpapers go quiet while anything else is heard, and come back 3 seconds after it stops. Visualisers still follow the music."));
    body.append(el("div", "dr-note", ""));
    body.lastChild.id = "prOther";

    body.append(el("div", "dr-sec", "Now Playing"));
    body.append(switchRow("Tell scenes what's playing", d.nowPlaying, v => send({ nowPlaying: v }),
      "Title, artist, cover and position from Spotify, browsers and media players, for scenes with music widgets. Their buttons control the player. Switching reloads the scenes."));
    body.append(el("div", "dr-note", ""));
    body.lastChild.id = "prNow";
    status();

    body.append(el("div", "dr-sec", "Wallpaper folders"));
    const lib = d.library || { custom: false, folders: [] };
    const paths = lib.folders.map(f => f.path);
    for (const f of lib.folders) {
      const row = el("div", "row");
      const lab = el("label", null, f.name);
      const box = el("div", "img-pick");
      const count = el("span", "img-name", !f.exists ? "Not found" : f.count === 1 ? "1 wallpaper" : `${f.count} wallpapers`);
      box.append(count);
      if (lib.folders.length > 1) {
        const rm = el("button", "btn", "Remove");
        rm.addEventListener("click", () => setFolders(paths.filter(p => p !== f.path)));
        box.append(rm);
      }
      row.append(lab, box, el("div", "hint", f.path));
      body.append(row);
    }
    const actions = el("div", "row");
    const add = el("button", "btn", "Add folder…");
    add.style.justifySelf = "start";
    add.addEventListener("click", async () => {
      let path = null;
      try { path = await host.call("pickfolder", {}); } catch (e) { host.toast(e.message || String(e), true); return; }
      if (path) setFolders([...paths, path]);
    });
    const box = el("div", "img-pick");
    if (lib.custom) {
      const reset = el("button", "btn", "Use Wallpaper Engine's");
      reset.addEventListener("click", () => setFolders(null));
      box.append(reset);
    }
    actions.append(add, box, el("div", "hint", "The menu lists every subfolder with a project.json, as Wallpaper Engine keeps them, and notices new ones by itself."));
    body.append(actions);

    renderApi(body);

    $("drFoot").replaceChildren();
  }

  const DAYS = [["all", "Every day"], ["weekdays", "Mon–Fri"], ["weekends", "Sat–Sun"]];

  /** Time-of-day changes: each row is "at [time] on [days], [monitor] plays [playlist | Windows wallpaper]". Every edit
   *  sends the whole list, and the section is drawn again from what the host kept. */
  function renderSchedule(body) {
    const { el } = Settings.ui;
    const sc = data.schedule || { rules: [], monitors: [], playlists: [] };
    const rules = sc.rules.map(r => ({ ...r })).sort((a, b) => a.at.localeCompare(b.at));
    body.append(el("div", "dr-sec", "Schedule"));
    const monitors = sc.monitors;
    const pick = (options, value, onChange, label) => {
      const sel = el("select"); sel.setAttribute("aria-label", label);
      for (const [v, text] of options) { const o = el("option", null, text); o.value = v; o.selected = v === value; sel.append(o); }
      if (!options.some(([v]) => v === value)) { const o = el("option", null, value ? `${value} (not here)` : "—"); o.value = value || ""; o.selected = true; sel.prepend(o); }
      sel.addEventListener("change", () => onChange(sel.value));
      return sel;
    };
    const whatOf = r => r.off ? "\u0000off" : r.playlist || "";
    rules.forEach((r, i) => {
      const row = el("div", "sched");
      const time = el("input"); time.type = "time"; time.value = r.at; time.required = true; time.setAttribute("aria-label", "Time");
      time.addEventListener("change", () => { if (time.value) { r.at = time.value; setSchedule(rules); } });
      const days = pick(DAYS, r.days, v => { r.days = v; setSchedule(rules); }, "Days");
      const mon = pick(sc.monitors.map(m => [m.match, m.label]), r.monitor, v => { r.monitor = v; setSchedule(rules); }, "Monitor");
      const web = sc.monitors.find(m => m.match === r.monitor)?.web;
      const what = pick([...sc.playlists.map(n => [n, `Playlist: ${n}`]), ["\u0000off", web ? "The page's own background" : "Windows wallpaper"]], whatOf(r), v => {
        if (v === "\u0000off") { r.off = true; r.playlist = null; } else { r.off = false; r.playlist = v; }
        setSchedule(rules);
      }, "What to show");
      const rm = el("button", "btn", "Remove");
      rm.addEventListener("click", () => setSchedule(rules.filter((_, k) => k !== i)));
      const l1 = el("div", "sched-line"), l2 = el("div", "sched-line");
      l1.append(el("span", "sched-w", "At"), time, days, rm);
      l2.append(mon, el("span", "sched-w", "shows"), what);
      row.append(l1, l2);
      body.append(row);
    });
    const add = el("button", "btn", "Add a change");
    add.disabled = monitors.length === 0;
    add.addEventListener("click", () => setSchedule([...rules, { at: "22:00", days: "all", monitor: (monitors[0] || {}).match, playlist: sc.playlists[0] || null, off: sc.playlists.length === 0 }]));
    const actions = el("div", "row");
    actions.append(add, el("div", "hint", sc.playlists.length === 0
      ? "Make a playlist first (the Playlists filter), then choose when each monitor starts it. A playlist with one wallpaper just shows that one."
      : "Each change happens once at its time; what you choose by hand afterwards stays until the next one. Changes missed while the PC was off happen when the program starts. A playlist with one wallpaper just shows that one."));
    actions.firstChild.style.justifySelf = "start";
    body.append(actions);
  }

  async function setSchedule(list) { await now({ schedule: list }, true); }

  /** The control API: on/off, its address and key. */
  function renderApi(body) {
    const { el, switchRow } = Settings.ui;
    const api = data.api || { on: false };
    body.append(el("div", "dr-sec", "Control API"));
    body.append(switchRow("Let other programs control the wallpapers", api.on, v => now({ api: v }, true),
      "A small server only programs on this PC can reach (LAIOServer, GameManager, scripts): they can see what each monitor shows, pause, change wallpapers and playlists. Web pages can't use it."));
    if (!api.on) return;
    if (api.error) body.append(el("div", "dr-note", api.error));
    const url = `http://localhost:${api.port}/api`;
    const addr = el("div", "row");
    addr.append(el("span", "lbl", "Address"), el("code", "api-val", url));
    body.append(addr);
    const keyRow = el("div", "row wide");
    const box = el("div", "img-pick");
    const copy = el("button", "btn", "Copy");
    copy.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(api.key); host.toast("Key copied."); } catch (e) { host.toast("Couldn't copy: " + (e.message || e), true); }
    });
    const renew = el("button", "btn", "New key");
    renew.addEventListener("click", () => now({ api: "newkey" }, true));
    box.append(el("code", "api-val", api.key), copy, renew);
    keyRow.append(el("span", "lbl", "Key"), box,
      el("div", "hint", `Send it with every request: Authorization: Bearer <key>. Try GET ${url}/status. A new key stops the old one at once.`));
    body.append(keyRow);
  }

  /** Changes that take effect at once and aren't coalesced (a toggle per monitor, the schedule list, the API). With
   *  redraw, the panel is drawn again from the answer, keeping its scroll position. */
  async function now(change, redraw) {
    try {
      const d = await host.call("setprogram", change);
      if (!open_) return;
      data = d;
      if (redraw) { const scroll = $("drBody").scrollTop; render(); $("drBody").scrollTop = scroll; }
    } catch (e) {
      host.toast(e.message || String(e), true);
      if (open_) await open(true);
    }
  }

  /** Library folders change at once (not coalesced like a slider): the panel redraws with the new list and counts. */
  async function setFolders(list) {
    try {
      const d = await host.call("setprogram", { libraryFolders: list });
      if (!open_) return;
      const scroll = $("drBody").scrollTop;
      data = d; render();
      $("drBody").scrollTop = scroll;
    } catch (e) { host.toast(e.message || String(e), true); }
  }

  async function open(quiet) {
    try {
      data = await host.call("program", {});
      Settings.ui.claimDrawer("program");
      open_ = true;
      render();
      $("drawer").hidden = false;
      if (!quiet) $("drClose").focus();
    } catch (e) { host.toast(e.message || String(e), true); }
  }

  function close() {
    if (!open_) return;
    open_ = false; queued = null;
    $("drawer").hidden = true;
  }

  function init(h) {
    host = h;
    $("progBtn").addEventListener("click", () => open_ ? close() : open());
    $("drClose").addEventListener("click", close);
    document.addEventListener("keydown", e => { if (e.key === "Escape" && open_) close(); });
    document.addEventListener("laio-drawer", e => { if (e.detail !== "program") { open_ = false; queued = null; } });
    // Keep the "playing" and "muted now" lines current while the panel is open.
    setInterval(async () => {
      if (!open_ || inflight || queued) return;
      try { const d = await host.call("program", {}); if (open_) { data.playing = d.playing; data.otherSound = d.otherSound; data.otherSoundWatching = d.otherSoundWatching; status(); } } catch { }
    }, 3000);
  }

  return { init, open, close, get isOpen() { return open_; } };
})();
