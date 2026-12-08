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
(() => {
  const cfg = /*LAIO_CONFIG*/null;
  if (!cfg || window !== window.top || location.origin !== cfg.origin) return;

  const state = { status: "idle", error: null, adopted: false, loadMs: null, audioMessages: 0 };
  // Audio spectrum pushed by the host (~30 Hz while sound plays): 64 bands per channel, 0..1.
  const spectrum = { left: new Float32Array(64), right: new Float32Array(64) };
  window.chrome?.webview?.addEventListener("message", e => {
    const d = e.data;
    if (d && d.t === "audio") { spectrum.left.set(d.l); spectrum.right.set(d.r); state.audioMessages++; }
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
      Object.assign(v, { autoplay: true, loop: true, muted: true, playsInline: true, disablePictureInPicture: true });
      v.src = bg.src;
      v.style.cssText = "position:absolute;inset:0;width:100%;height:100%;object-fit:cover";
      el.appendChild(v);
      v.play().catch(() => {});
      state.instance = v;
    } else {
      if (!window.WebWallGL) await loadScript(cfg.lib);
      state.instance = await window.WebWallGL.mount(el, {
        source: window.WebWallGL.httpSource(bg.src),
        renderDpr: 1,
        fps: bg.fps,
        localAssets: "lazy",
        audio: { snapshot: () => spectrum },
        media: null,
        volume: 0,
        properties: bg.properties || undefined,
        mountTimeoutMs: 90000,
      });
    }
    state.status = "running";
    state.loadMs = Math.round(performance.now() - t0);
    return { kind: bg.kind };
  }

  function mount(el) {
    if (!(el instanceof HTMLElement)) return Promise.reject(new TypeError("laio.background.mount needs an element"));
    if (!mounting) {
      mountEl = el;
      mounting = doMount(el).catch(e => {
        state.status = "failed";
        state.error = String((e && e.message) || e);
        console.error("[laio] background failed:", e);
        throw e;
      });
    }
    return mounting;
  }

  function adopt() {
    if (mounting) return;
    const video = [...document.querySelectorAll("video")].find(v => getComputedStyle(v).position === "fixed");
    if (!video) return; // nothing to replace; a box of our own could end up under the page's opaque background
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
