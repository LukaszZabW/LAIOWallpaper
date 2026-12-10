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
    body.append(el("div", "dr-note", "Everything also pauses while the PC is locked, and from the tray icon."));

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

    $("drFoot").replaceChildren();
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
