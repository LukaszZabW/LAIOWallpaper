// War scene, the drawn things: pale faces with hard black shadow shapes, as in an ink wash. Everything is drawn round
// its own origin in scene px (1920 x 1080), so the scene places and scales it.
(() => {
  const { rnd, TAU, clamp, SHARDS } = WarBlast;
  const INK = "#1A191E", DEEP = "#3A393F", MID = "#8E8D92", PALE = "#C9C8CA", LIT = "#EFEEEC";
  // A hand's edge: every side broken into short pieces that wander a little, the same way each time an object is drawn
  // with the same seed (begin), so a few seeds in turn make the drawing breathe.
  let kN = 0, kS = 1, AMP = 1.7;
  const begin = (seed, amp = 1.7) => { kN = 0; kS = seed; AMP = amp; }, wob = () => rnd(kS, kN++, 3) - 0.5;
  const rough = (pts, amp, closed) => {
    const out = [], n = pts.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % n], L = Math.hypot(x1 - x0, y1 - y0), m = Math.min(24, Math.max(1, Math.round(L / 15))), nx = L ? -(y1 - y0) / L : 0, ny = L ? (x1 - x0) / L : 0;
      out.push([x0 + wob() * amp * 0.8, y0 + wob() * amp * 0.8]);
      for (let q = 1; q < m; q++) { const t = (q + wob() * 0.6) / m, d = wob() * amp * 2 * (wob() > 0.34 ? 1.9 : 1); out.push([x0 + (x1 - x0) * t + nx * d, y0 + (y1 - y0) * t + ny * d]); }
    }
    if (!closed) out.push(pts[n - 1]);
    return out;
  };
  const trace = (c, p, closed) => { c.beginPath(); p.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); if (closed) c.closePath(); };
  // An outline is gone over twice, never quite in the same place, so it is thick here and thin there.
  const poly = (c, pts, fill, line, lw = 2.5) => {
    const p = rough(pts, AMP, true); trace(c, p, true); if (fill) { c.fillStyle = fill; c.fill(); }
    if (line) { c.strokeStyle = line; c.lineJoin = "round"; c.lineWidth = lw * 0.62; c.stroke(); trace(c, rough(pts, AMP * 1.5, true), true); c.lineWidth = lw * 0.55; c.stroke(); }
  };
  // A line is one pull of a brush: it swells, thins and runs out at its ends.
  const line = (c, pts, col, lw) => {
    const p = rough(pts, Math.min(AMP, lw * 0.35), false);
    if (lw < 2.4 || p.length < 2) { trace(c, p, false); c.strokeStyle = col; c.lineWidth = lw; c.lineCap = c.lineJoin = "round"; c.stroke(); return; }
    const a = [], b = [], n = p.length - 1;
    p.forEach(([x, y], i) => { const [x0, y0] = p[Math.max(0, i - 1)], [x1, y1] = p[Math.min(n, i + 1)], L = Math.hypot(x1 - x0, y1 - y0) || 1, end = i === 0 || i === n ? 0.55 : 1, w = lw / 2 * end * (0.85 + 0.6 * wob()); a.push([x - (y1 - y0) / L * w, y + (x1 - x0) / L * w]); b.push([x + (y1 - y0) / L * w, y - (x1 - x0) / L * w]); });
    trace(c, a.concat(b.reverse()), true); c.fillStyle = col; c.fill();
  };
  const disc = (c, x, y, r, fill, ry = r) => { c.beginPath(); c.ellipse(x, y, r, ry, 0, 0, TAU); c.fillStyle = fill; c.fill(); };
  // A shadow with a torn lower edge: along the top from a to b, teeth hanging `d` deep.
  const torn = (c, ax, ay, bx, by, d, n, seed, col = INK) => {
    const L = Math.hypot(bx - ax, by - ay), nx = -(by - ay) / L, ny = (bx - ax) / L; c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by);
    for (let i = n; i >= 0; i--) { const t = clamp((i + 0.8 * (rnd(seed, i, 2) - 0.5)) / n), q = (0.18 + 0.95 * Math.pow(rnd(seed, i, 1), 1.6)) * d; c.lineTo(ax + (bx - ax) * t + nx * q, ay + (by - ay) * t + ny * q); }
    c.closePath(); c.fillStyle = col; c.fill();
  };
  // A brush stroke: thick in the middle, thin at its ends.
  const stroke = (c, x0, y0, x1, y1, w, bend, col) => { const mx = (x0 + x1) / 2, my = (y0 + y1) / 2 + bend; c.beginPath(); c.moveTo(x0, y0); c.quadraticCurveTo(mx, my - w, x1, y1); c.quadraticCurveTo(mx, my + w, x0, y0); c.fillStyle = col; c.fill(); };

  // What a dry brush leaves on a finished drawing (only where it is painted): hatching in patches, black pooled low
  // down, pale scratches through the black. box: left, top, right, bottom. k: how much (1: a lot).
  function wear(c, box, seed, k = 1) {
    const [x0, y0, x1, y1] = box, w = x1 - x0, h = y1 - y0, u = Math.min(w, h), was = c.globalCompositeOperation; c.globalCompositeOperation = "source-atop";
    for (let i = 0; i < 10 * k; i++) { const g = q => rnd(seed + 51, i, q), x = x0 + g(1) * w, y = y0 + (0.35 + 0.65 * g(2)) * h, r = u * (0.03 + 0.09 * g(3)); c.save(); c.translate(x, y); c.rotate(g(4) * 6); c.scale(r * 1.7, r * 0.8); c.fillStyle = INK; c.fill(WarBlast.FLAKES[i % 12]); c.restore(); }
    for (let i = 0; i < 13 * k; i++) { const g = q => rnd(seed + 52, i, q), x = x0 + g(1) * w, y = y0 + g(2) * h, n = 5 + Math.floor(g(3) * 8), l = u * (0.06 + 0.12 * g(4)), st = u * 0.017; for (let q = 0; q < n; q++) stroke(c, x + q * st, y + 3 * rnd(seed, i * 20 + q, 6), x + q * st - l * 0.5, y + l * (0.7 + 0.5 * rnd(seed, i * 20 + q, 5)), Math.max(0.5, u * 0.0032), 0, "rgba(26,25,30,.8)"); }
    for (let i = 0; i < 46 * k; i++) { const g = q => rnd(seed + 53, i, q), x = x0 + g(1) * w, y = y0 + g(2) * h, l = u * (0.05 + 0.24 * g(3)); stroke(c, x, y, x + l, y + l * 0.22 * (g(4) - 0.7), Math.max(0.5, u * 0.0045 * (0.3 + g(5))), 0, "rgba(236,234,232,.72)"); }
    c.globalCompositeOperation = was;
  }

  // A warship from high up at the side, bow to the left, about 260 px long, with its wake.
  function shipHigh(c, t, seed) {
    const roll = Math.sin(t * 1.3 + seed) * 1.5;
    c.save(); c.translate(0, roll);
    for (let i = 0; i < 7; i++) { const h = q => rnd(seed + 3, i, q), x = -110 + i * 30 + 6 * Math.sin(t * 2 + i); stroke(c, x, 26 + 14 * h(1), x + 40 + 40 * h(2), 26 + 14 * h(1), 2 + 3 * h(3), 0, "rgba(50,52,62,.6)"); }
    poly(c, [[-140, 2], [-96, -14], [90, -18], [124, -8], [122, 10], [104, 28], [-88, 26], [-120, 16]], INK);
    poly(c, [[-136, 1], [-94, -13], [90, -17], [121, -8], [100, 3], [-90, 7]], PALE);
    poly(c, [[-120, 11], [-90, 11], [40, 8], [36, 14], [-88, 18]], MID);
    for (const [x, d] of [[-84, -1], [-58, -1], [74, 1], [98, 1]]) { line(c, [[x, -7], [x + d * 26, -10]], INK, 3); line(c, [[x, -3], [x + d * 26, -6]], INK, 3); poly(c, [[x - 10, -12], [x + 9, -13], [x + 11, -3], [x - 10, -1]], LIT, INK, 2); }
    poly(c, [[-38, -8], [48, -10], [48, -30], [-28, -30]], INK); poly(c, [[-36, -12], [10, -13], [8, -31], [-27, -31]], LIT);
    poly(c, [[-22, -30], [4, -30], [2, -48], [-16, -48]], PALE, INK, 2); line(c, [[-8, -48], [-8, -92]], INK, 3); line(c, [[-22, -72], [6, -72]], INK, 2.4); line(c, [[-8, -92], [-46, -30]], INK, 1);
    for (const x of [18, 38]) { poly(c, [[x - 7, -28], [x + 8, -28], [x + 9, -58], [x - 5, -58]], DEEP); poly(c, [[x - 6, -28], [x, -28], [x + 1, -58], [x - 4, -58]], PALE); disc(c, x + 2, -58, 7, INK, 2.6); }
    c.restore();
  }

  function wake(c, t) {
    for (let i = 0; i < 9; i++) stroke(c, 100 + i * 16, 18 + i * 1.5, 190 + i * 42 + 10 * Math.sin(t * 2 + i), 26 + i * 7, 4.5 - i * 0.3, 0, "rgba(255,255,255,.85)");
    stroke(c, -140, 12, -40, 44, 6, 10, "#fff"); stroke(c, -140, 12, 120, 40, 5, 16, "#fff");
  }

  // A battleship at sea level, bow to the left, about 1000 px long, its waterline at y 0. guns: recoil 0-1
  const MUZZLES = [[-425, -146], [-318, -186], [352, -146]];
  function warship(c, t, guns) {
    poly(c, [[-500, -112], [-470, -104], [-200, -96], [210, -92], [440, -98], [462, -60], [446, 14], [-440, 14], [-462, -30]], INK);
    poly(c, [[-494, -109], [-468, -101], [-200, -93], [210, -89], [438, -95], [440, -78], [200, -70], [-210, -72], [-452, -78]], MID);
    poly(c, [[-494, -109], [-468, -101], [-200, -93], [-60, -91], [-90, -82], [-452, -88]], PALE);
    for (let i = 0; i < 22; i++) disc(c, -400 + i * 37, -52 + 3 * Math.sin(i * 0.3), 3, "#6E6D73");
    const box = (x0, x1, y0, y1, k = 0.45) => { poly(c, [[x0, y0], [x1, y0], [x1 - 4, y1], [x0 + 4, y1]], INK); poly(c, [[x0 + 3, y0], [x0 + (x1 - x0) * k, y0], [x0 + (x1 - x0) * k - 6, y1 + 4], [x0 + 7, y1 + 4]], PALE); };
    box(-250, 250, -92, -130, 0.3); box(-210, -40, -130, -176); box(-190, -80, -176, -232, 0.5); box(-172, -98, -232, -270, 0.55); box(120, 220, -130, -178);
    for (let i = 0; i < 5; i++) poly(c, [[-182 + i * 13, -212], [-173 + i * 13, -212], [-173 + i * 13, -202], [-182 + i * 13, -202]], INK);
    for (const x of [-10, 62]) { poly(c, [[x - 24, -128], [x + 26, -128], [x + 34, -286], [x - 10, -286]], INK); poly(c, [[x - 20, -128], [x - 2, -128], [x + 8, -282], [x - 7, -282]], PALE); poly(c, [[x - 12, -262], [x + 33, -262], [x + 34, -286], [x - 10, -286]], DEEP); disc(c, x + 12, -286, 22, INK, 6); }
    line(c, [[-134, -268], [-128, -430]], INK, 7); line(c, [[-178, -350], [-82, -350]], INK, 5); line(c, [[-162, -392], [-98, -392]], INK, 3.5); poly(c, [[-152, -330], [-108, -330], [-112, -312], [-148, -312]], INK);
    line(c, [[170, -176], [178, -350]], INK, 6); line(c, [[140, -300], [212, -300]], INK, 4);
    for (const [a, b] of [[[-128, -428], [-490, -112]], [[-128, -428], [178, -348]], [[178, -348], [452, -98]]]) line(c, [a, b], "rgba(26,25,30,.75)", 1.6);
    for (let i = 0; i < 26; i++) line(c, [[-455 + i * 36, -98 + (i < 8 ? -4 : 0)], [-455 + i * 36, -112]], INK, 1.6);
    MUZZLES.forEach(([mx, my], i) => {
      const d = i < 2 ? 1 : -1, bx = mx + d * 105, r = (guns[i] || 0) * 22 * d;
      for (const o of [0, 9]) line(c, [[mx + r, my + o], [bx, my + 20 + o]], INK, 8);
      poly(c, [[bx - 34, my + 6], [bx + 40, my + 4], [bx + 50, my + 44], [bx - 42, my + 44]], INK); poly(c, [[bx - 30, my + 9], [bx + 6, my + 8], [bx, my + 40], [bx - 36, my + 40]], LIT);
      if (i === 1) box(bx - 36, bx + 40, my + 88, my + 44, 0.4);
    });
  }

  // Ink waves across the bottom: rows of black strokes with white tops.
  function waves(c, W, H, y0, t, seed, back) {
    for (let r = 0; r < 6; r++) {
      const k = r / 5, y = y0 + (H - y0) * Math.pow(k, 1.4), amp = 7 + 26 * k, len = 90 + 210 * k, off = t * (14 + 50 * k) * (r % 2 ? 1 : -1);
      { // the row's body
        c.beginPath(); c.moveTo(-60, H + 40); for (let x = -60; x <= W + 60; x += 24) c.lineTo(x, y + amp * 0.55 * Math.sin((x + off) / len * 2.1 + r) + amp * 0.3 * Math.sin((x - off) / len * 5.3 + r * 2)); c.lineTo(W + 60, H + 40); c.closePath(); c.fillStyle = back[Math.min(back.length - 1, r)]; c.fill();
      }
      for (let i = -1; i < W / len * 1.7 + 1; i++) {
        const h = q => rnd(seed + r, i + 50, q), x = ((i * len * 0.62 + off + h(1) * len) % (W + 2 * len) + W + 2 * len) % (W + 2 * len) - len, yy = y + amp * (h(2) - 0.3) + amp * 0.5 * Math.sin((x + off) / len * 2.1 + r), l = len * (0.35 + 0.7 * h(3)), w = (2 + 9 * k) * (0.4 + h(4));
        stroke(c, x, yy, x + l, yy + amp * 0.3 * (h(5) - 0.5), w, -amp * 0.5, h(6) < 0.56 ? INK : "#FBF8F0");
      }
    }
  }

  // The harbour: a boathouse with a lit roof, a lookout tower. Its ground at y 0.
  function harbour(c, t) {
    poly(c, [[-60, 40], [-50, -6], [200, -18], [640, -10], [700, 40]], INK);
    poly(c, [[20, -10], [20, -120], [120, -196], [330, -150], [330, -10]], INK); poly(c, [[-8, -112], [118, -208], [360, -152], [372, -138], [122, -190], [-2, -100]], "#FBF6EA");
    poly(c, [[150, -10], [150, -86], [214, -80], [214, -10]], "#4A4038"); for (let i = 0; i < 4; i++) poly(c, [[240 + i * 22, -84], [254 + i * 22, -82], [254 + i * 22, -58], [240 + i * 22, -58]], i === 1 ? "#F4D27A" : "#5A4E42");
    line(c, [[96, -196], [96, -330]], INK, 6); line(c, [[70, -300], [122, -300]], INK, 4); line(c, [[78, -276], [114, -276]], INK, 3); line(c, [[96, -328], [20, -118]], INK, 1.6);
    const x = 590; for (const s of [-1, 1]) line(c, [[x + s * 46, -6], [x + s * 24, -250]], INK, 9);
    for (let i = 0; i < 6; i++) { const a = 46 - i * 3.8, b = 46 - (i + 1) * 3.8, ya = -6 - i * 40, yb = ya - 40; line(c, [[x - a, ya], [x + b, yb]], INK, 3.5); line(c, [[x + a, ya], [x - b, yb]], INK, 3.5); }
    poly(c, [[x - 46, -248], [x + 46, -248], [x + 40, -312], [x - 40, -312]], INK); poly(c, [[x - 32, -262], [x - 4, -262], [x - 4, -300], [x - 29, -300]], "#F4D27A"); poly(c, [[x - 60, -310], [x, -352], [x + 60, -310]], INK); line(c, [[x - 56, -312], [x, -350]], "#FBF6EA", 5);
  }

  // A tank, its gun to the right, about 560 px long, the ground at y 0. go: px rolled; rec: recoil 0-1; aim: the gun's rise
  const GUN = { x: 60, y: -232, len: 232 };
  function tank(c, go, rec, aim, seed) {
    // tracks: a long flat loop higher at the front
    const T = [[-268, -66], [-236, -122], [150, -132], [262, -104], [276, -74], [214, -10], [-196, -4], [-250, -30]];
    poly(c, T, INK, INK, 14);
    c.save(); c.lineJoin = "round"; c.setLineDash([17, 11]); c.lineDashOffset = -go; c.beginPath(); T.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath(); c.lineWidth = 13; c.strokeStyle = "#77757B"; c.stroke(); c.setLineDash([9, 19]); c.lineWidth = 5; c.strokeStyle = LIT; c.stroke(); c.restore();
    for (let i = 0; i < 8; i++) {
      const x = -196 + i * 56, y = -44 - (i === 7 ? 26 : 0), r = i === 7 || i === 0 ? 27 : 31, a = go / r; disc(c, x, y, r, "#0F0E12"); disc(c, x - 1, y - 2, r * 0.84, MID); c.save(); c.beginPath(); c.arc(x - 1, y - 2, r * 0.84, 0, TAU); c.clip(); poly(c, [[x - r, y + 2], [x + r, y - 14], [x + r, y + r], [x - r, y + r]], DEEP); c.restore();
      for (let q = 0; q < 5; q++) line(c, [[x, y], [x + Math.cos(a + q * TAU / 5) * r * 0.74, y + Math.sin(a + q * TAU / 5) * r * 0.74]], INK, 4); disc(c, x, y, r * 0.3, LIT); disc(c, x + 1, y + 2, r * 0.16, INK);
    }
    poly(c, [[-252, -92], [-228, -128], [150, -138], [250, -112], [238, -92], [140, -100], [-150, -90]], PALE, INK, 4); torn(c, 236, -94, -250, -90, -18, 26, seed, INK);
    // hull
    poly(c, [[-226, -128], [-206, -186], [110, -192], [214, -146], [196, -126]], PALE, INK, 5); poly(c, [[110, -192], [214, -146], [150, -140], [84, -150]], LIT, INK, 3);
    torn(c, 80, -148, -216, -140, -26, 18, seed + 1, INK); poly(c, [[-226, -128], [-206, -186], [-150, -187], [-172, -150], [-160, -128]], INK);
    for (let i = 0; i < 6; i++) line(c, [[-190 + i * 9, -182], [-198 + i * 9, -152]], MID, 2.5);
    for (let i = 0; i < 9; i++) disc(c, -130 + i * 25, -180, 2.8, INK); poly(c, [[124, -174], [160, -160], [150, -152], [116, -165]], INK);
    line(c, [[-226, -170], [-272, -176], [-276, -196]], INK, 9);
    // gun, then the turret over its root
    c.save(); c.translate(GUN.x, GUN.y); c.rotate(-aim); const b = GUN.len - rec * 46;
    poly(c, [[0, -11], [b - 34, -8], [b - 34, -13], [b, -13], [b, 11], [b - 34, 11], [b - 34, 7], [0, 12]], INK); poly(c, [[6, -8], [b - 36, -5], [b - 36, -1], [6, -1]], LIT); poly(c, [[b - 30, -10], [b - 4, -10], [b - 4, -2], [b - 30, -2]], PALE); c.restore();
    poly(c, [[-128, -188], [-116, -254], [-70, -276], [36, -274], [88, -236], [84, -190]], PALE, INK, 5); poly(c, [[36, -274], [88, -236], [84, -204], [40, -214], [16, -244]], LIT, INK, 3);
    poly(c, [[-128, -188], [-116, -254], [-70, -276], [-58, -276], [-84, -240], [-74, -210], [-30, -200], [30, -204], [84, -200], [84, -188]], INK); torn(c, 16, -206, -70, -212, -22, 9, seed + 2, INK);
    poly(c, [[-70, -276], [-62, -304], [-8, -306], [2, -276]], PALE, INK, 4); poly(c, [[-70, -276], [-62, -304], [-48, -304], [-50, -276]], INK); line(c, [[-58, -292], [-6, -294]], INK, 4);
    line(c, [[-104, -258], [-122 + 4 * Math.sin(go / 9), -400]], INK, 2.4);
    for (let i = 0; i < 6; i++) disc(c, -46 + i * 15, -262, 2.6, INK);
    // a chip of paint or two, mud thrown behind
    for (let i = 0; i < 9; i++) { const h = q => rnd(seed, i, q), p = (h(1) + go / 160) % 1; c.save(); c.translate(-250 - p * 130, -20 - Math.sin(p * Math.PI) * 60 * h(2)); c.scale(7 + 7 * h(3), 7 + 5 * h(3)); c.rotate(h(4) * 6 + p * 5); c.fillStyle = INK; c.fill(SHARDS[i]); c.restore(); }
  }
  const muzzleOf = aim => [GUN.x + Math.cos(aim) * GUN.len, GUN.y - Math.sin(aim) * GUN.len];

  // A soldier on the march, walking left, about 470 px tall with his rifle; his feet at y 0. ph: the step (a turn is two steps)
  const limb = (c, x0, y0, x1, y1, w0, w1, col) => { const a = Math.atan2(y1 - y0, x1 - x0), s = Math.sin(a), k = Math.cos(a); poly(c, [[x0 + s * w0, y0 - k * w0], [x1 + s * w1, y1 - k * w1], [x1 - s * w1, y1 + k * w1], [x0 - s * w0, y0 + k * w0]], col, INK, 2.5); };
  function soldier(c, ph, seed, tone) {
    const L = tone?.[0] || LIT, P = tone?.[1] || PALE, M = tone?.[2] || MID, bob = -7 * Math.abs(Math.cos(ph)), sway = Math.sin(ph) * 6;
    c.save(); c.translate(0, bob);
    const leg = (s, near) => {
      const a = 0.50 * Math.sin(s), lift = Math.max(0, Math.cos(s)), hx = near ? 6 : -2, hy = -196, kx = hx - Math.sin(a + 0.22 * lift) * 96, ky = hy + Math.cos(a + 0.22 * lift) * 96, b = a - 0.75 * lift, fx = kx - Math.sin(b) * 92, fy = Math.min(ky + Math.cos(b) * 92, -8 - bob);
      limb(c, hx, hy, kx, ky, 25, 18, near ? P : M); limb(c, kx, ky, fx, fy, 18, 12, near ? M : DEEP); limb(c, kx + (fx - kx) * 0.3, ky + (fy - ky) * 0.3, fx, fy, 17, 13, INK);
      const t = -0.25 * lift; c.save(); c.translate(fx, fy); c.rotate(b * 0.5 + t); poly(c, [[14, -10], [14, 12], [-36, 12], [-38, 3], [-14, -12]], INK); line(c, [[-26, 3], [-12, -3]], M, 2.5); c.restore();
      if (near) poly(c, [[hx + 4, hy], [kx + 18, ky], [kx + 6, ky + 4], [hx - 8, hy + 40]], INK);
    };
    leg(ph + Math.PI, false);
    // far arm swinging
    limb(c, -6, -326, -20 - sway * 4, -238, 13, 11, M); disc(c, -22 - sway * 4.2, -230, 10, P);
    leg(ph, true);
    // pack and bedroll
    poly(c, [[34, -346], [92, -338], [90, -236], [32, -234]], M, INK, 4); poly(c, [[66, -342], [92, -338], [90, -236], [48, -236], [70, -262], [58, -300]], INK); c.save(); c.translate(60, -354); disc(c, 0, 0, 31, INK, 19); disc(c, -4, -3, 25, P, 13); line(c, [[-6, -14], [-6, 12]], INK, 4); c.restore();
    // greatcoat
    poly(c, [[-34, -346], [20, -354], [46, -334], [44, -240], [70 + sway, -140], [40 + sway * 0.6, -148], [18, -136], [-12, -146], [-50 + sway * 0.5, -138], [-38, -238], [-44, -300]], L, INK, 4);
    poly(c, [[46, -334], [44, -240], [70 + sway, -140], [40 + sway * 0.6, -148], [30, -196], [18, -244], [26, -290]], INK); poly(c, [[-12, -146], [-4, -210], [6, -236], [8, -190], [18, -136]], INK); poly(c, [[-38, -238], [-50 + sway * 0.5, -138], [-38, -142], [-30, -200]], DEEP);
    poly(c, [[-40, -250], [45, -254], [45, -238], [-39, -234]], INK); poly(c, [[-24, -248], [-12, -249], [-12, -238], [-24, -237]], L); poly(c, [[-20, -252], [4, -254], [6, -228], [-18, -226]], M, INK, 3);
    line(c, [[-28, -340], [22, -256]], INK, 5);
    // head: a face left blank under the helmet's shadow
    poly(c, [[-18, -362], [16, -362], [22, -340], [-20, -338]], INK); poly(c, [[-26, -412], [18, -412], [18, -372], [2, -356], [-18, -358], [-27, -376], [-33, -384]], tone?.[3] || L, INK, 3); poly(c, [[-30, -412], [20, -412], [20, -366], [6, -378], [4, -396], [-28, -396]], INK);
    c.beginPath(); c.moveTo(-32, -408); c.bezierCurveTo(-34, -452, 30, -456, 30, -406); c.closePath(); c.fillStyle = P; c.fill(); c.strokeStyle = INK; c.lineWidth = 4; c.stroke(); poly(c, [[6, -442], [24, -432], [30, -406], [-6, -408], [12, -422]], INK); poly(c, [[-50, -400], [-34, -412], [32, -410], [44, -398], [30, -400], [-30, -402]], DEEP, INK, 4); line(c, [[-24, -424], [-10, -436]], tone ? M : "#fff", 4);
    // rifle on the shoulder, the near arm holding its butt
    c.save(); c.translate(-46, -262); c.rotate(-0.98 + 0.012 * Math.sin(ph * 2 + seed)); poly(c, [[-12, -10], [52, -8], [66, -5], [196, -4], [196, 5], [62, 7], [40, 9], [-14, 14]], INK); poly(c, [[-8, -6], [48, -4], [48, 0], [-9, 3]], M); line(c, [[190, 0], [262, 0]], INK, 5); poly(c, [[262, -3], [326, 0], [262, 4]], L, INK, 2.5); line(c, [[60, 8], [78, 20], [120, 6]], INK, 3); c.restore();
    limb(c, 12, -326, 14, -262, 17, 14, L); limb(c, 14, -262, -36, -262, 14, 11, L); poly(c, [[26, -322], [28, -254], [0, -248], [10, -268], [12, -300]], INK); disc(c, -40, -262, 12, L); line(c, [[-49, -258], [-32, -254]], INK, 3);
    c.restore();
  }

  // A rifleman at the lip of a trench, from the waist up, aiming up to the right. rec: how hard the rifle kicks now (0-1).
  // Origin: where the lip crosses their coat. muzzleOfRifle(): where the shot leaves, in the same px.
  const AIM = 0.52, GRIP = [34, -196];
  const muzzleOfRifle = () => [GRIP[0] + Math.cos(AIM) * 292, GRIP[1] - Math.sin(AIM) * 292];
  function rifleman(c, rec, seed, tone) {
    const L = tone?.[0] || LIT, P = tone?.[1] || PALE, M = tone?.[2] || MID, F = tone?.[3] || L, kx = -12 * rec, ky = 6 * rec;
    c.save(); c.translate(0, 0); c.rotate(-0.045 * rec);
    // pack, bedroll, coat
    poly(c, [[-128, -196], [-66, -208], [-58, -70], [-120, -62]], M, INK, 4); poly(c, [[-128, -120], [-100, -140], [-62, -130], [-58, -70], [-120, -62]], INK); poly(c, [[-138, -226], [-60, -240], [-52, -206], [-130, -190]], P, INK, 5); poly(c, [[-134, -204], [-54, -218], [-52, -206], [-130, -190]], INK); line(c, [[-112, -230], [-108, -196]], INK, 5); line(c, [[-80, -236], [-76, -204]], INK, 5);
    poly(c, [[-92, 60], [-86, -80], [-64, -186], [-16, -216], [34, -196], [56, -120], [66, 60]], L, INK, 5);
    poly(c, [[-92, 60], [-86, -80], [-64, -186], [-40, -200], [-46, -120], [-20, -70], [-34, -20], [-8, 60]], INK); poly(c, [[30, -120], [56, -120], [66, 60], [40, 60], [22, -30]], INK); poly(c, [[-6, -160], [8, -120], [2, -70], [-10, -110]], INK);
    poly(c, [[-88, -60], [60, -66], [61, -44], [-88, -36]], INK); poly(c, [[-14, -64], [16, -66], [18, -32], [-12, -30]], M, INK, 3); line(c, [[-62, -184], [48, -62]], INK, 7);
    // the hand at the front, its arm, then the rifle, then the arm that fires
    const at = (d, o = 0) => [GRIP[0] + kx + Math.cos(AIM) * d + Math.sin(AIM) * o, GRIP[1] + ky - Math.sin(AIM) * d + Math.cos(AIM) * o], [hx, hy] = at(112, 8);
    limb(c, 14, -178, 84, -152, 21, 17, P); limb(c, 84, -152, hx, hy, 17, 12, L); poly(c, [[20, -166], [84, -140], [hx, hy + 8], [92, -128], [40, -142]], INK);
    // head, cheek on the stock, under a brimmed helmet
    c.save(); c.translate(18 + kx * 0.6, -236 + ky * 0.4); c.rotate(-0.16 - 0.05 * rec); poly(c, [[-24, 26], [14, 34], [20, 6], [-26, 0]], INK); poly(c, [[-26, -26], [30, -26], [37, -2], [26, 18], [2, 24], [-24, 12]], F, INK, 3.5); poly(c, [[-26, -26], [30, -26], [34, -12], [8, -10], [-4, 20], [-24, 12]], INK);
    c.beginPath(); c.moveTo(-40, -22); c.bezierCurveTo(-42, -78, 40, -82, 42, -22); c.closePath(); c.fillStyle = P; c.fill(); c.strokeStyle = INK; c.lineWidth = 4.5; c.stroke(); poly(c, [[-40, -22], [-38, -52], [-16, -68], [-22, -40], [-6, -22]], INK); poly(c, [[-56, -22], [58, -26], [62, -17], [-54, -12]], INK); line(c, [[4, -60], [22, -48]], L, 4); c.restore();
    c.save(); c.translate(...at(0)); c.rotate(-AIM); poly(c, [[-92, 8], [-86, 36], [-30, 14], [30, 14], [150, 9], [212, 5], [292, 4], [292, -4], [206, -5], [60, -9], [-20, -9], [-60, -4]], INK); poly(c, [[-82, 12], [-79, 28], [-32, 9], [26, 8], [140, 4], [140, 0], [-22, -3]], M); line(c, [[30, -8], [36, -20], [48, -20]], INK, 5); line(c, [[284, -4], [284, -14]], INK, 5); line(c, [[176, -8], [176, 9]], P, 4); c.restore();
    const [gx, gy] = at(4, 12); limb(c, -34, -168, -4, -112, 25, 19, L); limb(c, -4, -112, gx, gy, 18, 12, L); poly(c, [[-52, -158], [-10, -98], [gx - 4, gy + 14], [-2, -124], [-22, -166]], INK); disc(c, gx, gy, 13, F); line(c, [[gx - 10, gy + 5], [gx + 9, gy + 3]], INK, 3); disc(c, hx, hy, 12, F);
    c.restore();
  }
  // The lip of their trench: bags along the top of dark earth.
  function bags(c, w, y, seed) { for (let i = 0; i * 118 < w + 200; i++) { const h = q => rnd(seed, i, q), x = i * 118 - 60 + 14 * h(1), t = y + 10 * h(2); poly(c, [[x, t + 8], [x + 16, t - 22], [x + 62, t - 30 - 6 * h(3)], [x + 108, t - 20], [x + 122, t + 10], [x + 108, t + 34], [x + 12, t + 34]], i % 3 ? PALE : MID, INK, 5); poly(c, [[x + 8, t + 14], [x + 60, t + 4], [x + 120, t + 12], [x + 108, t + 34], [x + 12, t + 34]], INK); line(c, [[x + 100, t - 14], [x + 104, t + 4]], INK, 3); } }

  // An airship, nose to the right, about 1500 px long, patched together in greys.
  // Drawn in two parts: "hull" never changes (the scene keeps a picture of it), "props" turn.
  function airship(c, t, seed, part) {
    if (part === "props") { for (const x of [-420, 440]) disc(c, x - 58, 226, 5, "rgba(26,25,30,.8)", 12 + 46 * Math.abs(Math.sin(t * 23 + x))); return; }
    const A = 760, B = 215, half = u => B * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), u > 0 ? 2.6 : 2.1)), 0.62);
    // tail fins behind
    poly(c, [[-600, -60], [-800, -210], [-850, -200], [-800, -20]], MID, INK, 5); poly(c, [[-600, 60], [-800, 200], [-850, 190], [-800, 10]], DEEP, INK, 5);
    const N = 15, V = 7;
    for (let i = 0; i < N; i++) for (let j = 0; j < V; j++) {
      const u0 = -1 + 2 * i / N, u1 = u0 + 2 / N, v0 = -Math.PI / 2 + Math.PI * j / V, v1 = v0 + Math.PI / V, up = 0.34, h = rnd(seed, i * 9 + j, 1);
      const P = (u, v) => [u * A, half(u) * Math.sin(v)], m = (u, v) => [u * A + 10 * Math.cos(v), half(u) * Math.sin(v)];
      const k = j / (V - 1), tone = (i + j) % 2 ? 0.93 - 0.42 * k : 0.80 - 0.44 * k, g = Math.round(255 * clamp(tone + 0.10 * (h - 0.5))), col = `rgb(${g},${g},${Math.min(255, g + 3)})`;
      poly(c, [P(u0, v0), m((u0 + u1) / 2, v0), P(u1, v0), P(u1, v1), m((u0 + u1) / 2, v1), P(u0, v1)], col, "rgba(26,25,30,.55)", 2);
      if (h > 0.7) { const [x, y] = P((u0 + u1) / 2, (v0 + v1) / 2); stroke(c, x - 30, y, x + 34, y + 5, 3, 7, `rgba(26,25,30,${0.25 + 0.4 * k})`); }
    }
    // the belly in shadow, torn at its top
    c.beginPath(); for (let i = 0; i <= 60; i++) { const u = -0.97 + 1.9 * i / 60, y = half(u) * (0.70 + 0.17 * Math.pow(rnd(seed, i, 2), 1.5)); c[i ? "lineTo" : "moveTo"](u * A, y); } for (let i = 60; i >= 0; i--) { const u = -0.97 + 1.9 * i / 60; c.lineTo(u * A, half(u)); } c.closePath(); c.fillStyle = "rgba(38,37,43,.88)"; c.fill();
    c.beginPath(); for (let i = 0; i <= 80; i++) { const u = -1 + i / 40; c[i ? "lineTo" : "moveTo"](u * A, -half(u)); } for (let i = 80; i >= 0; i--) { const u = -1 + i / 40; c.lineTo(u * A, half(u)); } c.closePath(); c.strokeStyle = INK; c.lineWidth = 6; c.stroke();
    poly(c, [[-560, 20], [-790, -14], [-830, 0], [-790, 18]], PALE, INK, 4);
    // gondola and engines
    poly(c, [[-190, 196], [300, 196], [270, 268], [190, 286], [-150, 282]], INK); poly(c, [[-160, 214], [280, 212], [272, 222], [-158, 226]], MID); for (let i = 0; i < 15; i++) poly(c, [[-140 + i * 26, 234], [-122 + i * 26, 234], [-122 + i * 26, 252], [-140 + i * 26, 252]], i % 5 === 2 ? "#F7E9B8" : PALE);
    for (const x of [-420, 440]) { line(c, [[x, 150], [x - 10, 216]], INK, 6); disc(c, x - 10, 226, 44, INK, 18); disc(c, x - 14, 221, 30, MID, 8); }
  }

  // Birds: ink wings beating, white underneath.
  function bird(c, f, k = 1) {
    const w = Math.sin(f), up = -34 * w; c.save(); c.scale(k, k);
    poly(c, [[-4, 0], [-26, up * 0.7 - 6], [-62, up], [-34, up * 0.45 + 8], [-6, 9]], INK); poly(c, [[6, 0], [24, up * 0.75 - 8], [52, up - 6], [32, up * 0.45 + 6], [10, 9]], w > 0 ? LIT : DEEP, INK, 2.5);
    poly(c, [[-22, 6], [0, -5], [26, -3], [38, 2], [24, 9], [0, 12], [-34, 14]], LIT, INK, 2.5); c.restore();
  }

  // Broken ground across the bottom, black with white scrapes; y(x) is its edge.
  function ground(c, W, H, edge, seed, col = INK, scrape = "#EDE9E6") {
    c.beginPath(); c.moveTo(-60, H + 60); for (let x = -60; x <= W + 60; x += 13) c.lineTo(x, edge(x) + 9 * (rnd(seed, Math.round(x / 13) + 9, 1) - 0.5) * (rnd(seed, Math.round(x / 40) + 9, 3) > 0.55 ? 2.4 : 0.8)); c.lineTo(W + 60, H + 60); c.closePath(); c.fillStyle = col; c.fill();
    for (let i = 0; i < 95; i++) { const h = q => rnd(seed + 5, i, q), x = h(1) * W, d = h(2) * h(2), y = edge(x) + 8 + d * (H - edge(x)); stroke(c, x, y, x + 30 + 170 * h(3) * (0.4 + d), y + 14 * (h(4) - 0.5), (1 + 5 * h(5)) * (0.5 + d), -5, scrape); }
  }
  // Stakes and barbed wire near the camera.
  function wire(c, W, y, seed) {
    const at = []; for (let i = 0; i < 7; i++) { const x = -80 + i * W / 5.6 + 70 * rnd(seed, i, 1), l = 150 + 60 * rnd(seed, i, 2), a = 0.35 * (rnd(seed, i, 3) - 0.5); at.push([x + Math.sin(a) * l, y - l]); line(c, [[x, y + 60], [x + Math.sin(a) * l, y - l]], INK, 15); line(c, [[x - 4, y + 30], [x - 4 + Math.sin(a) * l * 0.9, y - l * 0.9]], "#6A686E", 3); }
    for (let k = 0; k < 3; k++) for (let i = 0; i + 1 < at.length; i++) {
      const [x0, y0] = at[i], [x1, y1] = at[i + 1], o = 16 + k * 44, sag = 26 + 30 * rnd(seed, i * 3 + k, 4); c.beginPath(); c.moveTo(x0, y0 + o); c.quadraticCurveTo((x0 + x1) / 2, (y0 + y1) / 2 + o + sag * 2, x1, y1 + o); c.strokeStyle = INK; c.lineWidth = 4; c.stroke();
      for (let q = 1; q < 7; q++) { const u = q / 7, x = x0 + (x1 - x0) * u, yy = (1 - u) * (1 - u) * (y0 + o) + 2 * u * (1 - u) * ((y0 + y1) / 2 + o + sag * 2) + u * u * (y1 + o); line(c, [[x - 9, yy - 11], [x + 9, yy + 11]], INK, 3); line(c, [[x + 9, yy - 10], [x - 8, yy + 11]], INK, 3); }
    }
  }
  // A rifle stood in the ground with a helmet on it.
  function grave(c, t) {
    const a = 0.05 + 0.006 * Math.sin(t * 1.2); c.save(); c.rotate(a);
    poly(c, [[-7, 20], [-7, -120], [-13, -210], [-9, -330], [8, -330], [13, -214], [9, -120], [7, 20]], INK); line(c, [[-5, -130], [-8, -250]], "#8A7F78", 4); poly(c, [[-14, -200], [14, -200], [18, -168], [6, -160]], INK); line(c, [[12, -290], [34 + 5 * Math.sin(t * 1.7), -230], [12, -170]], INK, 5);
    c.translate(0, -330); c.rotate(-0.16); c.beginPath(); c.moveTo(-66, 8); c.bezierCurveTo(-70, -88, 66, -94, 68, 6); c.closePath(); c.fillStyle = PALE; c.fill(); c.strokeStyle = INK; c.lineWidth = 5; c.stroke(); poly(c, [[14, -62], [50, -46], [68, 6], [-20, 8], [24, -20]], INK); poly(c, [[-98, 22], [-66, 2], [68, 0], [94, 22], [60, 14], [-62, 16]], DEEP, INK, 5); line(c, [[-46, -28], [-20, -52]], "#fff", 7); disc(c, 8, -30, 7, INK); c.restore();
    for (let i = 0; i < 9; i++) stroke(c, -70 + i * 16, 14, -84 + i * 21 + 8 * Math.sin(t * 1.4 + i), -16 - 26 * rnd(3, i, 1), 4, 0, INK);
  }
  window.WarInk = { rifleman, muzzleOfRifle, AIM, bags, begin, wear, wake, shipHigh, warship, MUZZLES, waves, harbour, tank, muzzleOf, soldier, airship, bird, ground, wire, grave, stroke, poly, line, torn, INK };
})();
