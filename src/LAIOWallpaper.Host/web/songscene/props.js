// War scene, more drawn things: a stone soldier, a Titan, an open hand, a street and its steel tower. As in ink.js: each is
// drawn round its own origin in scene px, and the scene places and scales it.
(() => {
  const { rnd, clamp, FLAKES } = WarBlast, { poly, line, stroke, INK } = WarInk;
  const MID = "#8E8D92", PALE = "#C9C8CA", LIT = "#EFEEEC", DEEP = "#55545B";
  const limb = (c, x0, y0, x1, y1, w0, w1, col, lw = 4) => { const a = Math.atan2(y1 - y0, x1 - x0), s = Math.sin(a), k = Math.cos(a); poly(c, [[x0 + s * w0, y0 - k * w0], [x1 + s * w1, y1 - k * w1], [x1 - s * w1, y1 + k * w1], [x0 - s * w0, y0 + k * w0]], col, lw ? INK : null, lw); };

  // A soldier in stone with his blade up, on a plinth: about 870 px to its tip, the plinth's foot at y 0.
  const STATUE = [-190, -890, 190, 14];
  function statue(c, seed) {
    poly(c, [[-128, 4], [128, 4], [106, -30], [98, -126], [116, -152], [-116, -152], [-98, -126], [-106, -30]], PALE, INK, 5); poly(c, [[20, 2], [128, 4], [106, -30], [98, -126], [116, -152], [40, -150], [54, -90]], DEEP); line(c, [[-104, -30], [104, -32]], INK, 5); line(c, [[-98, -128], [98, -128]], INK, 5);
    // cloak, legs, coat
    poly(c, [[-44, -524], [54, -524], [128, -350], [166, -196], [112, -214], [70, -172], [16, -208], [-44, -176], [-92, -220], [-84, -350]], MID, INK, 5); poly(c, [[40, -500], [128, -350], [166, -196], [112, -214], [92, -330]], INK); poly(c, [[-70, -330], [-44, -176], [-92, -220], [-84, -330]], INK);
    limb(c, -20, -336, -46, -244, 28, 21, LIT); limb(c, -46, -244, -42, -154, 21, 17, PALE); limb(c, 26, -336, 48, -246, 28, 21, PALE); limb(c, 48, -246, 62, -154, 21, 17, MID); poly(c, [[34, -330], [70, -246], [80, -154], [60, -154], [48, -240]], INK);
    poly(c, [[-66, -150], [-24, -150], [-26, -176], [-58, -178]], INK); poly(c, [[42, -150], [86, -150], [78, -178], [46, -178]], INK);
    poly(c, [[-54, -516], [50, -520], [44, -410], [60, -306], [18, -316], [-6, -296], [-54, -308], [-40, -410]], LIT, INK, 5); poly(c, [[50, -520], [44, -410], [60, -306], [22, -316], [26, -410], [10, -500]], INK); poly(c, [[-42, -404], [44, -408], [44, -388], [-43, -384]], INK); line(c, [[-46, -500], [36, -400]], INK, 6); line(c, [[-16, -380], [-20, -304]], INK, 5);
    // the arm with the blade, the arm at rest
    limb(c, 44, -496, 88, -424, 22, 17, PALE); limb(c, 88, -424, 58, -356, 17, 13, MID); poly(c, [[52, -506], [106, -420], [70, -356], [82, -424]], INK);
    poly(c, [[-108, -668], [-90, -672], [-60, -858], [-70, -884], [-84, -856]], LIT, INK, 4); line(c, [[-94, -680], [-70, -862]], INK, 5); line(c, [[-126, -664], [-74, -674]], INK, 9);
    limb(c, -42, -494, -112, -556, 23, 18, LIT); limb(c, -112, -556, -98, -652, 18, 13, LIT); poly(c, [[-40, -478], [-112, -536], [-124, -560], [-92, -556], [-50, -510]], INK);
    // head: hair and a face half in shadow
    poly(c, [[-16, -540], [18, -542], [22, -512], [-20, -512]], MID, INK, 3); poly(c, [[-34, -606], [28, -608], [32, -570], [14, -538], [-14, -536], [-34, -562]], LIT, INK, 4); poly(c, [[2, -606], [28, -608], [32, -570], [14, -538], [2, -538], [12, -570]], INK); poly(c, [[-42, -588], [-38, -628], [-4, -644], [34, -630], [40, -590], [22, -606], [-6, -598], [-24, -608]], DEEP, INK, 4); line(c, [[-26, -576], [-12, -578]], INK, 5);
    // cracks
    for (let i = 0; i < 7; i++) { const h = q => rnd(seed + 3, i, q); let x = -60 + 120 * h(1), y = -140 - 380 * h(2); const p = [[x, y]]; for (let q = 0; q < 4; q++) p.push([x += 34 * (h(q + 3) - 0.5), y += 12 + 22 * h(q + 8)]); line(c, p, INK, 3); }
  }

  // A colossal Titan from the front, skinless, walking at us: about 960 px, its feet at y 0. ph: the step (a turn is two
  // steps); tone: [light, middle, shade, line], paler the further off it is.
  const TITAN = [-290, -1010, 290, 40];
  function titan(c, ph, seed, tone) {
    const [L, M, D, K] = tone || [LIT, PALE, MID, INK], sw = Math.sin(ph), h = q => rnd(seed + 20, q, 1);
    // muscle: a bundle of long strokes from one end of a limb to the other, bulging in the middle
    const fibre = (x0, y0, x1, y1, w, n, col = K, k = 1) => { const a = Math.atan2(y1 - y0, x1 - x0), nx = -Math.sin(a), ny = Math.cos(a); for (let i = 0; i < n; i++) { const u = (i + 0.5) / n * 2 - 1, v = u * w, b = u * w * 0.5; const p = 0.06 + 0.16 * rnd(seed, i + Math.round(x0), 2), q = 0.80 + 0.18 * rnd(seed, i + Math.round(y1), 3), X = t => x0 + (x1 - x0) * t + nx * v * 0.8, Y = t => y0 + (y1 - y0) * t + ny * v * 0.8; const mx = (X(p) + X(q)) / 2 + nx * b, my = (Y(p) + Y(q)) / 2 + ny * b, t = (3 + 4 * rnd(seed, i + Math.round(x1), 4)) * k; c.beginPath(); c.moveTo(X(p), Y(p)); c.quadraticCurveTo(mx - nx * t, my - ny * t, X(q), Y(q)); c.quadraticCurveTo(mx + nx * t, my + ny * t, X(p), Y(p)); c.fillStyle = col; c.fill(); } };
    const part = (x0, y0, x1, y1, w0, wm, w1, col) => { const a = Math.atan2(y1 - y0, x1 - x0), nx = -Math.sin(a), ny = Math.cos(a), at = (t, w) => [x0 + (x1 - x0) * t + nx * w, y0 + (y1 - y0) * t + ny * w]; poly(c, [at(0, w0), at(0.35, wm), at(0.75, (wm + w1) / 2), at(1, w1), at(1, -w1), at(0.75, -(wm + w1) / 2), at(0.35, -wm), at(0, -w0)], col, K, 5); poly(c, [at(0.02, -w0 * 0.95), at(0.35, -wm * 0.95), at(0.98, -w1 * 0.9), at(0.9, -w1 * 0.2), at(0.45, -wm * 0.35), at(0.12, -w0 * 0.5)], D); };
    // legs: the one that is lifted comes at us, so its shin is short and its foot high
    for (const m of sw > 0 ? [1, -1] : [-1, 1]) {
      const up = Math.max(0, m * sw), hx = m * 58, kx = m * (74 + 14 * up), ky = -236 - 34 * up, fx = m * (72 + 4 * up), fy = -34 - 78 * up; part(hx, -440, kx, ky, 60, 66, 40, up ? L : M); fibre(hx, -436, kx, ky, 46, 6); part(kx, ky, fx, fy, 38, 46, 24, up ? L : M); fibre(kx, ky, fx, fy, 28, 5);
      poly(c, [[kx - 36, ky - 34], [kx + 34, ky - 36], [kx + 33, ky + 22], [kx - 33, ky + 24]], up ? L : M); poly(c, [[kx - 16, ky - 26], [kx + 12, ky - 28], [kx + 22, ky - 6], [kx + 12, ky + 18], [kx - 12, ky + 20], [kx - 22, ky - 4]], L, K, 3); line(c, [[kx - 30, ky - 30], [kx - 34, ky], [kx - 26, ky + 30]], K, 6); line(c, [[kx + 30, ky - 32], [kx + 34, ky], [kx + 26, ky + 28]], K, 6);
      poly(c, [[fx - 28, fy - 8], [fx + 28, fy - 8], [fx + 44 + 6 * m, fy + 34], [fx - 44 + 6 * m, fy + 34]], L, K, 5); for (let i = -2; i < 3; i++) line(c, [[fx + i * 15, fy + 14], [fx + i * 17 + 2, fy + 32]], K, 4);
    }
    c.save(); c.translate(-9 * sw, -8 * Math.abs(Math.cos(ph))); c.rotate(0.022 * sw);
    // arms hang and swing against the legs
    for (const m of [-1, 1]) { const s = 10 * sw * m, ex = m * (206 + 0.5 * s), ey = -566 + s, wx = m * (212 - s), wy = -392 + s * 1.6; part(m * 158, -762, ex, ey, 48, 54, 34, M); fibre(m * 158, -760, ex, ey, 38, 5); part(ex, ey, wx, wy, 33, 38, 20, L); fibre(ex, ey, wx, wy, 26, 5); poly(c, [[wx - 22, wy - 6], [wx + 22, wy - 6], [wx + 30, wy + 40], [wx + 18, wy + 92], [wx - 14, wy + 96], [wx - 28, wy + 42]], L, K, 5); for (let i = -1; i < 2; i++) line(c, [[wx + i * 11, wy + 36], [wx + i * 10, wy + 90]], K, 4); poly(c, [[m * 112, -812], [m * 176, -806], [m * 212, -756], [m * 206, -690], [m * 160, -676], [m * 118, -720]], L, K, 5); fibre(m * 132, -800, m * 192, -690, 34, 5); }
    // trunk
    poly(c, [[-92, -826], [92, -826], [138, -772], [146, -700], [120, -610], [84, -520], [98, -440], [44, -396], [0, -376], [-44, -396], [-98, -440], [-84, -520], [-120, -610], [-146, -700], [-138, -772]], L, K, 6);
    poly(c, [[60, -826], [92, -826], [138, -772], [146, -700], [120, -610], [84, -520], [98, -440], [44, -396], [62, -500], [92, -610], [116, -700], [104, -770]], D);
    for (const m of [-1, 1]) { poly(c, [[m * 6, -776], [m * 74, -790], [m * 122, -752], [m * 112, -690], [m * 58, -664], [m * 8, -676]], m < 0 ? L : M, K, 5); fibre(m * 118, -744, m * 10, -712, 40, 7); for (let i = 0; i < 4; i++) line(c, [[m * (34 + 4 * i), -642 + i * 28], [m * (100 - 8 * i), -654 + i * 30]], K, 5); for (let i = 0; i < 4; i++) stroke(c, m * 3, -604 + i * 50, m * (40 - 3 * i), -616 + i * 50, 4, 9, K); fibre(m * 24, -650, m * 18, -420, 18, 3, D); fibre(m * 66, -600, m * 34, -410, 28, 5); }
    line(c, [[0, -790], [2, -390]], K, 6);
    // neck and head: sunk eyes, no lips
    poly(c, [[-46, -880], [46, -880], [84, -818], [-84, -818]], M, K, 5); fibre(-26, -884, -44, -816, 22, 4); fibre(26, -884, 44, -816, 22, 4);
    poly(c, [[-58, -966], [-36, -1000], [0, -1008], [36, -1000], [58, -966], [56, -916], [40, -872], [16, -856], [-16, -856], [-40, -872], [-56, -916]], L, K, 5); poly(c, [[20, -1002], [36, -1000], [58, -966], [56, -916], [40, -872], [16, -856], [30, -900], [36, -950]], D);
    for (const m of [-1, 1]) { poly(c, [[m * 10, -946], [m * 42, -954], [m * 46, -930], [m * 26, -920], [m * 10, -928]], K); poly(c, [[m * 24, -940], [m * 32, -941], [m * 32, -933], [m * 24, -932]], L); line(c, [[m * 46, -918], [m * 34, -886]], K, 5); }
    poly(c, [[-7, -922], [7, -922], [9, -906], [-9, -906]], K); poly(c, [[-34, -898], [34, -898], [28, -870], [-28, -870]], K); for (let i = -3; i < 4; i++) { poly(c, [[i * 8.6 - 3.4, -895], [i * 8.6 + 3.4, -895], [i * 8.6 + 3.2, -886], [i * 8.6 - 3.2, -886]], L); poly(c, [[i * 7.6 - 3, -883], [i * 7.6 + 3, -883], [i * 7.6 + 2.8, -874], [i * 7.6 - 2.8, -874]], L); }
    for (let i = 0; i < 5; i++) stroke(c, -30 + i * 13, -1000 + 6 * Math.abs(i - 2), -36 + i * 15, -968, 3, 0, K);
    c.restore();
  }

  // A right hand held up open, its palm to us: about 690 px from the wrist to the tips, the wrist's middle at 0, 0.
  const HAND = [-330, -720, 380, 460];
  function hand(c) {
    const finger = (x, y, a, len, w, bend) => {
      const L = [[x, y]], A = [a]; let g = a; for (const f of [0.42, 0.31, 0.27]) { const [px, py] = L[L.length - 1]; L.push([px + Math.sin(g) * len * f, py - Math.cos(g) * len * f]); A.push(g); g += bend; }
      const side = (i, k, m) => [L[i][0] + Math.cos(A[i]) * k * m, L[i][1] + Math.sin(A[i]) * k * m], W = [w, w * 0.97, w * 0.9, w * 0.55], mid = (i, k, m) => { const p = side(i, k, m), q = side(i + 1, k, m); return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; }, T = [L[3][0] + Math.sin(A[3]) * w * 0.42, L[3][1] - Math.cos(A[3]) * w * 0.42];
      poly(c, [side(0, -1, W[0]), mid(0, -1, w * 1.03), side(1, -1, W[1] * 0.93), mid(1, -1, w), side(2, -1, W[2] * 0.93), mid(2, -1, w * 0.88), side(3, -1, W[3]), T, side(3, 1, W[3]), mid(2, 1, w * 0.88), side(2, 1, W[2] * 0.93), mid(1, 1, w), side(1, 1, W[1] * 0.93), mid(0, 1, w * 1.03), side(0, 1, W[0])], LIT, INK, 6);
      // shade down one side, broken at the joints; the creases
      for (let i = 0; i < 3; i++) { const p = side(i, 1, W[i] * 0.95), q = side(i + 1, 1, W[i + 1] * 0.95), m = mid(i, 1, w * (0.58 + 0.14 * (i % 2))); poly(c, [[p[0], p[1]], [q[0], q[1]], [m[0], m[1]]], INK); }
      for (const i of [1, 2]) { line(c, [side(i, -1, W[i] * 0.75), side(i, 1, W[i] * 0.5)], INK, 5); }
    };
    // forearm in its sleeve
    poly(c, [[-76, -20], [82, -20], [96, 150], [122, 450], [-128, 450], [-92, 150]], LIT, INK, 6); poly(c, [[70, -20], [82, -20], [96, 150], [122, 450], [84, 450], [84, 200]], INK); line(c, [[-20, 20], [-30, 170]], INK, 5); line(c, [[10, 30], [8, 130]], INK, 3);
    poly(c, [[-118, 210], [118, 196], [170, 450], [-176, 450]], DEEP, INK, 7); poly(c, [[-118, 210], [118, 196], [124, 232], [-124, 248]], MID, INK, 5); poly(c, [[20, 250], [122, 236], [170, 450], [60, 450]], INK);
    finger(-108, -318, -0.30, 226, 34, 0.08); finger(-40, -352, -0.11, 292, 38, 0.05); finger(34, -358, 0.05, 312, 39, -0.02); finger(106, -330, 0.22, 280, 38, -0.07);
    // thumb, then the palm over the roots of them all
    finger(112, -150, 0.92, 262, 44, -0.24);
    poly(c, [[-78, 6], [-122, -110], [-146, -240], [-140, -336], [-74, -372], [0, -384], [70, -378], [140, -346], [150, -262], [168, -196], [140, -100], [84, 6]], LIT, INK, 6);
    for (const [x, y, w] of [[-108, -330, 29], [-40, -366, 34], [34, -374, 35], [106, -346, 33]]) poly(c, [[x - w, y - 30], [x + w, y - 30], [x + w, y + 24], [x - w, y + 24]], LIT); poly(c, [[128, -206], [178, -196], [164, -130], [122, -110]], LIT); poly(c, [[-74, -30], [80, -30], [78, 34], [-74, 34]], LIT);
    // the palm's lines, the heel of the thumb, ink pooled low
    line(c, [[134, -262], [60, -262], [-6, -214], [-34, -120], [-26, -20]], INK, 9); line(c, [[136, -286], [50, -300], [-40, -250], [-112, -200]], INK, 6); line(c, [[-134, -262], [-60, -306], [30, -336]], INK, 6);
    poly(c, [[-140, -210], [-122, -110], [-78, 6], [-60, 6], [-88, -80], [-114, -150]], INK); poly(c, [[140, -100], [84, 6], [58, 10], [82, -40], [112, -84]], INK); poly(c, [[-70, -330], [-52, -334], [-60, -290]], INK); poly(c, [[0, -340], [14, -342], [6, -300]], INK); poly(c, [[70, -330], [84, -334], [74, -292]], INK);
    for (let i = 0; i < 5; i++) line(c, [[40 + i * 15, -190 + i * 8], [22 + i * 16, -110 + i * 8]], INK, 3);
    line(c, [[-66, 2], [64, -4]], INK, 5); line(c, [[-60, 16], [40, 12]], INK, 3);
  }

  // A long house front in brown and cream, its top left at 0, 0.
  const FRONT = [-20, -40, 1520, 470], BROWN = "#4B2D15";
  function front(c, seed) {
    poly(c, [[0, 0], [1500, 0], [1500, 450], [0, 450]], "#EACB92", BROWN, 6); poly(c, [[-14, -34], [1514, -34], [1500, 4], [0, 4]], "#A87339", BROWN, 5); poly(c, [[0, 372], [1500, 366], [1500, 450], [0, 450]], "#B98448"); line(c, [[0, 150], [1500, 150]], "#A87339", 7); line(c, [[0, 270], [1500, 270]], "#A87339", 7);
    for (let i = 0; i < 17; i++) for (let j = 0; j < 3; j++) { const x = 34 + i * 87, y = 34 + j * 120, h = q => rnd(seed + j, i, q), lit = h(1) < 0.12; poly(c, [[x, y], [x + 44, y], [x + 44, y + 74], [x, y + 74]], lit ? "#FFF3CF" : "#6E431F", BROWN, 4); line(c, [[x + 22, y], [x + 22, y + 74]], "#EACB92", 4); line(c, [[x, y + 30], [x + 44, y + 30]], "#EACB92", 4); line(c, [[x - 6, y + 80], [x + 50, y + 80]], BROWN, 5); }
    for (let i = 0; i < 9; i++) { const h = q => rnd(seed + 9, i, q); c.save(); c.translate(1500 * h(1), 450 * h(2)); c.rotate(h(3) * 6); c.scale(60 + 90 * h(4), 40 + 40 * h(5)); c.fillStyle = "rgba(150,98,46,.35)"; c.fill(FLAKES[i % 12]); c.restore(); }
  }
  // The tower's beams, foot first: [x0, y0, x1, y1, thickness, how high (0-1)]. Its foot is at 0, 0; 860 px tall.
  const BEAMS = (() => {
    const out = [], N = 8, H = 860, half = y => 105 - 66 * y / H; for (let i = 0; i < N; i++) { const y0 = H * i / N, y1 = H * (i + 1) / N, a = half(y0), b = half(y1), u = i / N; out.push([-a, -y0, -b, -y1, 17, u], [a, -y0, b, -y1, 17, u], [-a, -y0, b, -y1, 9, u], [a, -y0, -b, -y1, 9, u], [-b, -y1, b, -y1, 11, u]); }
    out.push([-70, -H, 70, -H, 20, 1], [-54, -H, -54, -H - 60, 9, 1], [54, -H, 54, -H - 60, 9, 1], [-60, -H - 60, 60, -H - 60, 14, 1], [0, -H - 60, 0, -H - 150, 8, 1]); return out;
  })();
  // The tower `q` s after it was hit (before: whole): it goes from where it was hit (0.35 of its height) up and down.
  function tower(c, q, seed) {
    BEAMS.forEach(([x0, y0, x1, y1, w, u], i) => {
      const h = k => rnd(seed + 1, i, k), a = q - Math.abs(u - 0.35) * 0.45 - 0.05 * h(1), mx = (x0 + x1) / 2, my = (y0 + y1) / 2; if (u < 0.12 || a <= 0) { const lean = u > 0.35 && q > 0 ? 0.10 * clamp(q / 0.4) * (u - 0.35) * 900 : 0; line(c, [[x0 + lean, y0], [x1 + lean, y1]], BROWN, w); if (w > 14) line(c, [[x0 + lean - 3, y0], [x1 + lean - 3, y1]], "#B98448", 4); return; }
      const vx = (h(2) - 0.42) * 900, vy = -(260 + 700 * h(3)), r = (h(4) - 0.5) * 9 * a, px = mx + vx * a, py = my + vy * a + 1100 * a * a; if (py > 500) return;
      const C = Math.cos(r), Z = Math.sin(r), dx = (x1 - x0) / 2, dy = (y1 - y0) / 2, ex = dx * C - dy * Z, ey = dx * Z + dy * C; line(c, [[px - ex, py - ey], [px + ex, py + ey]], BROWN, w);
    });
  }
  window.WarProps = { statue, STATUE, titan, TITAN, hand, HAND, front, FRONT, tower };
})();
