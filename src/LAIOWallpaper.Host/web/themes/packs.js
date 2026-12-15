// Theme packs supply recognition, typography and a painter. Only a matching pack starts a frame loop.
(() => {
  "use strict";
  const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
  const norm = v => String(v || "").normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]/gu, "");
  const keyOf = s => s?.title && s.artist ? hash(norm(s.title) + "|" + norm(s.artist)).toString(36) : "";
  const packs = [], api = window.LaioThemes = { hash, norm, keyOf, packs, revision: 0, current: null, blockedUntil: 0 };
  api.register = pack => {
    packs.push(pack);
    // Keep themed faces out of the usual style deck, including the text editor's list.
    for (const [name, style] of Object.entries(pack.faces)) Object.defineProperty(LaioLyrics.styles, name, { value: style });
  };
  api.bind = (getAudio, before, fps) => {
    let settings = {}, song = null, active = null, layer, ctx, frame = 0, last = 0, alpha = 0, since = 0;
    const ear = LaioLyrics.listenerOf(getAudio);
    let budget = {}, signature = "";
    const schedule = () => { if (!frame && !document.hidden) frame = requestAnimationFrame(draw); };
    function update() {
      const match = song?.playing && packs.map(p => p.match(settings, song)).find(Boolean);
      const id = match ? match.id + ":" + keyOf(song) + ":" + match.direction + ":" + match.instrumental : "";
      if ((api.current?.key || "") === id) return;
      api.revision++;
      api.current = match ? { ...match, key: id, track: keyOf(song) } : null;
      api.blockedUntil = 0;
      if (match) {
        since = performance.now() - (+song.progressMs || 0) - (+song.age || 0);
        active = match.pack.make(match, song, budget);
        alpha = 0;
        if (!layer) {
          layer = document.createElement("canvas");
          layer.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none";
          layer.setAttribute("aria-hidden", "true");
          if (before) before.before(layer); else document.body.append(layer);
          ctx = layer.getContext("2d");
        }
        layer.hidden = false;
      }
      if (active) schedule();
    }
    function draw(now) {
      frame = 0;
      if (!active || document.hidden) return;
      const dt = now - last;
      if (dt >= 1000 / Math.min(fps || 30, active.fps) - 1) {
        last = now;
        alpha = Math.min(1, Math.max(0, alpha + Math.min(dt, 100) / (api.current ? 850 : -420)));
        if (!alpha && !api.current) {
          layer.hidden = true; layer.width = 1; active = api.rear = null; api.bump?.(); return;
        }
        const k = Math.min(1, active.width / Math.max(1, innerWidth, innerHeight));
        const w = Math.max(1, Math.round(innerWidth * k)), h = Math.max(1, Math.round(innerHeight * k));
        if (layer.width !== w || layer.height !== h) { layer.width = w; layer.height = h; }
        ctx.clearRect(0, 0, w, h);
        ctx.save(); ctx.globalAlpha = alpha;
        active.paint(ctx, w, h, now, now - since, dt, api.current ? ear.at(now) : {});
        ctx.restore();
        if (api.layered) api.bump?.();
      }
      schedule();
    }
    api.update = d => {
      if (d.t === "settings") { if (d.fps) fps = d.fps; return; }
      if (d.t === "theme") {
        const next = JSON.stringify(d.settings || {});
        if (next === signature) return;
        signature = next;
        settings = d.settings || {};
        if (api.current) { api.current = null; api.revision++; }
      } else {
        const restart = song && keyOf(song) === keyOf(d) && performance.now() - since > 20000 && d.progressMs < 3000;
        if (restart || keyOf(song) !== keyOf(d)) budget = {};
        song = d;
        since = performance.now() - (+d.progressMs || 0) - (+d.age || 0);
        if (restart) api.current = null;
      }
      update();
    };
    document.addEventListener("visibilitychange", () => { if (active && !document.hidden) schedule(); });
  };
})();
