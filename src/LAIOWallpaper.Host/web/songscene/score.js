// "My War", shot by shot: the anime opening's order of things where the full song has the opening's music (measured: the
// opening's first 33 s are the song from 6.7 s on, the next 33 s from 53.4 s, its end from 249.9 s), and more of the
// same where it hasn't. Everything is on the song's beat: 144 BPM throughout, a beat at 0.045 s.
//   WarScore.shots(song) -> [{ kind, from, to, seed, loud, hits, beat, ... }] in seconds, or null: another version of the
//   song (live, sped up...), which plan.js plans from its lyrics.   WarScore.beat, WarScore.at: the beat, for the clock.
(() => {
  const B = 60 / 144, AT = 0.045, beatOf = t => Math.round((t - AT) / B * 2) / 2, timeOf = k => AT + k * B;
  // [from (s, put on the nearest half beat), kind, what is special]; "*": quick cuts until the next entry
  const LIST = [
    [0, "volley", { calm: true, every: 4, first: 1, title: true }], // a shot on the first beat of every bar
    [12.75, "harbour"], [14.62, "sea"], [15.67, "volley"], [16.3, "burst"], [16.92, "bloom"], [17.75, "volley"], [18.38, "burst"], [19.42, "sea"], [20.46, "harbour"], [21.3, "burst"],
    [22.34, "bloom"], [25.05, "bloom"], [25.88, "skull"], [26.92, "rain"], [33.6, "sky"], [40.25, "march"], [46.92, "fleet"], [53.6, "sky"], [60.25, "march"], [64.63, "airship"],
    [68.38, "statues"], [70.88, "titans"], [73.38, "dome"], [75.67, "volley"], [76.3, "bloom"], [77.13, "burst"], [77.96, "volley"], [78.59, "dome"], [79.42, "bloom"], [80.05, "burst"], [80.88, "harbour"], [81.92, "skull"], [83.17, "tanks"], [84.42, "tower"],
    [86.72, "*"], [93.8, "rain"], [100.25, "fleet"], [106.92, "march"], [113.6, "airship"], [120.25, "volley", { calm: true, every: 2 }], [123.6, "burst"], [124.42, "*"],
    [158.8, "march"], [165.46, "volley", { calm: true, every: 4 }], [172.13, "haven"], [178.8, "march"], [185.46, "airship"], [192.13, "volley", { calm: true, every: 2 }], [200.05, "burst"], [200.88, "*"],
    [249.9, "rain"], [256.72, "sky"], [260.46, "hand"],
  ];
  // Quick cuts, a bar or four at a time: [kind, beats]
  const QUICK = [
    [["volley", 2], ["burst", 2], ["sea", 4], ["bloom", 2], ["harbour", 6]], [["tanks", 4], ["titans", 4], ["volley", 4], ["bloom", 4]],
    [["tower", 4], ["volley", 4], ["burst", 2], ["dome", 6]], [["sea", 6], ["volley", 2], ["burst", 2], ["harbour", 6]],
    [["statues", 6], ["skull", 4], ["volley", 4], ["bloom", 2]], [["tanks", 6], ["bloom", 2], ["volley", 4], ["sea", 4]],
  ];
  const CALM = new Set(["rain", "sky", "march", "fleet", "airship", "haven", "hand"]);
  const ROLL = [0, 1, 2, 2.5, 3, 3.25, 3.5]; // a bar of rifle fire
  const hitsOf = (kind, k, n, o) => {
    const out = []; if (CALM.has(kind)) return out; if (kind === "burst" || kind === "bloom" || kind === "skull" || kind === "dome") return [k];
    if (kind === "volley") { if (o.every) for (let q = o.first ?? 0; q < n - 0.5; q += o.every) out.push(k + q); else if (n <= 3) for (let q = 0; q < 5; q++) out.push(k + q * 0.25); else for (let bar = 0; bar < n; bar += 4) for (const q of ROLL) if (bar + q < n - 0.2) out.push(k + bar + q); return out; }
    const step = kind === "sea" ? 0.5 : kind === "tanks" || kind === "tower" || kind === "titans" ? 2 : 1; for (let q = 0; q < n - 0.2; q += step) out.push(k + q); return out;
  };
  function full(length) {
    const list = [], put = (k, n, kind, o = {}) => { if (n > 0) list.push({ kind, k, n, o }); };
    const FULL = length > 290 ? [...LIST, [273.38, "fleet"]] : LIST; // (a long version fades out over the sea)
    FULL.forEach(([t, kind, o], i) => {
      const k = i ? beatOf(t) : 0, end = i + 1 < FULL.length ? beatOf(FULL[i + 1][0]) : (length - AT) / B;
      if (kind !== "*") return put(k, end - k, kind, o);
      for (let q = k, p = i; q < end; p++) for (const [kd, n] of QUICK[p % QUICK.length]) { if (q >= end) break; const left = end - q, m = left - n < 1.5 ? left : n; put(q, m, kd); q += m; }
    });
    const nth = {};
    return list.map(({ kind, k, n, o }, i) => { const calm = CALM.has(kind) || !!o.calm; nth[kind] = (nth[kind] ?? -1) + 1; return { kind, from: i ? timeOf(k) : 0, to: timeOf(k + n), seed: 17 + i * 29, loud: !calm, calm, chorus: nth[kind], nth: nth[kind], beat: B, title: !!o.title, hits: hitsOf(kind, k, n, o).map(timeOf) }; });
  }
  function shots(song) {
    const d = (song.durationMs || 0) / 1000; if (/live|ライブ|remix|acoustic|sped|slowed|nightcore|piano|cover/i.test(song.title || "")) return null;
    if (d >= 255 && d <= 335) { const all = full(d); all[all.length - 1].to = d; return all; }
    if (d < 80 || d > 100) return null;
    // the TV size: the same shots, from the stretches of the song it is made of
    const out = [], all = full(280);
    for (const [a, b, by] of [[0, 33.35, 6.7], [33.35, 66.5, 20.03], [66.5, d, 183.37]]) for (const s of all) { const from = Math.max(a, s.from - by), to = Math.min(b, s.to - by); if (to - from > 0 && to - from < 0.35 && out.length) out[out.length - 1].to = to; else if (to - from > 0) out.push({ ...s, from, to, title: false, hits: s.hits.map(h => h - by).filter(h => h >= from - 0.02 && h < to) }); }
    out[out.length - 1].to = d; out.beatAt = 0.012; return out; // (its beat, as its first stretch has it)
  }
  window.WarScore = { shots, beat: B, at: AT };
})();
