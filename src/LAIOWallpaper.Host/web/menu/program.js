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
      if (open_) { data = d; status(); if (c.personality) refreshProfile(); }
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

    renderUpdates(body);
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
    body.append(selectRow("Visualisers hear", [["", "Spotify while it plays, else everything"], ["output", "Everything on that output"], ["spotify", "Only Spotify"]], audio.source || "",
      v => send({ audio: { source: v || null } }),
      audio.spotifyOnlyWorks
        ? "While Spotify plays, scenes and the lyrics follow only its sound and ignore videos, games and calls; 4 seconds after it stops, everything again. Only Spotify: still while Spotify plays nothing on this PC."
        : "Hearing Spotify on its own needs Windows 11; on this Windows they hear everything."));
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

    renderSong(body);
    renderPersonality(body);
    renderPages(body);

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
    tabify(body);

    $("drFoot").replaceChildren();
  }

  // The sections in tabs, so the drawer isn't one long list: each element goes with the section heading above it (a
  // heading not listed here goes under General). The tab picked stays while the menu is open.
  const TABS = [
    ["general", "General", ["Startup", "Updates", "Wallpaper folders", "Web pages", "Control API"]],
    ["schedule", "Schedule", ["Schedule"]],
    ["performance", "Performance", ["Performance", "Pausing", "When you're away", "OLED monitors"]],
    ["sound", "Sound", ["Sound", "Now Playing"]],
    ["lyrics", "Lyrics", ["Spotify and lyrics", "Visual personality"]],
  ];
  let tab = "general";
  function tabify(body) {
    const { el } = Settings.ui, of = {};
    for (const [k, , secs] of TABS) for (const s of secs) of[s] = k;
    let cur = "general";
    const parts = [...body.children];
    for (const e of parts) { if (e.classList.contains("dr-sec")) cur = of[e.textContent] || "general"; e.dataset.tab = cur; }
    const bar = el("div", "dr-tabs"); bar.setAttribute("role", "tablist");
    const show = () => {
      for (const e of parts) e.classList.toggle("tab-off", e.dataset.tab !== tab);
      for (const b of bar.children) { const on = b.dataset.tab === tab; b.classList.toggle("on", on); b.setAttribute("aria-selected", String(on)); }
    };
    for (const [k, label] of TABS) {
      const b = el("button", "dr-tab", label); b.dataset.tab = k; b.setAttribute("role", "tab");
      b.addEventListener("click", () => { tab = k; show(); body.scrollTop = 0; });
      bar.append(b);
    }
    body.prepend(bar);
    show();
  }

  /** Updates: this version, what the last check found, and Check now / Update. The host pushes changes ("update"
   *  events, e.g. download progress), which redraw only this section's status. */
  function renderUpdates(body) {
    const { el, switchRow } = Settings.ui;
    body.append(el("div", "dr-sec", "Updates"));
    const box = el("div", "upd");
    box.id = "prUpdate";
    body.append(box);
    drawUpdate();
    const u = data.update || {};
    body.append(switchRow("Check for updates", u.on !== false, v => now({ checkForUpdates: v }, true),
      "Asks GitHub when the program starts and then once a day whether a newer version is out, and says so in the tray. Nothing about you is sent, only the request itself."));
    if (u.on !== false)
      body.append(switchRow("Update by itself when the program starts", u.auto !== false, v => send({ autoUpdate: v }),
        u.canInstall === false
          ? `Only the installed copy (${u.installDir}) can update itself; this one only says when there's a new version.`
          : "If the check at start finds a newer version, it installs it without asking: the wallpapers go away for a few seconds and come back updated. Off: it only tells you, and you click Update."));
  }

  function drawUpdate() {
    const box = $("prUpdate");
    if (!box || !data) return;
    const { el } = Settings.ui;
    const u = data.update || {};
    const when = u.checkedAt ? (u.checkedToday ? ` (checked at ${u.checkedAt})` : "") : "";
    const line = {
      checking: "Checking GitHub…",
      current: `You have the newest version${when}.`,
      none: `No version is published on GitHub yet${when}.`,
      available: `Version ${u.latest} is out.`,
      downloading: `Downloading ${u.latest}… ${u.percent || 0}%`,
      installing: `Installing ${u.latest}: the program restarts in a moment.`,
      error: u.error || "Couldn't check.",
    }[u.state] || (u.on === false ? "Not checking by itself." : "Not checked yet.");
    const row = el("div", "row");
    const btns = el("div", "img-pick");
    const busy = ["checking", "downloading", "installing"].includes(u.state);
    if (u.state === "available" || u.state === "downloading") {
      if (u.canInstall) {
        const go = el("button", "btn primary", `Update to ${u.latest}`);
        go.disabled = busy;
        go.addEventListener("click", async () => {
          go.disabled = true;
          try { data.update = await host.call("updateinstall", {}); drawUpdate(); }
          catch (e) { host.toast(e.message || String(e), true); refreshUpdate(); }
        });
        btns.append(go);
      } else {
        const page = el("button", "btn", "Download page");
        page.addEventListener("click", () => host.call("updatepage", {}).catch(() => {}));
        btns.append(page);
      }
    }
    if (u.state !== "available" && u.state !== "downloading" && u.state !== "installing") {
      const check = el("button", "btn", "Check now");
      check.disabled = busy;
      check.addEventListener("click", async () => {
        check.disabled = true;
        try { data.update = await host.call("updatecheck", {}); drawUpdate(); } catch (e) { host.toast(e.message || String(e), true); }
      });
      btns.append(check);
    }
    row.append(el("label", null, `Version ${u.current || "?"}`), btns, el("div", "upd-line", line));
    const hint = u.state === "available" && !u.canInstall
      ? `This copy isn't the installed one (${u.installDir}), so it can't update itself: download the zip and run its Setup.`
      : u.state === "available" ? "The wallpapers go away for a few seconds while it updates, then come back." : "";
    if (hint) row.append(el("div", "hint", hint));
    if (u.notes && (u.state === "available" || u.state === "downloading")) row.append(el("div", "hint upd-notes", u.notes));
    if (u.state === "available" && u.error) row.append(el("div", "hint", u.error));
    box.replaceChildren(row);
  }

  async function refreshUpdate() {
    try { const d = await host.call("program", {}); if (open_) { data.update = d.update; drawUpdate(); } } catch { }
  }

  /** The host's "update" event: the state changed (a check finished, download progress). */
  function onUpdate(u) {
    if (!open_ || !data) return;
    data.update = u;
    drawUpdate();
  }

  const DAYS = [["all", "Every day"], ["weekdays", "Mon–Fri"], ["weekends", "Sat–Sun"]];

  /** Time-of-day changes: each row is "at [time] on [days], [monitor] plays [playlist | Windows wallpaper]". Every edit
   *  sends the whole list, and the section is drawn again from what the host kept. */
  function renderSchedule(body) {
    const { el } = Settings.ui;
    const sc = data.schedule || { rules: [], monitors: [], playlists: [] };
    // Sunrise/sunset rows sort by today's time for them.
    const rules = sc.rules.map(r => ({ ...r })).sort((a, b) => (a.today || a.at).localeCompare(b.today || b.at));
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
      // "HH:mm", or "sunrise"/"sunset" with minutes before (-) or after (+).
      const sun = /^(sunrise|sunset)([+-]\d+)?$/.exec(r.at);
      const kind = pick([["time", "Time"], ["sunrise", "Sunrise"], ["sunset", "Sunset"]], sun ? sun[1] : "time", v => {
        r.at = v === "time" ? (r.today || "22:00") : v + (sun?.[2] || "");
        setSchedule(rules);
      }, "When");
      let time;
      if (sun) {
        const off = +(sun[2] || 0);
        const offs = [-120, -90, -60, -45, -30, -15, 0, 15, 30, 45, 60, 90, 120];
        if (!offs.includes(off)) offs.push(off), offs.sort((a, b) => a - b);
        time = pick(offs.map(m => [String(m), m === 0 ? "on time" : `${Math.abs(m)} min ${m < 0 ? "before" : "after"}`]), String(off), v => {
          r.at = sun[1] + (+v === 0 ? "" : +v > 0 ? `+${v}` : v);
          setSchedule(rules);
        }, "Minutes before or after");
        time.title = r.today ? `Today: ${r.today}` : "No sunrise or sunset there today";
      } else {
        time = el("input"); time.type = "time"; time.value = r.at; time.required = true; time.setAttribute("aria-label", "Time");
        time.addEventListener("change", () => { if (time.value) { r.at = time.value; setSchedule(rules); } });
      }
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
      l1.append(el("span", "sched-w", "At"), kind, time);
      if (sun) l1.append(el("span", "sched-w", r.today ? `(${r.today} today)` : "(not today)"));
      l1.append(days, rm);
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
      : "Each change happens once at its time; what you choose by hand afterwards stays until the next one. Changes missed while the PC was off happen when the program starts. A playlist with one wallpaper just shows that one. "
        + `Sunrise and sunset are for ${sc.place || "Vienna"} ("location" in the config file).`));
    actions.firstChild.style.justifySelf = "start";
    body.append(actions);
  }

  async function setSchedule(list) { await now({ schedule: list }, true); }

  /** A row with a text box and a button (Enter does the same): onGo(value). */
  function inputRow(label, value, placeholder, button, onGo, hint) {
    const { el } = Settings.ui;
    const row = el("div", "row wide");
    const box = el("div", "img-pick");
    const input = el("input", "pr-text"); input.type = "text"; input.value = value || ""; input.placeholder = placeholder; input.spellcheck = false;
    input.setAttribute("aria-label", label);
    const go = el("button", "btn", button);
    go.addEventListener("click", () => onGo(input.value.trim()));
    input.addEventListener("keydown", e => { if (e.key === "Enter") onGo(input.value.trim()); });
    box.append(input, go);
    row.append(el("span", "lbl", label), box);
    if (hint) row.append(el("div", "hint", hint));
    return row;
  }

  /** Songs and lyrics for text areas on scenes: from Spotify (the LAIOWallpaper extension), LRCLIB lookups, a song server. */
  function renderSong(body) {
    const { el, switchRow } = Settings.ui;
    const s = data.song || { on: false };
    body.append(el("div", "dr-sec", "Spotify and lyrics"));
    body.append(switchRow("Get songs from Spotify", s.on, v => now({ song: { on: v } }, true),
      "Text areas on scenes show the song Spotify plays and its lyrics. Needs the LAIOWallpaper extension in Spotify (it comes with the program: extension\\install-extension.ps1, which uses Spicetify)."));
    if (s.on) {
      const note = el("div", "dr-note", "");
      note.id = "prSong";
      body.append(note);
      songStatus();
    }
    body.append(switchRow("Look up when each word is sung", s.lookups, v => now({ song: { lookups: v } }, true),
      "Asks LRCLIB (lrclib.net) by the song's title, artist and length, so words come in on the beat, and finds times for songs whose Spotify lyrics have none. Off: lines come in at the song's pace, and nothing is looked up."));
    body.append(switchRow("Show songs' own scenes", s.scenes, v => now({ song: { scenes: v } }, true),
      "A few songs have a scene drawn for them, with their lyrics in it. It covers scene and video wallpapers while the song plays, and goes when it stops. So far: My War by Shinsei Kamattechan."));
    if (s.scenes) body.append(switchRow("Softer flashes in them", s.scenesSoft, v => now({ song: { scenesSoft: v } }, true),
      "Dimmer flashes and less shaking when things blow up."));
    body.append(inputRow("Song server", s.server, "Leave empty: none", s.server ? "Change" : "Use",
      v => now({ song: { server: v } }, true),
      "Only if you run a server that sends the song too (Trakt Revampt's /api/spotify/stream). Empty it to stop."));
    renderTranslate(body, s);
  }

  /** Subtitles: a translation under lyrics sung in another language, by Google or (with a key) DeepL. The key never
   *  comes back from the host: only whether there is one. */
  function renderTranslate(body, s) {
    const { el, switchRow, selectRow } = Settings.ui;
    const tr = s.translate || { on: false, to: "en", languages: [] };
    body.append(switchRow("Translate lyrics in other languages", tr.on, v => now({ song: { translate: v } }, true),
      `Shows translations of lyrics sung in another language (Japanese, Korean, Chinese, Spanish…), styled to go with each lyrics style. Each song's lyrics go to ${tr.deepl ? "DeepL" : "Google Translate"} once; the translations are kept on this PC.`));
    if (!tr.on) return;
    body.append(selectRow("Translate into", (tr.languages || []).map(l => [l.code, l.name]), tr.to, v => now({ song: { translateTo: v } }, true)));
    body.append(selectRow("Show", [["words", "Under each word"], ["line", "Under the lyrics, a line at a time"]], tr.how || "words", v => now({ song: { translateAs: v } }, true),
      "Under each word: each word's own meaning by it, word for word (星が → the stars), for lyrics in another script than yours (Japanese, Korean, Chinese, Russian…); other lyrics, and styles whose words stand in columns or on a ring, show the line under them. Under the lyrics: the whole line's translation, which reads better."));
    body.append(inputRow("DeepL key", "", tr.deepl ? "A key is set (type a new one, or empty to use Google)" : "Leave empty: Google Translate", tr.deepl ? "Change" : "Use",
      v => now({ song: { deeplKey: v } }, true),
      "Optional. Google Translate needs no key, but it's an unofficial way in and may refuse at times. A DeepL API key (free at deepl.com/pro-api: 500,000 characters a month) gives better translations."));
    if (tr.note) body.append(el("div", "dr-note warn", tr.note));
  }

  const modes = { auto: "Automatic", off: "Off", impact: "Impact", electric: "Electric", raw: "Raw",
    cinematic: "Cinematic", dream: "Dream", flow: "Flow", playful: "Playful", intimate: "Intimate" };
  const traits = { bass: "Bass hits", bright: "Bright hits", drive: "Drive", precision: "Beat precision",
    vocal: "Vocal pace", contrast: "Contrast", sharp: "Sharpness", density: "Hit density",
    syncopation: "Offbeat hits", sustain: "Sustain", cuts: "Cut-outs", repeat: "Repetition", held: "Long phrases" };
  let profileRequest = 0;
  function renderPersonality(body) {
    const { el, selectRow, sliderRow, switchRow } = Settings.ui;
    const p = data.song.personality;
    const panel = el("section", "ly-profile");
    panel.id = "prProfile";
    const strength = sliderRow("Influence", p.influence, { min: 0, max: 100, step: 5, format: x => x + "%" }, () => {});
    // Apply once on release so dragging doesn't recompose the same line dozens of times.
    strength.querySelector("input").addEventListener("change", e => send({ personality: { influence: +e.target.value } }));
    strength.hidden = p.mode === "off";
    body.append(el("div", "dr-sec", "Visual personality"),
      selectRow("Lyric style and motion", Object.entries(modes), p.mode, mode => {
        strength.hidden = mode === "off";
        send({ personality: { mode } });
      }, "Automatic blends up to two personalities after a full play. Pick a name to use it now. Applies to lyric areas with sound and Beat on."),
      strength,
      switchRow("Learn from playback", p.learning, learning => send({ personality: { learning } }),
        "Keeps measurements on this PC for up to 500 songs. Turn off to keep existing profiles without learning new ones."),
      panel);
    refreshProfile();
  }

  async function refreshProfile(forget) {
    const panel = $("prProfile"), seq = ++profileRequest;
    if (!panel) return;
    const { el } = Settings.ui;
    try {
      const r = await host.call("lyricprofile", { forget: forget || "" });
      if (seq !== profileRequest || !panel.isConnected) return;
      if (forget) host.toast(r?.key !== forget ? "The song changed. Check the current profile." :
        r.plays ? "The profile is still in use." : "Forgot this song's measurements.");
      const p = data.song.personality;
      const heading = !r ? "Waiting for a lyric wallpaper" : !r.key ? "Waiting for lyrics"
        : p.mode === "off" || !p.influence ? "Personality off" : !r.listening ? "Waiting for an active lyric area"
        : r.names.length ? r.names.map(n => modes[n]).join(" + ") : r.plays ? "Balanced" : "First play";
      const card = el("div", "ly-card");
      const head = el("div", "ly-head");
      head.append(el("strong", null, heading), el("span", "pill", p.mode === "auto" || p.mode === "off" ? modes[p.mode] : "Manual"));
      card.append(head);
      const hint = !r ? "Show a scene or video with a lyric area." : !r.storage ? "Local storage is unavailable."
        : !r.key ? "Play a song with timed lyrics." : !r.playing ? "Playback paused."
        : !r.listening ? "Check that the lyric area has sound and Beat enabled."
        : r.confirmed ? "Confirmed over " + r.plays + " plays."
        : !p.learning ? "Learning paused." : r.plays ? "Provisional · " + r.plays + (r.plays === 1 ? " play" : " plays")
        : "Learning · " + r.progress + " s measured. Automatic applies on the next play.";
      card.append(el("div", "dr-note", hint));
      if (r?.values) {
        const more = el("details");
        more.open = !!panel.querySelector("details[open]");
        more.append(el("summary", null, "More measurements"));
        let i = 0;
        for (const [k, label] of Object.entries(traits)) {
          const value = Math.round(r.values[k] * 100), row = el("div", "ly-trait"), bar = el("progress");
          bar.max = 100; bar.value = value; bar.setAttribute("aria-label", label);
          row.append(el("span", null, label), bar, el("span", null, value + "%"));
          (i++ < 5 ? card : more).append(row);
        }
        card.append(more);
      }
      if (r?.storage) {
        const foot = el("div", "ly-head");
        foot.append(el("span", "dr-note", r.count + (r.count === 1 ? " saved song" : " saved songs")));
        if (r.key && r.plays) {
          const button = el("button", "btn", "Forget this song");
          button.addEventListener("click", () => {
            if (!button.dataset.confirm) {
              button.dataset.confirm = "yes"; button.textContent = "Confirm forget";
              button.classList.add("danger");
              setTimeout(() => { if (button.isConnected) refreshProfile(); }, 6000);
            } else { button.disabled = true; refreshProfile(r.key); }
          });
          foot.append(button);
        }
        card.append(foot);
      }
      panel.replaceChildren(card);
    } catch (e) { if (panel.isConnected) panel.textContent = e.message || String(e); }
  }

  function songStatus() {
    const n = $("prSong"), s = data && data.song;
    if (!n || !s) return;
    // Spotify can't send (Spicetify undone by a Spotify update, the extension missing, nothing heard while it plays):
    // what's wrong, and a button that applies Spicetify again (Spotify restarts), with how that went.
    const sp = s.spicetify || {};
    if (sp.problem || sp.fixing || sp.result) {
      const { el } = Settings.ui;
      const parts = [];
      if (sp.problem) parts.push(el("div", null, sp.text));
      if (sp.result) parts.push(el("div", sp.failed ? "warn-text" : null, sp.result));
      if (sp.canFix || sp.fixing) {
        const fix = el("button", "btn primary", sp.fixing ? "Applying Spicetify…" : "Fix it: apply Spicetify again");
        fix.disabled = !!sp.fixing;
        fix.addEventListener("click", async () => {
          fix.disabled = true; fix.textContent = "Applying Spicetify…";
          try { s.spicetify = await host.call("spicetifyfix", {}); } catch (e) { host.toast(e.message || String(e), true); }
          songStatus();
        });
        const btns = el("div", "sp-btns"); btns.append(fix);
        parts.push(btns, el("div", "hint", "Spotify closes and opens again. Runs Spicetify's \"backup apply\" (or \"apply\"), and puts the LAIOWallpaper extension back if it's missing."));
      }
      if (sp.problem) { n.replaceChildren(...parts); n.classList.add("warn"); return; }
      n.classList.remove("warn");
      n.replaceChildren(...parts, el("div", null, songLine(s)));
      return;
    }
    n.classList.remove("warn");
    n.textContent = songLine(s);
  }

  function songLine(s) {
    return !s.listening ? `Can't listen for Spotify on port ${s.port}: another program is using it. Change "songPort" in the config, and "laiowallpaper:url" in the extension to match.`
      : s.heardSecondsAgo == null ? "Not heard from Spotify yet. Is Spotify open with the extension installed? It sends when a song starts, and every 30 s while one plays."
      : `Spotify is sending: last heard ${s.heardSecondsAgo < 60 ? `${s.heardSecondsAgo} s` : `${Math.round(s.heardSecondsAgo / 60)} min`} ago.`;
  }

  /** The host's "spicetify" event: a problem found or gone, or the fix moved on. */
  function onSpicetify(sp) {
    if (!open_ || !data || !data.song) return;
    data.song.spicetify = sp;
    songStatus();
  }

  /** A web page on a monitor (a dashboard such as Trakt Revampt's), drawn over its wallpaper. The menu remembers the last
   *  address used on each monitor, so a page switched off comes back with one click. */
  function renderPages(body) {
    const { el } = Settings.ui;
    body.append(el("div", "dr-sec", "Web pages"));
    const remembered = (() => { try { return JSON.parse(localStorage.getItem("laio.pages") || "{}"); } catch { return {}; } })();
    for (const p of data.pages || []) {
      if (p.url) {
        const row = el("div", "row wide");
        const box = el("div", "img-pick");
        const off = el("button", "btn", "Turn off");
        off.addEventListener("click", () => { remembered[p.device] = p.url; localStorage.setItem("laio.pages", JSON.stringify(remembered)); setPage(p.device, ""); });
        box.append(el("code", "api-val", p.url), off);
        row.append(el("span", "lbl", p.label), box);
        body.append(row);
      } else {
        body.append(inputRow(p.label, remembered[p.device] || "", "https://… (none)", "Show", v => {
          if (!v) return;
          remembered[p.device] = v; localStorage.setItem("laio.pages", JSON.stringify(remembered));
          setPage(p.device, v);
        }));
      }
    }
    body.append(el("div", "dr-note", "A page shows over the monitor's wallpaper, which plays behind it where the page leaves room (a page made for LAIOWallpaper, or one with a full-screen video). While the page's server can't be reached, a waiting screen shows and it tries again every few seconds."));
  }

  async function setPage(device, url) {
    try {
      const pages = await host.call("setpage", { device, url });
      if (!open_) return;
      data.pages = pages;
      const scroll = $("drBody").scrollTop; render(); $("drBody").scrollTop = scroll;
      host.toast(url ? "The page is on." : "The page is off.");
    } catch (e) { host.toast(e.message || String(e), true); }
  }

  /** The control API: on/off, its address and key. */
  function renderApi(body) {
    const { el, switchRow } = Settings.ui;
    const api = data.api || { on: false };
    body.append(el("div", "dr-sec", "Control API"));
    body.append(switchRow("Let other programs control the wallpapers", api.on, v => now({ api: v }, true),
      "A small server only programs on this PC can reach (your scripts, stream tools, home automation): they can see what each monitor shows, pause, change wallpapers and playlists. Web pages can't use it."));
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
      if (!$("prProfile")?.querySelector("[data-confirm]")) refreshProfile();
      try { const d = await host.call("program", {}); if (open_) { data.playing = d.playing; data.otherSound = d.otherSound; data.otherSoundWatching = d.otherSoundWatching; data.song = d.song; status(); songStatus(); } } catch { }
    }, 3000);
  }

  return { init, open, close, onUpdate, onSpicetify, get isOpen() { return open_; } };
})();
