// LAIOWallpaper bridge. The host injects this into a "web" monitor's page when its config has a "background".
// It runs at document creation in every frame, but only acts in the top frame of the configured origin.
//
// Contract for the page (version 1):
//   window.laio.version                  1
//   window.laio.background.kind          "scene" | "video"
//   window.laio.background.mount(el)     draw the background into `el` (sized and positioned by the page);
//                                        returns a Promise. Call once; later calls return the same Promise.
// A page that never calls mount() is "adopted" 1.5 s after load: its fixed full-screen <video> (Trakt Revampt's
// background today) is paused and hidden, and the background goes into a box right after it, in the same layer.
// A page without such a video is left alone (it may still call mount() later, e.g. after a slow hydration).
// The page cannot choose what is loaded: the scene or video comes from the host's config only.
// Mouse: the host dispatches the real cursor to this page (DevTools input) while it is over the desktop. The scene's
// canvas never sees DOM events here (it sits under the page, pointer-events: none), so forward them with
// pushPointer: cursor-driven effects (Jinx's tattoo glow, mouse parallax) follow the mouse across the whole page,
// widgets included. Leaving the page (onto a window or another monitor) keeps the last position, like WE.
// Program settings (cfg.quality, cfg.media): the scene's quality, and Now Playing ({t:"media"} messages from the host,
// fed to the scene's media source; its buttons post {t:"media", cmd} back). The host accepts only those from this page.
(() => {
  const cfg = /*LAIO_CONFIG*/null;
  if (!cfg || window !== window.top || location.origin !== cfg.origin) return;

  const state = { status: "idle", error: null, adopted: false, loadMs: null, audioMessages: 0 };
  // Audio spectrum pushed by the host (~30 Hz while sound plays): 64 bands per channel, 0..1.
  const spectrum = { left: new Float32Array(64), right: new Float32Array(64) };
  // Settings from the Wallpapers menu ({t:"settings", props?, fps?, volume? 0-100, picture?}), applied live.
  // The host also re-registers this script with the new values, so a page reload starts with them.
  const pictureFilter = p => !p ? "" : [
    p.brightness != null && p.brightness !== 50 ? `brightness(${p.brightness / 50})` : "",
    p.contrast != null && p.contrast !== 50 ? `contrast(${p.contrast / 50})` : "",
    p.saturation != null && p.saturation !== 50 ? `saturate(${p.saturation / 50})` : "",
    p.hue != null && p.hue !== 50 ? `hue-rotate(${(p.hue - 50) * 3.6}deg)` : "",
  ].join(" ").trim();
  // Pausing the monitor hides the page and then suspends it, which pauses the background's sounds (a scene's, kept out
  // of the DOM, or the background video) and nothing restarts them. Note the ones playing when the page is hidden and
  // play them again when it is shown. The page's own media are left to the page.
  const sounds = new Set();
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () { if (!this.isConnected) sounds.add(this); return play.call(this); };
  let wasPlaying = [];
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) wasPlaying = [...sounds, state.instance instanceof HTMLMediaElement && state.instance].filter(s => s && !s.paused);
    else { for (const s of wasPlaying) if (s.paused) s.play().catch(() => {}); wasPlaying = []; media?.hello(); }
  });
  let pending = null;
  const target = () => state.instance && (state.instance.canvas || (state.instance instanceof HTMLVideoElement ? state.instance : null));
  const applySettings = d => {
    const inst = state.instance;
    if (!inst || state.status !== "running") { pending = { ...pending, ...d, props: { ...pending?.props, ...d.props } }; return; }
    if (inst instanceof HTMLVideoElement) {
      if (typeof d.volume === "number") { inst.volume = Math.min(1, d.volume / 100); inst.muted = d.volume <= 0; if (d.volume > 0) inst.play().catch(() => {}); }
    } else {
      if (d.props && Object.keys(d.props).length) inst.setProperties(d.props);
      if (typeof d.fps === "number") inst.setFps(d.fps);
      if (typeof d.volume === "number") inst.setVolume(d.volume / 100);
      if (d.quality) inst.setQuality(d.quality);
    }
    if ("picture" in d && target()) target().style.filter = pictureFilter(d.picture);
  };
  // Now Playing (when the host sends it: program setting "nowPlaying"): {t:"media", ...} from Windows' media sessions.
  // Position is carried forward here while playing; the cover comes only when it changes. Media buttons in the scene
  // go back to the host, which passes them to the player.
  const mediaFeed = on => {
    if (!on) return null;
    const post = cmd => () => window.chrome?.webview?.postMessage({ t: "media", cmd });
    const source = window.WebWallGL.createMediaSource({ hasMedia: true, state: 0 },
      { play: post("play"), pause: post("pause"), playPause: post("playPause"), skipNext: post("skipNext"), skipPrevious: post("skipPrevious") });
    let last = null;
    const tick = () => { if (last && last.state === 1) source.set({ position: Math.min(last.duration || Infinity, last.position + (Date.now() - last.at) / 1000) }); };
    setInterval(tick, 500);
    return {
      source,
      update(d) { const { t, at, ...fields } = d; last = { state: d.state, position: d.position || 0, duration: d.duration || 0, at: at || Date.now() }; source.set(fields); tick(); },
      hello: post("hello"),
    };
  };
  let media = null; // created with the scene (WebWallGL is loaded then)
  window.chrome?.webview?.addEventListener("message", e => {
    const d = e.data;
    if (d && d.t === "audio") { spectrum.left.set(d.l); spectrum.right.set(d.r); spectrum.src = d.s || null; state.audioMessages++; }
    else if (d && d.t === "settings") { state.settingsMessages = (state.settingsMessages || 0) + 1; applySettings(d); }
    else if (d && d.t === "media" && media) { state.mediaMessages = (state.mediaMessages || 0) + 1; media.update(d); }
  });
  let mounting = null, mountEl = null;
  const feedPointer = (getInst, getEl) => {
    const push = e => {
      const inst = getInst(), el = getEl();
      if (!inst || typeof inst.pushPointer !== "function" || !el) return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      inst.pushPointer((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, e.buttons);
    };
    for (const t of ["mousemove", "mousedown", "mouseup"]) window.addEventListener(t, push, { capture: true, passive: true });
    // Cursor left the page (relatedTarget null). Listened on window: this runs before the page has any HTML.
    window.addEventListener("mouseout", e => { if (!e.relatedTarget) getInst()?.pointerLeave?.(); }, { capture: true, passive: true });
  };
  feedPointer(() => state.instance, () => mountEl);

  const loadScript = src => new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error("could not load " + src));
    (document.head || document.documentElement).appendChild(s);
  });

  async function doMount(el) {
    const t0 = performance.now();
    state.status = "loading";
    const bg = cfg.background;
    if (bg.kind === "video") {
      const v = document.createElement("video");
      Object.assign(v, { autoplay: true, loop: true, muted: !(bg.volume > 0), playsInline: true, disablePictureInPicture: true });
      v.volume = Math.min(1, (bg.volume || 0) / 100);
      v.src = bg.src;
      v.style.cssText = "position:absolute;inset:0;width:100%;height:100%;object-fit:cover";
      el.appendChild(v);
      v.play().catch(() => {});
      state.instance = v;
    } else {
      if (!window.WebWallGL) await loadScript(cfg.lib);
      media = mediaFeed(!!cfg.media);
      state.instance = await window.WebWallGL.mount(el, {
        source: window.WebWallGL.httpSource(bg.src),
        renderDpr: 1,
        fps: bg.fps,
        localAssets: "lazy",
        audio: { snapshot: () => spectrum },
        media: media ? media.source : null,
        quality: cfg.quality || undefined,
        volume: (bg.volume || 0) / 100,
        muted: !(bg.volume > 0), // scene sounds play only when volume > 0; setVolume() below sets the gain exactly
        properties: bg.properties || undefined,
        mountTimeoutMs: 90000,
      });
    }
    if (bg.kind !== "video") { state.instance.setVolume((bg.volume || 0) / 100); media?.hello(); }
    state.status = "running";
    state.loadMs = Math.round(performance.now() - t0);
    if (bg.picture && target()) target().style.filter = pictureFilter(bg.picture);
    if (pending) { const p = pending; pending = null; applySettings(p); }
    ready();
    return { kind: bg.kind };
  }

  // A playlist change brings this page in behind a black window and shows it once it says it's ready: when the
  // background has drawn its first frames, or failed, or the page turned out to have nowhere to put it.
  let readySent = false;
  function ready() {
    if (readySent) return;
    readySent = true;
    requestAnimationFrame(() => requestAnimationFrame(() => dispatchEvent(new Event("laio-ready"))));
  }

  function mount(el) {
    if (!(el instanceof HTMLElement)) return Promise.reject(new TypeError("laio.background.mount needs an element"));
    if (!mounting) {
      mountEl = el;
      mounting = doMount(el).catch(e => {
        state.status = "failed";
        state.error = String((e && e.message) || e);
        ready();
        console.error("[laio] background failed:", e);
        throw e;
      });
    }
    return mounting;
  }

  function adopt() {
    if (mounting) return;
    const video = [...document.querySelectorAll("video")].find(v => getComputedStyle(v).position === "fixed");
    if (!video) { ready(); return; } // nothing to replace; a box of our own could end up under the page's opaque background
    const box = document.createElement("div");
    box.id = "laio-background";
    box.style.cssText = "position:fixed;inset:0;z-index:0;overflow:hidden;pointer-events:none;background:#000";
    video.pause();
    video.style.visibility = "hidden";
    video.after(box); // same stacking layer as the page's video, below its content
    state.adopted = true;
    mount(box).catch(() => {});
  }

  Object.defineProperty(window, "laio", {
    value: Object.freeze({
      version: 1,
      background: Object.freeze({ kind: cfg.background.kind, mount }),
      get state() { return { ...state, instance: undefined }; },
    }),
    writable: false,
    configurable: false,
  });
  window.addEventListener("load", () => setTimeout(adopt, 1500));
})();
