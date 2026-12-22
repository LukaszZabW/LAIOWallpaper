// A song scene's plan: which shot shows when, where its hits fall and how each line is set, worked out once. The shots
// are score.js's when it knows this version of the song, else worked out from the song's timed lines. Needs lyricsengine.js (its word splitting and its reading of verse and chorus).
//   plan(song) -> { shots: [{ kind, from, to, seed, loud, hits }], lines: [...], length }   all times in seconds
// Verses and breaks are calm (ships far off, the march, colour in the sky, rain); a chorus is loud: the inside of the
// burst just before it, then tanks, the harbour and the sea going up. Cuts fall where a line starts. The same song
// always gets the same plan, so it can be sought in, and paused, freely.
(() => {
  const CALM = ["fleet", "march", "sky", "haven", "rain"], LOUD = ["volley", "tanks", "harbour", "sea", "statues", "titans", "dome", "tower"];
  const STAIN = { tanks: "crimson", harbour: "crimson", sea: "violet", fleet: "violet", march: "jade", sky: "rainbow", haven: "ember", rain: "rainbow", volley: "rainbow", bloom: "crimson", airship: "violet", statues: "violet", titans: "jade", skull: "crimson", dome: "jade", tower: "ember", hand: "rainbow" };
  // Where a shot leaves room for words: the middle, the width, the size, the slant.
  const SLOT = { fleet: [560, 850, 900, 150, -0.045], sea: [540, 262, 860, 150, -0.03], volley: [540, 262, 860, 150, -0.03], bloom: [540, 262, 860, 150, -0.03], airship: [560, 850, 900, 150, -0.04], haven: [560, 300, 900, 150, -0.03], harbour: [550, 300, 880, 165, -0.035], tanks: [560, 262, 880, 160, 0.025],
    march: [570, 300, 900, 150, -0.03], sky: [960, 560, 1250, 160, -0.02], rain: [650, 380, 980, 150, 0], statues: [540, 262, 860, 150, -0.03], titans: [540, 262, 860, 150, -0.03], skull: [500, 262, 780, 150, -0.03], dome: [540, 262, 860, 150, -0.03], tower: [540, 262, 860, 150, -0.03], hand: [560, 330, 860, 150, -0.03] };
  const WIDE = /[\u1100-\u11ff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uff00-\uff60]/;
  const em = w => [...w].reduce((a, ch) => a + (WIDE.test(ch) ? 1.02 : /[ilI1.,'!]/.test(ch) ? 0.3 : /[mwMW]/.test(ch) ? 0.76 : 0.54), 0);

  function plan(song) {
    const T = window.LaioLyrics, timed = song.sync === "LINE_SYNCED" && Array.isArray(song.lines) ? song.lines : [];
    const toks = timed.map(l => T.toksOf(l.w)), roles = timed.length ? T.shapeOf(timed, toks).roles : [];
    const L = []; timed.forEach((l, i) => { if (toks[i].length) L.push({ t: l.t / 1000, i, words: toks[i].map(k => k.w), d: l.d, x: l.x, loud: roles[i] === "chorus" || roles[i] === "peak", n: 0 }); });
    // No chorus found (a song that is nearly all repeats, or never repeats): lines that come back are loud, unless that is
    // most or next to none of them; then every third stretch of 13 s is.
    if (L.length && !L.some(l => l.loud)) {
      const key = l => l.words.join(" ").toLowerCase(), count = new Map(); L.forEach(l => count.set(key(l), (count.get(key(l)) || 0) + 1));
      const back = L.filter(l => count.get(key(l)) > 1).length / L.length, by = back >= 0.15 && back <= 0.7 ? l => count.get(key(l)) > 1 : l => Math.floor((l.t - L[0].t) / 13) % 3 === 2;
      L.forEach(l => { l.loud = by(l); });
    }
    const length = Math.max((song.durationMs || 0) / 1000, L.length ? L[L.length - 1].t + 12 : 0) || 240;
    // each line's words: when they are known to be sung, else spread by length over most of the line
    L.forEach((l, k) => {
      const next = k + 1 < L.length ? L[k + 1].t : length, room = Math.max(0.25, next - l.t), sizes = l.words.map(w => em(w) + 0.5), all = sizes.reduce((a, b) => a + b, 0), span = Math.min(room * 0.72, all * 0.24);
      if (Array.isArray(l.d) && l.d.length === l.words.length) l.at = l.d.map(v => l.t + Math.max(0, v) / 1000);
      else { let s = 0; l.at = sizes.map(v => { const a = l.t + span * s / all; s += v; return a; }); }
      l.next = next; l.end = Math.min(next, l.at[l.at.length - 1] + 4.2);
    });
    const score = window.WarScore?.shots(song), shots = score || [];
    if (!score) {
    // Parts: runs of loud or quiet lines, and the stretches nobody sings in.
    const parts = [], push = (from, to, loud, lines) => { if (to - from > 0.05) parts.push({ from, to, loud, lines }); };
    if (!L.length) for (let t = 0, k = 0; t < length; k++) { const n = k % 2 ? 13 : 26; push(t, Math.min(length, t + n), !!(k % 2), []); t += n; }
    else {
      push(0, L[0].t, false, []);
      for (let a = 0; a < L.length;) {
        let b = a + 1; while (b < L.length && L[b].loud === L[a].loud && L[b].t - L[b - 1].end < 5) b++;
        const stop = b < L.length ? (L[b].t - L[b - 1].end < 5 ? L[b].t : L[b - 1].end + 0.4) : L[b - 1].end + 0.4;
        push(L[a].t, Math.min(stop, length), L[a].loud, L.slice(a, b)); if (b < L.length && stop < L[b].t) push(stop, L[b].t, false, []);
        a = b;
      }
      const end = parts[parts.length - 1].to; push(end, length, false, []);
    }
    // Shots: a part cut where its lines start (a wordless one evenly), long shots when quiet, short ones when loud.
    let calm = 0, loud = 0, chorus = 0;
    const kindOf = p => { if (p.loud) return LOUD[loud++ % LOUD.length]; let k = CALM[calm++ % CALM.length]; if (shots.length && shots[shots.length - 1].kind === k) k = CALM[calm++ % CALM.length]; return k; };
    parts.forEach((p, pi) => {
      const least = p.loud ? 4.2 : 8.5, most = p.loud ? 8.5 : 17, cuts = [p.from], tail = p.loud ? 2.6 : 5; let last = p.from;
      if (p.lines.length) { for (const l of p.lines) { while (l.t - last > most * 1.25) cuts.push(last += most * 0.7); if (l.t - last >= least && p.to - l.t >= tail) cuts.push(last = l.t); } while (p.to - last > most * 1.25) cuts.push(last += most * 0.7); }
      else { const n = Math.max(1, Math.round((p.to - p.from) / 12)); for (let q = 1; q < n; q++) cuts.push(p.from + (p.to - p.from) * q / n); }
      // the burst opens a loud part, over the last moment of what came before
      if (p.loud) { const prev = shots[shots.length - 1], d = 1.5; chorus++; if (prev && prev.to - prev.from > d + 3) { prev.to = p.from - d; shots.push({ kind: "burst", from: p.from - d, to: p.from, loud: true, chorus }); } }
      cuts.forEach((from, k) => shots.push({ kind: pi === parts.length - 1 && !p.loud && k === cuts.length - 1 ? "hand" : kindOf(p), from, to: k + 1 < cuts.length ? cuts[k + 1] : p.to, loud: p.loud, chorus }));
    });
    // Hits: where a line starts in a loud shot, and evenly between when lines are far apart.
    shots.forEach((s, k) => {
      s.seed = 17 + k * 29; s.hits = [];
      if (s.kind === "burst") { s.hits = [s.from]; return; }
      if (!s.loud) return;
      const at = [s.from, ...L.filter(l => l.t > s.from + 0.3 && l.t < s.to - 0.3).map(l => l.t), s.to];
      for (let i = 0; i + 1 < at.length; i++) { const n = Math.max(1, Math.round((at[i + 1] - at[i]) / 1.35)); for (let q = 0; q < n; q++) s.hits.push(at[i] + (at[i + 1] - at[i]) * q / n); }
    });
    }
    for (const s of shots) { s.beat ||= 0.5; s.nth ??= s.chorus || 0; s.hard = s.kind === "burst"; s.wordy = s.title || L.some(l => l.t < s.to && l.end > s.from); }
    // Lines: in the room their shot leaves, wrapped, gone before the burst; full colour only where it is loud.
    const lines = [];
    for (const l of L) {
      const s = shots.find(q => l.t - 0.2 >= q.from - 0.01 && l.t - 0.2 < q.to && q.kind !== "burst") || shots.find(q => l.t < q.to) || shots[shots.length - 1], most = shots.reduce((a, q) => { const v = Math.min(q.to, l.end) - Math.max(q.from, l.t); return q.kind !== "burst" && v > a[0] ? [v, q] : a; }, [0, s])[1], kind = most.kind === "burst" ? "sky" : most.kind /* (placed for the shot it is over the longest) */, [x, y, width, size, tilt] = SLOT[kind];
      const burst = shots.find(q => q.kind === "burst" && q.from > l.at[l.at.length - 1] + 0.5 && q.from < l.end), t1 = Math.min(l.end, burst ? burst.from : 1e9) - 0.12; if (t1 - l.t < 0.25) continue;
      const total = l.words.reduce((a, w) => a + em(w) + 0.25, 0), px = size * (total < 3.2 ? 1.25 : 1), per = width / px, rowsN = Math.min(3, Math.max(1, Math.ceil(total / per))), rows = [[]]; let w = 0;
      l.words.forEach((word, j) => { const e = em(word) + 0.25; if (w > 0 && rows.length < rowsN && w + e / 2 > total / rowsN) { rows.push([]); w = 0; } rows[rows.length - 1].push({ w: WIDE.test(word) ? word : word.toLocaleUpperCase(), at: l.at[j] }); w += e; });
      // (a cut to another shot moves the words out of its way: they stay where they are, so a line never outlives its shot by much)
      const cut = !s.loud && s.to < t1 - 0.2 ? Math.max(s.to, l.at[l.at.length - 1] + 0.9) : t1;
      lines.push({ px: Math.round(px * (rows.length === 3 ? 0.84 : 1)), x, y, width, tilt, stain: STAIN[kind], t0: l.t, t1: Math.min(t1, cut), seed: 40 + l.i * 13, rows: rows.map(words => ({ words })), colour: s.loud ? 1 : kind === "rain" || kind === "sky" || kind === "hand" ? 0.45 : 0.22, soak: s.loud ? 0.9 : 2.2, gust: s.loud ? 1 : 0.3, blow: x > 900 ? -0.6 : 2.9, sub: l.x && l.x !== l.words.join(" ") ? l.x : null });
    }
    // The song's name, over the shots before anyone sings: a word on the first two bars.
    const T0 = shots.find(s => s.title); if (T0 && T0.hits.length > 2) lines.unshift({ px: 250, x: 520, y: 330, width: 900, tilt: -0.03, stain: "rainbow", t0: T0.hits[1], t1: Math.min(T0.to, L[0]?.t ?? 1e9) - 0.3, seed: 7, rows: [{ words: [{ w: "MY", at: T0.hits[1] + 0.25 }, { w: "WAR", at: T0.hits[2] + 0.25 }] }], colour: 1, soak: 3, gust: 1, blow: 2.9, sub: null });
    return { shots, lines, length, beat: score ? window.WarScore.beat : 0, beatAt: score?.beatAt ?? window.WarScore?.at ?? 0 };
  }
  window.WarPlan = { plan };
})();
