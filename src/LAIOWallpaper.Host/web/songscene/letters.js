// War scene, the words: rough black ink with a torn paper edge, stained by the colours of the blasts, broken into debris
// at the end of the line. A word is drawn once into small canvases and those are moved about.
(() => {
  const { rnd, clamp, out, PUFFS, FLAKES, TAU } = WarBlast;
  const FONT = `Impact, "Arial Black", sans-serif`, CJK = `"Yu Gothic UI", "Yu Gothic", "Meiryo", sans-serif`;
  const STAINS = { crimson: ["#C22D48", "#EE7C80", "#F3B25E", "#7E2A74"], jade: ["#1F9474", "#59C3B4", "#4478C0", "#C9D65A"], ember: ["#D8401F", "#F59A28", "#FFD84E", "#A01C3A"], violet: ["#6A4FC0", "#D0609C", "#4A9CC8", "#F08A78"], rainbow: ["#E05078", "#F29A4C", "#46B68C", "#4C94D6", "#8A62CC"] };
  const cache = new Map();
  const isCjk = s => /[\u3040-\u30ff\u3400-\u9fff]/.test(s);
  function word(text, px, stain, seed) {
    const key = `${text}|${px}|${stain}|${seed}`; let w = cache.get(key); if (w) return w;
    if (cache.size > 80) cache.clear();
    const font = `${isCjk(text) ? "900 " : ""}${px}px ${isCjk(text) ? CJK : FONT}`, m = document.createElement("canvas").getContext("2d"); m.font = font;
    const tw = m.measureText(text).width, pad = Math.ceil(px * 0.2), W = Math.ceil(tw + pad * 2), H = Math.ceil(px * 1.12 + pad * 2);
    const mk = () => { const c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d"); x.font = font; x.textBaseline = "middle"; x.lineJoin = "round"; return x; };
    // the ink: worn edges, dry-brush scratches, pinholes
    const ink = mk(); ink.fillStyle = "#16151A"; ink.fillText(text, pad, H / 2); if (isCjk(text)) { ink.lineWidth = px * 0.05; ink.strokeStyle = "#16151A"; ink.strokeText(text, pad, H / 2); }
    ink.globalCompositeOperation = "destination-out";
    const n = Math.round(W / px * 60);
    for (let i = 0; i < n; i++) { const h = q => rnd(seed, i, q), r = px * 0.022 * (0.25 + h(3) * h(3)); ink.save(); ink.translate(h(1) * W, h(2) * H); ink.rotate(h(4) * TAU); ink.scale(r * (1 + h(5)), r * 0.7); ink.fill(PUFFS[i % 14]); ink.restore(); }
    for (let i = 0; i < n / 5; i++) { const h = q => rnd(seed + 3, i, q), x = h(1) * W, y = pad + h(2) * px * 1.1, l = px * (0.15 + 0.5 * h(3)); WarInk.stroke(ink, x, y, x + l, y - l * 0.16, px * 0.008 * (0.4 + h(4)), 0, "#000"); }
    // the paper behind it: a wider, torn outline
    const paper = mk(); paper.strokeStyle = paper.fillStyle = "#F7F4EF"; paper.lineWidth = px * 0.05; paper.strokeText(text, pad, H / 2);
    // the same ink in colour: flat puffs in the letters
    const col = mk(); col.drawImage(ink.canvas, 0, 0); col.globalCompositeOperation = "source-atop"; const cs = STAINS[stain] || STAINS.crimson;
    for (let i = 0; i < W / px * 9 + 8; i++) { const h = q => rnd(seed + 21, i, q), r = px * (0.22 + 0.34 * h(3)), c = cs[Math.floor(h(4) * cs.length)], x = h(1) * W, y = h(2) * H; for (const [f, a, o] of [[1, c, 0], [0.55, "rgba(255,255,255,.24)", 0.25]]) { col.save(); col.translate(x - r * o, y - r * o); col.rotate(i); col.scale(r * f, r * f); col.fillStyle = a; col.fill(FLAKES[(i + Math.round(f * 3)) % 12]); col.restore(); } }
    w = { text, W, H, tw, pad, ink: ink.canvas, paper: paper.canvas, col: col.canvas }; cache.set(key, w); return w;
  }

  // A line. o: rows [[word, ...], ...] each word { w, at (s), f? }; x, y (its middle), px, width, stain, t0..t1 (s), tilt, blow (the way it breaks), soak (s to take the colour), seed
  function draw(ctx, o, s) {
    if (s < o.t0 || s > o.t1 + 0.9) return;
    const rows = o.rows.map((r, i) => { let px = Math.round(o.px * (r.f || 1)); const ws = r.words.map((w, j) => word(w.w, px, o.stain, o.seed + i * 10 + j)), gap = px * 0.22; const tw = ws.reduce((a, w) => a + w.tw, 0) + gap * (ws.length - 1); return { px, ws, gap, tw, k: Math.min(1, o.width / tw), r }; });
    const total = rows.reduce((a, r) => a + r.px * r.k * 1.02, 0); let y = o.y - total / 2;
    const base = ctx.getTransform();
    rows.forEach((r, ri) => {
      const h = r.px * r.k * 1.02; let x = o.x - r.tw * r.k / 2; const cy = y + h / 2; y += h;
      r.ws.forEach((w, j) => {
        const at = r.r.words[j].at, a = s - at, cx = x + w.tw * r.k / 2, sd = o.seed + ri * 31 + j * 7; x += (w.tw + r.gap) * r.k; if (a < 0) return;
        const inn = clamp(a / 0.13), sc = r.k * (1 + 0.75 * Math.pow(1 - inn, 2) + 0.05 * Math.exp(-a * 7) * Math.sin(a * 40)), brk = s - o.t1 - 0.06 * rnd(sd, 1, 1) * 3, rot = (o.tilt || 0) + (rnd(sd, 2, 2) - 0.5) * 0.05;
        const dx = (ri % 2 ? 1 : -1) * (s - o.t0) * 2.2;
        const put = () => { ctx.setTransform(base); ctx.translate(cx + dx, cy + (cx - o.x) * Math.tan(o.tilt || 0)); ctx.rotate(rot); ctx.scale(sc, sc); };
        const soak = clamp((a - 0.12) / (o.soak || 1.4));
        if (brk <= 0) {
          // splashes thrown as it lands
          if (a < 0.5) { ctx.fillStyle = "#16151A"; for (let q = 0; q < 12; q++) { const g = p => rnd(sd + 5, q, p), an = g(1) * TAU, d = (0.35 + 0.75 * g(2)) * out(a / 0.3), rr = r.px * 0.05 * g(3) * (1 - clamp((a - 0.2) / 0.3)); put(); ctx.translate(Math.cos(an) * d * (w.tw / 2 + r.px * 0.4), Math.sin(an) * d * r.px * 0.95); ctx.rotate(an); ctx.scale(rr * 2.4, rr); ctx.fill(PUFFS[q]); } }
          put(); ctx.globalAlpha = inn; ctx.drawImage(w.paper, -w.W / 2, -w.H / 2); ctx.drawImage(w.ink, -w.W / 2, -w.H / 2); ctx.globalAlpha = 1;
          if (soak > 0) { ctx.save(); const clip = new Path2D(); const full = o.colour ?? 1; for (let q = 0; q < Math.ceil(5 * full); q++) { const g = p => rnd(sd + 8, q, p); if (g(5) > full + 0.25) continue; const rr = r.px * (0.25 + 0.65 * g(3)) * (0.45 + 0.55 * full) * out(clamp(soak * 1.7 - g(4) * 0.7)) * (o.flood || 1); if (rr > 1) { const X = (g(1) - 0.5) * w.tw, Y = (g(2) - 0.2) * r.px, m = new DOMMatrix([rr * 1.25, 0, 0, rr, X, Y]).rotate(q * 70); clip.addPath(FLAKES[(q + sd) % 12], m); } } ctx.clip(clip); ctx.drawImage(w.col, -w.W / 2, -w.H / 2); ctx.restore(); }
        } else if (brk < 0.9) {
          // broken along crooked cracks, the pieces blown away
          const nx = Math.max(2, Math.round(w.W / r.px * 3.2)), ny = 4, P = (i, k) => [-w.W / 2 + w.W * (i + (i > 0 && i < nx ? 0.7 * (rnd(sd + i * 13, k, 1) - 0.5) : 0)) / nx, -w.H / 2 + w.H * (k + (k > 0 && k < ny ? 0.7 * (rnd(sd + i * 13, k, 2) - 0.5) : 0)) / ny];
          for (let i = 0; i < nx; i++) for (let k = 0; k < ny; k++) {
            const g = p => rnd(sd + 60, i * 7 + k, p), q = Math.max(0, brk - 0.28 * g(1)), v = (260 + 900 * g(2)) * (o.gust ?? 1), an = (o.blow ?? -0.5) + (g(3) - 0.5) * 1.5, fade = 1 - clamp((q - 0.25) / 0.35); if (fade <= 0) continue;
            const pts = [P(i, k), P(i + 1, k), P(i + 1, k + 1), P(i, k + 1)], mx = pts.reduce((z, p) => z + p[0], 0) / 4, my = pts.reduce((z, p) => z + p[1], 0) / 4;
            put(); ctx.translate(mx + Math.cos(an) * v * q / sc, my + (Math.sin(an) * v * q + 420 * (o.gust ?? 1) * q * q) / sc); ctx.rotate((g(4) - 0.5) * 9 * q); ctx.scale(fade, fade); ctx.translate(-mx, -my);
            ctx.save(); ctx.beginPath(); pts.forEach(([X, Y], z) => z ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y)); ctx.closePath(); ctx.clip(); ctx.drawImage(w.paper, -w.W / 2, -w.H / 2); ctx.drawImage(g(5) < 0.6 * (o.colour ?? 1) ? w.col : w.ink, -w.W / 2, -w.H / 2); ctx.restore();
          }
        }
      });
    });
    ctx.setTransform(base);
  }
  window.WarLetters = { draw };
})();
