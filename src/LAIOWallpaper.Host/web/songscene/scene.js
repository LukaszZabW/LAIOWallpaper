// The war scene: draws a plan (plan.js) at any moment. draw(ctx, W, H, ms) keeps nothing from frame to frame but
// pictures of things it would draw the same again. Drawn things move on twelves, as in animation, and their lines
// breathe between three drawings; the camera, words and debris move every frame.
(() => {
  const { blast, dive, skull, debris, rush, muzzle, rnd, fract, clamp, out, expo, TAU } = WarBlast, I = WarInk, P = WarProps;
  const twelve = s => Math.floor(s * 12 + 1e-6) / 12;
  const PALS = ["blossom", "jade", "violet", "crimson", "ember"], SHOTS = ["scarlet", "gold", "leaf", "teal", "cobalt", "violet", "blossom", "ember"];

  function create(plan) {
    let gl = WarGL(), grain = null, keptFor = null;
    const soft = (c, name, k, p) => { if (gl?.gl.isContextLost()) gl = WarGL(); if (!gl) { if (name === "sky") { c.fillStyle = p.hi || "#E8C98A"; c.fillRect(-40, -24, 2000, 1128); } return; } const w = Math.max(64, Math.round(1920 * k * api.quality)), h = Math.max(36, Math.round(1080 * k * api.quality)); c.drawImage(gl.pass(name, w, h, p), -40, -24, 2000, 1128); };
    // A picture of something drawn round its origin (box: left, top, right, bottom), kept while `key` stays the same, at
    // the size it shows at; stamped at the origin. seed: its hand (the wobble of its lines); worn: dry-brush wear (0-1).
    const kept = new Map();
    const stamp = (c, name, key, box, seed, worn, f) => {
      const m = c.getTransform(), k = Math.hypot(m.a, m.b), kq = Math.ceil(k * 12) / 12, w = Math.ceil((box[2] - box[0]) * kq), h = Math.ceil((box[3] - box[1]) * kq); let p = kept.get(name);
      if (!p) { const cv = document.createElement("canvas"); kept.set(name, p = { cv, x: cv.getContext("2d") }); }
      if (p.key !== key || p.kq !== kq) {
        if (p.cv.width !== w || p.cv.height !== h) { p.cv.width = w; p.cv.height = h; } else { p.x.setTransform(1, 0, 0, 1, 0, 0); p.x.clearRect(0, 0, w, h); }
        p.x.setTransform(kq, 0, 0, kq, -box[0] * kq, -box[1] * kq); I.begin(seed); f(p.x); if (worn) I.wear(p.x, box, Math.floor(seed / 3) + 7, worn); p.key = key; p.kq = kq;
      }
      c.drawImage(p.cv, box[0], box[1], w / kq, h / kq);
    };
    const at = (c, x, y, k, f, r = 0, flip = 1) => { c.save(); c.translate(x, y); if (r) c.rotate(r); c.scale(k * flip, k); f(); c.restore(); };
    const haze = (c, y0, y1, rgb, a) => { const g = c.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, `rgba(${rgb},0)`); g.addColorStop(1, `rgba(${rgb},${a})`); c.fillStyle = g; c.fillRect(-60, y0, 2040, 1140 - y0); };
    const chimney = (c, x, y, j, warm) => at(c, x, y, 24 + j * 9, () => { c.rotate(j); c.fillStyle = (warm ? ["#5B4A34", "#7B6542", "#93794E"] : ["#6B6A70", "#86858B", "#9F9EA4"])[j % 3]; c.fill(WarBlast.PUFFS[j % 14]); c.translate(-0.2, -0.2); c.scale(0.7, 0.7); c.fillStyle = (warm ? ["#A58A5C", "#BDA06B", "#CDB27E"] : ["#A9A8AE", "#BEBDC2", "#D2D1D5"])[j % 3]; c.fill(WarBlast.PUFFS[(j + 3) % 14]); });
    const birds = (c, n, a, t, seed, y0, y1, k = 1) => { for (let i = 0; i < n; i++) { const h = q => rnd(seed, i, q); I.begin(seed + i + Math.floor(t * 12) % 5, 1); at(c, 1990 - ((h(1) * 2100 + a * (110 + 70 * h(2))) % 2160), y0 + (y1 - y0) * h(3) - 30 * Math.sin(a * 0.7 + i), k * (0.45 + 0.6 * h(5)), () => I.bird(c, t * (10 + 4 * h(4)) + i * 2)); } };
    const tracers = (c, S, s) => { for (let i = 0; i < 9 * (S.to - S.from); i++) { const h = q => rnd(S.seed + 4, i, q), t0 = S.from + (S.to - S.from) * h(1), a = s - t0; if (a < 0 || a > 0.28) continue; const left = h(2) < 0.35, y = 560 + 250 * h(3), x = left ? 2000 - a * 9000 : -100 + a * 9000, l = 260 * (left ? 1 : -1), dy = (h(4) - 0.5) * 60; I.begin(i, 1); I.line(c, [[x, y], [x + l, y - dy]], "#C8371F", 9); I.line(c, [[x, y], [x + l * 0.8, y - dy * 0.8]], "#FFE9A0", 4); } };

    // The sea from above; with hits, the ships' lot gets worse.
    function sea(c, S, s, t, b) {
      const a = s - S.from, mid = (S.to - S.from) / 2;
      soft(c, "sky", 0.3, { t: s, seed: S.seed, A: [1.5, 0.34, 0.05, 0.26], lo: "#B4B8BF", hi: "#FFFFFF" });
      if (!S.loud) soft(c, "smoke", 0.2, { t: s, seed: S.seed, A: [0.95, 0.95, 0.34 + 0.02 * a, 0.75], B: [0.55 + 0.1 * (S.seed % 7), 0.35, 0.7, 0.05] });
      for (let i = 0; i < 330; i++) { const h = q => rnd(11, i, q), d = h(2), x = ((h(1) * 2200 + t * 26 * (0.5 + d)) % 2200) - 140, y = 40 + d * 1060, l = (26 + 120 * h(3)) * (0.45 + d), g = Math.sin(t * 1.6 + h(4) * 9); I.stroke(c, x, y, x + l, y - l * 0.34, (0.8 + 3.2 * h(5)) * (0.4 + d), -4 * g, h(6) < 0.55 ? `rgba(48,50,60,${0.16 + 0.42 * h(7)})` : "rgba(255,255,255,.95)"); }
      const ships = [[430, 210, 0.62], [820, 150, 0.5], [1240, 250, 0.72], [700, 390, 0.86], [1650, 170, 0.56], [1130, 560, 1.12], [1660, 760, 1.55]];
      const spots = [[1440, 330, 170], [1000, 340, 215], [1690, 430, 380], [830, 600, 190], [1330, 850, 330], [1240, 180, 160], [1780, 900, 380]];
      const things = ships.map((p, i) => ({ y: p[1], f: () => at(c, p[0] - (a - mid) * 16 * p[2], p[1] + 1.5 * Math.sin(t * 1.3 + i), p[2], () => { I.wake(c, t + i); stamp(c, `ship${i}${b}`, 1, [-150, -104, 132, 50], i * 3 + b, 0.55, x => I.shipHigh(x, 0, i)); }) }));
      S.hits.slice(0, 9).forEach((h0, i) => {
        const [x, y, r] = spots[(i + S.seed) % spots.length], q = s - h0; if (i > 6) return;
        // something dark comes up under the water just before it goes off
        if (i && q > -0.32 && q < 0.2) things.push({ y: -999 + i, f: () => { const u = out((q + 0.32) / 0.32); c.fillStyle = `rgba(58,66,82,${0.5 * u * (1 - clamp(q / 0.2))})`; for (const k of [1, 0.66]) { c.beginPath(); c.ellipse(x, y + r * 0.35, r * 0.72 * u * k, r * 0.31 * u * k, 0, 0, TAU); c.fill(); } } });
        if (q < 0) return;
        things.push({ y: y + 5, f: () => { for (let k = 0; k < 3; k++) { const e = out((q - k * 0.12) / 1.4); if (e <= 0) continue; c.beginPath(); c.ellipse(x, y + r * 0.35, r * (0.7 + 1.1 * e), r * (0.3 + 0.48 * e), 0, 0, TAU); c.strokeStyle = k % 2 ? "rgba(40,42,52,.55)" : "#fff"; c.lineWidth = 12 * (1 - e) + 1; c.stroke(); } blast(c, x, y + r * 0.35, r, (q), { pal: PALS[(i + S.seed) % 5], seed: S.seed + i, shape: "dome", n: Math.round(150 + r * 0.5), life: 5, torn: 0.5 }); debris(c, x, y, q, { n: 46, seed: i, v: r * 6, g: r * 4, r: r * 0.1, life: 1.5, dir: -1.57, spread: 2.6 }); } });
      });
      things.sort((p, q) => p.y - q.y).forEach(q => q.f());
      if (!S.loud) haze(c, -200, 1400, "246,246,248", 0.25);
    }
    // The harbour: quiet with a ship at anchor, or a broadside and the sky in bloom.
    function harbour(c, S, s, t, b) {
      const a = s - S.from, mid = (S.to - S.from) / 2, big = S.to - S.from > 3 ? S.hits[Math.min(1, S.hits.length - 1)] : S.from - 0.12;
      soft(c, "sky", 0.4, { t: s, seed: S.seed, A: [0.18, 1, 0.05, 0.5], lo: S.loud ? "#A97F3C" : "#B29A6C", hi: "#FFF6D6" });
      if (!S.loud) soft(c, "smoke", 0.22, { t: s, seed: S.seed, A: [0.8, 0.62, 0.36 + 0.025 * a, 0.6], B: [0.02, 0.22, 0.75, 0.05] });
      for (let j = 0; j < 9; j++) { chimney(c, 1312 - 30 * j - (a - mid) * 10, 470 - j * 34 - 5 * Math.sin(t * 0.5 + j), j, true); if (S.loud) chimney(c, 1246 - 26 * j - (a - mid) * 10, 478 - j * 30, j + 1, true); }
      if (S.loud) blast(c, 1560, 850, 640, (s - big), { pal: BAY[S.chorus % 3], seed: S.seed, shape: "dome", n: 380, life: 12, slow: 1.7, torn: 0.35 });
      const fire = [S.hits[0], S.hits[2], S.hits[3]], rec = fire.map(f => (s > f ? Math.round(8 * Math.exp(-(twelve(s - f)) * 5)) / 8 : 0));
      at(c, 1245 - (a - mid) * 10, 846 + 3 * Math.sin(t * 1.4), 0.92, () => { stamp(c, `warship${b}`, rec.join(), [-520, -450, 480, 24], 60 + b, 0.9, x => I.warship(x, 0, rec)); I.MUZZLES.forEach(([x, y], i) => muzzle(c, x, y, i < 2 ? Math.PI + 0.2 : -0.2, 70, (s - fire[i]), i + 1)); });
      if (S.loud) debris(c, 1560, 800, s - big, { n: 110, seed: 4, v: 1500, g: 900, r: 26, life: 2.2, dir: -1.7, spread: 2.8, floor: 900 });
      I.waves(c, 1920, 1080, 838, t, 3, ["#D9CDB2", "#B9A985", "#6A5C46", "#2C2621", "#17151A"]);
      at(c, -20, 960, 1.05, () => stamp(c, `harbour${b}`, 1, [-70, -372, 720, 50], 80 + b, 0.9, x => I.harbour(x, 0)));
      if (!S.loud) birds(c, 7, a, t, S.seed, 380, 640, 0.6);
    }
    const BLOOM = ["blossom", "crimson", "cobalt", "violet", "scarlet", "teal"], BAY = ["blossom", "crimson", "violet"];
    // the smoke flown through: the colour of the blast it leads to, and one that goes with it
    const smokeOf = S => { const q = plan.shots[plan.shots.indexOf(S) + 1], p = q?.kind === "bloom" ? BLOOM[q.nth % 6] : q?.kind === "harbour" ? BAY[q.chorus % 3] : q?.kind === "sea" ? "teal" : q?.kind === "rain" ? "violet" : q?.kind === "skull" ? "crimson" : q?.kind === "dome" ? "jade" : "gold"; return [p, { blossom: "gold", crimson: "blossom", scarlet: "blossom", cobalt: "teal", violet: "blossom", teal: "cobalt", jade: "gold", gold: "blossom" }[p]]; };
    let bare = false; // (a burst without its puffs, which fly on over the next shot)
    const DRAW = {
      sea, fleet: sea, harbour, haven: harbour,
      // Through the smoke of a blast: paper-white light ahead, ink lines rushing out of it, puffs flying past.
      burst(c, S, s, t) {
        const a = s - S.from; soft(c, "sky", 0.3, { t: s, seed: S.seed, A: [0.5, 0.8, 0.05, 0.3], lo: "#C9C7CC", hi: "#FFFFFF" });
        c.fillStyle = "#1B1A1F"; const f = Math.floor(t * 12); for (let i = 0; i < 54; i++) { const h = q => rnd(S.seed + f % 4, i, q), g = (i + h(1)) / 54 * TAU, r0 = 210 + 330 * h(2), w = 0.004 + 0.012 * h(3) * h(3), C = Math.cos, Z = Math.sin; c.globalAlpha = 0.3 + 0.5 * h(4); c.beginPath(); c.moveTo(960 + C(g) * r0 * 1.2, 560 + Z(g) * r0); c.lineTo(960 + C(g - w) * 1500, 560 + Z(g - w) * 1300); c.lineTo(960 + C(g + w) * 1500, 560 + Z(g + w) * 1300); c.fill(); } c.globalAlpha = 1;
        if (!bare) { dive(c, 960, 560, a, { pals: smokeOf(S), seed: S.seed }); rush(c, 960, 560, a, 40, S.seed, 1000); }
      },
      tanks(c, S, s, t, b) {
        const a = s - S.from, mid = (S.to - S.from) / 2, H = S.hits;
        soft(c, "sky", 0.4, { t: s, seed: S.seed, A: [0.3, 1, 0.07, 0.5], lo: "#9D99A1", hi: "#FFFDFB" });
        blast(c, 1330, 800, 640, (a + 0.6), { pal: ["crimson", "violet", "ember"][S.chorus % 3], seed: S.seed, shape: "dome", n: 400, life: 14, slow: 3, torn: 0.3 });
        const far = x => 742 + 26 * Math.sin(x / 210) + 14 * Math.sin(x / 77);
        H.forEach((h0, i) => { const x = [300, 620, 150, 820, 480][i % 5], r = [150, 190, 230, 170, 140][i % 5], q = s - h0 - 0.45; blast(c, x, far(x) + 20, r, (q), { pal: PALS[(i + S.seed) % 5], seed: S.seed + i, shape: "dome", n: 110, life: 2.6, torn: 0.55 }); debris(c, x, far(x), q, { n: 40, seed: i + 30, v: 900, g: 900, r: 15, life: 1.4, dir: -1.57, spread: 1.7 }); });
        I.ground(c, 1920, 1080, far, 4, "#77747C", "#D8D4D6");
        const near = x => 930 - 40 * Math.sin((x + 200) / 520) + 12 * Math.sin(x / 90), midG = x => 838 + 30 * Math.sin((x + 90) / 330);
        const roll = (n, sc, x0, v, g, fires, seed) => { const x = x0 + (a - mid) * v, y = g(x) + 12, sl = Math.atan2(g(x + 120) - g(x - 120), 240), f = Math.max(...fires.filter(q => q <= s), -9), rec = Math.exp(-(s - f) * 6), aim = 0.06 + 0.02 * n, tt = twelve(a); at(c, x - rec * 9 * sc, y + 2.5 * Math.sin(t * 26), sc, () => { stamp(c, `tank${n}`, tt, [-440, -430, 320, 26], 90 + n * 3 + b, 0.85, z => I.tank(z, tt * v / sc + 900, Math.exp(-twelve(s - f) * 6), aim, seed)); const [mx, my] = I.muzzleOf(aim); fires.forEach((q, i) => muzzle(c, mx, my, -aim, 92, (s - q), seed + i)); }, sl - rec * 0.02); };
        roll(0, 0.44, 1560, 34, midG, H.filter((_, i) => i % 3 === 1), 3); roll(1, 0.52, 1070, 40, midG, H.filter((_, i) => i % 3 === 2), 5);
        I.ground(c, 1920, 1080, midG, 7, "#3D3B42", "#B9B5B9");
        roll(2, 1.12, 720, 58, near, H, 2);
        I.ground(c, 1920, 1080, near, 12); tracers(c, S, s);
        c.save(); c.translate(-a * 34, 0); I.begin(6 + b); I.wire(c, 2450, 1060, 6); c.restore();
      },
      // Riflemen along the lip of a trench, far off on the left, close by on the right. Each hit is one shot, down the line
      // towards us: its colour splashes out of the muzzle and swells into a cloud there, and a streak of the same colour
      // leaves along the barrel, out of the picture.
      volley(c, S, s, t, b) {
        const a = s - S.from, few = Math.min(8, S.hits.length), gun = i => few === 8 ? i % 8 : few < 2 ? 5 : Math.round(1 + (i % few) * 6 / (few - 1)), [mx, my] = I.muzzleOfRifle(), dx = Math.cos(I.AIM), dy = -Math.sin(I.AIM);
        soft(c, "sky", 0.4, { t: s, seed: S.seed, A: [0.1, 0.85, 0.05, 0.4], lo: "#A9ADB5", hi: "#FFFFFF" });
        soft(c, "smoke", 0.22, { t: s, seed: S.seed, A: [0.5, 0.8, 0.5, 0.35], B: [0.55, 0.2, 0.7, 0.05] });
        // the sky first: a band of colour where each shot went
        S.hits.forEach((h, n) => { const g = gun(n); if (s < h) return; let x = 30; for (let i = 0; i < g; i++) x += 262 * 0.40 * Math.pow(3.3, i / 7); const k = 0.40 * Math.pow(3.3, g / 7), y = 962 + 104 * (k - 0.4) / 0.92; WarBlast.trail(c, x + mx * k, y + my * k, -I.AIM, s - h, { pal: SHOTS[n % 8], seed: S.seed + n, life: S.calm ? 9 : 3.5, w: S.calm ? 70 : 46 }); });
        for (let i = 0, x = 30; i < 8; i++) {
          const k = 0.40 * Math.pow(3.3, i / 7), y = 962 + 104 * (k - 0.4) / 0.92, X = x, fx = X + mx * k, fy = y + my * k, mine = []; x += 262 * k;
          let last = -9; S.hits.forEach((h, n) => { if (gun(n) === i && s >= h) { last = h; mine.push([n, s - h]); } }); const q = s - last, rec = Math.round(8 * Math.min(1, q / 0.03) * Math.exp(-Math.max(0, q - 0.03) * 7)) / 8, g = Math.round(26 + 70 * Math.pow(1 - i / 7, 1.4));
          at(c, X, y, k, () => { stamp(c, `man${i}${b}`, rec, [-150, -400, 340, 70], 210 + i * 3 + b, i > 3 ? 0.7 : 0.3, z => I.rifleman(z, rec, i)); I.begin(300 + i * 3 + b); c.fillStyle = "#1A191E"; c.fillRect(-150, 34, 460, 400); c.translate(-90, 0); I.bags(c, 60, 34, i + 8); });
          if (i < 5) haze(c, y - 330 * k, y + 60, "236,237,241", 0.36 - 0.06 * i);
          for (const [n, q] of mine) {
            const pal = SHOTS[n % 8], set = WarBlast.PAL[pal].sets[0], R = (90 + 350 * Math.pow(k, 1.35)) * (0.94 + 0.16 * rnd(S.seed + n, i, 1)) * (1 + 0.32 * out(q / 9)); // near ones tower over the line and out of the picture
            // colour running down out of the cloud
            if (q > 0.18) for (let j = 0; j < 4; j++) { const d = v => rnd(S.seed + n * 7, j, v), l = R * (0.3 + 0.6 * d(1)) * out((q - 0.18 - 0.3 * d(2)) / 1.6), px = fx + dx * R * 0.62 + (j - 1.5) * R * 0.30 + 20 * k * (d(3) - 0.5), py = fy + dy * R * 0.62 + R * 0.4; if (l < 4) continue; I.stroke(c, px, py, px + R * 0.16 * (d(4) - 0.5) + 7 * k * Math.sin(q * 1.5 + j), py + l + R * 0.2, (6 + 9 * d(5)) * k, 0, set[d(6) < 0.5 ? 0 : 1]); }
            WarBlast.shot(c, fx, fy, -I.AIM, R, q, { pal, seed: S.seed + n, life: S.calm ? 12 : 5, w: 9 * k + 2 });
          }
        }
      },
      // One blast fills the picture, and the camera moves into it once, slowly, without turning back.
      bloom(c, S, s, t, b) {
        const a = s - S.from, len = Math.max(0.5, S.to - S.from), u = clamp(a / len), zoom = 1 + Math.min(0.5, 0.18 * len) * u * u * (3 - 2 * u), pal = BLOOM[S.nth % 6];
        soft(c, "sky", 0.4, { t: s, seed: S.seed, A: [0.2, 1, 0.06, 0.45], lo: "#ABA9AF", hi: "#FFFFFF" });
        c.save(); c.translate(1290, 560); c.scale(zoom, zoom); c.translate(-1290, -560);
        blast(c, 420, 1000, 330, (a + 0.02), { pal, seed: S.seed + 5, shape: "dome", n: 150, life: 9, torn: 0.4 }); blast(c, 1290, 1060, 760, (a + 0.1), { pal, seed: S.seed, shape: "dome", n: 380, life: 12, slow: 0.9, torn: 0.35 });
        debris(c, 1290, 900, a, { n: 90, seed: S.seed, v: 1700, g: 800, r: 24, life: 2, dir: -1.57, spread: 2.9 });
        { const g = x => 985 + 14 * Math.sin(x / 110); I.ground(c, 1920, 1080, g, 41, "#232228", "#D9D5DA"); I.begin(320 + b); I.line(c, [[230, 1000], [238, 250]], "#1A191E", 22); I.line(c, [[120, 330], [360, 318]], "#1A191E", 13); I.line(c, [[238, 300], [-60, 360]], "#1A191E", 4); I.line(c, [[352, 318], [900, 420], [1980, 330]], "#1A191E", 4); }
        c.restore();
      },
      // The airship up close, birds round it.
      airship(c, S, s, t, b) {
        const a = s - S.from, mid = (S.to - S.from) / 2;
        soft(c, "sky", 0.4, { t: s, seed: S.seed, A: [0.1, 0.9, 0.05, 0.4], lo: "#B2B7BF", hi: "#FFFFFF" });
        soft(c, "smoke", 0.26, { t: s, seed: S.seed, A: [0.9, 0.9, 0.5 + 0.02 * a, 0.7], B: [0.3, 0.45, 0.6, 0.05] });
        at(c, 1010 + (a - mid) * 22, 330 + 7 * Math.sin(t * 0.8), 1.12, () => { stamp(c, `airship${b}`, 1, [-870, -235, 780, 300], 120 + b, 0.9, x => I.airship(x, 0, 5)); I.airship(c, t, 5, "props"); }, -0.07);
        birds(c, 22, a + 9, t, S.seed, 420, 980, 1.25);
      },
      march(c, S, s, t, b) {
        const a = s - S.from, mid = (S.to - S.from) / 2;
        soft(c, "sky", 0.4, { t: s, seed: S.seed, A: [0.12, 0.9, 0.06, 0.46], lo: "#A3A8B0", hi: "#FFFFFF" });
        soft(c, "smoke", 0.22, { t: s, seed: S.seed, A: [0.78, 0.70, 0.58 + a * 0.02, 0.9], B: [0.1 * (S.seed % 10), 0.4, 0.7, 0.06] });
        at(c, 1420 + (a - mid) * 10, 215 + 5 * Math.sin(t * 0.9), 0.48, () => { stamp(c, `airship${b}`, 1, [-870, -235, 780, 300], 120 + b, 0.8, x => I.airship(x, 0, 5)); I.airship(c, t, 5, "props"); }, -0.045);
        birds(c, 12, a + 9, t, S.seed, 380, 600);
        // rows come out of the haze: the nearest dark against it, faces in the helmets' shadow
        const step = 0.52, row = (gap, y, sc, tone, v, off) => { const first = Math.floor((a * v - 300 * sc) / gap); for (let i = first; i * gap - a * v < 1920 + 300 * sc; i++) { const j = ((i % 3) + 3) % 3; at(c, i * gap + 16 * rnd(off, i + 500, 1) - a * v, y + 9 * rnd(off, i + 500, 2), sc * (0.97 + 0.06 * rnd(off, i + 500, 3)), () => stamp(c, `row${off} ${j}`, t, [-130, -580, 180, 30], 140 + off * 9 + j * 3 + b, sc > 0.8 ? 0.8 : 0, x => I.soldier(x, Math.PI * twelve(s) / step + j * 0.16 + off, j, tone))); } };
        haze(c, 620, 860, "245,244,246", 0.8);
        row(92, 850, 0.46, ["#C9C8CD", "#BAB9BF", "#A9A8AF", "#B2B1B8"], 40, 0); haze(c, 600, 900, "240,239,243", 0.62);
        row(168, 985, 0.80, ["#9C9BA2", "#85848C", "#6A6971", "#6F6E76"], 66, 1); haze(c, 640, 1040, "232,231,236", 0.62);
        row(300, 1180, 1.22, ["#66656D", "#514F57", "#3E3D45", "#34333A"], 104, 2); haze(c, 760, 1090, "226,225,231", 0.86);
      },
      sky(c, S, s, t, b) {
        const a = s - S.from, mid = (S.to - S.from) / 2, hue = 0.13 * (S.seed % 8);
        soft(c, "sky", 0.4, { t: s, seed: S.seed, A: [0.02, 0.85, 0.05, 0.36], lo: "#B4B9C1", hi: "#FFFFFF" });
        at(c, 1500 - (a - mid) * 14, 250, 0.26, () => { stamp(c, `airship${b}`, 1, [-870, -235, 780, 300], 120 + b, 0.8, x => I.airship(x, 0, 5)); }, 0.03, -1);
        soft(c, "smoke", 0.28, { t: s, seed: S.seed, A: [0.16, 0.86, 0.34 + 0.045 * Math.min(a, 14), 0.95], B: [hue, 0.55, 0.55, 0.05] });
        soft(c, "smoke", 0.28, { t: s + 40, seed: S.seed + 3, A: [0.9, 0.12, 0.30 + 0.045 * Math.min(a, 14), 0.95], B: [hue + 0.4, 0.55, 0.55, 0.05] });
        birds(c, 9, a, t, S.seed, 220, 760, 0.8);
      },
      rain(c, S, s, t, b) {
        const a = s - S.from;
        soft(c, "sky", 0.4, { t: s * 0.6, seed: S.seed, A: [0.1, 0.7, 0.04, 0.34], lo: "#C6CAD0", hi: "#FFFFFF" });
        soft(c, "smoke", 0.26, { t: s, seed: S.seed, A: [0.70, 0.45, Math.min(1.1, 0.42 + a * 0.08), 1.0], B: [0.09 * (S.seed % 11), 0.85, 0.62, 0.05] });
        soft(c, "run", 0.4, { t: s, seed: S.seed, A: [Math.min(1.7, 0.15 + a * 0.22), 0.95, 0.35, 0] });
        const g = x => 930 - 70 * Math.exp(-Math.pow((x - 1420) / 380, 2)) + 10 * Math.sin(x / 120), box = [-112, -440, 112, 30]; haze(c, 760, 1000, "250,249,250", 0.7);
        [[180, 0.3], [470, 0.42], [860, 0.34], [1130, 0.5], [1760, 0.44]].forEach(([x, k], i) => { c.globalAlpha = 0.5; at(c, x, g(x) + 4, k, () => stamp(c, `far${i}${b}`, 1, box, 170 + b, 0.5, z => I.grave(z, 0)), 0, i % 2 ? -1 : 1); c.globalAlpha = 1; });
        I.ground(c, 1920, 1080, g, 31, "#232228", "#D9D5DA"); at(c, 1420, g(1420) + 14, 1.25, () => stamp(c, `grave${b}`, t, box, 180 + b, 0.9, z => I.grave(z, t)));
        for (let i = 0; i < 120; i++) { const h = q => rnd(90, i, q), v = 1500 + 900 * h(2), y = (h(1) * 1300 + s * v) % 1300 - 110, x = h(3) * 2000 - y * 0.06, l = 40 + 60 * h(4); c.strokeStyle = h(5) < 0.3 ? ["#E05078", "#46B68C", "#4C94D6", "#F29A4C", "#8A62CC"][i % 5] : "rgba(255,255,255,.85)"; c.lineWidth = 1 + 1.8 * h(6); c.beginPath(); c.moveTo(x, y); c.lineTo(x - l * 0.06, y + l); c.stroke(); }
      },
    };
    // More of the opening's pictures.
    // A kept picture (stamp) broken up `q` s after it was hit at hx, hy: the pieces nearest go first, the rest comes down.
    function crumble(c, name, box, q, seed, hx, hy, floor) {
      const p = kept.get(name); if (!p) return; const NX = 5, NY = 13, w = box[2] - box[0], h = box[3] - box[1], v = (i, j) => [box[0] + w * (i + (i > 0 && i < NX ? 0.75 * (rnd(seed, i * 40 + j, 1) - 0.5) : 0)) / NX, box[1] + h * (j + (j > 0 && j < NY ? 0.75 * (rnd(seed, i * 40 + j, 2) - 0.5) : 0)) / NY];
      for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) for (let half = 0; half < 2; half++) {
        const A = v(i, j), B = v(i + 1, j), C = v(i + 1, j + 1), D = v(i, j + 1), T = half ? [A, C, D] : [A, B, C], mx = (T[0][0] + T[1][0] + T[2][0]) / 3, my = (T[0][1] + T[1][1] + T[2][1]) / 3, g = k => rnd(seed + 7, (j * NX + i) * 2 + half, k), far = Math.hypot(mx - hx, my - hy), a = q - far / 2100 - 0.06 * g(1);
        let x = 0, y = 0, r = 0; if (a > 0) { const near = Math.exp(-far / 260); x = ((mx - hx) * 1.5 + 420 * (g(2) - 0.5)) * a * (0.4 + near); y = (-(420 * near + 120 * g(3))) * a + 1050 * a * a; r = (g(4) - 0.5) * 7 * a; if (my + y > floor) continue; }
        c.save(); c.translate(mx + x, my + y); c.rotate(r); c.translate(-mx, -my); c.beginPath(); T.forEach(([tx, ty], k) => { const ex = tx + (tx - mx) * 0.02, ey = ty + (ty - my) * 0.02; c[k ? "lineTo" : "moveTo"](ex, ey); }); c.closePath(); c.clip(); c.drawImage(p.cv, box[0], box[1], w, h); c.restore();
      }
    }
    Object.assign(DRAW, {
      // Stone soldiers over a town; on each of the first four hits one goes to pieces.
      statues(c, S, s, t, b) {
        const a = s - S.from, mid = (S.to - S.from) / 2;
        soft(c, "sky", 0.4, { t: s, seed: S.seed, A: [0.15, 0.8, 0.05, 0.4], lo: "#A79DB2", hi: "#FFFBFF" });
        soft(c, "smoke", 0.24, { t: s, seed: S.seed, A: [0.75, 0.75, 0.5 + 0.02 * a, 0.6], B: [0.82, 0.3, 0.7, 0.05] });
        c.save(); c.translate(-(a - mid) * 6, 0); stamp(c, "town", 1, [-80, 560, 2000, 1000], 400, 0, x => { for (let i = 0; i < 15; i++) { const h = q => rnd(402, i, q), l = -60 + i * 138, w = 120 + 60 * h(1), y = 800 - 130 * h(2), r = 50 + 50 * h(3); I.poly(x, [[l, 990], [l, y], [l + w, y], [l + w, 990]], h(4) < 0.5 ? "#D3D0D8" : "#C6C3CD", "#8F8C98", 3); I.poly(x, [[l - 10, y + 4], [l + w * 0.3, y - r], [l + w * 0.7, y - r], [l + w + 10, y + 4]], "#A9A6B2", "#8F8C98", 3); for (let k = 0; k < 6; k++) I.poly(x, [[l + 16 + (k % 3) * 38, y + 22 + (k > 2) * 60], [l + 32 + (k % 3) * 38, y + 22 + (k > 2) * 60], [l + 32 + (k % 3) * 38, y + 54 + (k > 2) * 60], [l + 16 + (k % 3) * 38, y + 54 + (k > 2) * 60]], "#8F8C98"); } }); c.restore();
        haze(c, 620, 1000, "244,240,247", 0.75); birds(c, 7, a, t, S.seed, 180, 480, 0.6);
        const g = x => 985 + 12 * Math.sin(x / 130), box = P.STATUE; let n = 0;
        for (const [x, k, i, flip] of [[250, 0.56, 3, -1], [1010, 0.80, 1, 1], [1690, 0.92, 2, -1], [1350, 1.14, 0, 1]]) {
          const h = S.hits[i] ?? 1e9, q = s - h, name = `statue${i}`; n++; const px = x - (a - mid) * 9 * k, py = g(x) + 26 * k;
          // (one picture each, so they never breathe: they are stone)
          at(c, px, py, k, () => { if (q < 0) stamp(c, name, 1, box, 410 + i * 3, 0.9, z => P.statue(z, i)); else { if (!kept.get(name)) { c.save(); c.beginPath(); c.rect(0, 0, 0, 0); c.clip(); stamp(c, name, 1, box, 410 + i * 3, 0.9, z => P.statue(z, i)); c.restore(); } crumble(c, name, box, q, S.seed + i, -30, -430, 60); } }, 0, flip);
          blast(c, px, py - 430 * k, 150 * k, q, { pal: "soot", seed: S.seed + i, shape: "ball", n: 70, life: 0.9, slow: 0.8, torn: 0.6 }); debris(c, px, py - 430 * k, q, { n: 46, seed: i + 60, v: 1000 * k, g: 1300, r: 17 * k, life: 1.6, col: i % 2 ? "#3A393F" : "#77757D" });
          blast(c, px, py, 190 * k, q - 0.42, { pal: "soot", seed: S.seed + i + 9, shape: "dome", n: 80, life: 2, slow: 1.4, torn: 0.3 });
        }
        S.hits.slice(4).forEach((h, i) => blast(c, 200 + 1600 * rnd(S.seed, i, 5), 1010, 170, s - h, { pal: PALS[(i + S.nth) % 5], seed: S.seed + 40 + i, shape: "dome", n: 100, life: 3, torn: 0.5 }));
        I.ground(c, 1920, 1080, g, 43, "#232228", "#D9D5DA");
      },
      // A wall of Titans coming on through their own steam, a step on every hit: the first time the picture hangs upside
      // down, the next time it stands, and so on.
      titans(c, S, s, t, b) {
        const a = s - S.from, over = S.nth % 2 === 0, beat = S.beat * 2, ph = Math.PI * (twelve(a) / beat + 0.5);
        soft(c, "sky", 0.4, { t: s, seed: S.seed, A: [0.15, 0.8, 0.05, 0.4], lo: "#A9BCC0", hi: "#FFFFFF" });
        soft(c, "smoke", 0.24, { t: s, seed: S.seed, A: [0.25, 0.7, 0.6, 0.75], B: [0.42, 0.25, 0.7, 0.05] }); soft(c, "smoke", 0.24, { t: s + 20, seed: S.seed + 2, A: [0.8, 0.3, 0.5, 0.7], B: [0.75, 0.25, 0.7, 0.05] });
        c.save(); if (over) { c.translate(1920, 1080); c.rotate(Math.PI); }
        const steam = (n, y, r, seed, dark, light, k) => { for (const back of [true, false]) for (let i = 0; i < n; i++) { const h = q => rnd(S.seed + seed, i, q), life = (h(1) + a * 0.35 * k) % 1, R = r * (0.5 + 0.7 * h(2)) * Math.sin(Math.PI * Math.min(1, 0.25 + life * 0.75)), x = -60 + 2040 * (i + h(3)) / n; at(c, x + 30 * a * (h(4) - 0.5), y - 190 * life * life * k, R * (back ? 1.07 : 1), () => { c.rotate(i + a * 0.3); c.fillStyle = back ? dark : h(5) < 0.3 ? "#DDE8E6" : light; c.fill(WarBlast.PUFFS[i % 14]); }); } };
        const row = (n, list, y, k, tone, worn) => list.forEach((x, i) => { const z = k * (1 + 0.022 * a), j = i % 2; at(c, 960 + (x - 960) * (1 + 0.022 * a), y + 14 * rnd(n, i, 4), z * (0.96 + 0.08 * rnd(n, i, 5)), () => stamp(c, `titan${n}${j}`, Math.round(twelve(a) * 12), P.TITAN, 520 + n * 9 + j * 3 + b, worn, q => P.titan(q, ph + j * Math.PI, j, tone))); });
        row(0, [90, 300, 500, 710, 905, 1110, 1310, 1520, 1720, 1900], 830, 0.40, ["#E4E8EA", "#D6DBDF", "#C6CCD2", "#B4BBC3"], 0); haze(c, 380, 900, "244,248,248", 0.8);
        row(1, S.wordy ? [20, 640, 880, 1420, 1930] : [20, 600, 1310, 1960], 945, 0.68, ["#EEF0F0", "#D2D6DA", "#A9AEB6", "#7C818B"], 0); steam(20, 900, 92, 31, "#A9BBBC", "#F4F8F7", 0.8); haze(c, 560, 1000, "242,247,247", 0.75);
        row(2, S.wordy ? [330, 1130, 1700] : [250, 960, 1660], 1105, 0.98, null, 0);
        steam(18, 1080, 150, 47, "#7F9496", "#FBFDFC", 1);
        c.restore(); birds(c, 9, a + 4, t, S.seed, over ? 640 : 120, over ? 1000 : 480, 0.7);
      },
      // A skull in the smoke over the horizon.
      skull(c, S, s) {
        const a = s - S.from;
        soft(c, "sky", 0.4, { t: s, seed: S.seed, A: [0.5, 0.9, 0.06, 0.4], lo: "#3B3035", hi: "#C9A69A" });
        blast(c, 1190, 1010, 720, a + 0.05, { pal: "crimson", seed: S.seed, shape: "dome", n: 260, life: 9, slow: 0.7, torn: 0.25 });
        skull(c, 1190, 520, 520 + 40 * a, a, { seed: 5, jaw: Math.min(0.9, (S.to - S.from) * 0.6) });
        // cloud lying round its foot
        for (const [dark, k] of [[true, 1.08], [false, 1]]) for (let i = 0; i < 40; i++) { const h = q => rnd(S.seed + 8, i, q), m = i % 2 ? 1 : -1, u = h(1), x = 1190 + m * (120 + 1150 * u) * out(a / 0.6 + 0.25), r = (70 + 80 * h(2)) * (1.15 - 0.55 * u); at(c, x, 1046 - r * 0.15 * h(3), r * k, () => { c.rotate(i + m * a * 0.4); c.fillStyle = dark ? "#5A1A2A" : ["#C98A8A", "#E3A9A4", "#A9566A"][i % 3]; c.fill(WarBlast.PUFFS[i % 14]); if (!dark) { c.rotate(-i - m * a * 0.4); c.translate(-0.12, -0.2); c.scale(0.74, 0.74); c.fillStyle = ["#F0CFC0", "#F8E4D2", "#D98A92"][i % 3]; c.fill(WarBlast.PUFFS[(i + 4) % 14]); } }); }
        debris(c, 1190, 900, a, { n: 70, seed: S.seed, v: 1700, g: 700, r: 22, life: 1.8, dir: -1.57, spread: 3 }); I.ground(c, 1920, 1080, x => 1046 + 9 * Math.sin(x / 90), 45, "#1A1418", "#C98F86");
      },
      // A dome of light over the plain, rings running round it.
      dome(c, S, s, t) {
        const a = s - S.from, x = 1230, y = 965, R = 650 * (0.10 + 0.90 * expo(a / 1.5)) * (1 + 0.045 * a), C = Math.cos, Z = Math.sin;
        soft(c, "sky", 0.4, { t: s, seed: S.seed, A: [0.5, 0.9, 0.08, 0.4], lo: "#4F655C", hi: "#CFE0D2" });
        const gl0 = c.createRadialGradient(x, y - R * 0.3, R * 0.7, x, y - R * 0.3, R * 1.9); gl0.addColorStop(0, "rgba(246,255,240,.95)"); gl0.addColorStop(1, "rgba(246,255,240,0)"); c.fillStyle = gl0; c.fillRect(-60, -60, 2040, 1200);
        const ring = (j, front) => { const e = out((a - j * 0.13) / 0.7); if (e <= 0) return; const up = R * [0.18, 0.52, 0.80][j], rx = R * [1.42, 1.18, 0.86][j] * e, ry = rx * 0.17, tilt = [0.05, -0.07, 0.04][j], turn = a * (1.4 + j * 0.5) + j * 2; for (const [w, col, o] of [[30, "#6E9484", 5], [22, "#FFFFFF", 0]]) { c.lineCap = "round"; c.strokeStyle = col; for (let k = 0; k < 24; k++) { const g0 = k / 24 * TAU, w0 = w * (0.35 + 0.65 * Math.abs(Z(g0 * 1.5 + turn))) * (R / 650) * (front ? 1 : 0.6); if ((Z(g0 + 0.13) > 0) !== front) continue; c.lineWidth = w0; c.beginPath(); c.ellipse(x, y - up + o, rx, ry, tilt, g0, g0 + TAU / 24); c.stroke(); } } };
        [0, 1, 2].forEach(j => ring(j, false));
        // the dome: flat light, a green shade round its right side, stains of colour high up in a band
        I.begin(500 + Math.floor(t * 12) % 3, 3); const round = k => Array.from({ length: 36 }, (_, i) => [x + C(i / 36 * TAU) * R * k, y + Z(i / 36 * TAU) * R * k]); I.poly(c, round(1), "#C3E2C8", "#4F6F63", 9);
        c.save(); c.beginPath(); c.arc(x, y, R * 0.985, 0, TAU); c.clip(); c.fillStyle = "#FBFFF4"; c.beginPath(); c.arc(x - R * 0.10, y - R * 0.05, R * 0.93, 0, TAU); c.fill();
        for (let i = 0; i < 40; i++) { const h = q => rnd(S.seed + 13, i >> 1, q), m = i % 2 ? 1 : -1, u = h(1) * 0.9, r = R * (0.10 + 0.14 * h(2)) * out(a / 0.5); at(c, x + m * u * R, y - R * (0.02 + 0.30 * h(3) * (1 - 0.5 * u)), r, () => { c.rotate(h(4) * 6); c.fillStyle = ["#D6EEDA", "#BFE3D6", "#E4DDF2"][i % 3]; c.fill(WarBlast.PUFFS[i % 14]); }); }
        for (let i = 0; i < 150; i++) { const h = q => rnd(S.seed + 12, i >> 1, q), m = i % 2 ? 1 : -1, low = i > 104, u = h(1) * (low ? 0.8 : 0.66), v = low ? -0.10 - 0.20 * h(2) * (1 - u) : -0.68 + 0.30 * h(2) * h(2) + 0.42 * u * u, r = R * (0.035 + (low ? 0.05 : 0.10) * h(3)) * out((a - 0.12 - 0.3 * h(4)) / 0.3); if (r < 1) continue; at(c, x + m * u * R, y + (v - 0.02 * Math.sin(a * 3 + i)) * R, r, () => { c.scale(m, 1); c.rotate(h(5) * 6); c.fillStyle = ["#2B3F73", "#7A55A6", "#4FA79C", "#C6567E", "#243A4C", "#9FD8C0"][Math.floor(h(6) * 6)]; c.fill(WarBlast.FLAKES[(i >> 1) % 12]); }); }
        c.restore(); [0, 1, 2].forEach(j => ring(j, true));
        // cloud driven out along the ground
        for (let i = 0; i < 44; i++) { const h = q => rnd(S.seed + 14, i, q), m = i % 2 ? 1 : -1, u = h(1), px = x + m * R * (0.35 + (0.75 + 0.5 * out(a / 1.2)) * u), r = (34 + 74 * h(2)) * (R / 650) * (1.25 - 0.6 * u); at(c, px, y + 8 - r * 0.25 * h(3), r, () => { c.rotate(i + m * a); c.fillStyle = "#5F8577"; c.fill(WarBlast.PUFFS[i % 14]); c.translate(-0.03, -0.05); c.scale(0.91, 0.91); c.fillStyle = h(4) < 0.4 ? "#D5EBD6" : "#F8FFF4"; c.fill(WarBlast.PUFFS[i % 14]); }); }
        I.ground(c, 1920, 1080, q => 985 + 10 * Math.sin(q / 100) - 14 * Math.exp(-Math.pow((q - 420) / 240, 2)), 47, "#1B2522", "#BFD8C8"); debris(c, x, y, a, { n: 80, seed: S.seed, v: 1500, g: 500, r: 17, life: 1.9, dir: -1.57, spread: 3.1, col: "#1B2522" });
        rush(c, x, y - R * 0.4, a, 16, S.seed, 900);
      },
      // A street in brown, seen askew; the second hit takes its tower down.
      tower(c, S, s, t, b) {
        const a = s - S.from, H = S.hits, hit = H[1] ?? S.from + (S.to - S.from) * 0.4, q = s - hit;
        soft(c, "sky", 0.4, { t: s, seed: S.seed, A: [0.8, 0.1, 0.06, 0.5], lo: "#C79A5B", hi: "#FFF4D2" });
        c.save(); c.translate(960, 540); c.rotate(-0.30 + 0.012 * a); c.translate(-960, -540); c.translate(-a * 14, 0);
        at(c, 420, 250, 1.05, () => stamp(c, "front1", 1, P.FRONT, 430, 0, z => P.front(z, 3)));
        blast(c, 1580, 620, 330, a, { pal: "sepia", seed: S.seed, shape: "ball", n: 170, life: 8, slow: 1.1, torn: 0.35 });
        c.fillStyle = "rgba(255,240,205,.35)"; c.fillRect(-600, -500, 3200, 1300);
        at(c, -260, 760, 1.3, () => stamp(c, "front2", 1, P.FRONT, 440, 0, z => P.front(z, 7)));
        blast(c, 1190, 560, 300, q, { pal: "sepia", seed: S.seed + 3, shape: "ball", n: 190, life: 6, slow: 0.9, torn: 0.45 });
        I.begin(450 + (q < 0 ? b : 0)); at(c, 1130, 930, 1.0, () => P.tower(c, q, S.seed));
        H.slice(2).forEach((h, i) => blast(c, [640, 1620, 900][i % 3], [640, 420, 300][i % 3], 260, s - h, { pal: "sepia", seed: S.seed + 20 + i, shape: "ball", n: 140, life: 5, torn: 0.45 }));
        debris(c, 1140, 620, q, { n: 90, seed: S.seed, v: 1700, g: 900, r: 20, life: 1.9, col: "#4B2D15" });
        blast(c, 1130, 1010, 420, q - 0.35, { pal: "sepia", seed: S.seed + 8, shape: "dome", n: 170, life: 6, slow: 1.4, torn: 0.3 });
        c.restore();
      },
      // The end: an open hand in the rain, colour running down behind it; every other bar a drop of it lands in the palm.
      hand(c, S, s, t, b) {
        const a = s - S.from, X = 1370, Y = 1010 + 5 * Math.sin(a * 0.7), K = 1.42, R = -0.20 + 0.012 * Math.sin(a * 0.5);
        soft(c, "sky", 0.4, { t: s * 0.6, seed: S.seed, A: [0.2, 0.7, 0.04, 0.34], lo: "#C3C6D0", hi: "#FFFFFF" });
        soft(c, "smoke", 0.26, { t: s, seed: S.seed, A: [0.85, 0.35, Math.min(1.1, 0.5 + a * 0.05), 1.0], B: [0.72, 0.5, 0.62, 0.05] }); soft(c, "smoke", 0.26, { t: s + 30, seed: S.seed + 4, A: [0.25, 0.75, Math.min(0.9, 0.35 + a * 0.05), 0.9], B: [0.38, 0.35, 0.6, 0.05] });
        soft(c, "run", 0.4, { t: s, seed: S.seed + 2, A: [Math.min(1.7, 0.1 + a * 0.16), 0.8, 0.35, 0] });
        at(c, X, Y, K, () => stamp(c, `hand${b}`, 1, P.HAND, 460 + b, 0.35, z => P.hand(z)), R);
        c.save(); c.globalCompositeOperation = "multiply"; c.globalAlpha = 0.55; soft(c, "smoke", 0.26, { t: s + 9, seed: S.seed + 7, A: [0.8, 0.5, 0.8, 0.8], B: [0.75, 0.6, 0.6, 0.05] }); c.restore();
        const every = S.beat * 8, n = Math.floor(a / every), px = X + Math.sin(-R) * -190 * K + 6, py = Y - 190 * K;
        for (let i = Math.max(0, n - 3); i <= n + 1; i++) { const h = S.from + (i + 0.5) * every, q = s - h, pal = SHOTS[(i * 3 + 3) % 8], col = WarBlast.PAL[pal].sets[0][1], ox = 44 * (rnd(S.seed, i, 1) - 0.5), oy = 50 * (rnd(S.seed, i, 2) - 0.5); if (q > -0.5 && q < 0) { const y = py + oy + q * 2100; I.stroke(c, px + ox, y - 74, px + ox, y, 9, 0, col); at(c, px + ox, y, 11, () => { c.fillStyle = col; c.beginPath(); c.arc(0, 0, 1, 0, TAU); c.fill(); }); } blast(c, px + ox, py + oy, 62, q, { pal, seed: S.seed + i, shape: "flat", n: 46, life: 4, slow: 1.2, torn: 0.6 }); }
        for (let i = 0; i < 120; i++) { const h = q => rnd(91, i, q), v = 1500 + 900 * h(2), y = (h(1) * 1300 + s * v) % 1300 - 110, x = h(3) * 2000 - y * 0.06, l = 40 + 60 * h(4); c.strokeStyle = h(5) < 0.25 ? ["#E05078", "#46B68C", "#4C94D6", "#F29A4C", "#8A62CC"][i % 5] : "rgba(255,255,255,.85)"; c.lineWidth = 1 + 1.8 * h(6); c.beginPath(); c.moveTo(x, y); c.lineTo(x - l * 0.06, y + l); c.stroke(); }
      },
    });
    // The translation, when the app has one: small, at the foot of the picture.
    function subtitle(c, l, s) {
      const a = Math.min(clamp((s - l.t0) / 0.3), clamp((l.t1 - s) / 0.25)); if (a <= 0) return;
      c.save(); c.globalAlpha = a; c.textAlign = "center"; c.textBaseline = "middle"; c.lineJoin = "round"; let px = 36; const f = () => (c.font = `600 ${px}px "Bahnschrift", "Segoe UI", sans-serif`); f(); const w = c.measureText(l.sub).width; if (w > 1600) { px *= 1600 / w; f(); }
      c.lineWidth = 9; c.strokeStyle = "rgba(247,244,239,.94)"; c.strokeText(l.sub, 960, 1022); c.fillStyle = "#16151A"; c.fillText(l.sub, 960, 1022); c.restore();
    }

    // One shot at one moment, with its camera; no words. Returns what goes on top.
    function shot(ctx, W, H, s, S, next) {
      const t = twelve(s), p = (s - S.from) / (S.to - S.from), b = Math.floor(s * 5) % 3, gentle = api.softFlashes; let sh = 0, fl = 0, before = -9;
      S.hits.forEach((h, i) => { const a = s - h, close = h - before < 0.5; before = h; if (a < 0) return; const first = i === 0, up = Math.min(1, a / 0.035); sh += up * (S.kind === "volley" ? 0.25 : first ? 1.1 : close ? 0.3 : 0.6) * Math.exp(-a * 4.5); fl = Math.max(fl, up * (S.kind === "volley" ? 0 : first ? (gentle ? (S.to - S.from > 1 ? 0.22 : 0.08) : 0.8) : gentle ? 0 : 0.14) * Math.exp(-a * (first ? 5 : 10))); });
      if (gentle) sh *= 0.6;
      // into the next loud shot the camera leans in, and comes out of the lean on the other side of the cut
      const lean = next?.loud ? Math.pow(clamp((s - S.to + 0.3) / 0.3), 3) * 0.07 : 0, settle = S.loud && S.from > 0 ? 0.07 * Math.exp(-(s - S.from) * 6) : 0;
      const cover = Math.max(W / 1920, H / 1080), z = 1.03 + 0.035 * p + sh * 0.01 + lean + settle + api.beat * (S.loud ? 0.012 : 0.004), jx = sh * 11 * Math.sin(s * 41), jy = sh * 9 * Math.sin(s * 47 + 1);
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.translate(W / 2, H / 2); ctx.scale(cover, cover); const flat = ctx.getTransform(); ctx.scale(z, z); ctx.rotate(sh * 0.004 * Math.sin(s * 37)); ctx.translate(-960 + jx, -540 + jy);
      ctx.imageSmoothingEnabled = true; I.begin(b); DRAW[S.kind](ctx, S, s, t, b); return { flat, jx, jy, fl };
    }
    // How shots join. Into a loud one: its blast opens like a blot from where it goes off, over the last picture, most of
    // the way in the first tenth of a second, so the cut still falls on the beat. Into a quiet one: a slow dissolve.
    const joinOf = (A, B) => Math.min((B.to - B.from) * 0.7, B.loud ? (A.calm || !A.loud ? 0.6 : 0.42) : A.loud ? 0.9 : 1.6);
    const FOCUS = { harbour: [1560, 640], sea: [1300, 560], bloom: [1290, 720], tanks: [1330, 560], burst: [960, 570], volley: [520, 700], skull: [1190, 560], dome: [1230, 860], tower: [1240, 480], statues: [1330, 600], titans: [1180, 540] }, RIM = { harbour: "#D9798F", sea: "#8E7BC4", bloom: "#D9607A", tanks: "#8E7BC4", burst: "#F4EFE6", volley: "#E9662B", skull: "#C23A50", dome: "#BFE3C4", tower: "#A87339", statues: "#8E8D92", titans: "#A9BBBC" };
    let held = null, veil = null, heldFor = null;
    const sized = (v, W, H) => { v ||= document.createElement("canvas"); if (v.width !== W || v.height !== H) { v.width = W; v.height = H; } return v; };
    function hold(A, B, W, H) {
      if (heldFor === B && held?.width === W && held.height === H) return;
      if (keptFor !== A) { kept.clear(); keptFor = A; }
      held = sized(held, W, H); const x = held.getContext("2d"); x.save(); bare = A.kind === "burst"; const { fl } = shot(x, W, H, A.to - 0.002, A, B); bare = false; x.setTransform(1, 0, 0, 1, 0, 0); if (fl > 0.01) { x.globalAlpha = fl; x.fillStyle = "#FBFAF7"; x.fillRect(0, 0, W, H); } x.restore(); heldFor = B;
    }
    function join(ctx, W, H, q, A, B) {
      ctx.setTransform(1, 0, 0, 1, 0, 0); const z = 1 + (B.loud ? 0.10 : 0.03) * out(q);
      if (!B.loud) { ctx.globalAlpha = 1 - q * q * (3 - 2 * q); ctx.drawImage(held, W / 2 - W * z / 2, H / 2 - H * z / 2, W * z, H * z); ctx.globalAlpha = 1; return; }
      veil = sized(veil, W, H); const x = veil.getContext("2d"), k = Math.max(W / 1920, H / 1080), [fx, fy] = FOCUS[B.kind] || [960, 540], g = 1 - Math.pow(1 - q, 3), R = 2150 * g + 30;
      x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = "copy"; x.globalAlpha = 1 - 0.5 * q; x.drawImage(held, W / 2 - W * z / 2, H / 2 - H * z / 2, W * z, H * z); x.globalAlpha = 1;
      x.translate(W / 2, H / 2); x.scale(k, k); x.translate(-960, -540);
      // the rim first, in the blast's colour, then the hole: a big torn blot and smaller ones flung out ahead of it
      const blots = f => { for (let i = 0; i < 15; i++) { const h = u => rnd(B.seed + 61, i, u), a = i * 2.4 + h(1), d = i ? R * (0.62 + 0.42 * h(2)) : 0, r = i ? R * (0.16 + 0.24 * h(3)) : R * 0.86; x.save(); x.translate(fx + Math.cos(a) * d, fy + Math.sin(a) * d * 0.8); x.rotate(h(4) * 6 + 0.25 * q); x.scale(r * f, r * f); x.fill(WarBlast.PUFFS[i % 14]); x.restore(); } };
      x.globalCompositeOperation = "source-atop"; x.fillStyle = RIM[B.kind] || "#D9798F"; x.globalAlpha = 1 - q; blots(1.07); x.globalAlpha = 1; x.globalCompositeOperation = "destination-out"; x.fillStyle = "#000"; blots(1); x.globalCompositeOperation = "source-over";
      ctx.drawImage(veil, 0, 0);
    }

    const api = {
      plan, joinOf, get gl() { return gl; }, quality: 1, lead: 0.25, // lead: words come in this much (s) before they are sung; everything else is on the beat
      softFlashes: true, words: true, beat: 0, // beat: 0-1, a beat heard now (the picture leans in)
      draw(ctx, W, H, ms) {
        const s = Math.min(plan.length - 0.01, Math.max(0, ms / 1000)), n = Math.max(0, plan.shots.findIndex(q => s < q.to)), S = plan.shots[n], prev = plan.shots[n - 1], next = plan.shots[n + 1];
        // The shot before stays as a still, taken a moment ahead of the cut so the cut itself costs nothing.
        if (next && s > S.to - 0.12) hold(S, next, W, H);
        const D = prev ? joinOf(prev, S) : 0, q = prev ? (s - S.from) / D : 1;
        if (q < 1) hold(prev, S, W, H);
        if (keptFor !== S) { kept.clear(); keptFor = S; }
        ctx.save(); const { flat, jx, jy, fl } = shot(ctx, W, H, s, S, next);
        if (q < 1 && heldFor === S) join(ctx, W, H, q, prev, S);
        if (prev?.kind === "burst" && s - S.from < 0.6) { ctx.setTransform(flat); ctx.translate(-960, -540); dive(ctx, 960, 560, s - prev.from, { pals: smokeOf(prev), seed: prev.seed, stop: prev.to - prev.from }); }
        if (api.words) { ctx.setTransform(flat); ctx.translate(-960 + jx * 0.5, -540 + jy * 0.5); const w = s + api.lead; for (const l of plan.lines) if (w >= l.t0 && w < l.t1 + 0.9) { WarLetters.draw(ctx, l, w); if (l.sub) subtitle(ctx, l, w); } }
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        if (!grain) { const g = document.createElement("canvas"); g.width = g.height = 256; const x = g.getContext("2d"), d = x.createImageData(256, 256); for (let i = 0; i < 65536; i++) { const v = 128 + (Math.random() - 0.5) * 120; d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = v > 128 ? 255 : 0; d.data[i * 4 + 3] = Math.abs(v - 128) * 0.24; } x.putImageData(d, 0, 0); grain = ctx.createPattern(g, "repeat"); }
        const f = Math.floor(s * 12), ox = Math.floor(rnd(1, f, 1) * 256), oy = Math.floor(rnd(1, f, 2) * 256); ctx.translate(-ox, -oy); ctx.fillStyle = grain; ctx.fillRect(0, 0, W + 256, H + 256); ctx.setTransform(1, 0, 0, 1, 0, 0);
        if (fl > 0.01) { ctx.globalAlpha = Math.min(1, fl); ctx.fillStyle = "#FBFAF7"; ctx.fillRect(0, 0, W, H); }
        ctx.restore();
      },
    };
    return api;
  }
  window.WarScene = { create };
})();
