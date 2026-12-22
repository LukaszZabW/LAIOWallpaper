// War scene, blasts: flat cut-out puffs in odd colours, black debris, muzzle flashes, puffs of smoke.
(() => {
  const TAU = Math.PI * 2, fract = v => v - Math.floor(v), clamp = v => Math.min(1, Math.max(0, v));
  const rnd = (s, j, n) => fract(Math.sin(s * 0.0131 + j * 127.1 + n * 311.7) * 43758.5453);
  const out = v => 1 - Math.pow(1 - clamp(v), 3), expo = v => (v >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp(v)));

  // A puff's outline: a ring of round bumps with sharp creases between them (unit radius).
  const PUFFS = Array.from({ length: 14 }, (_, k) => {
    const n = 5 + Math.floor(rnd(k, 1, 1) * 4), p = new Path2D(), at = [];
    let a = rnd(k, 2, 2) * TAU;
    for (let i = 0; i < n; i++) { at.push(a); a += TAU / n * (0.7 + 0.6 * rnd(k, i, 3)); }
    const total = a - at[0], a0 = at[0]; for (let i = 0; i < n; i++) at[i] = a0 + (at[i] - a0) * TAU / total;
    const v = i => { const b = at[i % n], r = 0.84 + 0.1 * rnd(k, i % n, 4); return [Math.cos(b) * r, Math.sin(b) * r]; };
    p.moveTo(...v(0));
    for (let i = 0; i < n; i++) {
      const b0 = at[i], b1 = i + 1 < n ? at[i + 1] : at[0] + TAU, w = b1 - b0, r = 1.02 + 0.26 * w * (0.8 + 0.4 * rnd(k, i, 5));
      p.bezierCurveTo(Math.cos(b0 + w * 0.12) * r, Math.sin(b0 + w * 0.12) * r, Math.cos(b1 - w * 0.12) * r, Math.sin(b1 - w * 0.12) * r, ...v(i + 1));
    }
    p.closePath(); return p;
  });
  // A torn flake (the pink blast over the harbour is made of these), and a shard.
  const poly = (k, n, lo, hi, sq = 1) => { const p = new Path2D(); for (let i = 0; i < n; i++) { const a = (i + 0.7 * rnd(k, i, 6)) / n * TAU, r = lo + (hi - lo) * rnd(k, i, 7); p[i ? "lineTo" : "moveTo"](Math.cos(a) * r, Math.sin(a) * r * sq); } p.closePath(); return p; };
  const SHARDS = Array.from({ length: 10 }, (_, k) => poly(k + 40, 4 + k % 3, 0.45, 1.05, 0.34));
  // Torn flakes with curved sides: the lights and darks lying on a puff.
  const FLAKES = Array.from({ length: 12 }, (_, k) => {
    const n = 5 + k % 4, p = new Path2D(), v = i => { const a = (i % n + 0.6 * rnd(k + 70, i % n, 1)) / n * TAU, r = 0.42 + 0.68 * rnd(k + 70, i % n, 2); return [Math.cos(a) * r, Math.sin(a) * r * 0.78]; };
    p.moveTo(...v(0)); for (let i = 0; i < n; i++) { const [x0, y0] = v(i), [x1, y1] = v(i + 1), b = rnd(k + 70, i, 3) < 0.6 ? 1.34 : 0.62; p.quadraticCurveTo((x0 + x1) / 2 * b, (y0 + y1) / 2 * b, x1, y1); } p.closePath(); return p;
  });
  const STAR = Array.from({ length: 4 }, (_, k) => { const p = new Path2D(), n = 18; for (let i = 0; i < n; i++) { const a = i / n * TAU, r = i % 2 ? 0.34 + 0.12 * rnd(k, i, 1) : 0.7 + 0.5 * rnd(k, i, 2); p[i ? "lineTo" : "moveTo"](Math.cos(a) * r, Math.sin(a) * r); } p.closePath(); return p; });

  // dark: the creases; tones: [shade, body, light] sets a puff picks from; hot: its first moment
  const PAL = {
    crimson: { dark: "#4A1022", sets: [["#7E1B33", "#C23A50", "#EE8E90"], ["#8E2238", "#D85563", "#F6B0A6"], ["#6B1630", "#A92C48", "#E27481"], ["#A33C43", "#E98279", "#FBD3BE"], ["#7A2A56", "#C65C86", "#F3B2C4"]], hot: "#FFF3DC" },
    blossom: { dark: "#7B2338", sets: [["#B5495F", "#EFA2A4", "#FFDcD0"], ["#C96A6A", "#F6C0AC", "#FFEBD6"], ["#8C2A3E", "#D0566A", "#F5A9AC"], ["#C98A4E", "#F2CE8C", "#FFF1CC"], ["#A24C78", "#E39ABB", "#FBD8E2"]], hot: "#FFFBEA" },
    jade: { dark: "#0F4A43", sets: [["#1E7A64", "#5CC49A", "#C6F2D6"], ["#2B8C7E", "#7AD8B4", "#DDF8E4"], ["#1B5F77", "#4DA5B8", "#B5E6E6"], ["#4C9A5A", "#A4DE8E", "#EAF9CC"]], hot: "#FFFFFF" },
    violet: { dark: "#2A2358", sets: [["#4B3F8E", "#8D7CC8", "#D3C8F0"], ["#37509A", "#6F92D2", "#C4DBF5"], ["#6C3A86", "#B27AC2", "#E8C6EC"], ["#8A3560", "#D0709A", "#F6C2D4"], ["#3F7391", "#88BCCF", "#DDF1F2"]], hot: "#FFFFFF" },
    ember: { dark: "#4A1D10", sets: [["#A33A14", "#EE7E28", "#FFD071"], ["#B85A12", "#F5AC32", "#FFEB9A"], ["#8C2417", "#D34E2A", "#F9A15A"]], hot: "#FFFFF0" },
    // the riflemen's colours, one a shot
    scarlet: { dark: "#7A1712", sets: [["#B3261C", "#DE4A2F", "#F58A5E"], ["#A01F2B", "#D23A44", "#F07F7B"], ["#C23A17", "#E9662B", "#FBA766"]], hot: "#FFF6E0" },
    gold: { dark: "#7E5A12", sets: [["#C6951F", "#E9C23F", "#FAE68A"], ["#B07C1A", "#DDB02F", "#F6DB72"], ["#CDA63A", "#EFD05C", "#FFF0A8"]], hot: "#FFFDF0" },
    leaf: { dark: "#2C5A2A", sets: [["#4F9A44", "#82C466", "#BFE59A"], ["#3C8A55", "#6CBB7C", "#AFE0B0"], ["#6FA63A", "#A4CF5C", "#D6EE9C"]], hot: "#FAFFF0" },
    teal: { dark: "#125A5E", sets: [["#22908F", "#58BDB6", "#A6E3DA"], ["#1C7F92", "#4DAEC0", "#9BDDE4"], ["#2F9E86", "#6BCBAF", "#B4EBD6"]], hot: "#F4FFFE" },
    cobalt: { dark: "#1B2466", sets: [["#2E46A8", "#5877D6", "#9DB5F2"], ["#3A3A9E", "#6A6BD0", "#ABAEF0"], ["#2560B0", "#5093DA", "#9CCBF4"]], hot: "#F6F9FF" },
    sepia: { dark: "#4B2D15", sets: [["#A87339", "#DDB277", "#FBE9BE"], ["#8A5A2A", "#C8965A", "#F2D59C"], ["#B98448", "#EACB92", "#FFF6D8"]], hot: "#FFFBEA" },
    soot: { dark: "#2C2A2E", sets: [["#55525A", "#8F8B93", "#D0CCD0"], ["#66626A", "#A9A5AA", "#E6E3E3"], ["#45434A", "#77737C", "#B8B4BA"]], hot: "#FFFFFF" },
  };

  // A blast is thousands of small flat shapes: they go to the GPU in one go. sprites(): add(shape, x, y, r, rot, colour),
  // then flush() draws them in that order into the 2D context. The shapes are masks in one texture, their edges cut
  // again at the size drawn, so they stay sharp. Without WebGL they are filled as paths (slow, the same picture).
  const SHAPES = [...PUFFS, ...FLAKES], CELL = 256, COLS = 6, REACH = 1.5, MOST = 6000;
  let gpu;
  function makeGpu() {
    const cv = document.createElement("canvas"), gl = cv.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false }); if (!gl || !gl.getExtension("OES_standard_derivatives")) return null;
    const at = document.createElement("canvas"), rows = Math.ceil(SHAPES.length / COLS); at.width = CELL * COLS; at.height = CELL * rows; const x = at.getContext("2d"); x.fillStyle = "#000"; x.fillRect(0, 0, at.width, at.height); x.fillStyle = "#fff"; x.filter = "blur(2px)";
    SHAPES.forEach((p, i) => { x.save(); x.translate((i % COLS + 0.5) * CELL, (Math.floor(i / COLS) + 0.5) * CELL); x.scale(CELL / 2 / REACH, CELL / 2 / REACH); x.fill(p); x.restore(); });
    const sh = (t, src) => { const o = gl.createShader(t); gl.shaderSource(o, src); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; }, pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, "attribute vec2 p, t; attribute vec3 c; uniform vec2 size; varying vec2 uv; varying vec3 col; void main(){ uv = t; col = c; gl_Position = vec4(p.x / size.x * 2. - 1., 1. - p.y / size.y * 2., 0., 1.); }"));
    gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, "#extension GL_OES_standard_derivatives : enable\nprecision mediump float; varying vec2 uv; varying vec3 col; uniform sampler2D m; void main(){ float v = texture2D(m, uv).r, w = max(fwidth(v) * .7, .004), a = smoothstep(.5 - w, .5 + w, v); gl_FragColor = vec4(col * a, a); }"));
    ["p", "t", "c"].forEach((n, i) => gl.bindAttribLocation(pr, i, n)); gl.linkProgram(pr); gl.useProgram(pr);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, at); for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const idx = new Uint16Array(MOST * 6); for (let i = 0; i < MOST; i++) idx.set([0, 1, 2, 0, 2, 3].map(q => q + i * 4), i * 6);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    [[0, 2, 0], [1, 2, 8], [2, 3, 16]].forEach(([i, n, o]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 28, o); });
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    return { cv, gl, size: gl.getUniformLocation(pr, "size"), rows, buf: new Float32Array(MOST * 28) };
  }
  const rgbOf = new Map(), rgb = c => { let v = rgbOf.get(c); if (!v) rgbOf.set(c, v = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255)); return v; };
  function sprites(ctx) {
    if (gpu === undefined || gpu?.gl.isContextLost()) gpu = makeGpu(); // (lost: the driver started again)
    const base = ctx.getTransform(), W = ctx.canvas.width, H = ctx.canvas.height;
    if (!gpu) return { add(i, x, y, r, rot, col) { ctx.setTransform(base); ctx.translate(x, y); ctx.rotate(rot); ctx.scale(r, r); ctx.fillStyle = col; ctx.fill(SHAPES[i]); }, flush() { ctx.setTransform(base); } };
    const { cv, gl, buf } = gpu, k = Math.min(1, 2560 / W), w = Math.round(W * k), h = Math.round(H * k); let n = 0;
    return {
      add(i, x, y, r, rot, col) {
        const R = r * REACH, X = (base.a * x + base.c * y + base.e) * k, Y = (base.b * x + base.d * y + base.f) * k, S = R * Math.hypot(base.a, base.b) * k; if (n >= MOST || X < -S * 1.5 || Y < -S * 1.5 || X > w + S * 1.5 || Y > h + S * 1.5) return;
        const cs = Math.cos(rot) * R * k, sn = Math.sin(rot) * R * k, ax = base.a * cs + base.c * sn, ay = base.b * cs + base.d * sn, bx = -base.a * sn + base.c * cs, by = -base.b * sn + base.d * cs, u = (i % COLS) / COLS, v = Math.floor(i / COLS) / gpu.rows, du = 1 / COLS, dv = 1 / gpu.rows, [cr, cg, cb] = rgb(col);
        let o = n++ * 28; for (let q = 0; q < 4; q++) { const sx = q === 1 || q === 2 ? 1 : -1, sy = q > 1 ? 1 : -1; buf[o++] = X + ax * sx + bx * sy; buf[o++] = Y + ay * sx + by * sy; buf[o++] = u + (sx > 0 ? du : 0); buf[o++] = v + (sy > 0 ? dv : 0); buf[o++] = cr; buf[o++] = cg; buf[o++] = cb; }
      },
      flush() {
        if (!n) return; if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
        gl.viewport(0, 0, w, h); gl.uniform2f(gpu.size, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); gl.bufferData(gl.ARRAY_BUFFER, buf.subarray(0, n * 28), gl.STREAM_DRAW); gl.drawElements(gl.TRIANGLES, n * 6, gl.UNSIGNED_SHORT, 0);
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(cv, 0, 0, W, H); ctx.setTransform(base);
      },
    };
  }

  const lobes = new Map(); // a blast's puffs, laid out once
  function layout(seed, n, shape, torn) {
    const key = `${seed}|${n}|${shape}|${torn}`; let L = lobes.get(key); if (L) return L;
    L = [];
    for (let j = 0; j < n; j++) {
      const h = q => rnd(seed, j, q), q = Math.sqrt((j + 0.5) / n);
      let x, y, d;
      if (shape === "dome") { const a = Math.PI * (0.03 + 0.94 * h(1)); d = q; x = Math.cos(a) * q * 1.12; y = -Math.sin(a) * q * 0.98; }
      else if (shape === "mushroom") {
        if (h(8) < 0.3) { const u = h(1); x = (h(2) - 0.5) * (0.34 + 0.3 * Math.pow(1 - u, 3)); y = -u * 0.75; d = 0.25 + 0.3 * u; }
        else { const a = h(1) * TAU; x = Math.cos(a) * q * 0.86; y = -0.98 + Math.sin(a) * q * 0.46 - 0.12 * (1 - Math.abs(x)); d = 0.45 + 0.5 * q; }
      } else { const a = h(1) * TAU; d = q; x = Math.cos(a) * q; y = Math.sin(a) * q * (shape === "flat" ? 0.62 : 1); }
      L.push({ x, y, d, r: (0.075 + 0.13 * h(3) * h(3) + 0.03 * h(4)) * (1.25 - 0.5 * d) * (n < 100 ? 1.3 : 1) * (1 - 0.28 * torn), p: h(10) < torn ? PUFFS.length + Math.floor(h(5) * FLAKES.length) : Math.floor(h(5) * PUFFS.length), c: h(6), ph: h(7) * TAU, z: d + 0.55 * (h(9) - 0.5), j });
    }
    L.sort((a, b) => b.z - a.z); lobes.set(key, L); return L;
  }

  // One blast at x, y (its foot for "dome" and "mushroom"), R px, `s` seconds after it went off. o: pal, seed, shape, n, life (s until it goes), slow
  function blast(ctx, x, y, R, s, o) {
    if (s < 0 || s > o.life + 2) return;
    const pal = PAL[o.pal], torn = o.torn || 0, L = layout(o.seed, o.n || 90, o.shape || "ball", torn), slow = o.slow || 1, sz = R;
    const grow = 0.06 + 0.94 * expo(s / (1.25 * slow)) + 0.05 * s / slow, G = sprites(ctx), F = PUFFS.length;
    const hot = 1 - clamp((s - 0.05) / (0.22 * slow));
    const put = G.add;
    const vis = [];
    for (const l of L) {
      const born = l.d * 0.28 * slow, k = out((s - born) / (0.35 * slow)); if (k <= 0) continue;
      const gone = clamp((s - o.life - l.c * 0.8) / 1.1), r = l.r * sz * k * (1 - gone * gone) * (1 + 0.05 * Math.sin(s * 2.2 + l.ph)) * (0.85 + 0.15 * grow); if (r < 0.6) continue;
      const lift = o.shape === "ball" || o.shape === "flat" ? 0 : -s * R * 0.018;
      vis.push([l, x + l.x * sz * grow + gone * l.x * R * 0.25, y + l.y * sz * grow + lift - gone * R * 0.12, r]);
    }
    // the creases first, as one dark mass, then each puff in the tone its place in the whole gives it (light from the
    // upper left), torn flakes of light and dark on it
    for (const [l, px, py, r] of vis) put(l.p, px, py, r * 1.03 + Math.min(R * 0.012, 5), l.ph, pal.dark);
    const mid = o.shape === "dome" ? -0.42 : o.shape === "mushroom" ? -0.8 : 0;
    for (const [l, px, py, r] of vis) {
      const h = q => rnd(o.seed + 31, l.j, q), set = pal.sets[Math.floor(l.c * pal.sets.length)], lit = -l.x * 0.50 - (l.y - mid) * 0.95 - (l.z - 0.6) * 0.5 + 0.55 * (h(1) - 0.5), rot = l.ph + s * 0.12 * (l.c - 0.5);
      const tier = lit > 0.34 ? 2 : lit > -0.16 ? 1 : 0, at = (k) => hot > 0.25 + 0.25 * k ? pal.hot : k < 0 ? pal.dark : set[k];
      put(l.p, px + r * 0.05, py + r * 0.07, r * 1.02, rot, at(tier - 1));
      put(l.p, px, py, r * 0.93, rot, at(Math.min(tier, 1)));
      put(F + (l.j * 5) % 12, px + r * 0.26, py + r * 0.36, r * 0.58, rot + 2, at(Math.min(tier, 1) - 1));
      if (tier) { put(F + l.j % 12, px - r * 0.20, py - r * 0.26, r * (0.5 + 0.25 * h(2)), h(3) * 6, at(tier)); if (h(4) < 0.75) put(F + (l.j * 7 + 3) % 12, px - r * (0.62 - 0.5 * h(5)), py - r * (0.1 + 0.5 * h(6)), r * 0.24, h(7) * 6, hot > 0 ? pal.hot : tier > 1 ? "#FFF9F0" : set[2]); }
    }
    // loose flakes torn off round its edge
    for (let j = 0; j < vis.length * (0.4 + 0.9 * torn); j++) { const [l, px, py, r] = vis[Math.floor(rnd(o.seed + 32, j, 1) * vis.length)], q = rnd(o.seed + 32, j, 2), k = 1.0 + (0.25 + 0.3 * torn) * q + 0.06 * s; if (l.d < 0.6) continue; put(F + j % 12, x + (px - x) * k, y + (py - y) * k, r * 0.26 * (0.4 + q), j + s, q < 0.4 ? pal.dark : pal.sets[j % pal.sets.length][q < 0.75 ? 1 : 2]); }
    G.flush();
  }

  // A skull made of smoke, both halves alike: it comes out of the blast's colours in the first third of a second and its
  // jaw drops. x, y: its middle; R: half its height. o: seed, jaw (s until it has dropped).
  const skulls = new Map();
  function skullOf(seed) {
    let L = skulls.get(seed); if (L) return L; L = []; const st = 0.078;
    for (let j = 0, v = -0.98; v < 0.98; v += st * 0.86, j++) for (let i = 0, u = (j % 2) * st / 2; u < 0.9; u += st, i++) {
      const h = q => rnd(seed + j, i, q), x = u + (u ? 0.022 * (h(1) - 0.5) : 0), y = v + 0.022 * (h(2) - 0.5), top = Math.pow(x / 0.80, 2) + Math.pow((y + 0.30) / 0.68, 2);
      if (!(top < 1 || (y > -0.1 && y < 0.36 && x < 0.70 - 0.5 * Math.max(0, y - 0.1)) || (y > 0.3 && y < 0.94 && x < 0.50 - 0.42 * Math.max(0, y - 0.62)))) continue;
      const eye = Math.pow((x - 0.335) / 0.215, 2) + Math.pow((y - 0.0 - 0.14 * (x - 0.33)) / 0.18, 2), nose = y > 0.17 && y < 0.40 && x < 0.03 + 0.42 * (y - 0.17), mouth = y > 0.50 && y < 0.74 && x < 0.40;
      const zone = eye < 0.55 || nose ? "pit" : eye < 1 ? "rim" : mouth ? "pit" : eye < 1.7 && y < 0 ? "brow" : y > 0.12 && x > 0.40 - 0.2 * (y - 0.12) ? "cheek" : top > 0.8 && y < 0 ? "edge" : "bone";
      for (const m of u < st * 0.4 ? [1] : [1, -1]) L.push({ x: x * m, y, m, r: 0.056 + 0.026 * h(3), zone, p: Math.floor(h(4) * PUFFS.length), c: h(5), k: h(6), rot: h(7) * 6, low: y > 0.62, z: h(8) });
    }
    const rank = { edge: 0, cheek: 1, bone: 2, brow: 3, rim: 4, pit: 5 }; L.sort((a, b) => rank[a.zone] - rank[b.zone] || a.z - b.z); skulls.set(seed, L); return L;
  }
  const BONE = { bone: [["#D9A79C", "#F8E4D2", "#FFFCF0"], ["#DDB58A", "#FBEBCB", "#FFFDF2"], ["#CFA0B4", "#F4DDE2", "#FFFAF4"]], edge: [["#B5495F", "#EDA79C", "#FCDCC8"], ["#A24C78", "#D99ABB", "#F6D3DF"], ["#C98A4E", "#F2CE8C", "#FFF1CC"]], brow: [["#8C2417", "#E0662E", "#F9C95A"], ["#7E1B33", "#C23A50", "#F2A08E"]], cheek: [["#6C3A86", "#B27AC2", "#E8C6EC"], ["#8E2238", "#D85563", "#F6B0A6"], ["#B85A12", "#F5AC32", "#FFEB9A"], ["#B5495F", "#EFA2A4", "#FFDCD0"]], rim: [["#5A1420", "#B02B34", "#F08A3C"], ["#4A1022", "#8E2238", "#E9B23F"]], pit: [["#1C0E14", "#2E111B", "#5E1826"]] };
  function skull(ctx, x, y, R, s, o) {
    if (s < 0) return; const L = skullOf(o.seed), G = sprites(ctx), F = PUFFS.length, grow = 0.25 + 0.75 * expo(s / 0.7), drop = 0.17 * out((s - 0.25) / (o.jaw || 0.7)), wild = PAL.crimson.sets;
    // all the creases first, so the puffs run together into one mass; then each in the tone its place gives it
    const now = []; for (const l of L) { const k = out(s / 0.22 - l.k * 0.5); if (k > 0) now.push([l, x + l.x * R * grow, y + (l.y + (l.low ? drop : 0) + 0.006 * Math.sin(s * 3 + l.rot)) * R * grow, l.r * R * grow * k * (l.zone === "bone" ? 1.25 : 1), s > 0.1 + 0.24 * l.k]); }
    const hot = s < 0.1; for (const [l, px, py, r, face] of now) G.add(l.p, px, py, r * 1.12 + 3, l.rot * l.m, face ? "#5A1A2A" : PAL.crimson.dark);
    for (const [l, px, py, r, face] of now) {
      const pit = l.zone === "pit" && face, set = face ? BONE[l.zone][Math.floor(l.c * BONE[l.zone].length)] : wild[Math.floor(l.c * wild.length)], lit = 0.62 - Math.abs(l.x) * 0.95 - (l.y + 0.45) * 0.42 + 0.5 * (l.z - 0.5), tier = pit ? 0 : lit > 0.22 ? 2 : lit > -0.28 ? 1 : 0;
      if (hot) { G.add(l.p, px, py, r, l.rot * l.m, "#FFF3DC"); continue; }
      G.add(l.p, px, py, r, l.rot * l.m, set[Math.max(0, tier - 1)]); G.add(l.p, px - r * 0.06, py - r * 0.10, r * 0.9, l.rot * l.m, set[tier]);
      if (tier < 2 && l.c > 0.4) G.add(F + l.p % 12, px - r * 0.12, py - r * 0.32, r * (pit ? 0.35 : 0.5), l.rot, set[tier + 1]); else if (tier === 2 && l.c < 0.3) G.add(F + (l.p * 5) % 12, px + r * 0.2, py + r * 0.36, r * 0.5, l.rot + 2, set[1]);
    }
    G.flush(); const a = clamp((s - 0.2) / 0.15); if (a <= 0) return;
    // the teeth: two rows, the lower one going down with the jaw
    const q = R * grow; ctx.save(); ctx.translate(x, y); ctx.scale(q * a + q * (1 - a) * 0.9, q); ctx.globalAlpha = a;
    for (const row of [0, 1]) for (let i = -4; i <= 4; i++) { const h = k => rnd(o.seed + 60 + row, Math.abs(i), k), w = 0.074 - 0.006 * Math.abs(i), cx = i * 0.077, up = row ? 0.635 + drop : 0.485 + 0.012 * Math.abs(i) * 0.5, l = (row ? 0.095 : 0.125) - 0.008 * Math.abs(i) + 0.012 * h(1); ctx.beginPath(); ctx.roundRect(cx - w / 2, up, w, l, row ? [0.02, 0.02, 0.008, 0.008] : [0.008, 0.008, 0.024, 0.024]); ctx.fillStyle = "#FFF6E2"; ctx.fill(); ctx.lineWidth = 0.009; ctx.strokeStyle = "#3A1420"; ctx.stroke(); ctx.fillStyle = h(2) < 0.5 ? "#F2CE8C" : "#E3B3A6"; ctx.beginPath(); ctx.roundRect(cx + w * 0.12, up + l * 0.15, w * 0.24, l * 0.7, 0.01); ctx.fill(); }
    ctx.restore();
  }

  // Flying through coloured smoke: puffs stream out of cx, cy past the camera, lit from the middle, which stays open.
  // o: pals, seed; stop: from then on (s) no new ones come and the last fly off, all gone about 0.3 s later.
  function dive(ctx, cx, cy, s, o) {
    const run = q => 0.75 * q + 0.3 * (1 - Math.exp(-q * 7)), stop = o.stop ?? 1e9, x = Math.max(0, s - stop), u = run(s) + 3 * x + 6 * x * x, last = run(Math.min(s, stop)), G = sprites(ctx), F = PUFFS.length, vis = [];
    for (let j = 0; j < 210; j++) {
      const h = q => rnd(o.seed + 3, j, q), p = h(1) + u, turn = Math.floor(p); if (turn > Math.floor(h(1) + last)) continue;
      const f = p - turn, z = 1.75 * Math.pow(1 - f, 1.5) + 0.1, g = q => rnd(o.seed + 5 + turn, j, q), a = g(1) * TAU + 0.12 * s, d = (250 + 210 * g(2) * g(2)) / z, r = (52 + 62 * g(3)) / z * out(f / 0.16);
      if (d - r * 1.4 > 1250 || r < 1) continue; vis.push([z, cx + Math.cos(a) * d * 1.15, cy + Math.sin(a) * d * 0.9, r, a, j, g]);
    }
    vis.sort((p, q) => q[0] - p[0]);
    for (const [z, px, py, r, a, j, g] of vis) {
      const pal = PAL[o.pals[g(4) < 0.62 ? 0 : 1]], set = pal.sets[Math.floor(g(5) * pal.sets.length)], ix = -Math.cos(a), iy = -Math.sin(a), rot = g(6) * 6 + s * (g(7) - 0.5), k = Math.floor(g(8) * PUFFS.length), tier = z > 1.0 ? 2 : z > 0.42 || g(9) < 0.3 ? 1 : 0;
      G.add(k, px, py, r * 1.03 + Math.min(r * 0.06, 6), rot, pal.dark);
      G.add(k, px, py, r, rot, tier ? set[tier - 1] : pal.dark);
      G.add(k, px + ix * r * 0.07, py + iy * r * 0.07, r * 0.9, rot, set[tier ? Math.min(tier, 1) : 0]);
      G.add(F + j % 12, px - ix * r * 0.42, py - iy * r * 0.42, r * 0.5, rot + 2, tier ? set[0] : pal.dark);
      G.add(F + (j * 5 + 1) % 12, px + ix * r * 0.36, py + iy * r * 0.36, r * (0.46 + 0.16 * g(10)), a, set[Math.min(2, tier + 1)]);
      if (g(11) < 0.7) G.add(F + (j * 7 + 3) % 12, px + ix * r * 0.62, py + iy * r * 0.62, r * 0.2, a + 1, tier ? "#FFF9F0" : set[2]);
    }
    G.flush();
  }

  // Black debris thrown from x, y: `v` px a second, falling at g.
  function debris(ctx, x, y, s, o) {
    if (s < 0 || s > o.life) return;
    const base = ctx.getTransform(); ctx.fillStyle = o.col || "#17151A";
    for (let j = 0; j < o.n; j++) {
      const h = q => rnd(o.seed + 7, j, q), a = o.dir != null ? o.dir + (h(1) - 0.5) * o.spread : h(1) * TAU, v = o.v * (0.25 + 0.75 * h(2)), d = v * (1 - Math.exp(-s * 1.6)) / 1.6;
      const px = x + Math.cos(a) * d, py = y + Math.sin(a) * d + o.g * s * s / 2, r = o.r * (0.3 + 0.7 * h(3) * h(3)) * (1 - clamp((s - o.life * 0.6) / (o.life * 0.4)));
      if (r < 0.4 || (o.floor != null && py > o.floor)) continue;
      ctx.setTransform(base); ctx.translate(px, py); ctx.rotate(a + s * 6 * (h(4) - 0.5)); ctx.scale(r * (1 + 1.2 * Math.exp(-s * 3)), r); ctx.fill(SHARDS[j % SHARDS.length]);
    }
    ctx.setTransform(base);
  }

  // Debris flying at the camera from cx, cy (inside the burst).
  function rush(ctx, cx, cy, s, n, seed, reach) {
    const base = ctx.getTransform();
    for (let j = 0; j < n; j++) {
      const h = q => rnd(seed, j, q), p = fract(h(1) + s * (0.55 + 0.5 * h(2))), z = 1.05 - p, a = h(3) * TAU + 0.0, d = reach * (0.05 + 0.10 * h(4)) / (z * z + 0.02), r = reach * 0.011 * (0.4 + h(5)) / (z * z + 0.03);
      if (d > reach * 1.9) continue;
      ctx.setTransform(base); ctx.translate(cx + Math.cos(a) * d, cy + Math.sin(a) * d); ctx.rotate(a + (h(6) - 0.5) * 0.7); ctx.scale(r * 1.7, r * 1.15);
      ctx.globalAlpha = clamp(p * 6); ctx.fillStyle = h(7) < 0.75 ? "#1B1511" : "#5A3414"; ctx.fill(SHARDS[j % SHARDS.length]);
    }
    ctx.globalAlpha = 1; ctx.setTransform(base);
  }

  // A gun going off: a torn star, then a puff that drifts.
  function muzzle(ctx, x, y, dir, r, s, seed) {
    if (s < 0 || s > 1.4) return;
    const base = ctx.getTransform();
    if (s > 0.02) for (let j = 0; j < 9; j++) {
      const h = q => rnd(seed, j, q), k = out(s / 0.5), d = r * (0.3 + 2.0 * h(1)) * k, a = dir + (h(2) - 0.5) * 0.9, q = r * (0.28 + 0.34 * h(3)) * k * (1 - clamp((s - 0.6 - 0.3 * h(4)) / 0.5)); if (q < 0.5) continue;
      const px = x + Math.cos(a) * d, py = y + Math.sin(a) * d - s * r * 0.5, p = PUFFS[j];
      for (const [f, c, o] of [[1.1, "#57525A", 0], [0.95, h(5) < 0.4 ? "#E7A9A6" : "#BDB8BC", 0], [0.55, "#F5F1EE", 0.25]]) { ctx.setTransform(base); ctx.translate(px - q * o, py - q * o); ctx.rotate(j); ctx.scale(q * f, q * f); ctx.fillStyle = c; ctx.fill(p); }
    }
    if (s < 0.22) {
      const k = 1.2 * Math.min(1, 0.45 + s / 0.045) * (1 - Math.pow(s / 0.22, 2.2));
      for (const [f, c] of [[1.5, "#C8371F"], [1.2, "#F5962B"], [0.85, "#FFE36B"], [0.5, "#FFFFFF"]]) { ctx.setTransform(base); ctx.translate(x, y); ctx.rotate(dir); ctx.translate(r * f * 0.75, 0); ctx.scale(r * f * k * 1.35, r * f * k * 0.62); ctx.fillStyle = c; ctx.fill(STAR[seed % 4]); }
    }
    ctx.setTransform(base);
  }
  // A rifle shot in colour: a feathered splash out of the muzzle at x, y along dir, which swells into one lump of cloud
  // there; its streak leaves along the barrel, then breaks up and curls away as a wisp. R: the cloud's size, px.
  // o: pal, seed, life (s until it goes), w: the streak's width
  function shot(ctx, x, y, dir, R, s, o) {
    if (s < 0 || s > o.life + 2) return;
    const pal = PAL[o.pal], dx = Math.cos(dir), dy = Math.sin(dir), H = (j, q) => rnd(o.seed + 91, j, q), P = (u, v) => [x + dx * u - dy * v, y + dy * u + dx * v], main = pal.sets[0];
    // the streak: out of the picture in 0.05 s; what is left near the gun wavers, thins and curls
    if (s < 0.75) {
      const far = 2600, head = far * clamp(s / 0.05), end = s < 0.09 ? head : R * 1.5 + (far - R * 1.5) * Math.pow(1 - clamp((s - 0.09) / 0.2), 2), loose = clamp((s - 0.07) / 0.6), n = 40;
      for (const [f, col, off] of [[1.7, pal.dark, 0], [1.15, main[0], 0.1], [0.62, s < 0.07 ? "#FFFFFF" : main[1], -0.16]]) {
        const a = [], c = [];
        for (let i = 0; i <= n; i++) {
          const k = i / n, u = end * k, wave = loose * R * 0.42 * k * Math.sin(k * 7.5 - s * 5 + o.seed) + loose * loose * R * 0.5 * k * k, brush = 0.72 + 0.5 * H(i, 1) * (0.4 + loose), w = o.w * f * brush * Math.pow(1 - k, 0.55) * Math.min(1, 0.35 + k * 9) * (1 - loose * loose) * (s < 0.09 ? 0.75 : 1);
          a.push(P(u, -wave + off * o.w - w)); c.push(P(u, -wave + off * o.w + w));
        }
        ctx.fillStyle = col; ctx.beginPath(); a.concat(c.reverse()).forEach((p, i) => ctx[i ? "lineTo" : "moveTo"](...p)); ctx.fill();
      }
    }
    // the splash: feathers of colour thrown forward, pulled back into the cloud as it swells
    if (s < 0.24) {
      const k = Math.min(1, 0.55 + s / 0.05) * (1 - Math.pow(clamp((s - 0.05) / 0.19), 1.5));
      for (const [f, col] of [[1.12, pal.dark], [1, main[0]], [0.8, main[1]]]) {
        ctx.fillStyle = col; ctx.beginPath();
        for (let j = 0; j < 15; j++) { const v = (j - 7) / 7 + 0.12 * (H(j, 2) - 0.5), a = dir + v * 1.25, l = R * k * f * (1.25 - 0.75 * Math.abs(v)) * (0.65 + 0.6 * H(j, 3)), w = R * 0.15 * f * k, bx = x + dx * R * 0.12, by = y + dy * R * 0.12, ca = Math.cos(a), sa = Math.sin(a), bend = R * 0.12 * (H(j, 4) - 0.5); ctx.moveTo(bx - sa * w, by + ca * w); ctx.quadraticCurveTo(bx + ca * l * 0.55 - sa * (w * 0.8 + bend), by + sa * l * 0.55 + ca * (w * 0.8 + bend), bx + ca * l, by + sa * l); ctx.quadraticCurveTo(bx + ca * l * 0.55 + sa * (w * 0.8 - bend), by + sa * l * 0.55 - ca * (w * 0.8 - bend), bx + sa * w, by - ca * w); }
        ctx.fill();
      }
    }
    // the cloud: big soft lumps strung along the barrel's line, wandering off it, no two clouds alike; small ones sit on
    // their edges. All of it comes out of the muzzle and slows down.
    const G = sprites(ctx), F = PUFFS.length, vis = [], gone = clamp((s - o.life) / 1.4), big = [], tilt = 0.5 * (H(1, 20) - 0.5);
    for (let j = 0; j < 11; j++) { const u = 0.10 + 1.15 * (j + 0.8 * H(j, 5)) / 11, side = j % 3 ? 0.30 : 0.56; big.push([u, (H(j, 6) - 0.5) * 2 * side * (0.5 + u * 0.6) + tilt * (u - 0.5), (0.15 + 0.20 * H(j, 7)) * (0.75 + 0.45 * Math.sin(Math.PI * clamp(u / 1.3)))]); }
    for (let j = 0; j < (R > 300 ? 75 : 45); j++) {
      const first = j < 11, m = big[j % 11], a = H(j, 5) * TAU, u = first ? m[0] : m[0] + Math.cos(a) * m[2] * 0.95, v = first ? m[1] : m[1] + Math.sin(a) * m[2] * 0.95, size = first ? m[2] : m[2] * (0.22 + 0.34 * H(j, 7));
      const k = 1 - Math.exp(-(s + 0.012) * (first ? 14 - 5 * u : 9)), r = R * size * out((s + 0.01) / (first ? 0.14 : 0.24)) * (1 + 0.12 * out(s / 2.5) + 0.03 * Math.sin(s * 1.8 + a)) * (1 - gone * gone); if (r < 1) continue;
      const [px, py] = P(R * u * k * (1 + 0.08 * out(s / 2)), R * v * k * (1 + 0.15 * out(s / 2))); vis.push([j, first, px + 7 * s, py - 5 * s, r]);
    }
    vis.sort((p, q) => q[1] - p[1] || H(p[0], 21) - H(q[0], 21));
    for (const [j, , px, py, r] of vis) G.add(j % F, px, py, r * 1.03 + Math.min(4.5, R * 0.016), H(j, 8) * 6, pal.dark);
    const cx = x + dx * R * 0.62, cy = y + dy * R * 0.62;
    for (const [j, first, px, py, r] of vis) {
      const set = pal.sets[H(j, 9) < 0.6 ? 0 : 1 + Math.floor(H(j, 10) * (pal.sets.length - 1))], rot = H(j, 8) * 6, lit = -(px - cx) / R * 0.7 - (py - cy) / R * 1.1 + 0.35 * (H(j, 11) - 0.5), tier = lit > 0.12 ? 2 : lit > -0.34 ? 1 : 0, c = i => i < 0 ? pal.dark : set[i];
      G.add(j % F, px, py, r, rot, c(tier ? 0 : -1)); G.add(j % F, px - r * 0.05, py - r * 0.09, r * 0.91, rot, c(tier ? 1 : 0));
      if (first || H(j, 12) < 0.5) G.add(F + (j * 5) % 12, px + r * 0.24, py + r * 0.40, r * 0.55, rot + 2, c(tier - 1));
      if (tier) G.add(F + j % 12, px - r * 0.18, py - r * 0.30, r * (tier > 1 ? 0.62 : 0.42), rot + 1, c(tier));
      if (first && tier > 1) G.add(F + (j * 7 + 3) % 12, px - r * 0.38, py - r * 0.46, r * 0.20, rot, "#FFF9F0");
    }
    // spots of it flung ahead, and the flash in the muzzle, two frames long
    if (s < 0.045) { G.add(F + 2, x + dx * R * 0.10, y + dy * R * 0.10, R * 0.26, dir, pal.hot); G.add(F + 5, x + dx * R * 0.34, y + dy * R * 0.34, R * 0.15, dir, pal.hot); }
    for (let j = 0; j < 16; j++) { const a = dir + (H(j, 13) - 0.5) * 1.7, d = R * (0.9 + 1.1 * H(j, 14)) * (1 - Math.exp(-s * 8)), r = R * 0.055 * (0.3 + H(j, 15)) * (1 - clamp((s - 0.35 - 0.5 * H(j, 16)) / 0.5)); if (r > 0.6) G.add(F + j % 12, x + Math.cos(a) * d, y + Math.sin(a) * d + 160 * s * s, r, a, j % 3 ? main[1] : main[0]); }
    G.flush();
  }
  // What a shot leaves in the sky: a soft band of its colour along its way, widening and drifting up, gone after `life` s.
  function trail(ctx, x, y, dir, s, o) {
    if (s < 0.04 || s > o.life) return;
    const set = PAL[o.pal].sets[0], dx = Math.cos(dir), dy = Math.sin(dir), H = (j, q) => rnd(o.seed + 131, j, q), wide = out(s / 3.5), a = out((s - 0.04) / 0.25) * Math.pow(1 - s / o.life, 1.3), n = 26, far = 2300;
    for (const [f, col, al] of [[1.5, set[2], 0.30], [1, set[1], 0.34], [0.5, set[1], 0.40]]) {
      const up = [], low = [];
      for (let i = 0; i <= n; i++) {
        const k = i / n, u = far * k, swell = 0.55 + 0.45 * Math.sin(k * 17 + o.seed * 1.7) + 0.5 * H(i, 1), w = f * (6 + o.w * wide * (0.25 + 1.5 * k)) * (0.55 + 0.6 * swell) * Math.min(1, k * 6), v = -(46 * wide + 9 * s) * k + 34 * wide * Math.sin(k * 9 + o.seed + s * 0.35), cx = x + dx * u - dy * v, cy = y + dy * u + dx * v;
        up.push([cx + dy * w, cy - dx * w]); low.push([cx - dy * w, cy + dx * w]);
      }
      const p = up.concat(low.reverse()); ctx.globalAlpha = a * al; ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(...p[0]);
      for (let i = 1; i < p.length; i++) { const q = p[(i + 1) % p.length]; ctx.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + q[0]) / 2, (p[i][1] + q[1]) / 2); } ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  window.WarBlast = { shot, trail, blast, dive, skull, debris, rush, muzzle, PUFFS, FLAKES, SHARDS, PAL, rnd, fract, clamp, out, expo, TAU };
})();
