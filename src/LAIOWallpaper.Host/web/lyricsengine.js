// LAIOWallpaper moving lyrics: an engine and the styles it draws with (docs/lyrics-styles.md has the contract).
//
// The engine does what every style needs, once: it finds the line playing, times its words (Spotify gives only when
// each line starts, so words come in at the pace the song is sung, worked out from all its lines), seeds the line's choices from the song and line number (a
// reload shows the same), picks the line's colours, measures every word's ink through its whole animation and scales
// the block to stay inside the layer, and draws. A style only lays the words out and says how each one moves and
// looks at a given moment.
//
// Used by scenewidgets.js (the "lyricsPop" widget, drawn into a scene layer) and tools/lyrics-preview.html.
(() => {
  const DEG = Math.PI / 180;
  const SAFE = 0.44;      // the block stays 6% in from each edge: effects such as a colour split shift the picture
  // Colours: text settles to white. Each song takes one tint (from the widget's colours that aren't white, those
  // nearest its cover's strongest hues when it has a colourful cover; with none set, the cover's hues made like TINTS,
  // else TINTS: tintsOf), whose hue drifts a little through the song. Every word comes in in it and turns white: a plain word from
  // the light tint over FADE ms, a line's accent word (its biggest) from the full tint over SETTLE ms. The tint stays
  // only on glows and halos, repeats and quotes, and keywords without a colour; keywords bring the other colours.
  const WHITE = "#FFFFFF";
  const TINTS = ["#7FB8FF", "#FF8FB1", "#B69CFF", "#7FE0C3", "#FFC26B"];
  const OLD_COLORS = "#FFD60A,#FF5FA2,#FFFFFF"; // the old default, saved by the menu: taken as not set
  const FADE = 650, SETTLE = 1400;
  const FALLBACK = `Impact, "Arial Black", sans-serif`;

  const hash = s => { let h = 2166136261; for (let k = 0; k < s.length; k++) h = Math.imul(h ^ s.charCodeAt(k), 16777619); return h >>> 0; };
  const random = seed => () => { seed = (seed + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const clamp01 = v => Math.min(1, Math.max(0, v));
  const easeOut = e => 1 - Math.pow(1 - clamp01(e), 3);
  const isHex = c => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c);
  const rgbOf = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const hexOf = c => "#" + c.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("").toUpperCase();
  const mixHex = (a, b, t) => { const x = rgbOf(a), y = rgbOf(b); return hexOf(x.map((v, i) => v + (y[i] - v) * t)); };
  const whitish = c => rgbOf(c).every(v => v >= 225);
  // A hex colour with its hue turned by deg degrees.
  function hueTurn(hex, deg) {
    const [r, g, b] = rgbOf(hex).map(v => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (!d) return hex;
    const sat = d / (1 - Math.abs(2 * l - 1));
    let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = ((h * 60 + deg) % 360 + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * sat, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    const [r1, g1, b1] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return hexOf([r1 + m, g1 + m, b1 + m].map(v => v * 255));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Keywords: words that get their own colour and effect wherever they come up, in every style.
  // ---------------------------------------------------------------------------------------------------------------

  // A word as keywords are matched: capitals, letters and digits only ("Fire!" and "fire" are both FIRE).
  const norm = w => String(w).toLocaleUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
  const BIG = 1.3; // a "big" keyword's size (rows make room for it)
  const EFFECTS = ["none", "glow", "flicker", "pulse", "big", "shake", "rise", "fall", "rainbow", "glitch"];
  let kwExact = new Map(), kwPrefix = [], kwVersion = 0;

  // list: [{ words: "fire, burn*" (or an array; a trailing * matches any ending), color: "#FF6A1A" (optional),
  //          effect: one of EFFECTS }]. Applies at once: the line on screen is laid out again.
  function setKeywords(list) {
    kwExact = new Map(); kwPrefix = [];
    for (const k of Array.isArray(list) ? list.slice(0, 100) : []) {
      if (!k || typeof k !== "object") continue;
      const e = { color: typeof k.color === "string" && /^#[0-9a-f]{6}$/i.test(k.color) ? k.color : null, effect: EFFECTS.includes(k.effect) ? k.effect : "none" };
      if (!e.color && e.effect === "none") continue;
      for (const raw of (Array.isArray(k.words) ? k.words : String(k.words || "").split(",")).slice(0, 50)) {
        const star = /\*\s*$/.test(raw), w = norm(raw);
        if (!w) continue;
        if (star) kwPrefix.push([w, e]); else if (!kwExact.has(w)) kwExact.set(w, e);
      }
    }
    kwPrefix.sort((a, b) => b[0].length - a[0].length); // the longest prefix wins
    kwVersion++;
  }
  const keywordOf = text => {
    for (const x of String(text).split(/\s+/)) {
      const w = norm(x);
      if (!w) continue;
      const e = kwExact.get(w) || (kwPrefix.find(([p]) => w.startsWith(p)) || [])[1];
      if (e) return e;
    }
    return null;
  };
  // -1..1, changing every `step` ms, the same for the same word and moment.
  const noise = (ms, step, seed) => { const v = Math.sin((Math.floor(ms / step) + seed * 17.13) * 12.9898) * 43758.5453; return (v - Math.floor(v)) * 2 - 1; };

  // A keyword's effect on a word's look `a` (from the style) at `ms`. `halo`: room the effect needs around the ink.
  // A keyword comes in like any word and switches to its colour and effect SWITCH ms later, with a kick; as it does,
  // the words already on screen take its colour and a glow (its shake or beat, for those) for WASH ms (washLook).
  const SWITCH = 180, WASH = 900;
  function keywordLook(a, it, ms) {
    const k = it.kw, age = ms - it.t, px = it.px, seed = it.word || 0;
    if (age < SWITCH) return a;
    { const e = clamp01((age - SWITCH) / 320); a.sc = (a.sc ?? 1) * (1 + 0.22 * (1 - e) * (1 - e)); }
    // No colour of its own: the line's other colour (its accent, or the third one on an accent word), so it stands out
    // and still matches. The white pop as a word comes in stays.
    if (k.color) { a.color = k.color; a.kwColor = true; }
    else if (k.own) { /* keeps the word's colour */ }
    else if (a.color !== "flash") { a.color = it.color === "accent" ? "flash" : "accent"; a.keep = true; }
    const col = k.color || (k.own ? "tint" : true); // a glow of true takes the word's colour; "tint", the song's tint
    switch (k.effect) {
      case "glow": a.glow = col; a.halo = px * 0.3; break;
      case "flicker":
        a.glow = col; a.halo = px * 0.3;
        a.alpha = (a.alpha ?? 1) * (0.72 + 0.28 * (noise(ms, 55, seed) + 1) / 2);
        a.sc = (a.sc ?? 1) * (1 + 0.025 * noise(ms, 70, seed + 3));
        break;
      case "pulse": { // a heartbeat: two beats every 0.8 s
        const ph = (Math.max(0, age) % 800) / 800, beat = Math.exp(-((ph - 0.04) ** 2) / 0.003) + 0.6 * Math.exp(-((ph - 0.24) ** 2) / 0.003);
        a.sc = (a.sc ?? 1) * (1 + 0.16 * beat); a.halo = px * 0.05;
        break;
      }
      case "big": a.sc = (a.sc ?? 1) * (BIG + 0.45 * Math.pow(1 - clamp01(age / 320), 2)); break;
      case "shake": a.dx = (a.dx || 0) + px * 0.05 * noise(ms, 40, seed); a.dy = (a.dy || 0) + px * 0.05 * noise(ms, 40, seed + 9); a.halo = px * 0.06; break;
      case "rise": // hovers: lifts a little and bobs
        a.dy = (a.dy || 0) - px * (0.08 * easeOut(age / 500) + 0.05 * Math.sin(Math.max(0, age) / 420)); a.halo = px * 0.05; break;
      case "fall": a.rain = Math.max(0, age); a.halo = px * 0.35; break; // drops fall from the letters (drawn in draw())
      case "rainbow": a.color = `hsl(${Math.round((ms / 4 + seed * 47) % 360)} 100% 62%)`; break;
      case "glitch": {
        const on = noise(ms, 90, seed) > 0.2;
        a.ghost = px * (on ? 0.09 : 0.03); a.halo = px * 0.12;
        if (on) a.dx = (a.dx || 0) + px * 0.06 * noise(ms, 90, seed + 5);
        break;
      }
    }
    return a;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Words of a line: punctuation comes off the ends of each word (it is never drawn) and is kept as marks.
  // ---------------------------------------------------------------------------------------------------------------

  // [{ w (the word as drawn), brk (a phrase ends after it: , . ; : ! ? - … a closing bracket or quote, or the line's
  // end), bang (!), ask (?), aside (in brackets: a backing vocal or an ad-lib), quote (in quotes) }]. Inside a word
  // ' - * / . : stay (don't, twenty-one, f**k, 24/7, 3:00), and so do a trailing ' (runnin') and * (sh*).
  // Japanese and Chinese marks count as their Latin twins: 、。 end a phrase, ！？ are ! and ?, （） brackets, 「」『』 quotes.
  const LEAD = /^[^\p{L}\p{N}$#@&]+/u, TRAIL = /[^\p{L}\p{N}%'’*&]+$/u;
  const OPENS = /[(\[{（【〈《]/g, CLOSES = /[)\]}）】〉》]/g, QUOTES = /["“”„«»「」『』]/, ENDS = /[,.;:!?…–—\-)\]}"”»、。，．！？：；）】〉》」』]/;
  const IS_BANG = /[!！]/, IS_ASK = /[?？]/;
  const count = (s, re) => (s.match(re) || []).length;

  // Japanese and Chinese: written without spaces between words, so a run of them is split into phrases here, each
  // coming in as one word. Japanese: a phrase ends where kana gives way to kanji, katakana or Latin letters (夜の |
  // 街を | 走り抜けて), a long run of kana after a particle (わたしは | あなたを | まっている), but a verb made of two
  // stays one (走り抜けて, 想い出す, 舞い上がる: a verb's stem, kanji and one kana as り い き, then a verb, kanji and
  // kana that end as a verb does, not a particle: 白い | 空は stays two); Chinese: the browser's
  // word breaks, a lone character kept with a short word before it, or ending the run (我爱你 | 一万年). Opening marks start a phrase,
  // other marks end one. Korean has spaces: left as it is.
  const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u, KANA = /[\p{sc=Hiragana}\p{sc=Katakana}]/u;
  const LETTER = /[\p{L}\p{N}]/u, P_OPEN = /[「『（【〈《(\[{“]/u;
  const P_AFTER = new Set("の を に が は へ と で も や ね よ か から まで より けど".split(" "));
  const ZH_FUNC = new Set([..."的了吗呢吧着过们地得么啊呀嘛"]);
  // (a verb's stem, 走り 想い 抜け; then a verb: kanji, and kana ending as one, る す く て た ない ます..., a ね よ after it
  // too; one in two kanji at most each, so 白い花 or 赤い糸を stay apart)
  const JA_STEM = /^\p{sc=Han}{1,2}[いきぎしちびみりえけげせぜてべめれ]$/u;
  const JA_VERB = /^\p{sc=Han}{1,2}(?!(?:の|を|に|が|は|へ|と|で|も|や|か|から|まで|より)$)\p{sc=Hiragana}*(?:[うくぐすつぬぶむる]|て|で|た|だ|ない|ます|たい)(?:よ|ね|さ|わ|ぞ|の)?$/u;
  const cjkClass = (ch, prev) => (/[ーゝゞヽヾ]/u.test(ch) ? prev || "h" : /\p{sc=Hiragana}/u.test(ch) ? "h" : /\p{sc=Katakana}/u.test(ch) ? "k"
    : /\p{sc=Han}/u.test(ch) ? "H" : LETTER.test(ch) ? "L" : P_OPEN.test(ch) ? "o" : "c");
  let segJa = null, segZh = null; // (made when first needed)
  const lettersIn = s => s.replace(/[^\p{L}\p{N}]/gu, "");
  function phrasesOf(s) {
    const kana = KANA.test(s), out = [];
    let cur = "", pc = null;
    for (const ch of s) {
      const c = cjkClass(ch, pc);
      const brk = cur && (c === "o" ? pc !== "o" : c === "c" ? false : pc === "o" ? false
        : pc === "c" ? true : (pc === "h" && c !== "h") || (pc === "L") !== (c === "L"));
      if (brk) { out.push(cur); cur = ""; }
      cur += ch; pc = c;
    }
    if (cur) out.push(cur);
    if (kana) for (let i = out.length - 2; i >= 0; i--) if (JA_STEM.test(out[i]) && JA_VERB.test(out[i + 1])) out.splice(i, 2, out[i] + out[i + 1]);
    return out.flatMap(p => {
      const core = lettersIn(p);
      if (/\p{sc=Latin}/u.test(core) || core.length <= (kana ? 7 : 4) || typeof Intl === "undefined" || !Intl.Segmenter) return [p];
      const segs = [...(kana ? (segJa ||= new Intl.Segmenter("ja", { granularity: "word" })) : (segZh ||= new Intl.Segmenter("zh", { granularity: "word" }))).segment(p)].map(x => x.segment), res = [];
      if (kana) {
        let g = "", left = core.length;
        for (const x of segs) {
          g += x; left -= lettersIn(x).length;
          if (P_AFTER.has(x) && left >= 2 && g.length >= 2) { res.push(g); g = ""; }
        }
        if (g) res.push(g);
        return res;
      }
      segs.forEach((x, i) => {
        const last = res[res.length - 1], lc = last == null ? 0 : lettersIn(last).length;
        if (last != null && (!LETTER.test(x) || lc < 2 || (x.length === 1 && (ZH_FUNC.has(x) || lc <= 2 || i === segs.length - 1)))) res[res.length - 1] += x; else res.push(x);
      });
      return res;
    });
  }
  // How wide text is in Latin letters: a Japanese, Chinese or Korean character (or a full-width mark) is about two.
  const WIDE = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\u3000-\u303f\uff00-\uffef]/gu;
  const wideLen = s => s.length + (String(s).match(WIDE) || []).length;
  const CJK_ALL = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/gu;
  // A song's script: "ja" (any kana), "zh" (Chinese characters, no kana), "ko" (Korean), when a fifth or more of its
  // letters are; else null.
  function scriptOf(lines) {
    let han = 0, kana = 0, ko = 0, all = 0;
    for (const l of lines) for (const ch of String(l.w || "")) {
      if (!/\p{L}/u.test(ch)) continue;
      all++;
      if (/\p{sc=Han}/u.test(ch)) han++; else if (/[\p{sc=Hiragana}\p{sc=Katakana}]/u.test(ch)) kana++; else if (/\p{sc=Hangul}/u.test(ch)) ko++;
    }
    if (!all || han + kana + ko < 0.2 * all) return null;
    return ko > han + kana ? "ko" : kana >= 0.1 * (han + kana) ? "ja" : "zh";
  }
  const CJK_FONTS = { ja: `"Yu Gothic UI", "Yu Gothic", Meiryo, "MS Gothic"`, zh: `"Microsoft YaHei UI", "Microsoft YaHei", SimSun`, ko: `"Malgun Gothic", Gulim` };
  function toksOf(raw) {
    const out = []; let aside = 0, quote = false;
    const pieces = String(raw || "").replace(/♪/g, " ").replace(/[–—]/g, " $& ").split(/\s+/);
    for (const piece of pieces.flatMap(x => (CJK.test(x) ? phrasesOf(x) : [x]))) {
      if (!piece) continue;
      const lead = (piece.match(LEAD) || [""])[0], rest = piece.slice(lead.length);
      const trail = (rest.match(TRAIL) || [""])[0], w = rest.slice(0, rest.length - trail.length), prev = out[out.length - 1];
      if (!w) { // punctuation on its own ("-", "!", "(" ...): it marks the word before, or opens for the words after
        if (prev && ENDS.test(lead)) { prev.brk = true; prev.bang ||= IS_BANG.test(lead); prev.ask ||= IS_ASK.test(lead); }
        aside = Math.max(0, aside + count(lead, OPENS) - count(lead, CLOSES));
        if (QUOTES.test(lead)) quote = !quote;
        continue;
      }
      aside += count(lead, OPENS);
      if (QUOTES.test(lead)) quote = true;
      const t = { w, aside: aside > 0, quote };
      if (trail) {
        t.brk = ENDS.test(trail); t.bang = IS_BANG.test(trail); t.ask = IS_ASK.test(trail);
        aside = Math.max(0, aside - count(trail, CLOSES));
        if (QUOTES.test(trail)) quote = false;
      }
      out.push(t);
    }
    if (out.length) out[out.length - 1].brk = true;
    return out;
  }

  // Words of a line that may go to another lyrics area (scenezones.js): words in brackets (backing vocals, ad-libs),
  // and words in quotes that end a line after other words (and she said "I love you"); a quote with words after it
  // stays, as the line reads on through it. [true/false per word]
  function sideOf(line) {
    const s = line.map(t => !!t.aside);
    let j = line.length;
    while (j > 0 && line[j - 1].quote && !line[j - 1].aside) j--;
    if (j < line.length && line.slice(0, j).some(t => !t.aside)) for (let k = j; k < line.length; k++) s[k] = true;
    return s;
  }
  const hasSide = lines => { const f = lines.flatMap(sideOf); return f.some(Boolean) && f.some(x => !x); };
  // The block's first run of the hook's words, for an echo of it in another area (scenezones.js), where the block
  // has other words too; else null. [true/false per word, per line]
  function hookRun(lines) {
    const f = lines.flat();
    if (!f.some(t => t.hook) || !f.some(t => !t.hook)) return null;
    let found = false;
    return lines.map(l => {
      const m = l.map(() => false);
      if (found) return m;
      const j = l.findIndex(t => t.hook);
      if (j < 0) return m;
      for (let k = j; k < l.length && l[k].hook; k++) m[k] = true;
      found = true;
      return m;
    });
  }

  // Repeats. A line sung again right away (the same as one of the last two lines, or at least half of it sung there):
  // its words get `again` (2, 3, 4 as it keeps coming). Otherwise `rep` counts how often a word was said earlier in
  // its own line or within the last two lines, up to 4: a word of 4+ letters, a word right after itself (na na na), or
  // a run of 2 to 4 words with a word of 4+ letters in it.
  function markRepeats(toks) {
    const keys = toks.map(ts => ts.map(t => norm(t.w))), lineKey = keys.map(ks => ks.join(" "));
    const again = [];
    const runs = (ks, p, n, arr, upto) => { let c = 0; const g = ks.slice(p, p + n).join(" "); for (let q = 0; q + n <= upto; q++) if (arr.slice(q, q + n).join(" ") === g) c++; return c; };
    toks.forEach((ts, i) => {
      if (!ts.length) return;
      const back = [], prev = [];
      for (let j = i - 1; j >= 0 && prev.length < 2; j--) if (keys[j].length) { back.unshift(...keys[j]); prev.push(j); }
      if (prev.length && lineKey[prev[0]] === lineKey[i]) again[i] = (again[prev[0]] || 1) + 1;
      else if (prev.length > 1 && lineKey[prev[1]] === lineKey[i]) again[i] = 2;
      if (again[i]) { for (const t of ts) t.again = Math.min(4, again[i]); return; }
      const ks = keys[i], inl = ks.map(() => 1), x = ks.map(() => 1);
      ks.forEach((k, p) => {
        if (!k) return;
        const a = ks.slice(0, p).filter(w => w === k).length, b = back.filter(w => w === k).length;
        if (a && (k.length >= 4 || ks[p - 1] === k)) inl[p] = 1 + a;
        if (b && k.length >= 4) x[p] = 1 + b;
      });
      for (let n = 4; n >= 2; n--) for (let p = 0; p + n <= ks.length; p++) {
        if (!ks.slice(p, p + n).some(w => w.length >= 4)) continue;
        const a = runs(ks, p, n, ks, p), b = runs(ks, p, n, back, back.length);
        for (let q = p; q < p + n; q++) { if (a) inl[q] = Math.max(inl[q], 1 + a); if (b) x[q] = Math.max(x[q], 1 + b); }
      }
      const variant = x.filter(v => v > 1).length >= ks.length / 2; // mostly sung just before: the line again, changed a little
      ts.forEach((t, p) => {
        const r = Math.max(inl[p], variant ? 1 : x[p]);
        if (r > 1) t.rep = Math.min(4, r);
        if (inl[p] > 1) t.echo = true; // said again in its own line: an echo, which can hang off the line (layout)
        if (variant && x[p] > 1) t.again = 2;
      });
    });
  }
  // The song's hook: the title when the lyrics sing it (in 2+ lines), else the run of 2 to 4 words sung in 3+ lines
  // (with a word of 4+ letters) that scores best: lines x (1 + a quarter per extra word), so a longer phrase beats a
  // short one inside it that is sung only a little more. Its words get `hook`. Returns it, or null.
  function markHook(toks, title) {
    const keys = toks.map(ts => ts.map(t => norm(t.w)));
    const find = (ks, g) => { const at = []; for (let p = 0; p + g.length <= ks.length; p++) if (g.every((w, x) => ks[p + x] === w)) at.push(p); return at; };
    const clean = String(title || "").replace(/\(.*?\)|\[.*?\]/g, " ").replace(/\s[-–—]\s.*$/, "").replace(/\b(feat|ft)\b.*$/i, "");
    // (a Japanese or Chinese title split into phrases, as its lines are)
    let hook = (CJK.test(clean) ? toksOf(clean).map(t => t.w) : clean.split(/\s+/)).map(norm).filter(Boolean);
    if (!(hook.length && wideLen(hook.join("")) >= 4 && keys.filter(ks => find(ks, hook).length).length >= 2)) {
      const lines = new Map();
      for (const ks of keys) {
        const seen = new Set();
        for (let n = 2; n <= 4; n++) for (let p = 0; p + n <= ks.length; p++) {
          const g = ks.slice(p, p + n).join(" ");
          if (!seen.has(g)) { seen.add(g); lines.set(g, (lines.get(g) || 0) + 1); }
        }
      }
      let best = null, most = 0;
      for (const [g, c] of lines) {
        const ws = g.split(" "), score = c * (1 + 0.25 * (ws.length - 1));
        if (c < 3 || !ws.some(w => w.length >= 4)) continue;
        if (score > most) { best = ws; most = score; }
      }
      hook = best;
    }
    if (!hook) return null;
    keys.forEach((ks, i) => { for (const p of find(ks, hook)) for (let x = 0; x < hook.length; x++) toks[i][p + x].hook = true; });
    return hook.join(" ");
  }
  // ---------------------------------------------------------------------------------------------------------------
  // The song's shape: read once from the whole lyric, so the song (not the dice) decides how it looks ("shape" mix).
  // ---------------------------------------------------------------------------------------------------------------

  // Themes: a song whose words keep coming back to one of these takes its tint (the nearest of the area's colours to
  // its hue) and leans to its styles. English, with a few Polish words; a song in another language has no theme.
  const THEMES = [
    ["night", 235, "neon cinema orbit wide", "NIGHT* MIDNIGHT MOON* STAR STARS STARLIGHT DARK DARKNESS DREAM* SLEEP* SHADOW* NOC NOCY NOCĄ GWIAZD* KSIĘŻYC*"],
    ["fire", 25, "shatter drip giant glitch", "FIRE* BURN* FLAME* BLAZ* HEAT SMOKE* ASH ASHES SPARK* EMBER* OGIEŃ OGNIA PŁON*"],
    ["water", 195, "drip outline wide karaoke", "RAIN* OCEAN* SEA SEAS WAVE WAVES RIVER* TEAR TEARS CRY CRYING CRIED DROWN* STORM* FLOOD* WATER* DESZCZ* MORZE* ŁZY"],
    ["love", 335, "marker sticker karaoke classic", "LOVE LOVED LOVER* LOVING HEART* KISS* BABY DARLING HONEY TOUCH* MIŁOŚĆ MIŁOŚCI KOCHAM* SERCE*"],
    ["road", 38, "western wide tracking headline", "ROAD* HIGHWAY* DRIVE DRIVING DROVE MILES RIDE RIDING WHEEL* TRAIN* DUST* DESERT* DROGA DROGI"],
    ["sky", 170, "orbit spread wide outline", "SKY SKIES FLY FLYING WING* HEAVEN* SUN SUNSHINE SUNLIGHT CLOUD* ANGEL* HIGHER NIEBO NIEBA"],
    ["party", 285, "neon sticker headline spread", "DANCE* DANCING PARTY* CLUB* MONEY GOLD* DIAMOND* CITY CITIES LIGHTS BOUNCE DRINK*"],
    ["hurt", 260, "shatter glitch typewriter tracking", "BROKEN ALONE LONELY LOST LIE LIES LIAR COLD GHOST* BLOOD* DIE DEAD HURT* PAIN*"],
  ].map(([name, hue, st, words]) => {
    const exact = new Set(), pre = [];
    for (const w of words.split(" ")) w.endsWith("*") ? pre.push(w.slice(0, -1)) : exact.add(w);
    return { name, hue, styles: st.split(" "), has: k => exact.has(k) || pre.some(p => k.startsWith(p)) };
  });
  const ENERGIES = ["calm", "mid", "loud"];

  // { roles: per line "verse" | "chorus" | "bridge" | "peak" | "outro" (null for a line without words before any),
  //   shaped (a chorus was found), texture: { per (ms a word), bang (share of lines with "!"), rep (share in a chorus),
  //   energy: "calm" | "mid" | "loud" }, theme: a THEMES name or null }.
  // The chorus: lines (2+ words) sung again away from where they were (more than 3 lines on), in runs of 2+ lines (a
  // line between two of them, sung once, belongs too: a chorus changed a little). With 2+ choruses the last is the
  // peak, the words after it the outro, and words between the second chorus and the last the bridge. Lines of a word
  // or none take the part of the line before. No chorus (most lines sung once, or a chant of nearly every line): verse,
  // and bridge from one pause in the singing (4 s or more after a line's words) to the next, or after 16 lines without
  // one, so it still changes now and then.
  function shapeOf(lines, toks) {
    const idx = [];
    toks.forEach((ts, i) => { if (ts.length) idx.push(i); });
    // How fast it is sung: the median ms a word over lines (to the next line, 8 s at most).
    const pers = [];
    idx.forEach((i, p) => { if (p + 1 < idx.length) pers.push(Math.min(8000, lines[idx[p + 1]].t - lines[i].t) / toks[i].length); });
    pers.sort((a, b) => a - b);
    const per = pers.length ? pers[pers.length >> 1] : 400;
    const keys = idx.map(i => toks[i].map(t => norm(t.w)).join(" "));
    const at = new Map();
    keys.forEach((k, p) => { if (!at.has(k)) at.set(k, []); at.get(k).push(p); });
    const rec = keys.map((k, p) => {
      if (toks[idx[p]].length < 2) return false;
      let clusters = 0, last = -1e9;
      for (const q of at.get(k)) { if (q - last > 3) clusters++; last = q; }
      return clusters >= 2;
    });
    for (let p = 1; p + 1 < rec.length; p++) if (!rec[p] && rec[p - 1] && rec[p + 1]) rec[p] = "fill";
    // Runs of chorus lines (lines of one word sit inside a run without breaking it).
    const part = idx.map(() => "verse"), runs = [];
    for (let p = 0; p < idx.length;) {
      if (!rec[p]) { p++; continue; }
      let q = p + 1;
      while (q < idx.length && (rec[q] || (toks[idx[q]].length < 2 && q + 1 < idx.length && rec[q + 1]))) q++;
      if (q - p >= 2) runs.push([p, q]);
      p = q;
    }
    const inRuns = runs.reduce((a, [p, q]) => a + q - p, 0);
    const shaped = runs.length > 0 && inRuns >= 0.15 * idx.length && inRuns <= 0.85 * idx.length;
    if (shaped) {
      for (const [p, q] of runs) for (let x = p; x < q; x++) part[x] = "chorus";
      if (runs.length >= 2) {
        const [lp, lq] = runs[runs.length - 1], second = runs[1][0];
        for (let x = lp; x < lq; x++) part[x] = "peak";
        for (let x = lq; x < idx.length; x++) part[x] = "outro";
        for (let x = second; x < lp; x++) if (part[x] === "verse") part[x] = "bridge";
      }
    } else {
      let other = false, since = 0;
      for (let p = 1; p < idx.length; p++, since++) {
        if (lines[idx[p]].t - lines[idx[p - 1]].t - per * toks[idx[p - 1]].length >= 4000 || since >= 16) { other = !other; since = 0; }
        if (other) part[p] = "bridge";
      }
    }
    const roles = toks.map(() => null);
    let prev = null;
    toks.forEach((ts, i) => { const p = idx.indexOf(i); if (p >= 0 && (ts.length >= 2 || prev == null)) prev = part[p]; roles[i] = prev; });
    // Texture: how fast it is sung, how much it shouts.
    const bang = idx.length ? idx.filter(i => toks[i].some(t => t.bang)).length / idx.length : 0;
    const rep = shaped && idx.length ? inRuns / idx.length : 0;
    const energy = per >= 650 && bang < 0.1 ? "calm" : bang >= 0.12 || (per < 330 && rep >= 0.25) ? "loud" : "mid";
    // Theme: the one most lines come back to (3+ lines, 8%+ of them, 1.4 times the next one).
    const score = THEMES.map(th => idx.filter(i => toks[i].some(t => th.has(norm(t.w)))).length);
    const order = score.map((s, k) => k).sort((a, b) => score[b] - score[a]);
    const best = score[order[0]], next = score[order[1]];
    const theme = best >= 3 && best >= 0.08 * idx.length && best >= 1.4 * next ? THEMES[order[0]].name : null;
    return { roles, shaped, texture: { per: Math.round(per), bang: +bang.toFixed(2), rep: +rep.toFixed(2), energy }, theme };
  }
  const hueOf = hex => {
    const [r, g, b] = rgbOf(hex).map(v => v / 255), mx = Math.max(r, g, b), d = mx - Math.min(r, g, b);
    if (!d) return null;
    const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return ((h * 60) % 360 + 360) % 360;
  };
  const hueDist = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
  // A cover's hue (0-360, as the host reads it: CoverColors.cs) as a tint like the built-in ones (TINTS), in OKLCH, where
  // equal numbers look equally bright and strong whatever the hue: their strength (chroma 0.13) and brightness (0.79;
  // up to 0.84 for greens, 0.9 for yellows, which at 0.79 turn olive), the strength lowered until it is a colour the
  // screen can show. So words fade from it to white, its lighter "flash" and the brackets' colour turned from it work
  // the same, and dark or muddy covers don't make dirty words.
  const lin = v => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const unlin = v => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
  const okHueOf = hue => { // the OKLCH hue of the pure colour of that hue
    const h = ((hue % 360) + 360) % 360, x = 1 - Math.abs((h / 60) % 2 - 1);
    const [r, g, b] = (h < 60 ? [1, x, 0] : h < 120 ? [x, 1, 0] : h < 180 ? [0, 1, x] : h < 240 ? [0, x, 1] : h < 300 ? [x, 0, 1] : [1, 0, x]).map(v => lin(v * 255));
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return (Math.atan2(0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s) * 180 / Math.PI + 360) % 360;
  };
  const oklch = (L, C, h) => {
    const A = C * Math.cos(h * DEG), B = C * Math.sin(h * DEG);
    const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  };
  const pastelOf = hue => {
    const h = okHueOf(hue), L = 0.79 + 0.05 * Math.max(0, 1 - hueDist(h, 150) / 90) + 0.07 * Math.max(0, 1 - hueDist(h, 105) / 35);
    for (let c = 0.13; c > 0; c -= 0.005) { const x = oklch(L, c, h); if (x.every(v => v >= -0.0005 && v <= 1.0005)) return hexOf(x.map(unlin)); }
    return hexOf(oklch(L, 0, h).map(unlin));
  };
  // The keyword colours' hues (white and grey ones left out), for cover tints to keep clear of.
  const kwHues = () => [...kwExact.values(), ...kwPrefix.map(x => x[1])].map(e => e.color && !whitish(e.color) ? hueOf(e.color) : null).filter(h => h != null);

  // The hook's words (keeping their colour), unless a keyword of the user's says otherwise: they pop in like a keyword
  // and stand apart by their row (placeRows); no glow (a haze of the tint around them looked smudged).
  const HOOK = { color: null, effect: "none", own: true };
  const ASIDE = 0.65; // a word in brackets: this size, dimmer

  // What a word's marks do to its look `a` (from the style, after keywords): in brackets dimmer; in quotes, or said
  // again in a different line, the line's other colour; "!" lands with a punch and a shake; "?" sways; a repeat, or a
  // line sung again right away, pops harder each time.
  function markLook(a, it, ms) {
    const m = it.mk, age = ms - it.t;
    if (m.aside) a.alpha = (a.alpha ?? 1) * 0.8;
    // (the hook keeps these: it is a colour of its own only where nothing else colours it)
    const free = !it.kw || it.kw.own;
    if ((m.quote || m.rep > 1) && free && a.color !== "flash") { a.color = it.color === "accent" ? (m.quote ? "main" : "flash") : "accent"; a.keep = true; }
    if (m.ask && free && !m.quote && !(m.rep > 1) && !m.bang) { a.color = "flash"; a.keep = true; } // a question: the tint, light
    if ((m.aside || m.voice) && free) { a.color = "aside"; a.keep = true; } // words in brackets: a colour of their own
    if (age < 0) return a;
    const pop = Math.max(m.bang ? 0.38 : 0, m.rep > 1 ? 0.12 * m.rep : 0, m.again > 1 ? 0.08 * m.again : 0);
    if (pop) { const e = clamp01(age / 320); a.sc = (a.sc ?? 1) * (1 + pop * (1 - e) * (1 - e)); }
    if (m.bang && !a.glow) { a.glow = "tint"; a.halo = Math.max(a.halo || 0, it.px * 0.3); }
    if (m.bang && age < 240) { const k = it.px * 0.045 * (1 - age / 240); a.dx = (a.dx || 0) + k * noise(ms, 35, it.word || 0); a.dy = (a.dy || 0) + k * noise(ms, 35, (it.word || 0) + 7); }
    // A question sways: 7° that settles over 1.6 s into a slow 2.5° for as long as it shows.
    if (m.ask) a.rot = (a.rot || 0) + 7 * DEG * Math.sin(age / 260) * Math.max(0, 1 - age / 1600) + 2.5 * DEG * Math.sin(age / 700) * clamp01(age / 1600);
    return a;
  }

  // A music break (the renderer's "breaks"): the line's words leave one by one on the beat, each style its own way:
  // neon flickers off, glitch splits and jitters away, typewriter backspaces, sticker peels off, wide and tracking pull
  // their letters apart, loud styles drop, the rest slide out to their side; a style's own `leave` ("fade": in place)
  // wins. tl: when the word starts to leave.
  const LEAVES = { neon: "flicker", glitch: "glitch", typewriter: "back", sticker: "peel", wide: "spread", tracking: "spread" };
  const leaveKind = (name, S) => S.leave || LEAVES[name] || (S.energy === "loud" ? "drop" : "slide");
  const leaveDur = (it, kind) => (kind === "back" ? Math.min(450, 40 * it.text.length + 80) : kind === "flicker" ? 340 : 380);
  function leaveLook(a, it, ms, tl, kind) {
    if (!a || ms < tl) return a;
    const e = (ms - tl) / leaveDur(it, kind);
    if (e >= 1) return null;
    a = { ...a };
    const al = a.alpha ?? 1, dir = it.cx < 0 ? -1 : 1, px = it.px, seed = (it.word || 0) + 5;
    if (kind === "fade") a.alpha = al * (1 - e);
    else if (kind === "flicker") a.alpha = al * (noise(ms, 40, seed) > -0.2 ? 1 : 0.12) * (1 - e * e);
    else if (kind === "glitch") {
      a.dx = (a.dx || 0) + px * 0.14 * e * noise(ms, 30, seed); a.ghost = Math.max(a.ghost || 0, px * 0.1 * e); a.alpha = al * (1 - e * e * e);
    } else if (kind === "back") {
      a.shown = Math.round(it.text.length * (1 - e)); a.more = 0; a.cursor = false;
      if (!a.shown) return null;
    } else if (kind === "peel") {
      a.rot = (a.rot || 0) + dir * 0.35 * e; a.dy = (a.dy || 0) + px * 0.35 * e * e; a.sc = (a.sc ?? 1) * (1 - 0.15 * e); a.alpha = al * (1 - e * e);
    } else if (kind === "spread") {
      const k = 0.8 * e;
      a.hTrack = (a.hTrack || 0) + k; a.spread = (a.spread ?? 1) + k; a.alpha = al * (1 - e);
      a.padX = (a.padX || 0) + k * px * 0.3 * ([...(it.key ?? it.text)].length - 1) / 2;
    } else if (kind === "drop") {
      a.dy = (a.dy || 0) + px * 0.4 * e * e; a.rot = (a.rot || 0) + dir * 0.12 * e; a.alpha = al * (1 - e * e);
    } else {
      a.dx = (a.dx || 0) + dir * px * 0.35 * e * e; a.sc = (a.sc ?? 1) * (1 - 0.08 * e); a.alpha = al * (1 - e);
    }
    return a;
  }

  // A held word, while it is held (e: 0 to 1 through the hold, back to 0 over 400 ms after): it swells (up to 14%),
  // its letters get heavier (hBold: a stroke in their own colour, drawn under them), lighter (hLight: toward white)
  // and its glow in the song's tint wider (hGlow). How much: `s`, by how long it is held (0.3 under half a second,
  // all of it from 3 s), 75% for a guessed hold, times the area's "Held words" (lvl: 1, or 1.6 for big). As the hold
  // ends the word snaps back with a flash (hRelease), and on a loud style throws a ring of sparks (hSpark). Loud styles
  // (and headline) shake a little through the last third. A style can show it its own way too (S.hold). A word that
  // leaves as the hold ends (one word at a time) lets go 300 ms before it leaves, so the flash shows. The light and the
  // glow (c) stop growing at s = 1 and stay modest: a long hold in a chorus (its part's and the personality's share on
  // top, or Big) turned the word into a glaring blob of the tint; the swell and the weight still follow s.
  // Its colour: the tint through the hold, then white (draw()).
  function holdLook(a, it, ms, lvl, S) {
    const h = it.hold, dur = Math.max(1, it.holdEnd - h.t), after = ms - it.holdEnd;
    if (after >= 400) return a;
    const p = clamp01((ms - h.t) / dur), e = after < 0 ? easeOut(p) : 1 - easeOut(after / 400);
    const s = lvl * Math.min(1, (dur - 300) / 2700 + 0.3) * (h.est ? 0.75 : 1);
    a.sc = (a.sc ?? 1) * (1 + 0.14 * s * e);
    a.hBold = it.px * 0.028 * s * e;
    const c = Math.min(1, s);
    a.hLight = 0.3 * c * e;
    if (!a.glow) a.glow = "tint";
    a.hGlow = 1 + 0.8 * c * e;
    a.halo = Math.max(a.halo || 0, it.px * (0.3 + 0.2 * c * e));
    a.held = e; a.heldS = s; a.heldP = after < 0 ? p : 1;
    if ((S.energy === "loud" || S.heldShake) && after < 0 && p > 0.65) {
      const k = it.px * 0.03 * s * (p - 0.65) / 0.35, seed = it.word || 0;
      a.dx = (a.dx || 0) + k * noise(ms, 40, seed + 21); a.dy = (a.dy || 0) + k * noise(ms, 40, seed + 29);
    }
    if (after >= 0 && after < 350) {
      const r = 1 - after / 350;
      a.sc *= 1 + 0.08 * s * r * r;
      a.hRelease = Math.min(1, s) * r * r * 0.65;
      if (S.energy === "loud") { a.hSpark = after / 350; a.pad = (a.pad || 0) + it.px * 0.45; }
    }
    return S.hold ? S.hold(a, it, ms) || a : a;
  }
  // Heavier letters for a held word: a stroke in the letters' colour, drawn before them (a style's paint calls it).
  const heavy = (ctx, look, color, text) => {
    if (!(look.hBold > 0.15)) return;
    ctx.save(); ctx.lineJoin = "round"; ctx.lineWidth = look.hBold * 2; ctx.strokeStyle = color; ctx.strokeText(text, 0, 0); ctx.restore();
  };
  // A word sung long, spelled long: "LOVE" with its last vowel said again n times ("LOOOVE", "STAAAY"); a y only
  // where there is no other ("MYYY").
  const stretchOf = (text, n) => {
    if (!(n > 0)) return text;
    const m = /[AEIOUaeiouÀ-ÖØ-öø-ÿĄĘąę](?=[^AEIOUaeiouÀ-ÖØ-öø-ÿĄĘąę]*$)/.exec(text) || /[Yy](?=[^Yy]*$)/.exec(text);
    return m ? text.slice(0, m.index + 1) + m[0].repeat(n) + text.slice(m.index + 1) : text;
  };
  // Spelled long in the lyrics: "sooo", "ohhh", "o-o-oh", "y-y-yeah" (a letter three times, dashes or not).
  const stretched = w => /(\p{L})(?:-?\1){2,}/iu.test(w);

  // Line-timed lyrics: the line playing at `ms` (the last one that has started), or -1 before the first.
  function lineAt(lines, ms) {
    let lo = 0, hi = lines.length - 1, at = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (lines[mid].t <= ms) { at = mid; lo = mid + 1; } else hi = mid - 1; }
    return at;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Styles. Each is { layout(L), animate?(item, ms, st), paint?(ctx, item, look, color, st), block?(prog, ms, st),
  // font?, keepFont?, weight? }: see docs/lyrics-styles.md.
  // ---------------------------------------------------------------------------------------------------------------
  const styles = {};

  // The default look of a word at `ms`: it pops in over POP ms (or slides up, or zooms), in the flash colour first.
  const POP = 160;
  function entranceLook(it, ms, entrance) {
    const age = ms - it.t;
    if (age < 0) return null;
    const e = clamp01(age / POP), out = easeOut(e);
    const a = { alpha: Math.min(1, e * 1.8), color: age < POP * 1.6 ? "flash" : it.color };
    if (entrance === "zoom") a.sc = 0.35 + 0.65 * out;
    else if (entrance === "slide") a.dy = (1 - out) * it.px * 0.6;
    else a.sc = 1 + 0.3 * Math.pow(1 - e, 3);
    return a;
  }

  // Stacked rows of mixed sizes: stairs, mirrored stairs, centred, one big word, a word standing up the side.
  // shape: "stairs", "mirror", "center", "big" (the longest word large) or "side" (the first word standing up the side).
  function stackLayout(L, shape) {
      const { words, base, pick } = L;
      if (shape === "side" && words.length < 2) shape = "center";
      if (shape === "big" && words.length < 2) shape = "center";
      let side = null, rows;
      if (shape === "side") { side = 0; rows = L.rowsOf(1, words.length).map((r, k) => ({ ...r, f: [1.05, 0.8, 1.15, 0.9][k % 4] })); }
      else if (shape === "big") {
        const at = words.reduce((b, x, k) => (x.length > words[b].length ? k : b), 0);
        rows = [...L.rowsOf(0, at).map(r => ({ ...r, f: 0.72 })), { from: at, to: at + 1, f: 1.6, hero: true },
          ...L.rowsOf(at + 1, words.length).map(r => ({ ...r, f: 0.72 }))];
      } else rows = L.rowsOf(0, words.length).map((r, k) => ({ ...r, f: [0.78, 1.25, 0.9, 1.1][k % 4] }));
      const items = L.placeRows(rows, base, shape === "stairs" ? "stairs" : shape === "mirror" ? "mirror" : "center");
      const bigRow = Math.max(0, rows.findIndex(r => r.hero));
      const widest = rows.reduce((b, r, k) => (r.w > rows[b].w ? k : b), 0);
      // The tint on the main row only when there are others (a one-row line stays white).
      for (const it of items) it.color = side == null && rows.length > 1 && it.row === (shape === "big" ? bigRow : widest) ? "accent" : "main";
      if (side != null) {
        const total = rows.reduce((a, r) => a + r.px * 0.95, 0);
        const px = Math.min(base * 1.7, total * 0.98 / Math.max(1, L.width(words[0], 1)));
        const left = Math.min(...items.map(p => p.cx - p.w / 2));
        items.push({ word: 0, text: words[0], px, rot: -90 * DEG, cx: left - base * 0.25 - px * 0.42, cy: 0, color: "accent" });
      }
      return { items, entrance: pick(["pop", "pop", "slide", "zoom"]) };
  }
  styles.classic = {
    layout: L => stackLayout(L, L.pick(["stairs", "mirror", "center", "big"])),
    animate: (it, ms, st) => entranceLook(it, ms, st.entrance),
  };

  // The first word standing up the left side, the rest stacked beside it.
  styles.side = {
    layout: L => stackLayout(L, "side"),
    animate: (it, ms, st) => entranceLook(it, ms, st.entrance),
  };

  // One word at a time, big, slammed in with a shake; each word replaces the last.
  styles.oneword = {
    slow: 200,
    layout(L) {
      const items = L.words.map((text, k) => {
        const px = Math.min(L.base * 2.3, L.W * 0.8 / Math.max(1, L.width(text, 1)), L.H * 0.62);
        return { word: k, text, px, cx: 0, cy: 0, rot: (L.rnd() - 0.5) * 12 * DEG, color: k % 3 === 2 ? "flash" : k % 2 ? "accent" : "main" };
      });
      items.forEach((it, k) => { it.end = k + 1 < items.length ? L.times[k + 1] : L.t1; });
      return { items, tilt: 0, zoom: 0 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0 || ms >= it.end) return null;
      const e = clamp01(age / 110);
      return { sc: 1 + 0.6 * Math.pow(1 - e, 2), alpha: Math.min(1, e * 3) };
    },
    // A shake when each word lands, dying out in 180 ms.
    block(prog, ms, st) {
      let last = -Infinity;
      for (const it of st.items) if (it.t <= ms) last = it.t;
      const k = Math.max(0, 1 - (ms - last) / 180), amp = st.base * 0.08 * k;
      const r = random(Math.floor(ms / 33));
      return { dx: (r() - 0.5) * 2 * amp, dy: (r() - 0.5) * 2 * amp, shake: st.base * 0.08 };
    },
  };

  // The whole line shows dim; each word lights up and hops as it is sung.
  styles.karaoke = {
    layout(L) {
      const rows = L.rowsOf(0, L.words.length, 3, 18).map(r => ({ ...r, f: 0.95 }));
      const items = L.placeRows(rows, L.base, "center");
      for (const it of items) it.color = "main";
      return { items, tilt: (L.rnd() - 0.5) * 4 * DEG, zoom: 0.03 };
    },
    animate(it, ms, st) {
      const age = ms - it.t;
      const show = clamp01((ms - st.t0) / 150);
      if (age < 0) return { alpha: 0.45 * show, color: "#FFFFFF" };
      const e = clamp01(age / 240);
      return { dy: -it.px * 0.2 * Math.sin(Math.PI * e), sc: 1 + 0.12 * (1 - e), color: age < 380 ? "accent" : "main" };
    },
    // Held: the tint sweeps through the word from the left for as long as it is held.
    hold(a) { if (a.heldP < 1) a.hSweep = a.heldP; return a; },
    paint(ctx, it, look, color) {
      heavy(ctx, look, color, it.text);
      if (look.hSweep == null) { ctx.fillStyle = color; ctx.fillText(it.text, 0, 0); return; }
      ctx.fillStyle = "rgba(255,255,255,0.55)"; ctx.fillText(it.text, 0, 0);
      const [l, t, r, b] = it.ink;
      ctx.save(); ctx.beginPath(); ctx.rect(l - it.px * 0.1, t - it.px * 0.3, (r - l + it.px * 0.2) * look.hSweep, b - t + it.px * 0.6); ctx.clip();
      ctx.fillStyle = color; ctx.fillText(it.text, 0, 0);
      ctx.restore();
    },
  };

  // Words come in as outlines that fill from the left.
  styles.outline = {
    beatHollow: false, // already an outline: the beat only kicks it
    layout(L) {
      const rows = L.rowsOf(0, L.words.length).map((r, k) => ({ ...r, f: [1, 1.2, 0.85, 1.1][k % 4] }));
      const items = L.placeRows(rows, L.base, L.pick(["center", "left", "right"]));
      const hero = rows.reduce((b, r, k) => (r.w > rows[b].w ? k : b), 0);
      for (const it of items) it.color = rows.length > 1 && it.row === hero ? "accent" : "main";
      return { items };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0) return null;
      const e = easeOut(age / 180);
      // A held word stays hollow while held and fills up from the bottom instead (hold).
      const fill = it.hold ? (ms >= it.hold.end ? 1 : 0) : clamp01((age - 120) / 280);
      return { dx: -(1 - e) * it.px * 0.35, alpha: Math.min(1, age / 120), fill, pad: it.px * 0.05 };
    },
    hold(a) { if (a.heldP < 1) a.fillUp = a.heldP; return a; },
    paint(ctx, it, look, color) {
      ctx.lineWidth = it.px * 0.045 + (look.hBold || 0) * 0.6; ctx.lineJoin = "round"; ctx.strokeStyle = color;
      ctx.strokeText(it.text, 0, 0);
      if (look.fill > 0) {
        ctx.save();
        ctx.beginPath(); ctx.rect(-it.w / 2 - it.px * 0.1, -it.px, (it.w + it.px * 0.2) * look.fill, it.px * 2); ctx.clip();
        ctx.fillStyle = color; ctx.fillText(it.text, 0, 0);
        ctx.restore();
      } else if (look.fillUp > 0) {
        const [, t, , b] = it.ink, top = b - (b - t + it.px * 0.1) * look.fillUp;
        ctx.save();
        ctx.beginPath(); ctx.rect(-it.w / 2 - it.px * 0.2, top, it.w + it.px * 0.4, b - top + it.px * 0.2); ctx.clip();
        ctx.fillStyle = color; ctx.fillText(it.text, 0, 0);
        ctx.restore();
      }
    },
  };

  // Words land with a red/cyan split that jitters and settles, and glitch again now and then.
  styles.glitch = {
    layout(L) {
      const rows = L.rowsOf(0, L.words.length).map((r, k) => ({ ...r, f: [1.1, 0.85, 1.2, 0.9][k % 4] }));
      const items = L.placeRows(rows, L.base, "center");
      items.forEach(it => { it.color = "main"; it.seed = Math.floor(L.rnd() * 1e9); });
      return { items };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0) return null;
      // A blip of 90 ms about every 1.3 s after it lands.
      const blip = age > 400 && (age + it.seed % 1300) % 1300 < 90;
      const k = blip ? 0.6 : Math.max(0, 1 - age / 260);
      const r = random(it.seed + Math.floor(ms / 40));
      return { split: it.px * 0.12 * k, dx: (r() - 0.5) * it.px * 0.25 * k, alpha: Math.min(1, age / 60),
        color: age < 200 ? "flash" : it.color, pad: it.px * 0.14 };
    },
    // Held: the split and the jitter grow through the hold.
    hold(a, it, ms) {
      const k = a.held * a.heldS;
      a.split = Math.max(a.split || 0, it.px * 0.11 * k * (0.55 + 0.45 * Math.abs(noise(ms, 60, it.seed % 97))));
      a.dx = (a.dx || 0) + it.px * 0.05 * k * noise(ms, 50, (it.seed % 89) + 3);
      return a;
    },
    paint(ctx, it, look, color) {
      if (look.split > 0.5) {
        ctx.save();
        ctx.globalAlpha *= 0.85; ctx.shadowColor = "transparent";
        ctx.fillStyle = "#FF2A6D"; ctx.fillText(it.text, -look.split, 0);
        ctx.fillStyle = "#05D9E8"; ctx.fillText(it.text, look.split, 0);
        ctx.restore();
      }
      heavy(ctx, look, color, it.text);
      ctx.fillStyle = color; ctx.fillText(it.text, 0, 0);
    },
  };

  // Typed letter by letter on strips of tape, with a blinking cursor.
  styles.typewriter = {
    ownShadow: true, // its paint sets its own shadow: a glow is drawn under it (lettersOnly)
    beatHollow: false, // text on a band or tape: the beat only kicks it
    font: `"Consolas", "Courier New", monospace`, keepFont: true, // typed letters need a monospaced font
    weight: "bold",
    layout(L) {
      const rows = L.rowsOf(0, L.words.length, 3, 16).map(r => ({ ...r, f: 0.8 }));
      const items = L.placeRows(rows, L.base, "left");
      items.forEach((it, k) => {
        it.color = "main";
        it.dur = Math.max(60, (k + 1 < items.length ? L.times[k + 1] : L.end) - L.times[k]);
        it.last = k === items.length - 1;
        it.rowEnd = k + 1 >= items.length || items[k + 1].row !== it.row;
      });
      return { items, tilt: (L.rnd() - 0.5) * 3 * DEG, zoom: 0.02 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0) return null;
      const shown = Math.min(it.text.length, Math.floor(it.text.length * age / Math.min(it.dur * 0.9, it.text.length * 55)) + 1);
      // Held at a row's end: its last vowel is typed again, up to 4 more times, through the hold ("LOOOVE"); it stays.
      const most = it.hold && it.rowEnd ? Math.min(4, 1 + Math.floor((it.hold.end - it.hold.t) / 700)) : 0;
      const more = most && ms >= it.hold.t ? Math.round(most * clamp01((ms - it.hold.t) / Math.max(1, it.hold.end - it.hold.t))) : 0;
      return { shown, more, cursor: it.last && Math.floor(ms / 400) % 2 === 0, pad: it.px * 0.6, padX: most * it.w / Math.max(1, it.text.length) };
    },
    paint(ctx, it, look, color, st) {
      const full = look.more ? stretchOf(it.text, look.more) : it.text;
      const text = full.slice(0, look.shown + (look.more || 0)), w = st.width(text, it.px, it.font);
      const x = -it.w / 2;
      ctx.fillStyle = color;
      ctx.fillRect(x - it.px * 0.07, -it.px * 0.58, w + it.px * 0.14, it.px * 1.12);
      ctx.shadowColor = "transparent";
      ctx.textAlign = "left"; ctx.fillStyle = "#111111";
      ctx.fillText(text, x, 0);
      if (look.cursor) { ctx.fillStyle = st.colors.accent; ctx.fillRect(x + w + it.px * 0.18, -it.px * 0.5, it.px * 0.32, it.px); }
    },
  };

  // Fonts the next styles use (all come with Windows; an area with a font of its own uses that instead).
  const SERIF = `"Bodoni MT", Didot, "Times New Roman", serif`;
  const CONDENSED = `Impact, "Bahnschrift Condensed", "Arial Narrow", sans-serif`;
  const UI = `"Segoe UI", "Helvetica Neue", Arial, sans-serif`;
  // A word that lands with a shake: the block shakes for `ms` ms from each landing.
  const landShake = (items, ms, last, amp) => {
    let at = -Infinity;
    for (const it of items) if (it.t <= ms && it.t > at && (!last || last(it))) at = it.t;
    const k = Math.max(0, 1 - (ms - at) / 160), r = random(Math.floor(ms / 33));
    return { dx: (r() - 0.5) * 2 * amp * k, dy: (r() - 0.5) * 2 * amp * k, shake: amp };
  };

  // One giant word at a time, filling the area, slammed in; words take turns between an elegant serif and a heavy
  // condensed face. Set the area behind a scene layer for the TikTok "word behind the subject" look.
  styles.giant = {
    slow: 230,
    layout(L) {
      const flip = L.rnd() < 0.5;
      const items = L.words.map((text, k) => {
        const serif = !L.ownFont && (k % 2 === 0) === flip, font = L.ownFont ? L.family : serif ? SERIF : CONDENSED;
        // Every word about as wide as the area allows (words show alone, so a short tall one mustn't shrink the rest).
        const px = Math.min(L.base * 5, L.W * 0.7 / Math.max(1, L.width(text, 1, font, "")), L.H * 0.55);
        return { word: k, text, px, font, weight: "", cx: 0, cy: 0, rot: 0, color: k % 4 === 3 ? "accent" : "main" };
      });
      items.forEach((it, k) => { it.end = k + 1 < items.length ? L.times[k + 1] : L.t1; });
      return { items, tilt: 0, zoom: 0 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0 || ms >= it.end) return null;
      const e = clamp01(age / 150);
      return { sc: (1 + 0.22 * Math.pow(1 - e, 3)) * (1 + 0.04 * clamp01(age / 2500)), alpha: Math.min(1, age / 50) };
    },
    block: (prog, ms, st) => landShake(st.items, ms, null, st.base * 0.07),
  };

  // Neon: words light up like tubes (a few flickers as they come on, a dip now and then), either hollow tubes with a
  // white-hot core or white letters in a coloured halo.
  styles.neon = {
    most: 14,
    font: UI, weight: "600",
    layout(L) {
      const rows = L.rowsOf(0, L.words.length, 3, 18).map(r => ({ ...r, f: 1 }));
      const items = L.placeRows(rows, L.base * 0.95, "center");
      const tube = L.rnd() < 0.5;
      items.forEach(it => { it.color = "accent"; it.seed = Math.floor(L.rnd() * 1e9); it.tube = tube; });
      return { items, tilt: (L.rnd() - 0.5) * 4 * DEG, zoom: 0.02 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0) return null;
      const on = age < 322 ? [1, 0.1, 1, 0.25, 1, 0.6, 1][Math.floor(age / 46)] : (age + it.seed % 2300) % 2300 < 70 ? 0.4 : 1;
      return { alpha: on, pad: it.px * 0.45 };
    },
    // Held: the tube stops flickering and burns brighter (thicker, a wider halo: hBold and hGlow).
    hold(a, it, ms) { if (ms >= it.t + 322 && a.held > 0.05) a.alpha = 1; return a; },
    paint(ctx, it, look, color, st) {
      // The halo (and a tube's glass) in the song's tint, the letters settling to white.
      const glow = look.plain ? st.colors.accent : color;
      ctx.shadowOffsetY = 0; ctx.shadowColor = glow;
      if (it.tube) {
        ctx.lineJoin = "round"; ctx.strokeStyle = look.plain ? mixHex(glow, color, 0.6) : glow; ctx.lineWidth = it.px * 0.07 + (look.hBold || 0) * 1.6;
        ctx.shadowBlur = it.px * 0.6 * (look.hGlow || 1); ctx.strokeText(it.text, 0, 0);
        ctx.shadowBlur = it.px * 0.18; ctx.strokeText(it.text, 0, 0);
        ctx.shadowBlur = 0; ctx.lineWidth = it.px * 0.024; ctx.strokeStyle = "rgba(255,255,255,0.92)"; ctx.strokeText(it.text, 0, 0);
      } else {
        heavy(ctx, look, color, it.text);
        ctx.fillStyle = color;
        ctx.shadowBlur = it.px * 0.7 * (look.hGlow || 1); ctx.fillText(it.text, 0, 0);
        ctx.shadowBlur = it.px * 0.22; ctx.fillText(it.text, 0, 0);
        ctx.shadowBlur = 0; ctx.fillStyle = "rgba(255,255,255,0.6)"; ctx.fillText(it.text, 0, 0);
      }
    },
  };

  // Cinema: the line as a tiny, widely spaced caption that fades up word by word; its strongest word (a keyword, or
  // the longest) slams in huge above it when it is sung.
  const tracked = w => [...w].join(" ");
  styles.cinema = {
    layout(L) {
      const { words } = L;
      let hero = words.findIndex(w => keywordOf(w));
      if (hero < 0) hero = words.reduce((b, x, k) => (x.length > words[b].length ? k : b), 0);
      const bigFont = L.ownFont ? L.family : CONDENSED, bigWeight = L.ownFont ? "" : "italic";
      const bigPx = Math.min(L.base * 3.2, L.W * 0.88 / Math.max(1, L.width(words[hero], 1, bigFont, bigWeight)), L.H * 0.5);
      const items = [{ word: hero, text: words[hero], px: bigPx, font: bigFont, weight: bigWeight, cx: 0, cy: 0, rot: 0, color: "accent", big: true }];
      // The caption: rows of up to ~30 letters, under the big word.
      const tpx = L.base * 0.45, tf = UI, tw = "600", gap = tpx * 0.9;
      const tiny = words.map((w, k) => ({ word: k, key: w, text: tracked(w), px: tpx, font: tf, weight: tw, rot: 0, color: "#F2F2F2", w: L.width(tracked(w), tpx, tf, tw) }));
      const rows = [];
      for (const it of tiny) {
        const r = rows[rows.length - 1];
        if (r && r.len + it.text.length <= 60) { r.items.push(it); r.len += it.text.length; } else rows.push({ items: [it], len: it.text.length });
      }
      let y = bigPx * 0.58 + tpx * 0.7;
      for (const r of rows) {
        const total = r.items.reduce((a, it) => a + it.w, 0) + gap * (r.items.length - 1);
        let x = -total / 2;
        for (const it of r.items) { it.cx = x + it.w / 2; it.cy = y; x += it.w + gap; items.push(it); }
        y += tpx * 1.5;
      }
      return { items, tilt: 0, zoom: 0.02 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0) return null;
      if (it.big) {
        const e = clamp01(age / 160);
        return { sc: (1 + 0.5 * Math.pow(1 - e, 3)) * (1 + 0.04 * clamp01(age / 2500)), alpha: Math.min(1, age / 60), color: age < 110 ? "flash" : it.color };
      }
      const e = easeOut(age / 260);
      return { alpha: e, dy: (1 - e) * it.px * 0.5 };
    },
    block: (prog, ms, st) => landShake(st.items, ms, it => it.big, st.base * 0.06),
  };

  // Echo: one big condensed word at a time, with outline copies of it stacked above and below that ripple out after
  // it lands and fade with distance.
  const ECHOES = [-2, -1, 1, 2];
  styles.echo = {
    slow: 230,
    font: CONDENSED,
    layout(L) {
      const items = [];
      L.words.forEach((text, k) => {
        const px = Math.min(L.base * 3, L.W * 0.75 / Math.max(1, L.width(text, 1)), L.H * 0.2);
        const end = k + 1 < L.words.length ? L.times[k + 1] : L.t1;
        for (const j of ECHOES) items.push({ word: k, text, px, cx: 0, cy: j * px * 0.86, rot: 0, end, echo: j, color: "main" });
        items.push({ word: k, text, px, cx: 0, cy: 0, rot: 0, end, color: k % 3 === 2 ? "accent" : "main" });
      });
      return { items, tilt: (L.rnd() - 0.5) * 6 * DEG, zoom: 0.03 };
    },
    animate(it, ms) {
      const age = ms - it.t - (it.echo ? Math.abs(it.echo) * 70 : 0);
      if (age < 0 || ms >= it.end) return null;
      const e = clamp01(age / 140);
      if (it.echo) return { alpha: e * (Math.abs(it.echo) === 1 ? 0.7 : 0.35), sc: 1 + 0.1 * (1 - e), pad: it.px * 0.04 };
      return { sc: 1 + 0.3 * Math.pow(1 - e, 3), alpha: Math.min(1, age / 50) };
    },
    // Held: the copies spread further out and come up brighter, as if the word rings on.
    hold(a, it) {
      if (!it.echo) return a;
      const k = a.held * a.heldS;
      a.dy = (a.dy || 0) + it.echo * it.px * 0.22 * k; a.alpha = Math.min(1, (a.alpha ?? 1) * (1 + 0.8 * a.held));
      a.hBold = 0; a.glow = null;
      return a;
    },
    paint(ctx, it, look, color) {
      if (!it.echo) { heavy(ctx, look, color, it.text); ctx.fillStyle = color; ctx.fillText(it.text, 0, 0); return; }
      ctx.shadowColor = "transparent"; ctx.lineJoin = "round";
      ctx.lineWidth = it.px * 0.028; ctx.strokeStyle = color; ctx.strokeText(it.text, 0, 0);
    },
    block: (prog, ms, st) => landShake(st.items, ms, it => !it.echo, st.base * 0.06),
  };

  // Stacked: a small italic serif lead-in over one huge heavy word (a keyword, or the longest), then the rest small
  // in a heavy sans; left-aligned or centred. Lead-in words fade in, the big word slams, the rest pops.
  styles.stacked = {
    most: 12,
    layout(L) {
      const { words } = L;
      // The big word: a keyword in the first two thirds of the line, or the longest (so the lead-in stays short).
      let hero = words.findIndex((w, k) => keywordOf(w) && w.length > 2 && k <= Math.max(1, words.length * 0.66));
      if (hero < 0) hero = words.reduce((b, x, k) => (x.length > words[b].length ? k : b), 0);
      const own = L.ownFont ? L.family : null;
      const parts = [
        { from: 0, to: hero, px: L.base * 0.6, font: own || SERIF, weight: "italic", role: "flash", kind: "lead" },
        { from: hero, to: hero + 1, px: Math.min(L.base * 2.8, L.W * 0.85 / Math.max(1, L.width(words[hero], 1, own || CONDENSED, ""))), font: own || CONDENSED, weight: "", role: "accent", kind: "hero" },
        { from: hero + 1, to: words.length, px: L.base * 0.7, font: own || UI, weight: "800", role: "main", kind: "tail" },
      ];
      const align = L.pick(["left", "center"]), items = [], rows = [];
      for (const p of parts) {
        let row = null;
        for (let k = p.from; k < p.to; k++) {
          const w = L.width(words[k], p.px, p.font, p.weight) * (keywordOf(words[k])?.effect === "big" ? BIG : 1), space = L.width(" ", p.px, p.font, p.weight);
          if (!row || row.w + space + w > L.W * 0.8) { row = { px: p.px, items: [], w: -space }; rows.push(row); }
          row.items.push({ word: k, text: words[k], px: p.px, font: p.font, weight: p.weight, color: p.role, kind: p.kind, w, rot: 0 });
          row.w += space + w;
          row.space = space;
        }
      }
      const total = rows.reduce((a, r) => a + r.px * 1.02, 0), widest = Math.max(...rows.map(r => r.w));
      let y = -total / 2;
      for (const r of rows) {
        y += r.px * 1.02;
        let x = align === "left" ? -widest / 2 : -r.w / 2;
        for (const it of r.items) { it.cx = x + it.w / 2; it.cy = y - r.px * 0.4; x += it.w + r.space; items.push(it); }
      }
      return { items, tilt: (L.rnd() - 0.5) * 3 * DEG, zoom: 0.03 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0) return null;
      if (it.kind === "hero") { const e = clamp01(age / 150); return { sc: 1 + 0.4 * Math.pow(1 - e, 3), alpha: Math.min(1, age / 50) }; }
      if (it.kind === "lead") { const e = easeOut(age / 300); return { alpha: e, dx: -(1 - e) * it.px * 0.6 }; }
      const e = clamp01(age / 120);
      return { sc: 1 + 0.25 * Math.pow(1 - e, 2), alpha: Math.min(1, age / 60) };
    },
    block: (prog, ms, st) => landShake(st.items, ms, it => it.kind === "hero", st.base * 0.06),
  };

  // Ribbon: the line on a coloured band that wipes in across the area at a slant, a thinner band of another colour
  // behind it; words pop onto the band as they are sung, and the whole thing drifts slowly sideways.
  const lum = c => { const m = /^#([0-9a-f]{6})$/i.exec(c); if (!m) return 0.5; const v = parseInt(m[1], 16); return (0.299 * (v >> 16) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255)) / 255; };
  styles.ribbon = {
    // (a glow drawn under the paint would be under the band: ribbon puts it on its letters itself, look.glowShadow)
    beatHollow: false, // text on a band or tape: the beat only kicks it
    most: 14,
    font: UI, weight: "900",
    layout(L) {
      const rows = L.rowsOf(0, L.words.length, 4, 24).map(r => ({ ...r, f: 0.9 }));
      const items = L.placeRows(rows, L.base * 0.9, "center");
      const rowsOf = new Map();
      for (const it of items) { const r = rowsOf.get(it.row) || []; r.push(it); rowsOf.set(it.row, r); }
      for (const r of rowsOf.values()) {
        const l = Math.min(...r.map(it => it.cx - it.w / 2)), rt = Math.max(...r.map(it => it.cx + it.w / 2));
        r[0].band = { l, r: rt, t: r[0].t ?? L.times[r[0].word] }; // drawn under the row by its first word
        r.forEach(it => { it.color = "main"; });
      }
      const dir = L.rnd() < 0.5 ? -1 : 1;
      return { items, tilt: dir * (6 + L.rnd() * 6) * DEG, zoom: 0, drift: dir };
    },
    animate(it, ms) {
      const age = ms - it.t;
      const band = it.band ? clamp01((ms - it.band.t + 80) / 260) : 0;
      if (age < 0) return it.band && band > 0 ? { alpha: 1, band, hide: true, pad: it.px * 0.5 } : null;
      const e = clamp01(age / 120);
      return { sc: 1 + 0.25 * Math.pow(1 - e, 2), band, pad: it.px * 0.5 };
    },
    paint(ctx, it, look, color, st) {
      const bandCol = st.colors.main, back = st.colors.accent;
      if (it.band && look.band > 0) {
        const { l, r } = it.band, x0 = l - it.cx - it.px * 0.35, w = (r - l + it.px * 0.7);
        ctx.save();
        const k = 1 / (look.sc || 1); ctx.scale(k, k); // the band stays its size when its first word pops or kicks
        ctx.shadowColor = "rgba(0,0,0,0.35)"; ctx.shadowBlur = it.px * 0.15; ctx.shadowOffsetY = it.px * 0.05;
        ctx.fillStyle = back; ctx.fillRect(x0 + it.px * 0.25, -it.px * 0.38, w * clamp01(look.band * 1.2 - 0.2), it.px * 0.95);
        ctx.fillStyle = bandCol; ctx.fillRect(x0, -it.px * 0.62, w * look.band, it.px * 1.2);
        ctx.restore();
      }
      if (look.hide) return;
      // A word's own glow (a keyword's, "!", a held word): on a pale band a glow round the letters hardly shows, so the word's
      // stretch of band lights up in the glow's colour, like a highlighter, glowing a little past the band's edges.
      const gs = look.glowShadow;
      if (gs) {
        const x0 = -it.w / 2, w = it.w; // (no wider than the word: neighbours' highlights don't overlap into darker seams)
        ctx.save();
        ctx.shadowColor = gs.full; ctx.shadowBlur = gs.blur * 0.8; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0;
        ctx.globalAlpha *= 0.55; ctx.fillStyle = gs.full;
        ctx.fillRect(x0, -it.px * 0.62, w, it.px * 1.2); // the glow spills out past the band's edges
        ctx.restore();
        ctx.shadowColor = "transparent";
      } else ctx.shadowColor = "transparent";
      // A pale keyword colour on the white band darkens, so it still reads. On a highlight the colour is the highlight:
      // the letters are dark or white, whichever reads on it.
      const under = gs && isHex(bandCol) && isHex(gs.full) ? mixHex(bandCol, gs.full, 0.55) : bandCol, light = lum(under) > 0.6;
      ctx.fillStyle = gs ? (lum(under) > 0.45 ? "#111111" : "#FFFFFF")
        : !look.plain ? (light && isHex(color) && lum(color) > 0.6 ? mixHex(color, "#000000", 0.45) : color) : light ? "#111111" : "#FFFFFF";
      heavy(ctx, look, ctx.fillStyle, it.text);
      ctx.fillText(it.text, 0, 0);
    },
    block: (prog, ms, st) => ({ dx: (prog - 0.5) * st.base * 0.5 * (st.extra.drift || 1), shake: st.base * 0.25 }),
    // Music breaks: a row fades where it is, band and words together, and comes back whole.
    leave: "fade", leaveRows: true,
  };

  // A colour that shows as light: white takes the line's first other colour (or `fallback`).
  const isWhite = c => /^#f{3}(f{3})?$/i.test(c);
  const tint = (st, color, fallback) => !isWhite(color) ? color : [st.colors.accent, st.colors.main, st.colors.flash].find(c => !isWhite(c)) || fallback;
  // Overshoots a little, then settles (0..1 -> 0..1).
  const easeBack = e => { const x = clamp01(e) - 1; return 1 + 2.7 * x * x * x + 1.7 * x * x; };
  // Each word on screen until the next one (one-word-at-a-time styles).
  const untilNext = (L, items) => items.forEach((it, k) => { it.end = k + 1 < items.length ? L.times[items[k + 1].word] : L.t1; });

  // Orbit: the line wrapped round a circle (an arch over the top when short; a long line on two or three rings
  // turning opposite ways), letters bent along it, spinning into place and turning slowly while it is on screen.
  styles.orbit = {
    roomy: true, // its rings shrink whole to fit: another style where the area is small (layout)
    most: 16,
    font: UI, weight: "800",
    layout(L) {
      const px = L.base * 0.78, space = L.width(" ", px), step = px * 1.3, FULL = 2 * Math.PI * 0.85;
      const ws = L.words.map(w => L.width(w, px)), arc = ws.reduce((a, w) => a + w, 0) + space * (ws.length - 1);
      // As few rings as keep the inner one small; the first words go on the outer ring.
      let n = 1, R0;
      for (; ; n++) { R0 = Math.max(L.base * 1.6, (arc / FULL - step * n * (n - 1) / 2) / n); if (R0 <= L.base * 2.4 || n === 3) break; }
      const rings = Array.from({ length: n }, (_, k) => ({ R: R0 + step * (n - 1 - k), words: [] }));
      let r = 0, used = 0;
      ws.forEach((w, k) => {
        if (r < n - 1 && used + w > FULL * rings[r].R && rings[r].words.length) { r++; used = 0; }
        rings[r].words.push(k); used += w + space;
      });
      const dir = L.rnd() < 0.5 ? -1 : 1, items = [];
      rings.forEach((g, k) => {
        if (!g.words.length) return;
        const R = g.R, len = g.words.reduce((a, i) => a + ws[i], 0) + space * (g.words.length - 1);
        let a = -Math.PI / 2 - len / R / 2;
        for (const i of g.words) {
          const th = a + ws[i] / 2 / R; a += (ws[i] + space) / R;
          const sag = R * (1 - Math.cos(Math.min(Math.PI / 2, ws[i] / 2 / R))); // how far the bent word dips at its ends
          items.push({ word: i, text: L.words[i], px, R, sag, spin: k % 2 ? -dir : dir, cx: R * Math.cos(th), cy: R * Math.sin(th), rot: th + Math.PI / 2, color: k % 2 ? "accent" : "main" });
        }
      });
      return { items, tilt: 0, zoom: 0.03 };
    },
    animate(it, ms, st) {
      const age = ms - it.t;
      if (age < 0) return null;
      // (the slow spin stops where the line's time ends: in a music break or a hand-over it would carry the arch out
      // of its fitted box)
      const t = Math.min(ms, st.spinTo ?? Infinity) - st.t0, spin = it.spin * (-70 * (1 - easeOut(t / 900)) + 5 * t / 1000) * DEG;
      const c = Math.cos(spin), s = Math.sin(spin), e = clamp01(age / 180);
      return { dx: it.cx * c - it.cy * s - it.cx, dy: it.cx * s + it.cy * c - it.cy, rot: spin, alpha: e,
        sc: 1 + 0.3 * (1 - e) * (1 - e), color: age < 240 ? "flash" : it.color, pad: it.px * 0.12 + it.sag };
    },
    paint(ctx, it, look, color) {
      const chars = [...it.text], ws = chars.map(ch => ctx.measureText(ch).width);
      let x = -ws.reduce((a, w) => a + w, 0) / 2;
      ctx.fillStyle = color;
      chars.forEach((ch, i) => {
        const phi = (x + ws[i] / 2) / it.R;
        ctx.save(); ctx.translate(it.R * Math.sin(phi), it.R * (1 - Math.cos(phi))); ctx.rotate(phi); ctx.fillText(ch, 0, 0); ctx.restore();
        x += ws[i];
      });
    },
  };

  // Western: big slab-serif words, one or two at a time, in white, cream or the line's tint, printed with a hard shadow.
  const SLAB = `"Rockwell Extra Bold", Rockwell, "Roboto Slab", Georgia, serif`;
  const WOOD = ["main", "#F4EBDD", "main", "accent", "main", "#F4EBDD"];
  styles.western = {
    ownShadow: true, // its paint sets its own shadow: a glow is drawn under it (lettersOnly)
    slow: 200,
    layout(L) {
      const font = L.ownFont ? L.family : SLAB, weight = L.ownFont ? "" : "bold", items = [];
      const c0 = Math.floor(L.rnd() * WOOD.length);
      for (let k = 0; k < L.words.length;) {
        const two = k + 1 < L.words.length && L.words[k].length + L.words[k + 1].length <= 8;
        const text = L.words.slice(k, two ? k + 2 : k + 1).join(" ");
        const px = Math.min(L.base * 3.2, L.W * 0.8 / Math.max(1, L.width(text, 1, font, weight)), L.H * 0.42);
        items.push({ word: k, text, px, font, weight, cx: 0, cy: 0, rot: 0, color: WOOD[(c0 + items.length) % WOOD.length] });
        k += two ? 2 : 1;
      }
      untilNext(L, items);
      return { items, tilt: 0, zoom: 0.03 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0 || ms >= it.end) return null;
      return { dy: -(1 - easeOut(age / 90)) * it.px * 0.12, alpha: Math.min(1, age / 40), pad: it.px * 0.06 };
    },
    paint(ctx, it, look, color) {
      ctx.shadowColor = "rgba(0,0,0,0.6)"; ctx.shadowBlur = it.px * 0.02; ctx.shadowOffsetX = it.px * (0.035 + (look.press || 0)); ctx.shadowOffsetY = it.px * 0.045;
      heavy(ctx, look, color, it.text);
      ctx.fillStyle = color; ctx.fillText(it.text, 0, 0);
    },
  };

  // Sticker: the CapCut caption, one chunky rounded lowercase word at a time in white with a thick
  // black outline, bouncing in.
  const ROUND = `"Arial Rounded MT Bold", "Segoe UI Black", "Arial Black", sans-serif`;
  styles.sticker = {
    ownShadow: true, // its paint sets its own shadow: a glow is drawn under it (lettersOnly)
    slow: 230,
    layout(L) {
      const font = L.ownFont ? L.family : ROUND, fill = (L.rnd(), WHITE);
      const items = L.words.map((w, k) => {
        const text = w.toLocaleLowerCase();
        const px = Math.min(L.base * 2.4, L.W * 0.78 / Math.max(1, L.width(text, 1, font, "")), L.H * 0.5);
        return { word: k, key: w, text, px, font, weight: "", cx: 0, cy: 0, rot: (L.rnd() - 0.5) * 8 * DEG, color: fill };
      });
      untilNext(L, items);
      return { items, tilt: 0, zoom: 0.02 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0 || ms >= it.end) return null;
      // Held: its last vowel said again, up to 4 more times, through the hold ("looove"), squeezed to stay within a
      // third wider; it stays.
      const most = it.hold ? Math.min(4, 1 + Math.floor((it.hold.end - it.hold.t) / 700)) : 0;
      const more = most && ms >= it.hold.t ? Math.round(most * clamp01((ms - it.hold.t) / Math.max(1, it.hold.end - it.hold.t))) : 0;
      return { sc: 0.55 + 0.45 * easeBack(age / 200), alpha: Math.min(1, age / 40), pad: it.px * 0.14, more, padX: most ? it.w * 0.17 : 0 };
    },
    paint(ctx, it, look, color) {
      const text = look.more ? stretchOf(it.text, look.more) : it.text;
      if (text !== it.text) { const k = Math.min(1, it.w * 1.33 / Math.max(1, ctx.measureText(text).width)); ctx.scale(k, 1); }
      ctx.lineJoin = "round"; ctx.lineWidth = it.px * 0.2 + (look.hBold || 0) * 2; ctx.strokeStyle = "#0B0B0B"; ctx.strokeText(text, 0, 0);
      ctx.shadowColor = "transparent"; heavy(ctx, look, color, text); ctx.fillStyle = color; ctx.fillText(text, 0, 0);
    },
  };

  // Tracking: one serif word at a time, its letters slowly drifting apart while it is sung; the line's longest word
  // in the accent colour.
  styles.tracking = {
    ownShadow: true, // its paint sets its own shadow: a glow is drawn under it (lettersOnly)
    slow: 260,
    layout(L) {
      const font = L.ownFont ? L.family : SERIF, hero = L.words.reduce((b, x, k) => (x.length > L.words[b].length ? k : b), 0);
      const items = L.words.map((w, k) => {
        const text = [...w].join(" "); // as wide as it gets
        const px = Math.min(L.base * 1.15, L.W * 0.85 / Math.max(1, L.width(text, 1, font, "")), L.H * 0.3);
        return { word: k, key: w, text, tight: w, px, font, weight: "", cx: 0, cy: 0, rot: 0, color: k === hero ? "accent" : "#F2EEE6" };
      });
      untilNext(L, items);
      return { items, tilt: 0, zoom: 0.04 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0 || ms >= it.end) return null;
      return { spread: 0.2 + 0.8 * easeOut(age / Math.max(700, it.end - it.t)), alpha: Math.min(1, age / 220, (it.end - ms) / 120) };
    },
    // Held: the letters drift further apart (up to most of a space more), lighter and glowing; no heavier.
    hold(a, it) {
      const k = 0.7 * a.held * a.heldS;
      a.spread = (a.spread ?? 1) + k; a.padX = (a.padX || 0) + k * it.px * 0.28 * ([...it.tight].length - 1) / 2; a.hBold = 0;
      return a;
    },
    paint(ctx, it, look, color) {
      const chars = [...it.tight], ws = chars.map(ch => ctx.measureText(ch).width), gap = ctx.measureText(" ").width * look.spread;
      let x = -(ws.reduce((a, w) => a + w, 0) + gap * (chars.length - 1)) / 2;
      ctx.textAlign = "left"; ctx.fillStyle = color;
      ctx.shadowColor = "rgba(255,255,255,0.25)"; ctx.shadowBlur = it.px * 0.25; ctx.shadowOffsetY = 0;
      chars.forEach((ch, i) => { ctx.fillText(ch, x, 0); x += ws[i] + gap; });
    },
  };

  // Drip: graffiti words glowing in the song's tint, stacked at odd angles and sizes, paint in the tint dripping from
  // them while they are on screen.
  styles.drip = {
    most: 8,
    font: CONDENSED,
    layout(L) {
      const rows = L.rowsOf(0, L.words.length, 2, 12).map(r => ({ ...r, f: 0.8 + L.rnd() * 0.45 }));
      const items = L.placeRows(rows, L.base * 1.05, "center");
      for (const it of items) {
        it.rot = (L.rnd() - 0.5) * 14 * DEG; it.cy += (L.rnd() - 0.5) * it.px * 0.2; it.color = "accent";
        it.drips = Array.from({ length: 3 + Math.floor(L.rnd() * 3) }, () => ({ x: 0.08 + L.rnd() * 0.84, len: 0.4 + L.rnd() * 0.6, w: 0.07 + L.rnd() * 0.06, at: L.rnd() * 450 }));
      }
      return { items, tilt: (L.rnd() - 0.5) * 6 * DEG, zoom: 0.03 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0) return null;
      const e = clamp01(age / 120);
      return { age, alpha: e, sc: 1 + 0.25 * (1 - e) * (1 - e), pad: it.px * 0.85 };
    },
    paint(ctx, it, look, color, st) {
      const glow = look.plain ? st.colors.accent : color;
      ctx.shadowColor = glow; ctx.shadowBlur = it.px * 0.35 * (look.hGlow || 1); ctx.shadowOffsetY = 0; ctx.fillStyle = color;
      heavy(ctx, look, color, it.text);
      ctx.fillText(it.text, 0, 0);
      const [l, , r, b] = it.ink;
      ctx.shadowBlur = it.px * 0.15;
      for (const d of it.drips) {
        const grow = easeOut((look.age - d.at) / 1000);
        if (grow <= 0) continue;
        const x = l + (r - l) * d.x, w = it.px * d.w, y = b - it.px * 0.15, h = it.px * 0.8 * d.len * grow * (look.drip ?? 1);
        ctx.beginPath(); ctx.roundRect(x - w / 2, y, w, h, w / 2); ctx.fill();
        ctx.beginPath(); ctx.arc(x, y + h, w * 0.68, 0, Math.PI * 2); ctx.fill(); // the drop at the end
      }
    },
  };

  // Marker: brush-marker capitals in a soft glow, written on from the left; the line split above and below the
  // middle of the area, as if around the subject.
  const MARKER = `"Ink Free", "Segoe Print", "Comic Sans MS", cursive`;
  styles.marker = {
    most: 12,
    font: MARKER, weight: "bold",
    layout(L) {
      const n = L.words.length, half = n < 3 ? n : Math.ceil(n / 2), gap = L.base * 1.5;
      const group = (from, to, sign) => {
        if (from >= to) return [];
        const rows = L.rowsOf(from, to, 3, 16).map(r => ({ ...r, f: 0.95 }));
        const items = L.placeRows(rows, L.base, "center"), h = rows.reduce((a, r) => a + r.px * 0.95, 0);
        if (sign) for (const it of items) it.cy += sign * (h / 2 + gap / 2);
        return items;
      };
      const items = [...group(0, half, half < n ? -1 : 0), ...group(half, n, 1)];
      for (const it of items) { it.rot = (L.rnd() - 0.5) * 5 * DEG; it.color = "main"; }
      return { items, tilt: (L.rnd() - 0.5) * 4 * DEG, zoom: 0.03 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0) return null;
      return { reveal: easeOut(age / 260), alpha: Math.min(1, age / 60), pad: it.px * 0.4 };
    },
    paint(ctx, it, look, color, st) {
      const [l, , r] = it.ink, glow = look.kwColor ? color : tint(st, st.colors.accent, "#9B5CFF");
      ctx.save();
      if (look.reveal < 1) { ctx.beginPath(); ctx.rect(l - it.px, -it.px * 2, (r - l + it.px) * look.reveal + it.px * 0.1, it.px * 4); ctx.clip(); }
      ctx.shadowColor = glow; ctx.shadowOffsetY = 0;
      ctx.fillStyle = color; ctx.strokeStyle = color; ctx.lineWidth = it.px * 0.03 + (look.hBold || 0) * 2; ctx.lineJoin = "round";
      ctx.shadowBlur = it.px * 0.5; ctx.fillText(it.text, 0, 0);
      ctx.shadowBlur = it.px * 0.15; ctx.fillText(it.text, 0, 0); ctx.strokeText(it.text, 0, 0);
      ctx.restore();
    },
  };

  // Shatter: heavy glowing words that fly together from shards as they come in and burst into pieces and sparks
  // as the line leaves.
  styles.shatter = {
    most: 12,
    font: UI, weight: "900",
    layout(L) {
      const rows = L.rowsOf(0, L.words.length, 2, 12).map((r, k) => ({ ...r, f: [1.05, 0.9, 1.15, 0.95][k % 4] }));
      const items = L.placeRows(rows, L.base, "center");
      const widest = rows.reduce((b, r, k) => (r.w > rows[b].w ? k : b), 0);
      for (const it of items) {
        it.color = it.row === widest ? "accent" : "main";
        const cols = Math.max(3, Math.round(it.w / (it.px * 0.45))), rnd = random(Math.floor(L.rnd() * 1e9));
        it.shards = [];
        for (let i = 0; i < cols; i++) for (let j = 0; j < 2; j++) {
          const u = (i + 0.5) / cols * 2 - 1;
          it.shards.push({ i, j, cols, vx: u * 0.35 + (rnd() - 0.5) * 0.3, vy: (j ? 1 : -1) * (0.2 + rnd() * 0.25), vr: (rnd() - 0.5) * 1.6 });
        }
        it.sparks = Array.from({ length: 7 }, () => ({ a: rnd() * Math.PI * 2, d: 0.4 + rnd() * 0.3 }));
      }
      return { items, tilt: (L.rnd() - 0.5) * 5 * DEG, zoom: 0.03 };
    },
    animate(it, ms, st) {
      const age = ms - it.t;
      if (age < 0) return null;
      const leave = Math.max(it.t + 350, st.t1 - 420), out = ms >= leave ? clamp01((ms - leave) / 400) : 0;
      if (out >= 1) return null;
      const burst = out > 0 ? easeOut(out) : 1 - easeOut(age / 260);
      return { burst, out, alpha: out > 0 ? 1 - out * out : Math.min(1, age / 80), pad: it.px * (0.15 + 0.6 * burst) };
    },
    paint(ctx, it, look, color, st) {
      ctx.shadowColor = look.plain ? st.colors.accent : color; ctx.shadowBlur = it.px * 0.25; ctx.shadowOffsetY = 0; ctx.fillStyle = color;
      if (look.burst < 0.01) { heavy(ctx, look, color, it.text); ctx.fillText(it.text, 0, 0); return; }
      const [l, t, r, b] = it.ink, x0 = l - it.px * 0.08, w = r - l + it.px * 0.16, y0 = t - it.px * 0.1, mid = (t + b) / 2, d = look.burst;
      for (const s of it.shards) {
        const sx = x0 + w * s.i / s.cols, sw = w / s.cols, sy = s.j ? mid : y0, sh = s.j ? b + it.px * 0.1 - mid : mid - y0;
        ctx.save();
        ctx.translate(sx + sw / 2 + s.vx * d * it.px, sy + sh / 2 + s.vy * d * it.px); ctx.rotate(s.vr * d); ctx.translate(-(sx + sw / 2), -(sy + sh / 2));
        ctx.beginPath(); ctx.rect(sx, sy, sw, sh); ctx.clip();
        ctx.fillText(it.text, 0, 0);
        ctx.restore();
      }
      ctx.shadowBlur = it.px * 0.1;
      for (const p of it.sparks) {
        const dist = p.d * d * it.px;
        ctx.beginPath(); ctx.arc(Math.cos(p.a) * (dist + (r - l) * 0.3), Math.sin(p.a) * dist, it.px * 0.035 * (1 - d * 0.7), 0, Math.PI * 2); ctx.fill();
      }
    },
  };

  // Wide: the sci-fi film caption. Thin capitals spaced far apart (a thin space between letters), centred in one or
  // two calm rows; each word comes into focus as it is sung (a blur clearing, with a faint red/cyan fringe that
  // settles), in white shading down to silver.
  styles.wide = {
    ownShadow: true, // its paint sets its own shadow: a glow is drawn under it (lettersOnly)
    most: 12,
    font: UI, weight: "300",
    layout(L) {
      const font = L.ownFont ? L.family : UI, weight = L.ownFont ? "" : "300", spaced = w => [...w].join("\u2009\u200A");
      const px0 = L.base * 0.8, gapK = 1.1;
      const all = L.words.map((w, k) => ({ word: k, key: w, text: spaced(w), font, weight, rot: 0, color: "main" }));
      for (const it of all) it.w1 = L.width(it.text, 1, font, weight);
      // Rows of up to ~20 letters, broken where a phrase ends.
      const rows = [];
      for (const it of all) {
        const r = rows[rows.length - 1], len = L.words[it.word].length;
        if (r && r.len + len <= 20 && !L.marks[it.word - 1]?.brk) { r.items.push(it); r.len += len; } else rows.push({ items: [it], len });
      }
      const widest = Math.max(...rows.map(r => r.items.reduce((a, it) => a + it.w1, 0) + gapK * (r.items.length - 1)));
      const px = Math.min(px0, L.W * 0.9 / Math.max(1, widest), L.H * 0.9 / (rows.length * 1.7));
      const items = []; let y = -(rows.length - 1) * px * 0.85;
      for (const r of rows) {
        const total = r.items.reduce((a, it) => a + it.w1 * px, 0) + gapK * px * (r.items.length - 1);
        let x = -total / 2;
        for (const it of r.items) { it.px = px; it.cx = x + it.w1 * px / 2; it.cy = y; x += it.w1 * px + gapK * px; delete it.w1; items.push(it); }
        y += px * 1.7;
      }
      return { items, tilt: 0, zoom: 0.025 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0) return null;
      const e = easeOut(age / 420);
      return { alpha: e, blur: it.px * 0.12 * (1 - e), split: it.px * 0.05 * Math.max(0, 1 - age / 300), sc: 1.04 - 0.04 * e, pad: it.px * 0.2 };
    },
    // Held: the letters spread further apart (most of a letter more), so the word really gets wider; no heavier.
    hold(a, it) {
      a.hTrack = a.held * a.heldS; a.hBold = 0;
      a.padX = (a.padX || 0) + a.hTrack * it.px * 0.3 * ([...it.key].length - 1) / 2;
      return a;
    },
    paint(ctx, it, look, color) {
      if (look.blur > 0.4) ctx.filter = `blur(${look.blur.toFixed(1)}px)`;
      ctx.shadowColor = "rgba(255,255,255,0.28)"; ctx.shadowBlur = it.px * 0.35 * (look.hGlow || 1); ctx.shadowOffsetY = 0;
      const put = dx => {
        if (!(look.hTrack > 0.01)) { ctx.fillText(it.text, dx, 0); return; }
        const ch = [...it.key], ws = ch.map(c => ctx.measureText(c).width), gap = ctx.measureText("\u2009\u200A").width + it.px * 0.3 * look.hTrack;
        let x = dx - (ws.reduce((a, w) => a + w, 0) + gap * (ch.length - 1)) / 2;
        const al = ctx.textAlign; ctx.textAlign = "left";
        ch.forEach((c, i) => { ctx.fillText(c, x, 0); x += ws[i] + gap; });
        ctx.textAlign = al;
      };
      if (look.split > 0.4) {
        const g = ctx.globalAlpha;
        ctx.globalAlpha = g * 0.6;
        ctx.fillStyle = "#FF3B5C"; put(-look.split);
        ctx.fillStyle = "#3BD8FF"; put(look.split);
        ctx.globalAlpha = g;
      }
      // White at the top shading to silver (the plain colour, or a keyword's), like brushed metal.
      if (look.plain && isHex(color)) {
        const gr = ctx.createLinearGradient(0, -it.px * 0.5, 0, it.px * 0.5);
        gr.addColorStop(0, mixHex(color, WHITE, 0.6)); gr.addColorStop(0.55, color); gr.addColorStop(1, mixHex(color, "#8C93A0", 0.55));
        ctx.fillStyle = gr;
      } else ctx.fillStyle = color;
      put(0);
    },
  };

  // Spread: a few heavy lowercase words punched in across the area ("safe   to   say"), each on its beat with a zoom
  // that blurs as it lands; longer lines in rows, each row spread across the width.
  styles.spread = {
    most: 9,
    layout(L) {
      const font = L.ownFont ? L.family : ROUND, weight = L.ownFont ? "900" : "";
      const rows = L.rowsOf(0, L.words.length, 4, 22);
      const px = Math.min(L.base * 1.45, L.H * 0.8 / (rows.length * 1.15));
      const items = [];
      rows.forEach((r, k) => {
        const its = [];
        for (let i = r.from; i < r.to; i++) {
          const text = L.words[i].toLocaleLowerCase();
          its.push({ word: i, key: L.words[i], text, font, weight, px, rot: 0, color: "main", w: L.width(text, px, font, weight) });
        }
        const sum = its.reduce((a, it) => a + it.w, 0), n = its.length;
        // One row: as wide as the area, but words no more than three letter-heights apart. Several rows keep plain
        // spacing (spread out, they would read down in columns).
        const gap = n < 2 ? 0 : rows.length > 1 ? px * 0.35 : Math.max(px * 0.35, Math.min(px * 3, (L.W * 0.88 - sum) / (n - 1)));
        let x = -(sum + gap * (n - 1)) / 2;
        const y = (k - (rows.length - 1) / 2) * px * 1.15;
        for (const it of its) { it.cx = x + it.w / 2; it.cy = y; x += it.w + gap; delete it.w; items.push(it); }
      });
      return { items, tilt: (L.rnd() - 0.5) * 3 * DEG, zoom: 0.03 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0) return null;
      const e = clamp01(age / 170);
      return { sc: 1 + 0.9 * Math.pow(1 - e, 3), blur: it.px * 0.09 * Math.pow(1 - e, 2), alpha: Math.min(1, age / 45), pad: it.px * 0.1 };
    },
    paint(ctx, it, look, color) {
      if (look.blur > 0.4) ctx.filter = `blur(${look.blur.toFixed(1)}px)`;
      heavy(ctx, look, color, it.text);
      ctx.fillStyle = color; ctx.fillText(it.text, 0, 0);
    },
    block: (prog, ms, st) => landShake(st.items, ms, null, st.base * 0.05),
  };

  // Headline: heavy italic capitals cut in hard, word by word, as a tight left-aligned block; each row a big word with
  // the next one or two small beside it, lined up at the top ("HOW long / HAVE you / BEEN doing").
  const HEAVY = `"Arial Black", "Segoe UI Black", Impact, sans-serif`;
  styles.headline = {
    most: 10, heldShake: true,
    layout(L) {
      const font = L.ownFont ? L.family : HEAVY, wBig = L.ownFont ? "italic 900" : "italic", wSmall = wBig;
      // Rows of a big word and the next one or two (up to 14 letters), across commas too: "hey, hey, hey" would
      // otherwise stack one word a row into a tall column.
      const rows = [];
      for (let i = 0; i < L.words.length; i++) {
        const r = rows[rows.length - 1];
        if (r && r.to - r.from < 2 && wideLen(L.words.slice(r.from, i + 1).join(" ")) <= 14) r.to = i + 1;
        else rows.push({ from: i, to: i + 1 });
      }
      const big = L.base * 1.15, small = big * 0.62, gap = big * 0.3; // slanted letters lean into the gap: a wide one
      const lines = rows.map(r => {
        const its = [];
        for (let i = r.from; i < r.to; i++) {
          const px = i === r.from ? big : small;
          its.push({ word: i, text: L.words[i], font, weight: i === r.from ? wBig : wSmall, px, rot: 0, color: i === r.from ? "main" : "flash", w: L.width(L.words[i], px, font, i === r.from ? wBig : wSmall) });
        }
        return { its, w: its.reduce((a, it, k) => a + it.w + (k ? gap : 0), 0) };
      });
      const widest = Math.max(...lines.map(l => l.w)), items = [];
      let y = -(lines.length - 1) * big * 0.94 / 2;
      for (const l of lines) {
        let x = -widest / 2;
        l.its.forEach((it, k) => {
          it.cx = x + it.w / 2 + (k ? gap : 0);
          // Small words sit at the top of the big one's capitals.
          it.cy = k ? y - (big - small) * 0.36 : y;
          x += it.w + (k ? gap : 0);
          delete it.w; items.push(it);
        });
        y += big * 0.94;
      }
      return { items, tilt: 0, zoom: 0.02 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0) return null;
      return { sc: age < 70 ? 1.06 : 1, alpha: 1 }; // a hard cut, one frame a touch big
    },
  };

  // Vertical (tategaki): Japanese or Chinese written top to bottom in columns read right to left, as on Japanese
  // posters, covers and music videos; bold, or light and a little bigger. Each line of the block starts a column (a
  // long one carries on in the next, between phrases); characters come down into place one by one as their phrase is
  // sung. Columns line up at the top, step down one after another, or sit centred. Long-sound marks (ー) and Latin
  // words turn on their side; small kana (っ ゃ...) sit high and right in their square. The phrase with the most kanji
  // takes the tint. Only for blocks mostly in Japanese or Chinese (cjk: the engine leaves it out of other songs).
  const UPRIGHT = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}々〆]/u, TURN = /[ー〜～…‥―－-]/u, SMALL_KANA = /[ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ]/u;
  styles.vertical = {
    cjk: true, most: 24,
    font: UI,
    layout(L) {
      const light = L.pick([false, false, true]), weight = light ? "300" : "700";
      const px = L.base * (light ? 1.05 : 0.95), step = px * 1.02, colGap = px * 1.5;
      // Each word's squares: a character upright, a long-sound mark turned, a run of other letters turned (as long as
      // it is wide).
      const cellsOf = w => {
        const out = []; let run = "";
        const flush = () => { if (run) out.push({ text: run, turn: true, len: Math.max(1, L.width(run, px, null, weight) / step) }); run = ""; };
        for (const ch of w) {
          if (UPRIGHT.test(ch)) { flush(); out.push({ text: ch, len: 1, small: SMALL_KANA.test(ch) }); }
          else if (TURN.test(ch)) { flush(); out.push({ text: ch, turn: true, len: 1 }); }
          else run += ch;
        }
        flush();
        return out;
      };
      const cells = L.words.map(cellsOf), total = cells.reduce((a, c) => a + c.reduce((b, x) => b + x.len, 0), 0);
      // Columns about as many squares long as make the block the area's shape, 5 to 12; a phrase up to 2 longer than
      // that still stays whole in one column.
      const cap = Math.max(5, Math.min(12, Math.round(Math.sqrt(total * colGap * L.H / (step * Math.max(1, L.W))) * 1.15)));
      const cols = [];
      for (const [a, b] of L.lines) {
        let col = { cells: [], len: 0 };
        cols.push(col);
        for (let k = a; k < b; k++) {
          const len = cells[k].reduce((x, c) => x + c.len, 0), whole = len <= cap + 2;
          if (col.len && col.len + len > cap) cols.push(col = { cells: [], len: 0 });
          cells[k].forEach((c, j) => {
            if (col.len && col.len + c.len > (whole ? cap + 2 : cap)) cols.push(col = { cells: [], len: 0 });
            col.cells.push({ ...c, word: k, j }); col.len += c.len;
          });
        }
      }
      const shown = cols.filter(c => c.len), hMax = Math.max(...shown.map(c => c.len)) * step;
      const align = L.pick(["top", "steps", "center"]), drop = step * 1.5;
      const hanOf = w => (w.match(/\p{sc=Han}/gu) || []).length;
      let hero = -1;
      if (L.words.length > 1) { hero = 0; L.words.forEach((w, k) => { if (hanOf(w) > hanOf(L.words[hero]) || (hanOf(w) === hanOf(L.words[hero]) && w.length > L.words[hero].length)) hero = k; }); }
      const items = [], lift = align === "steps" ? drop * (shown.length - 1) / 2 : 0;
      shown.forEach((col, i) => {
        const x = ((shown.length - 1) / 2 - i) * colGap;
        let y = align === "center" ? -col.len * step / 2 : -hMax / 2 + (align === "steps" ? i * drop - lift : 0);
        for (const c of col.cells) {
          const k = c.word, n = cells[k].length, next = k + 1 < L.times.length ? L.times[k + 1] : L.end + 350;
          const dt = Math.min(110, Math.max(0, next - L.times[k]) * 0.75 / Math.max(1, n));
          const cy = y + c.len * step / 2;
          items.push({ word: k, text: c.text, px, weight, cx: x + (c.small ? px * 0.1 : 0), cy: cy - (c.small ? px * 0.1 : 0), rot: c.turn ? 90 * DEG : 0,
            t: L.times[k] + c.j * dt, color: k === hero ? "accent" : "main" });
          y += c.len * step;
        }
      });
      return { items, tilt: 0, zoom: 0.03 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0) return null;
      const e = clamp01(age / 260);
      return { alpha: Math.min(1, e * 1.7), dy: -(1 - easeOut(e)) * it.px * 0.4, color: age < 320 ? "flash" : it.color };
    },
  };

  // The poster builds from the middle. Each new row lifts the rows already sung and takes their place
  // in the foreground. Short phrases get a row per word. Fast passages move in groups to stay readable.
  styles.kinetic = {
    kind: "line", energy: "mid", leaveRows: true, leave: "fade",
    layout(L) {
      const n = L.words.length, short = n <= 4 && L.t1 - L.t0 >= n * 300;
      const rows = short ? L.words.map((_, i) => ({ from: i, to: i + 1 })) : L.rowsOf(0, n, 3, 17);
      let hero = 0;
      const score = i => (L.marks[i].aside ? -100 : 0) + (L.marks[i].hook || keywordOf(L.words[i]) ? 50 : 0) + L.words[i].length;
      for (let i = 1; i < n; i++) if (score(i) >= score(hero)) hero = i;
      for (const r of rows) r.f = hero >= r.from && hero < r.to ? 1.4 : 0.88;
      const items = L.placeRows(rows, L.base, "center");
      const steps = [];
      for (const r of rows) {
        const it = items[r.from], t = L.times[r.from], last = steps[steps.length - 1];
        if (last && t < last.t + 240) continue;
        steps.push({ t, y: it.cy });
      }
      const last = steps[steps.length - 1];
      for (const s of steps) s.dy = Math.min(1.25 * L.base, Math.max(0, (last.y - s.y) * 0.48));
      for (const it of items) {
        it.nextRow = steps.find(s => s.t > L.times[it.word])?.t ?? Infinity;
        if (it.word === hero) it.color = "accent";
      }
      return { items, steps, tilt: 0, zoom: 0 };
    },
    animate(it, ms, st) {
      if (ms < it.t) return null;
      const steps = st.extra.steps;
      let i = steps.length - 1;
      while (i > 0 && steps[i].t > ms) i--;
      const s = steps[i], lift = i ? (steps[i - 1].dy - s.dy) * (1 - easeOut((ms - s.t) / 210)) : 0;
      const enter = easeOut((ms - it.t) / 180), back = easeOut((ms - it.nextRow) / 210);
      const sc = 0.86 + 0.14 * enter - 0.12 * back;
      return { sc, dx: it.cx * (sc - 1), dy: s.dy + lift + it.px * 0.14 * (1 - enter), alpha: enter * (1 - 0.16 * back) };
    },
    // The poster face is already heavy. Keep the counters open even on a long hold.
    hold(a, it) { a.hBold = Math.min(a.hBold, it.px * 0.009); return a; },
  };

  // Split keeps a narrow seam between the moving halves. Once they meet there's only one text draw.
  styles.split = {
    kind: "line", energy: "loud", beatHollow: false,
    layout(L) {
      const rows = L.rowsOf(0, L.words.length, 3, 16);
      for (const r of rows) r.f = 1;
      return { items: L.placeRows(rows, L.base, "center"), tilt: 0, zoom: 0 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0) return null;
      const seam = it.px * 0.34 * (1 - easeOut(age / 205));
      return { seam, padX: seam, alpha: clamp01(age / 80) };
    },
    paint(ctx, it, a, color) {
      const x = (it.row % 2 ? -1 : 1) * a.seam;
      ctx.fillStyle = color;
      if (Math.abs(x) < 0.5) { heavy(ctx, a, color, it.text); ctx.fillText(it.text, 0, 0); return; }
      const w = it.w + it.px;
      for (let side = -1; side <= 1; side += 2) {
        ctx.save(); ctx.beginPath(); ctx.rect(-w, 0, 2 * w, side * it.px * 1.5); ctx.clip();
        ctx.translate(side * x, 0); heavy(ctx, a, color, it.text); ctx.fillText(it.text, 0, 0); ctx.restore();
      }
    },
  };

  // A stencil cut on its own surface. Erasing on the scene canvas would also erase the wallpaper.
  // Reuse a single capped scratch surface per renderer, even for long lines and large displays.
  styles.negative = {
    kind: "word", energy: "mid", slow: 320, beatHollow: false,
    layout(L) {
      const items = L.words.map((text, word) => ({ text, word, cx: 0, cy: 0, px: L.base * 1.65, color: "accent" }));
      untilNext(L, items);
      return { items, tilt: 0, zoom: 0 };
    },
    animate(it, ms) {
      if (ms < it.t || ms >= it.end) return null;
      return { reveal: easeOut((ms - it.t) / 160), pad: it.px * 0.18 };
    },
    paint(ctx, it, a, color, st) {
      const [l, t, r, b] = it.ink, margin = it.px * 0.14;
      const w = r - l + 2 * margin, h = b - t + 2 * margin;
      const cache = st.mask(), mask = cache.canvas, k = Math.min(mask.width / w, mask.height / h, 1.5);
      const W = Math.ceil(w * k), H = Math.ceil(h * k);
      const tint = a.plain && !a.shine ? st.colors.accent : color;
      if (cache.item !== it || cache.tint !== tint) {
        const g = mask.getContext("2d");
        g.save(); g.clearRect(0, 0, W, H);
        g.scale(k, k); g.fillStyle = tint; g.fillRect(0, 0, w, h);
        g.globalCompositeOperation = "destination-out"; g.font = ctx.font;
        g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(it.text, margin - l, margin - t); g.restore();
        cache.item = it; cache.tint = tint;
      }
      ctx.save(); ctx.beginPath(); ctx.rect(l - margin, t - margin, w * a.reveal, h); ctx.clip();
      ctx.drawImage(mask, 0, 0, W, H, l - margin, t - margin, w, h); ctx.restore();
    },
  };

  // Two impressions catch the word as it stops. No trail remains during the hold.
  styles.afterburn = {
    kind: "word", energy: "loud", slow: 260, weight: "italic 900", font: UI, beatHollow: false,
    layout(L) {
      const items = L.words.map((text, word) => ({ text, word, cx: 0, cy: 0, px: L.base * 1.8 }));
      untilNext(L, items);
      return { items, tilt: -4 * DEG, zoom: 0 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0 || ms >= it.end) return null;
      const trail = 1 - easeOut(age / 255);
      return { dx: -it.px * 0.45 * (1 - easeOut(age / 160)), trail, padX: it.px * 0.52 * trail, alpha: clamp01(age / 60) };
    },
    paint(ctx, it, a, color, st) {
      if (a.trail > 0.02) {
        ctx.save(); ctx.shadowColor = "transparent"; ctx.fillStyle = st.colors.accent;
        ctx.globalAlpha *= 0.42 * Math.sqrt(a.trail); ctx.fillText(it.text, -it.px * 0.26 * a.trail, 0);
        ctx.globalAlpha *= 0.5; ctx.fillText(it.text, -it.px * 0.52 * a.trail, 0); ctx.restore();
      }
      heavy(ctx, a, color, it.text); ctx.fillStyle = color; ctx.fillText(it.text, 0, 0);
    },
  };

  // Each row fills the same width. Share the spare room between tiles instead of stretching letters.
  styles.mosaic = {
    kind: "line", energy: "mid", leaveRows: true, beatHollow: false,
    layout(L) {
      const rows = L.rowsOf(0, L.words.length, 3, 16);
      for (const r of rows) r.f = 1;
      const px = L.base, items = L.placeRows(rows, px, "center");
      let widest = 0;
      for (const r of rows) {
        r.span = 0;
        for (let i = r.from; i < r.to; i++) r.span += items[i].w + px * 0.38;
        widest = Math.max(widest, r.span);
      }
      rows.forEach((r, row) => {
        let x = -widest / 2;
        const pad = px * 0.38 + (widest - r.span) / (r.to - r.from);
        for (let i = r.from; i < r.to; i++) {
          const it = items[i], w = it.w + pad;
          it.cx = x + w / 2; it.cy = (row - (rows.length - 1) / 2) * px * 1.28;
          it.rot = 0; it.tile = w - px * 0.065; it.unit = px; it.dark = (row + i - r.from) % 2;
          x += w;
        }
      });
      return { items, tilt: 0, zoom: 0 };
    },
    animate(it, ms) {
      if (ms < it.t) return null;
      const e = easeOut((ms - it.t) / 180);
      return { open: e, alpha: e, padX: Math.max(0, (it.tile - it.w) / 2), pad: it.unit * 0.28 };
    },
    paint(ctx, it, a, color, st) {
      const ink = "#161922", tint = a.plain ? st.colors.accent : color;
      const bg = it.dark ? ink : tint, fg = it.dark ? (lum(tint) > 0.48 ? tint : WHITE) : lum(bg) > 0.48 ? ink : WHITE;
      ctx.save(); ctx.scale(1, a.open); ctx.shadowColor = "transparent"; ctx.fillStyle = bg;
      ctx.fillRect(-it.tile / 2, -it.unit * 0.6, it.tile, it.unit * 1.2);
      heavy(ctx, a, fg, it.text); ctx.fillStyle = fg; ctx.fillText(it.text, 0, 0); ctx.restore();
    },
  };

  // A keyword anchors the phrase. Keep reading order and bring the surrounding words in along
  // the radius from that word, so the finished arrangement remains legible even in a small area.
  styles.magnet = {
    kind: "line", energy: "calm", most: 12, font: UI, weight: "700",
    layout(L) {
      let hero = L.words.findIndex((w, i) => !L.marks[i].aside && (keywordOf(w) || L.marks[i].hook));
      if (hero < 0) hero = L.words.reduce((b, w, i) => w.length > L.words[b].length ? i : b, 0);
      const rows = [...L.rowsOf(0, hero, 4, 20), { from: hero, to: hero + 1 }, ...L.rowsOf(hero + 1, L.words.length, 4, 20)];
      for (const r of rows) r.f = r.from === hero ? 1.55 : 0.76;
      const items = L.placeRows(rows, L.base, "center"), anchor = items[hero];
      anchor.color = "accent";
      for (const it of items) {
        const x = it.cx - anchor.cx, y = it.cy - anchor.cy, k = it.px * 0.62 / Math.max(1, Math.hypot(x, y));
        it.rx = x * k; it.ry = y * k; it.anchor = it === anchor;
      }
      return { items, tilt: 0, zoom: 0 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0) return null;
      const d = 1 - easeOut(age / 340);
      return { dx: it.rx * d, dy: it.ry * d, alpha: clamp01(age / 145), sc: it.anchor ? 1 - 0.24 * d : 1 };
    },
  };

  // Use the same section and influence blend as the live beat, even between hits.
  const forceOf = st => st.motion?.beat ?? 1;
  function soloLayout(L) {
    const items = L.words.map((text, word) => ({ text, word, cx: 0, cy: 0, px: L.base * 1.65, color: "accent" }));
    untilNext(L, items);
    return { items, tilt: 0, zoom: 0 };
  }
  function phraseLayout(L) {
    const rows = L.rowsOf(0, L.words.length, 3, 16);
    for (const r of rows) r.f = 1;
    return { items: L.placeRows(rows, L.base, "center"), tilt: 0, zoom: 0 };
  }
  function face(ctx, it, a, color) {
    heavy(ctx, a, color, it.text);
    ctx.fillStyle = color; ctx.fillText(it.text, 0, 0);
  }

  styles.manga = {
    kind: "word", energy: "loud", slow: 260, font: HEAVY, weight: "italic 900", beatHollow: false,
    layout: soloLayout,
    animate(it, ms, st) {
      if (ms < it.t || ms >= it.end) return null;
      const f = forceOf(st), snap = 1 - easeOut((ms - it.t) / (215 - 105 * f));
      return { sc: 1 + snap * 0.23 * f, rot: -(3 + 6 * snap * f) * DEG,
        rays: 0.18 + f * (0.25 + 0.57 * snap), pad: it.px * 0.57 };
    },
    paint(ctx, it, a, color, st) {
      const p = it.px, w = it.w / 2, ink = "#10101A";
      ctx.save(); ctx.shadowColor = "transparent"; ctx.fillStyle = st.colors.accent;
      ctx.beginPath();
      for (let i = 0; i < 44; i++) {
        const t = i * Math.PI / 22, x = Math.cos(t), y = Math.sin(t);
        const r = p * a.rays * (i % 3 ? 0.28 : 0.5);
        ctx.moveTo(w * x - p * y * 0.055, p * 0.42 * y);
        ctx.lineTo((w + r) * x, (p * 0.42 + r) * y);
        ctx.lineTo(w * x + p * y * 0.055, p * 0.42 * y + x * p * 0.07);
      }
      ctx.fill();
      ctx.beginPath();
      for (let j = -5; j <= 5; j++) for (let i = -12; i <= 12; i++) {
        const x = (i + (j % 2) * 0.5) * w / 12, y = j * p * 0.113;
        ctx.moveTo(x, y); ctx.arc(x, y, p * (0.034 - Math.abs(j) * 0.004), 0, 2 * Math.PI);
      }
      ctx.fill(); ctx.lineJoin = "round"; ctx.strokeStyle = WHITE; ctx.lineWidth = p * 0.135;
      ctx.strokeText(it.text, 0, 0); ctx.strokeStyle = ink; ctx.lineWidth = p * 0.095;
      ctx.strokeText(it.text, 0, p * 0.045); ctx.strokeText(it.text, 0, 0);
      face(ctx, it, a, color); ctx.restore();
    },
  };

  // Sample the actual glyphs once per word. Bound the readback and particle count
  // independently of the wallpaper resolution and font size.
  let dustMask;
  function dustPoints(ctx, it) {
    const g = dustMask ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const [l, t, r, b] = it.ink, k = Math.min(120 / (r - l), 28 / (b - t));
    const w = g.canvas.width = Math.max(1, Math.ceil((r - l) * k));
    const h = g.canvas.height = Math.max(1, Math.ceil((b - t) * k));
    g.scale(k, k); g.font = ctx.font; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(it.text, -l, -t);
    const data = g.getImageData(0, 0, w, h).data, points = [];
    for (let i = 0; i < w * h; i++) if (data[i * 4 + 3] > 90) points.push(i);
    const dots = [], step = Math.max(1, points.length / 180);
    for (let j = 0; j < points.length; j += step) {
      const i = points[Math.floor(j)], angle = i * 2.4;
      dots.push({ x: l + (i % w + 0.5) / k, y: t + (Math.floor(i / w) + 0.5) / k,
        dx: Math.cos(angle), dy: Math.sin(angle), size: 0.012 + (i % 7) * 0.004 });
    }
    return dots;
  }
  styles.stardust = {
    kind: "line", energy: "calm", font: "Georgia, serif", weight: "bold", beatHollow: false,
    layout: phraseLayout,
    animate(it, ms, st) {
      if (ms < it.t) return null;
      const f = forceOf(st), age = ms - it.t, enter = 1 - easeOut(age / (540 - 250 * f));
      const exit = clamp01(1 - (st.t1 - ms) / Math.max(1, Math.min(320, (st.t1 - it.t) * 0.28)));
      return { scatter: (enter + exit * exit) * (0.32 + f * 0.48), dust: Math.max(enter, exit, 0.13),
        phase: age * 0.004, solid: (1 - enter) * (1 - exit), pad: it.px * 0.84 };
    },
    paint(ctx, it, a, color, st) {
      const dots = it.dots ??= dustPoints(ctx, it);
      ctx.save(); ctx.globalAlpha *= a.solid; face(ctx, it, a, color); ctx.restore();
      ctx.save(); ctx.shadowColor = "transparent"; ctx.fillStyle = st.colors.flash;
      const alpha = ctx.globalAlpha * a.dust;
      for (const d of dots) {
        const x = d.x + it.px * d.dx * a.scatter, y = d.y + it.px * d.dy * a.scatter;
        const r = it.px * d.size * (1 + a.dust);
        ctx.globalAlpha = alpha * (0.65 + 0.35 * Math.sin(a.phase + d.x));
        ctx.fillRect(x - r / 2, y - r / 2, r, r);
        if (d.size > 0.033) {
          ctx.fillRect(x - r * 1.5, y - r / 6, 3 * r, r / 3);
          ctx.fillRect(x - r / 6, y - r * 1.5, r / 3, 3 * r);
        }
      }
      ctx.restore();
    },
  };

  styles.slash = {
    kind: "word", energy: "loud", slow: 240, font: UI, weight: "italic 900", beatHollow: false,
    layout: soloLayout,
    animate(it, ms, st) {
      if (ms < it.t || ms >= it.end) return null;
      const f = forceOf(st), span = it.end - it.t;
      const cut = easeOut((ms - it.t) / Math.min(span * 0.55, 250 - 100 * f));
      const exit = clamp01(1 - (it.end - ms) / Math.min(140, span * 0.23));
      return { cut, gap: (1 - cut + exit * exit) * (0.12 + 0.26 * f), alpha: 1 - exit, pad: it.px * 0.49 };
    },
    paint(ctx, it, a, color, st) {
      if (!a.gap) return face(ctx, it, a, color);
      const p = it.px, w = it.w / 2 + p * 0.32, x = (2 * a.cut - 1) * w;
      for (const side of [-1, 1]) {
        ctx.save(); ctx.translate(side * a.gap * p, -side * a.gap * p * 0.3);
        ctx.beginPath(); ctx.moveTo(-w, p * 0.26); ctx.lineTo(x, -x / w * p * 0.26);
        ctx.lineTo(x, -side * p); ctx.lineTo(-w, -side * p); ctx.closePath(); ctx.clip();
        face(ctx, it, a, color); ctx.restore();
      }
      ctx.save(); ctx.shadowColor = st.colors.accent; ctx.shadowBlur = p * 0.1;
      ctx.fillStyle = st.colors.flash; ctx.globalAlpha *= Math.min(1, 4 * a.gap);
      ctx.beginPath(); ctx.moveTo(-w, p * 0.26); ctx.lineTo(x, -x / w * p * 0.26 - p * 0.038);
      ctx.lineTo(x, -x / w * p * 0.26 + p * 0.038); ctx.fill(); ctx.restore();
    },
  };

  styles.tunnel = {
    kind: "word", energy: "mid", slow: 300, font: UI, weight: "900", beatHollow: false,
    layout(L) {
      const out = soloLayout(L);
      for (const it of out.items) it.approach = Math.min(900, L.times[it.word] - (L.times[it.word - 2] ?? L.t0));
      return out;
    },
    animate(it, ms, st) {
      if (ms < it.t - it.approach || ms >= it.end) return null;
      const f = forceOf(st), age = ms - it.t, span = it.end - it.t;
      const depth = age < 0 ? -age / it.approach : 0;
      const arrive = easeOut(age / Math.min(260 - 130 * f, span * 0.45));
      const fly = clamp01(1 - (it.end - ms) / Math.min(220, span * 0.35));
      const sc = (0.72 + 0.28 * arrive + (0.18 + f * 0.32) * fly * fly) / (1 + depth * (2 + 2 * f));
      return { sc, dy: it.px * (sc - 1) * 1.15, alpha: age < 0 ? 0.76 * (1 - depth) : 1 - fly,
        distant: age < 0, streak: (1 - arrive + fly) * f, pad: it.px * 0.4 };
    },
    paint(ctx, it, a, color, st) {
      if (!a.distant) {
        if (a.streak > 0.01) {
          ctx.save(); ctx.shadowColor = "transparent"; ctx.fillStyle = st.colors.accent;
          ctx.globalAlpha *= a.streak;
          for (const sign of [-1, 1]) for (let j = 0; j < 5; j++) {
            const x = sign * (it.w / 2 + it.px * 0.08), y = it.px * (j - 2) * 0.21;
            ctx.beginPath(); ctx.moveTo(x * 0.3, -it.px * 0.8 + y * 0.3);
            ctx.lineTo(x, y); ctx.lineTo(x + sign * it.px * 0.07, y); ctx.fill();
          }
          ctx.restore();
        }
        return face(ctx, it, a, color);
      }
      ctx.shadowColor = "transparent"; ctx.strokeStyle = st.colors.flash;
      ctx.lineWidth = it.px * 0.045; ctx.strokeText(it.text, 0, 0);
      ctx.fillStyle = st.colors.accent; ctx.globalAlpha *= 0.68;
      for (const sign of [-1, 1]) {
        ctx.fillRect(-it.w / 2, sign * it.px * 0.54, it.w, it.px * 0.035);
      }
    },
  };

  styles.gravity = {
    kind: "line", energy: "mid", font: UI, weight: "900", beatHollow: false,
    layout(L) {
      const out = phraseLayout(L);
      for (const it of out.items) {
        it.spin = (L.rnd() - 0.5) * 0.42;
        it.neighbour = L.times[it.word + 1] ?? Infinity;
      }
      return out;
    },
    animate(it, ms, st) {
      if (ms < it.t) return null;
      const f = forceOf(st), fall = 300 - 140 * f, age = ms - it.t, u = clamp01(age / fall);
      // Ballistic arcs with diminishing restitution. Evaluate from song time so seeks replay identically.
      const arc = x => x > 0 && x < 1 ? 4 * x * (1 - x) : 0;
      const v = (age - fall) / fall, bounce = arc(v) + 0.25 * arc((v - 1) * 2);
      const hit = arc((ms - it.neighbour - fall) / 160);
      const lift = clamp01(1 - (st.t1 - ms) / Math.max(1, Math.min(280, (st.t1 - it.t) * 0.25)));
      const height = ((1 - u * u) * (it.row ? 0.24 : 1) + lift * lift) * (0.65 + f * 0.65)
        + f * ((it.row ? 0.16 : 0.32) * bounce + 0.09 * hit);
      return { dy: -it.px * height, rot: it.spin * height, alpha: clamp01(age / 65) * (1 - lift),
        beatY: 1 - 0.16 * f * arc((age - fall + 15) / 85) };
    },
  };

  // Keep the focus on the sung row. Only the two neighbouring rows share the stage.
  styles.credits = {
    kind: "line", energy: "calm", font: SERIF, weight: "bold", beatHollow: false,
    layout(L) {
      const out = phraseLayout(L);
      const starts = out.items.filter((it, i) => !i || it.row !== out.items[i - 1].row).map(it => L.times[it.word]);
      for (const it of out.items) {
        it.cy = 0; it.start = starts[it.row]; it.next = starts[it.row + 1] ?? Infinity;
        it.before = starts[it.row - 1] ?? L.t0; it.after = starts[it.row + 2] ?? Infinity;
      }
      return out;
    },
    animate(it, ms, st) {
      if (ms < it.before || ms >= it.after) return null;
      const f = forceOf(st), span = 440 - 180 * f;
      const slide = t => easeOut((ms - t + span * 0.6) / span);
      const y = 1 - slide(it.start) - slide(it.next);
      const roll = clamp01((ms - it.start) / Math.max(1, Math.min(it.next, st.t1) - it.start));
      const focus = 1 - Math.abs(y), sung = easeOut((ms - it.t) / 210);
      // (rows 1.15 words apart; glossed, 1.65: room for the glosses)
      return { dy: it.px * (y * (st.glossed ? 1.65 : 1.15) + (0.5 - roll) * (0.14 + 0.12 * f)), alpha: (0.26 + 0.74 * focus) * (0.55 + 0.45 * sung),
        color: ms < it.t ? "flash" : "main", pad: it.px * 0.08 };
    },
  };

  styles.parallax = {
    kind: "line", energy: "mid", font: UI, weight: "900", beatHollow: false,
    layout(L) {
      const rows = L.rowsOf(0, L.words.length, 2, 14);
      rows.forEach((r, i) => { r.f = i % 2 ? 0.73 : 1.2; });
      const items = L.placeRows(rows, L.base, "center");
      for (const it of items) {
        it.depth = it.row % 2 ? -0.65 : 1;
        it.cy *= 1.15;
      }
      return { items, tilt: -3 * DEG, zoom: 0 };
    },
    animate(it, ms, st) {
      const age = ms - it.t;
      if (age < 0) return null;
      const f = forceOf(st), pan = clamp01((ms - st.t0) / Math.max(1, st.t1 - st.t0)) - 0.5;
      const enter = 1 - easeOut(age / (440 - f * 180));
      return { dx: it.px * (it.depth * pan + Math.sign(it.cx) * enter * 0.45) * (0.38 + f * 0.55),
        dy: it.px * 0.2 * enter, sc: 1 - enter * 0.15, alpha: (1 - enter) * (it.depth < 0 ? 0.76 : 1),
        color: it.depth < 0 ? "accent" : "main", padX: it.px * 0.18 };
    },
  };

  styles.vhs = {
    kind: "word", energy: "mid", font: "Consolas, monospace", weight: "bold", beatHollow: false,
    layout: soloLayout,
    animate(it, ms, st) {
      if (ms < it.t || ms >= it.end) return null;
      const age = ms - it.t, f = forceOf(st);
      return { tracking: (age * (0.00055 + f * 0.0009)) % 1, jitter: noise(ms, 54, it.word),
        tear: 0.035 + f * (0.045 + 0.14 * (1 - easeOut(age / 230))), pad: it.px * 0.25 };
    },
    paint(ctx, it, a, color) {
      const p = it.px, [l, t, r, b] = it.ink, y = t + (b - t) * a.tracking;
      ctx.save(); ctx.shadowColor = "transparent";
      for (const [top, bottom, offset] of [[t - p * 0.1, y, 0], [y, y + p * 0.1, a.jitter * p * a.tear], [y + p * 0.1, b + p * 0.2, 0]]) {
        ctx.save(); ctx.beginPath(); ctx.rect(l - p, top, r - l + 2 * p, bottom - top); ctx.clip();
        ctx.translate(offset, 0);
        const bleed = p * (0.016 + a.tear * 0.08);
        ctx.fillStyle = "#F44C87"; ctx.fillText(it.text, -bleed, 0);
        ctx.fillStyle = "#45E6FA"; ctx.fillText(it.text, bleed, 0);
        face(ctx, it, a, color); ctx.restore();
      }
      ctx.globalAlpha *= 0.46; ctx.fillStyle = "#0A0B1D";
      for (let i = 0; i < 21; i++) ctx.fillRect(l, t + (b - t) * i / 21, r - l, p * 0.009);
      ctx.fillStyle = WHITE; ctx.fillRect(l - 0.1 * p, y, r - l + p * 0.2, p * 0.012);
      ctx.restore();
    },
  };

  styles.elastic = {
    kind: "word", energy: "loud", font: ROUND, weight: "900", beatHollow: false,
    layout: soloLayout,
    animate(it, ms, st) {
      if (ms < it.t || ms >= it.end) return null;
      const f = forceOf(st), age = ms - it.t;
      const spring = Math.cos(age * (0.022 + 0.012 * f)) * Math.exp(-age / 145);
      const stretch = 1 - (0.24 + 0.29 * f) * spring;
      return { sc: stretch, beatY: (1 + (1 - stretch) * 0.85) / stretch, pad: it.px * 0.13 };
    },
  };

  styles.soundwave = {
    kind: "word", energy: "mid", font: CONDENSED, beatHollow: false,
    layout: soloLayout,
    animate(it, ms, st) {
      if (ms < it.t || ms >= it.end) return null;
      const age = ms - it.t, f = forceOf(st);
      return { phase: age * (0.004 + f * 0.006), amplitude: 0.28 + f * 0.35,
        open: easeOut(age / Math.min(290 - f * 120, (it.end - it.t) * 0.55)), pad: it.px * 0.48 };
    },
    paint(ctx, it, a, color, st, snd) {
      const p = it.px, w = it.w + p * 0.7, step = w / 64;
      ctx.save(); ctx.shadowColor = "transparent"; ctx.fillStyle = st.colors.accent;
      for (let i = 0; i < 64; i++) {
        const sp = snd?.spectrum;
        const level = sp ? (sp.left[i] + sp.right[i]) / 2 : Math.abs(Math.sin(i * 0.24 + a.phase) * Math.cos(i * 0.09 - a.phase));
        const h = p * (0.015 + a.amplitude * clamp01(level));
        ctx.fillRect(step * (i - 31.85), -h, step * 0.7, h * 2);
      }
      ctx.restore(); ctx.save(); ctx.scale(1, a.open);
      ctx.lineJoin = "round"; ctx.strokeStyle = "#10111C"; ctx.lineWidth = p * 0.065; ctx.strokeText(it.text, 0, 0);
      face(ctx, it, a, color); ctx.restore();
    },
  };

  // What each style is, for picking it (planOf): kind "word" (a word or two at a time) or "line" (the line at once);
  // energy "loud", "mid" or "calm".
  for (const [n, kind, energy] of [
    ["classic", "line", "mid"], ["side", "line", "mid"], ["oneword", "word", "loud"], ["karaoke", "line", "calm"],
    ["outline", "line", "calm"], ["glitch", "line", "loud"], ["typewriter", "line", "calm"], ["giant", "word", "loud"],
    ["neon", "line", "mid"], ["cinema", "line", "calm"], ["echo", "word", "loud"], ["stacked", "line", "mid"],
    ["ribbon", "line", "mid"], ["orbit", "line", "calm"], ["western", "word", "loud"], ["sticker", "word", "loud"],
    ["tracking", "word", "calm"], ["drip", "line", "loud"], ["marker", "line", "calm"], ["shatter", "line", "loud"],
    ["wide", "line", "calm"], ["spread", "word", "loud"], ["headline", "line", "mid"], ["vertical", "line", "mid"],
  ]) if (styles[n]) { styles[n].kind ??= kind; styles[n].energy ??= energy; }

  // How much a style leans towards a block (more is better; picking still deals every style in turn): a word at a time
  // for a few words with time for each, the line at once for long or fast lines; loud for a line with "!" or the
  // hook, calm for a slow line without.
  function leanOf(S, cu) {
    const per = cu.dur / Math.max(1, cu.n);
    let s = 0;
    if (S.kind === "word") s += cu.n <= 4 && per >= 300 ? 2 : cu.n >= 8 ? -2 : 0;
    else if (S.kind === "line") s += cu.n >= 8 ? 2 : per < 260 ? 1 : 0;
    if (S.energy === "loud") s += (cu.bang || cu.hook ? 2 : 0) - (per >= 600 && !cu.bang ? 1 : 0);
    else if (S.energy === "calm") s += (per >= 500 && !cu.bang ? 2 : 0) - (cu.bang ? 1 : 0);
    if (S.cjk && cu.cjk) s += 3; // made for the song's script: it comes up whenever it is dealt
    if (S.doodle) s += (cu.doodle || 0) >= 2 ? 2 : cu.doodle ? 1 : 0; // a style with pictures, to a block with something to draw
    return s;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Sound: what the speakers play, as Wallpaper Engine's 64 bands per channel (0..1), ~30 times a second.
  // ---------------------------------------------------------------------------------------------------------------

  // ---------------------------------------------------------------------------------------------------------------
  // Sound memory: what a song sounded like, kept from its first full play (localStorage, this app's own profile), so
  // from its second play its sound helps pick its look (castOf). Coarse steps, and frozen once two plays agree, so the
  // look changes once (between the first play and the second) and then stays.
  // ---------------------------------------------------------------------------------------------------------------

  const soundKeyOf = song => hash(`${song.title}\0${song.artist}\0${song.lines.map(l => l.w).join("\n")}`).toString(36);
  const SOUND = "laio.sound.", SOUND_INDEX = "laio.sound.index", SOUND_MOST = 500;
  const store = (() => { try { return window.localStorage || null; } catch { return null; } })();
  const soundCache = new Map();
  const readJson = k => { try { return JSON.parse(store.getItem(k)); } catch { return null; } };
  const writeJson = (k, v) => { try { store.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
  // The songs remembered, [[key, tilt, last used]...], newest last.
  const soundIndex = () => (store && Array.isArray(readJson(SOUND_INDEX)) ? readJson(SOUND_INDEX) : []);
  // How bright the user's music usually is: the median tilt of the songs remembered (8 or more), else null.
  function libraryTilt() {
    const ts = soundIndex().map(e => e[1]).filter(t => typeof t === "number").sort((a, b) => a - b);
    return ts.length >= 8 ? ts[ts.length >> 1] : null;
  }
  // A song's remembered sound: { tilt, weight (-1 dark, 0 even, 1 bright; null until there is a library to compare
  // with), density (0 sparse, 1 medium, 2 busy), dynamics (0 flat, 1 some, 2 wide), pulse (0 none, 1 slow, 2 mid,
  // 3 driving), steady (0/1), plays, frozen, next (a later play that disagreed) }, or null. Its weight is set once, the
  // first time a library median exists.
  function soundOf(key) {
    if (!store || !key) return null;
    if (soundCache.has(key)) return soundCache.get(key);
    let s = readJson(SOUND + key);
    if (s && typeof s === "object") {
      if (s.weight == null && typeof s.tilt === "number") {
        const lib = libraryTilt();
        if (lib != null) { s.weight = s.tilt < lib - 0.04 ? -1 : s.tilt > lib + 0.04 ? 1 : 0; writeJson(SOUND + key, s); }
      }
    } else s = null;
    soundCache.set(key, s);
    return s;
  }
  // Scrawl: one word at a time in big hand-lettered letters, like an animated film's lyric video. Tall narrow letters
  // of its own (SCRAWL), each turned and raised a little its own way, in a thin ink outline with a broken line down the
  // middle of each stroke, on a pale cut-out of the word that is bigger all round (a sticker's edge) and lets a little of
  // the wallpaper through: white, whatever the song's tint. Redrawn 12 times a second, a little different each time
  // (animated "on twos"); it slams in.
  const SCRAWL_INK = "#0C0C14", SCRAWL_FONT = `"Bahnschrift SemiBold Condensed", "Bahnschrift Condensed", Impact, "Arial Narrow", sans-serif`;
  // A letter: its width (of its height), then its strokes, each the points down its middle (x, y from 0 to 1 across the
  // letter; "~" a curve through them, "o" a closed one).
  const SCRAWL = {
    A: [0.48, "0.5,0 0,1", "0.5,0 1,1", "0.2,0.68 0.8,0.68"], B: [0.45, "0,0 0,1", "~0,0 0.65,0.03 0.92,0.2 0.65,0.42 0,0.46", "~0,0.46 0.7,0.5 1,0.72 0.7,0.96 0,1"],
    C: [0.42, "~1,0.2 0.7,0.01 0.25,0.08 0,0.45 0.12,0.86 0.6,1 1,0.8"], D: [0.46, "0,0 0,1", "~0,0 0.65,0.06 1,0.36 1,0.64 0.65,0.94 0,1"],
    E: [0.38, "0,0 0,1", "0,0 1,0", "0,0.47 0.8,0.47", "0,1 1,1"], F: [0.38, "0,0 0,1", "0,0 1,0", "0,0.46 0.8,0.46"],
    G: [0.46, "~1,0.18 0.7,0.01 0.25,0.08 0,0.45 0.12,0.86 0.55,1 1,0.84", "1,0.54 1,0.9", "0.5,0.54 1,0.54"], H: [0.46, "0,0 0,1", "1,0 1,1", "0,0.5 1,0.5"],
    I: [0.15, "0.5,0 0.5,1"], J: [0.36, "~1,0 1,0.4 0.98,0.78 0.6,1 0.1,0.86"], K: [0.46, "0,0 0,1", "1,0 0.05,0.58", "0.36,0.42 1,1"], L: [0.36, "0,0 0,1", "0,1 1,1"],
    M: [0.62, "0,0 0,1", "0,0 0.5,0.66", "1,0 0.5,0.66", "1,0 1,1"], N: [0.5, "0,0 0,1", "0,0 1,1", "1,0 1,1"], O: [0.46, "o0.5,0 0.94,0.16 1,0.5 0.94,0.84 0.5,1 0.06,0.84 0,0.5 0.06,0.16"],
    P: [0.44, "0,0 0,1", "~0,0 0.7,0.03 1,0.27 0.7,0.51 0,0.55"], Q: [0.46, "o0.5,0 0.94,0.16 1,0.5 0.94,0.84 0.5,1 0.06,0.84 0,0.5 0.06,0.16", "0.58,0.74 1.08,1.04"],
    R: [0.46, "0,0 0,1", "~0,0 0.7,0.03 0.98,0.26 0.7,0.49 0,0.53", "0.4,0.53 1,1"], S: [0.42, "~1,0.17 0.65,0 0.15,0.06 0.02,0.27 0.3,0.44 0.75,0.57 1,0.76 0.75,0.97 0.35,1 0,0.83"],
    T: [0.44, "0,0 1,0", "0.5,0 0.5,1"], U: [0.46, "~0,0 0,0.4 0.03,0.78 0.5,1 0.97,0.78 1,0.4 1,0"], V: [0.48, "0,0 0.5,1", "1,0 0.5,1"],
    W: [0.7, "0,0 0.25,1", "0.5,0.22 0.25,1", "0.5,0.22 0.75,1", "1,0 0.75,1"], X: [0.48, "0,0 1,1", "1,0 0,1"], Y: [0.48, "0,0 0.5,0.5", "1,0 0.5,0.5", "0.5,0.5 0.5,1"],
    Z: [0.44, "0,0 1,0", "1,0 0,1", "0,1 1,1"], "Ł": [0.38, "0.1,0 0.1,1", "0.1,1 1,1", "-0.25,0.6 0.7,0.36"], "Ø": [0.46, "o0.5,0 0.94,0.16 1,0.5 0.94,0.84 0.5,1 0.06,0.84 0,0.5 0.06,0.16", "1.05,0 -0.05,1"],
    0: [0.44, "o0.5,0 0.94,0.16 1,0.5 0.94,0.84 0.5,1 0.06,0.84 0,0.5 0.06,0.16"], 1: [0.28, "1,0 1,1", "1,0 0,0.2"], 2: [0.42, "~0,0.2 0.35,0 0.85,0.06 0.98,0.3 0.6,0.62 0,1", "0,1 1,1"],
    3: [0.42, "~0,0.14 0.5,0 0.96,0.2 0.7,0.42 0.3,0.47", "~0.3,0.47 0.8,0.53 1,0.76 0.55,1 0,0.86"], 4: [0.46, "0.75,0 0.75,1", "0.75,0 0,0.68", "0,0.68 1.05,0.68"], 5: [0.42, "0.05,0 1,0", "0.05,0 0.05,0.44", "~0.05,0.44 0.6,0.4 1,0.66 0.7,0.96 0,0.92"],
    6: [0.44, "~0.9,0.02 0.35,0.2 0.02,0.6 0.2,0.95 0.7,0.98 1,0.74 0.7,0.5 0.1,0.6"], 7: [0.42, "0,0 1,0", "1,0 0.3,1"], 8: [0.44, "o0.5,0 0.92,0.12 0.85,0.36 0.5,0.47 0.15,0.36 0.08,0.12", "o0.5,0.47 0.95,0.62 0.95,0.88 0.5,1 0.05,0.88 0.05,0.62"],
    9: [0.44, "~0.1,0.98 0.65,0.8 0.98,0.4 0.8,0.05 0.3,0.02 0,0.26 0.3,0.5 0.9,0.4"], "!": [0.15, "0.5,0 0.5,0.66", "0.5,0.98 0.5,1"], "?": [0.4, "~0,0.18 0.4,0 0.95,0.12 0.85,0.38 0.5,0.5", "0.5,0.5 0.5,0.68", "0.5,0.98 0.5,1"],
    ".": [0.15, "0.5,0.98 0.5,1"], ",": [0.15, "0.6,0.96 0.3,1.1"], "'": [0.13, "0.5,0 0.5,0.14"], "-": [0.32, "0,0.52 1,0.52"], "&": [0.5, "~1,1 0.3,0.42 0.25,0.06 0.6,0.02 0.66,0.22 0.1,0.6 0.1,0.92 0.55,1 1,0.62"], " ": [0.22],
  };
  // its accents (by the mark as Unicode splits it off), x round the letter's middle, in heights
  const SCRAWL_ACC = { "\u0301": ["0.07,-0.2 -0.04,-0.1"], "\u0300": ["-0.07,-0.2 0.04,-0.1"], "\u0307": ["0,-0.17 0,-0.14"], "\u0308": ["-0.1,-0.17 -0.1,-0.14", "0.1,-0.17 0.1,-0.14"], "\u030A": ["o0,-0.21 0.06,-0.15 0,-0.09 -0.06,-0.15"],
    "\u0302": ["-0.1,-0.09 0,-0.19", "0,-0.19 0.1,-0.09"], "\u030C": ["-0.1,-0.19 0,-0.09", "0,-0.09 0.1,-0.19"], "\u0303": ["~-0.12,-0.12 -0.04,-0.18 0.04,-0.12 0.12,-0.18"], "\u0306": ["~-0.1,-0.19 0,-0.1 0.1,-0.19"], "\u0304": ["-0.1,-0.14 0.1,-0.14"],
    "\u030B": ["0,-0.2 -0.08,-0.1", "0.13,-0.2 0.05,-0.1"], "\u0328": ["~0.12,1 0.05,1.09 0.16,1.14"], "\u0327": ["~0.02,1.02 0.06,1.09 -0.05,1.14"] };
  const SCRAWL_W = 0.135; // a stroke's thickness (of the letters' height)
  // (a number 0-1 for letter j, its n-th property, the same each time for the same seed)
  const jitOf = seed => (j, n) => { const v = Math.sin(seed * 0.0131 + j * 127.1 + n * 311.7) * 43758.5453; return v - Math.floor(v); };
  // A stroke's points: straight ones as they are, curves through them (Catmull-Rom).
  const strokePts = (s, f) => {
    const kind = s[0] === "~" || s[0] === "o" ? s[0] : "", q = (kind ? s.slice(1) : s).split(" ").map(v => f(...v.split(",").map(Number)));
    if (!kind) return { pts: q, closed: false };
    const n = q.length, closed = kind === "o", at = i => closed ? q[(i + n) % n] : q[Math.max(0, Math.min(n - 1, i))], pts = [];
    for (let i = 0; i < (closed ? n : n - 1); i++) for (let k = 0; k < 7; k++) {
      const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)], t = k / 7;
      pts.push([0, 1].map(j => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t * t * t)));
    }
    pts.push(closed ? pts[0] : q[n - 1]);
    return { pts, closed };
  };
  // The word's letters, laid out (in heights, the word's middle at 0,0). Letters it has none for (Cyrillic, Japanese...),
  // or a font the text area sets: the whole word in that font instead (word: its text; joined letters stay joined).
  function scrawlWord(text, font, own) {
    const parts = [];
    for (const c of text.toLocaleUpperCase().replace(/[’‘`´]/g, "'").replace(/[–—]/g, "-")) {
      const d = SCRAWL[c] ? [c] : [...c.normalize("NFD")];
      if (own || !SCRAWL[d[0]] || d.slice(1).some(m => !SCRAWL_ACC[m])) { parts.length = 0; break; }
      parts.push({ g: SCRAWL[d[0]], acc: d.slice(1).flatMap(m => SCRAWL_ACC[m]) });
    }
    if (!parts.length) {
      const c = (scrawlWord.cv ||= document.createElement("canvas")).getContext("2d");
      c.font = `bold 100px ${font}`;
      return { word: text, font, w: c.measureText(text).width / 100 * 1.25 * 0.86 };
    }
    const gap = 0.09;
    let x = 0;
    for (const p of parts) { p.x = x; p.w = p.g[0] > 0.3 ? p.g[0] * 0.86 : p.g[0]; x += p.w + gap; }
    const w = x - gap;
    for (const p of parts) p.x -= w / 2;
    return { parts, w };
  }
  // (drawn apart, then put on the wallpaper in one go, so the see-through cut-out has no seams; one pair for all words)
  const scrawlCv = {};
  // A splash of paint for a word `w` letters' heights wide: a big blot off its middle, a smaller one, and drops round
  // them. [[x, y, radius, [points round it at about 1]]]
  function splashOf(w, seed) {
    const r = jitOf(seed + 5), side = r(1, 1) < 0.5 ? -1 : 1, reach = Math.min(0.75, 0.3 + w * 0.14), cx = side * w * (0.1 + 0.16 * r(1, 2)), cy = (r(1, 3) - 0.3) * 0.3;
    const blot = (k, n) => Array.from({ length: n }, (_, i) => { const q = i % 2 ? 0.72 + 0.2 * r(k, i) : 0.95 + 0.4 * r(k, i), g = (i + 0.35 * r(k, i + 40)) / n * Math.PI * 2; return [Math.cos(g) * q, Math.sin(g) * q]; });
    const out = [[cx, cy, reach, blot(2, 18)], [cx + side * reach * 1.25, cy - 0.2, reach * 0.3, blot(3, 10)]];
    for (let i = 0; i < 9; i++) { const g = r(4, i) * Math.PI * 2, d = reach * (1.25 + 0.75 * r(5, i)); out.push([cx + Math.cos(g) * d * 1.3, cy + Math.sin(g) * d, 0.02 + 0.05 * r(6, i), blot(7 + i, 8)]); }
    return out;
  }
  styles.scrawl = {
    kind: "word", energy: "loud", slow: 240, font: SCRAWL_FONT, weight: "bold", beatHollow: false, ownShadow: true,
    layout(L) {
      const out = soloLayout(L);
      // big: every word about as wide as the area allows, as Giant (words show alone, so a short one mustn't shrink the rest)
      for (const it of out.items) {
        const g = it.glyphs = scrawlWord(it.text, L.ownFont ? L.family : SCRAWL_FONT, L.ownFont);
        it.lean = (L.rnd() < 0.75 ? -1 : 1) * (0.1 + L.rnd() * 0.12); it.seed = Math.floor(L.rnd() * 1e6);
        it.px = Math.min(L.base * 5, L.W * 0.86 / (g.w + 0.4), L.H * 0.6); // the letters' height
        // A big moment: paint thrown over part of one word of a chorus' block, the one shouted, else the hook's, else at
        // the song's last chorus its longest.
        const mk = L.marks[it.word] || {}, chorus = L.role === "chorus" || L.role === "peak";
        it.big = !chorus || mk.aside ? 0 : mk.bang ? 300 : mk.hook ? 200 + it.text.length : L.role === "peak" && it.text.length > 3 ? it.text.length : 0;
        const r = g.w / 2 + 0.08 + Math.abs(it.lean) * 0.5;
        it.letterBox = [-r, -0.6 - (g.parts?.some(p => p.acc.length) ? 0.14 : 0), r, 0.6];
      }
      const top = out.items.reduce((a, b) => (b.big > a.big ? b : a), { big: 0 });
      if (top.big) top.splash = splashOf(top.glyphs.w, top.seed);
      return out;
    },
    animate(it, ms, st) {
      if (ms < it.t || ms >= it.end) return null;
      const f = forceOf(st), age = ms - it.t, slam = 1 - easeOut(age / (220 - 80 * f));
      const exit = clamp01(1 - (it.end - ms) / Math.min(110, (it.end - it.t) * 0.25));
      return { now: ms, sc: (1 + 0.12 * slam * slam * f) * (1 - 0.1 * exit), alpha: Math.min(1, age / 40) * (1 - exit),
        rot: -slam * 3 * DEG * f, jolt: 0, pad: -it.px * 0.16 }; // (letterBox has its edge in it already: less of the engine's room for a glow)
    },
    paint(ctx, it, a, color, st) {
      if (lettersPass(ctx)) return; // (its letters aren't a font's; its glow and ghost are drawn below)
      const h = it.px, g = it.glyphs, T = SCRAWL_W, boil = Math.floor((a.now ?? it.t) / 83), still = jitOf(it.seed), jit = jitOf(it.seed + boil * 7919);
      const shake = 1 + 2.5 * (a.jolt || 0), m = ctx.getTransform(), sc = Math.min(2.5, Math.hypot(m.a, m.b, m.c, m.d) / Math.SQRT2) * h;
      const W2 = g.w / 2 + 0.35, H2 = 0.86, cw = Math.max(1, Math.ceil(2 * W2 * sc)), ch = Math.max(1, Math.ceil(2 * H2 * sc));
      const open = k => {
        const cv = scrawlCv[k] ||= document.createElement("canvas"), c = cv.getContext("2d");
        if (cv.width < cw || cv.height < ch) { cv.width = Math.max(cv.width, cw); cv.height = Math.max(cv.height, ch); }
        c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = "source-over"; c.clearRect(0, 0, cw + 1, ch + 1);
        c.setTransform(sc, 0, 0, sc, W2 * sc, H2 * sc); c.transform(1, 0, -it.lean, 1, 0, 0);
        c.lineJoin = "round"; c.lineCap = "round"; c.setLineDash([]);
        return c;
      };
      // Each stroke as a shape (thicker at one end, its ends cut a little askew) and its middle line, wobbling.
      const shapes = [], lines = [];
      (g.parts || []).forEach((p, i) => {
        const ang = ((still(i, 4) - 0.5) * 7 + (jit(i, 5) - 0.5) * 1.6 * shake) * DEG, cs = Math.cos(ang), sn = Math.sin(ang), tall = 1 + (still(i, 6) - 0.5) * 0.14;
        const mx = p.x + p.w / 2 + (jit(i, 1) - 0.5) * 0.008 * shake, my = (still(i, 2) - 0.5) * 0.07 + (jit(i, 3) - 0.5) * 0.01 * shake;
        const put = (x, y) => { y *= tall; return [mx + x * cs - y * sn, my + x * sn + y * cs]; };
        const mids = p.g.slice(1).map(s => strokePts(s, (x, y) => put((x - 0.5) * (p.w - T), (y - 0.5) * (1 - T))).pts);
        const meets = (v, k) => mids.some((q, j) => j !== k && q.some((b, n) => {
          if (!n) return false;
          const a = q[n - 1], ux = b[0] - a[0], uy = b[1] - a[1], r = clamp01(((v[0] - a[0]) * ux + (v[1] - a[1]) * uy) / (ux * ux + uy * uy || 1));
          return Math.hypot(v[0] - a[0] - ux * r, v[1] - a[1] - uy * r) < 0.05;
        }));
        const add = (s, f, t, k) => {
          const { pts, closed } = strokePts(s, f), n = pts.length, last = n - 1, d = (u, v) => { const l = Math.hypot(v[0] - u[0], v[1] - u[1]) || 1; return [(v[0] - u[0]) / l, (v[1] - u[1]) / l]; };
          const q = pts.map((v, j) => [v[0] + (jit(i * 9 + k, 20 + j) - 0.5) * 0.007 * shake, v[1] + (jit(i * 9 + k, 60 + j) - 0.5) * 0.007 * shake]);
          if (closed) q[last] = q[0];
          const t0 = t * (0.94 + still(i * 9 + k, 11) * 0.28), t1 = t * (0.78 + still(i * 9 + k, 12) * 0.3), L = [], R = [];
          q.forEach((v, j) => {
            const [dx, dy] = d(q[j ? j - 1 : closed ? last - 1 : 0], q[j < last ? j + 1 : closed ? 1 : last]), w = (closed ? (t0 + t1) / 2 : t0 + (t1 - t0) * j / last) / 2;
            // (an open stroke goes on half its thickness past its ends, cut askew)
            // (hardly, where it meets another: only an upright goes to the corner)
            const e = closed || (j && j < last) ? 0 : (j ? 1 : -1) * (Math.abs(dx) > 0.35 && meets(v, k) ? t * 0.08 : t / 2), sk = e ? (still(i * 9 + k, 13 + (j ? 1 : 0)) - 0.5) * Math.abs(e) : 0;
            L.push([v[0] + dx * (e + sk) - dy * w, v[1] + dy * (e + sk) + dx * w]); R.push([v[0] + dx * (e - sk) + dy * w, v[1] + dy * (e - sk) - dx * w]);
          });
          const s2 = new Path2D(), path = (pp, z) => { pp.forEach((v, j) => j ? s2.lineTo(...v) : s2.moveTo(...v)); if (z) s2.closePath(); };
          if (closed) { path(L, true); path(R.reverse(), true); } else path([...L, ...R.reverse()], true);
          shapes.push(s2);
          const len = q.reduce((sum, v, j) => sum + (j ? Math.hypot(v[0] - q[j - 1][0], v[1] - q[j - 1][1]) : 0), 0);
          if (len > 0.3 && t === T) { const c = new Path2D(), cut = n > 2 ? 2 : 0; q.slice(cut, n - cut).forEach((v, j) => j ? c.lineTo(...v) : c.moveTo(...v)); lines.push({ c, id: i * 9 + k }); }
        };
        p.g.slice(1).forEach((s, k) => add(s, (x, y) => put((x - 0.5) * (p.w - T), (y - 0.5) * (1 - T)), T, k));
        p.acc.forEach((s, k) => add(s, (x, y) => put(x, y - 0.5), T * 0.72, 5 + k));
      });
      // what is drawn of the letters: their shapes, or the word in a font
      const all = (c, fill, line) => {
        if (g.word != null) {
          c.save(); c.font = `bold 1.25px ${g.font}`; c.textAlign = "center"; c.textBaseline = "middle"; c.scale(0.86, 1);
          if (line) c.strokeText(g.word, 0, 0); if (fill) c.fillText(g.word, 0, 0); c.restore();
        } else for (const s of shapes) { if (line) c.stroke(s); if (fill) c.fill(s); }
      };
      // the cut-out: white, a keyword's going a little to its colour at the bottom; the edge all round pure white
      const own = isHex(color) ? color : WHITE, low = a.plain ? "#ECEEF2" : mixHex(own, WHITE, 0.5), edge = 0.11;
      const s = open("sheet"), gr = (u, v) => { const x = s.createLinearGradient(0, -0.5, 0, 0.55); x.addColorStop(0, u); x.addColorStop(0.35, mixHex(u, v, 0.25)); x.addColorStop(1, v); return x; };
      s.save(); s.translate(-0.018, 0.012);
      s.fillStyle = s.strokeStyle = WHITE; s.lineWidth = edge; all(s, true, true); s.restore();
      s.fillStyle = gr(WHITE, low); all(s, true, false);
      if (it.splash) { // (only on the letters, under the ink; it opens as it hits, and jumps with a beat)
        const e = easeOut(((a.now ?? it.t) - it.t - 50) / 240) * (1 + 0.12 * (a.jolt || 0));
        s.globalCompositeOperation = "source-atop";
        s.fillStyle = a.plain && isHex(st.colors.accent) ? st.colors.accent : own;
        if (e > 0) for (const [x, y, r, pts] of it.splash) {
          s.beginPath();
          for (let i = 0; i < pts.length; i++) { const [u, v] = [pts[i], pts[(i + 1) % pts.length]]; const X = (x + (u[0] + v[0]) / 2 * r * e), Y = (y + (u[1] + v[1]) / 2 * r * e); i ? s.quadraticCurveTo(x + u[0] * r * e, y + u[1] * r * e, X, Y) : s.moveTo(X, Y); }
          s.closePath(); s.fill();
        }
      }
      // the ink: round the letters (their insides taken out again), then the broken line down each stroke
      const c = open("ink");
      c.strokeStyle = SCRAWL_INK; c.lineWidth = 0.034; all(c, false, true);
      c.globalCompositeOperation = "destination-out"; c.fillStyle = "#000"; all(c, true, false);
      c.globalCompositeOperation = "source-over"; c.lineWidth = 0.013; c.lineCap = "butt";
      for (const { c: l, id } of lines) { c.setLineDash([0.1 + still(id, 14) * 0.1, 0.025, 0.02, 0.025, 0.05, 0.03]); c.lineDashOffset = still(id, 15) * 0.3 + jit(id, 16) * 0.01; c.stroke(l); }
      const put = cv => ctx.drawImage(cv, 0, 0, cw, ch, -W2 * h, -H2 * h, 2 * W2 * h, 2 * H2 * h), al = ctx.globalAlpha;
      ctx.save();
      if (a.glowShadow && isHex(a.glowShadow.full)) { ctx.shadowColor = mixHex(a.glowShadow.full, WHITE, 0.35) + "99"; ctx.shadowBlur = Math.min(a.glowShadow.blur * 0.55, h * 0.16); ctx.shadowOffsetY = 0; } // (soft and close: a wide one is a blob behind letters this big; without a glow, the engine's dark shadow)
      if (a.ghost) { ctx.save(); ctx.globalAlpha = al * 0.45; for (const dx of [-a.ghost, a.ghost]) { ctx.save(); ctx.translate(dx, 0); put(scrawlCv.sheet); ctx.restore(); } ctx.restore(); }
      ctx.globalAlpha = al * 0.9; put(scrawlCv.sheet);
      ctx.shadowColor = "transparent"; ctx.globalAlpha = al; put(scrawlCv.ink);
      ctx.restore();
    },
  };

  const STEPS = ["density", "dynamics", "pulse", "steady"];
  // The visual record's version. 2: spread over the range real songs measured (on five, played in full: under 1 in 4
  // hits read as bass, 2 to 4 hits a second, sustained sound in 56-81% of the frames, so in v1 every song was dense
  // and sustained and none bass-heavy). A record of another version is measured again on the song's next full play.
  const VISUAL = 2;
  // These preferences choose between movements that already have a reason to happen. The first
  // two numbers are ceilings for ordinary beats and major moments. The third adjusts held words.
  const PERSONALITIES = {
    impact:    [1, 1, 1.05, "slam", 0, "giant afterburn oneword split headline kinetic western manga slash elastic soundwave scrawl"],
    electric:  [0.87, 0.9, 0.96, "snap", 2, "neon mosaic split wide negative glitch vertical slash tunnel vhs soundwave"],
    raw:       [0.82, 0.96, 1.04, "press", 2, "shatter drip glitch western headline marker manga slash vhs scrawl ransom chalk"],
    cinematic: [0.42, 0.94, 1.08, "fade", 1, "cinema wide stacked magnet tracking negative giant tunnel stardust credits parallax"],
    dream:     [0.32, 0.48, 0.94, "drift", 1, "orbit tracking wide magnet neon cinema outline stardust parallax"],
    flow:      [0.7, 0.8, 0.9, "snap", 1, "kinetic headline classic karaoke mosaic spread side typewriter tunnel gravity parallax soundwave"],
    playful:   [0.88, 0.86, 1, "bounce", 2, "sticker ribbon mosaic echo spread kinetic vertical gravity manga elastic ransom"],
    intimate:  [0.22, 0.38, 1.06, "fade", 1, "marker typewriter tracking karaoke cinema outline classic stardust credits chalk"],
  };
  let preferences = { mode: "auto", learning: true, influence: 70 }, visualVersion = 0, learningVersion = 0;
  let currentVisual = null, recording = null;
  // Scene pages sharing a storage origin can hear the same song. Refresh their caches between
  // plays and honour a forget request even when one page was suspended at the time.
  window.addEventListener?.("storage", e => {
    if (!e.key?.startsWith(SOUND) || e.key === SOUND_INDEX) return;
    const key = e.key.slice(SOUND.length);
    soundCache.delete(key);
    if (e.newValue == null && recording?.key === key) { recording.saved = true; visualVersion++; }
  });
  function setPersonality(p) {
    const mode = p.mode === "off" || Object.hasOwn(PERSONALITIES, p.mode) ? p.mode : "auto";
    const influence = Number.isFinite(p.influence) ? Math.round(100 * clamp01(p.influence / 100)) : 70;
    if (preferences.mode !== mode || preferences.influence !== influence) visualVersion++;
    if (preferences.learning !== (p.learning !== false)) learningVersion++;
    preferences = { mode, influence, learning: p.learning !== false };
  }
  // Derive vocal traits from the lines that are already available at planning time. Using line
  // lengths keeps a late arrival of word times from changing the cast in the middle of a song.
  function vocalTraits(lines, toks) {
    let words = 0, time = 0, long = 0, repeated = 0;
    const seen = new Set();
    for (let i = 0; i < lines.length; i++) {
      const ts = toks[i], n = ts.length;
      if (!n) continue;
      const gap = Math.min(6500, Math.max(250, (lines[i + 1]?.t ?? lines[i].t + 3000) - lines[i].t));
      const key = ts.map(t => norm(t.w)).join(" ");
      if (seen.has(key)) repeated += n;
      else repeated += ts.filter(t => t.echo).length;
      seen.add(key);
      if (gap / n > 700 || ts.some(t => stretched(t.w))) long += n;
      words += n; time += gap;
    }
    return { vocal: clamp01((words * 1000 / Math.max(1, time) - 1.2) / 3), repeat: clamp01(repeated / Math.max(1, words) * 2), held: long / Math.max(1, words) };
  }
  function personalityOf(audio, vocals) {
    if (preferences.mode === "off" || !preferences.influence) return null;
    let names = [preferences.mode], share = 0, confidence = 1;
    if (preferences.mode === "auto") {
      if (!audio || audio.v !== VISUAL) return null;
      const { bass, bright, drive, precision, sharp, density, contrast, sustain, syncopation, cuts } = audio;
      const { vocal, repeat, held } = vocals;
      const scores = {
        impact: 0.42 * bass + 0.28 * drive + 0.2 * sharp + 0.1 * cuts,
        electric: 0.32 * precision + 0.27 * drive + 0.26 * bright + 0.15 * sharp,
        raw: 0.35 * density + 0.28 * sharp + 0.2 * (1 - contrast) + 0.17 * syncopation,
        cinematic: 0.45 * contrast + 0.2 * held + 0.2 * (1 - vocal) + 0.15 * cuts,
        dream: 0.34 * sustain + 0.25 * (1 - sharp) + 0.25 * (1 - drive) + 0.16 * bright,
        flow: 0.52 * vocal + 0.18 * syncopation + 0.18 * density + 0.12 * repeat,
        playful: 0.34 * bright + 0.27 * repeat + 0.22 * drive + 0.17 * syncopation,
        intimate: 0.35 * (1 - density) + 0.25 * (1 - drive) + 0.22 * held + 0.18 * (1 - vocal),
      };
      names = Object.keys(scores).sort((a, b) => scores[b] - scores[a]);
      const best = scores[names[0]], gap = best - scores[names[1]];
      if (!(best > 0.52)) return null;
      share = 0.4 * clamp01(1 - gap / 0.22);
      confidence = clamp01((best - 0.52) / 0.23) * (audio.confirmed ? 1 : 0.82);
      names.length = share > 0.08 ? 2 : 1;
      if (names.length === 1) share = 0;
    }
    const amount = confidence * preferences.influence / 100;
    const a = PERSONALITIES[names[0]], b = PERSONALITIES[names[1]] || a;
    const mix = i => a[i] + share * (b[i] - a[i]), lean = {};
    for (const [family, weight] of [[a, 1 - share], [b, share]]) {
      for (const style of family[5].split(" ")) lean[style] = (lean[style] || 0) + weight * amount;
    }
    return { names, share, amount, lean, beat: mix(0), major: mix(1), hold: mix(2), treatment: a[3], stop: a[4] };
  }
  function motionOf(p, cu, name, tag) {
    if (!p) return null;
    const role = cu.role || "verse", busy = ["kinetic", "afterburn", "shatter", "glitch", "drip"].includes(name);
    const section = { verse: 0.88, chorus: 0.97, peak: 1, bridge: 0.72, outro: 0.58 }[role] ?? 1;
    const dense = cu.dur < 245 * cu.n;
    const blend = v => 1 + (v - 1) * p.amount;
    const beat = blend(p.beat * section * (busy ? 0.72 : dense ? 0.68 : 1));
    const chosen = hash(`${tag}\0${cu.seed}\0${name}\0personality`) / 4294967296 < p.amount;
    return { beat, major: blend(p.major * section), held: blend(p.hold), amount: p.amount,
      treatment: chosen ? p.treatment : null, stop: chosen ? p.stop : null,
      gap: Math.round(1000 * p.amount * (busy || dense ? 2.4 : 1.6)), quiet: beat < 0.58 };
  }

  // A forget request names the song the menu displayed. Never forget a different song if it
  // changed while the drawer was open. Discard its unfinished play on every listening page.
  function personalityStatus(song, forget) {
    const key = song?.lines?.length ? soundKeyOf(song) : null;
    if (forget && key === forget && store) {
      store.removeItem(SOUND + key);
      writeJson(SOUND_INDEX, soundIndex().filter(e => e[0] !== key));
      soundCache.delete(key);
      if (recording?.key === key) recording.saved = true;
      currentVisual = null; visualVersion++;
    }
    const audio = key && readJson(SOUND + key)?.visual;
    const stats = audio?.v === VISUAL ? audio : null;
    const active = currentVisual?.key === key && currentVisual.version === visualVersion ? currentVisual : null;
    return { key, count: soundIndex().length, storage: !!store, playing: !!song?.playing,
      names: active?.names || [], listening: !!active, plays: stats?.plays || 0, confirmed: !!stats?.confirmed,
      progress: recording?.key === key && !recording.saved ? Math.floor(recording.ticks / 2) : 0,
      values: stats ? { ...stats, ...(active?.vocals ?? vocalTraits(song.lines, song.lines.map(l => toksOf(l.w)))) } : null };
  }
  // A remembered song started again: it moves to the end of the index (so the 500 kept are the ones last played).
  function soundTouch(key) {
    if (!store || !soundOf(key)) return;
    const idx = soundIndex(), i = idx.findIndex(e => e[0] === key);
    if (i < 0) return;
    const [e] = idx.splice(i, 1);
    e[2] = Date.now(); idx.push(e);
    writeJson(SOUND_INDEX, idx);
  }
  // The first full play is kept: a later play that agrees freezes it; one that disagrees is noted (next), and replaces
  // it only when the play after agrees with that one (so a song near a step's edge doesn't flip its look each play).
  // One writer per play: playId is when the song started (10 s steps), and a save of the play already saved is skipped
  // (each monitor's scene page measures the same play). Read fresh, as another page may have just written it.
  function soundSave(key, c, playId) {
    if (!store || !key) return;
    soundCache.delete(key);
    const prev = soundOf(key), same = (x, y) => !!x && !!y && STEPS.every(k => x[k] === y[k]);
    if (prev && (prev.frozen && prev.visual?.confirmed && prev.visual.v === VISUAL || Math.abs((prev.lastPlay ?? -9) - playId) <= 1)) return;
    // Older frozen entries keep their sound. Confirm the new measurements independently so an
    // interrupted upgrade or a single unusual play never replaces a settled profile.
    const sample = c.visual, old = prev?.visual?.v === VISUAL ? prev.visual : null;
    delete c.visual;
    const close = a => a && Object.keys(sample).every(k => Math.abs(a[k] - sample[k]) <= 0.22);
    let visual = old;
    if (!old) visual = { ...sample, plays: 1 };
    else if (!old.confirmed) {
      const plays = old.plays + 1;
      if (close(old)) visual = { ...old, plays, confirmed: true, next: undefined };
      else if (close(old.next)) visual = { ...sample, plays, confirmed: true };
      else visual = { ...old, plays, next: sample };
    }
    let s;
    if (prev?.frozen) s = { ...prev };
    else if (!prev) s = { ...c, weight: null, plays: 1, frozen: false };
    else if (same(prev, c)) s = { ...prev, plays: (prev.plays || 1) + 1, frozen: true, next: undefined };
    else if (same(prev.next, c)) s = { ...c, weight: null, plays: (prev.plays || 1) + 1, frozen: true };
    else s = { ...prev, plays: (prev.plays || 1) + 1, next: { ...c } };
    s.lastPlay = playId; s.visual = visual;
    if (!writeJson(SOUND + key, s)) return;
    const idx = soundIndex().filter(e => e[0] !== key);
    idx.push([key, typeof s.tilt === "number" ? +s.tilt.toFixed(3) : null, Date.now()]);
    while (idx.length > SOUND_MOST) { const old = idx.shift()[0]; try { store.removeItem(SOUND + old); } catch { /* gone */ } soundCache.delete(old); }
    writeJson(SOUND_INDEX, idx);
    soundCache.delete(key);
    soundOf(key);
  }
  // Style families a song's sound points to: a dark, heavy mix heavy, condensed type; a bright, airy one thin, spaced
  // type; a sparse one (few hits, little or no beat) hand and paper styles; a busy, flat-loud one the rough styles.
  // { style: 0-1 }, from a remembered sound (soundOf), or {} without one.
  const FAMILIES = { heavy: "giant echo western headline stacked", thin: "wide tracking cinema neon", hand: "marker typewriter karaoke", rough: "glitch shatter drip" };
  function soundLean(ch) {
    if (!ch) return {};
    const w = {
      heavy: ch.weight < 0 ? 1 : ch.weight === 0 && ch.pulse === 3 ? 0.4 : 0,
      thin: ch.weight > 0 ? 1 : 0,
      hand: ch.density === 0 && ch.pulse <= 1 ? 1 : 0,
      rough: ch.density === 2 && ch.dynamics === 0 ? 1 : 0,
    };
    const out = {};
    for (const [f, names] of Object.entries(FAMILIES)) for (const n of names.split(" ")) out[n] = Math.max(out[n] || 0, w[f]);
    return out;
  }

  // A finished play's measures -> steps, or null when too little was heard (under 45 s of music, under 60% of the
  // song, or 3 or more seeks).
  function characterOf(r, end) {
    const secs = r.ticks / 2;
    if (secs < 45 || r.music < 0.6 * end || r.seeks >= 3) return null;
    const med = a => { const v = [...a].sort((x, y) => x - y); return v.length ? v[v.length >> 1] : 0; };
    const pct = (a, p) => { const v = [...a].sort((x, y) => x - y); return v.length ? v[Math.min(v.length - 1, Math.floor(p * v.length))] : 0; };
    const rate = med(r.rate), drive = med(r.drive), steadyShare = r.locked / Math.max(1, r.ticks);
    const dyn = pct(r.loud, 0.1) / Math.max(1e-6, pct(r.loud, 0.9));
    const q = x => Math.round(clamp01(x) * 100) / 100;
    const hits = Math.max(1, r.hits), aligned = r.gridHits ? r.aligned / r.gridHits : 0;
    const visual = {
      v: VISUAL, bass: q(r.lowHits / hits / 0.35), bright: q(r.highHits / hits), drive: q(drive),
      precision: q(aligned * steadyShare), syncopation: q((1 - aligned) * r.gridHits / hits),
      density: q((rate - 1.2) / 3), sharp: q(r.sharp / hits), contrast: q((0.82 - dyn) / 0.5),
      sustain: q((r.sustained / Math.max(1, r.frames) - 0.6) / 0.3), cuts: q(r.stops * 20 / secs),
    };
    return {
      visual,
      tilt: r.tiltN >= 200 ? r.tiltS / r.tiltN : null,
      density: rate < 0.5 ? 0 : rate > 1.1 ? 2 : 1,
      dynamics: dyn >= 0.7 ? 0 : dyn <= 0.4 ? 2 : 1,
      pulse: steadyShare < 0.3 ? 0 : drive < 0.35 ? 1 : drive < 0.65 ? 2 : 3,
      steady: steadyShare >= 0.6 ? 1 : 0,
    };
  }

  // A listener on get() ({ left, right } Float32Array(64), or null): { loud } at a moment, read once per frame and
  // shared by every renderer on the same get (a scene's text areas). Levels depend on the volume (music at a normal
  // headphone volume peaks near 0.15), so it is relative to the song itself: the loudness of the last ~1.5 s (all bands)
  // against the loudest of the last ~45 s, 0 below three quarters of it, rising (squared) to 1 at it. It comes in over
  // the first 8 s of sound, and is 0 in silence. It moves slowly on purpose: no beat, no pulsing.
  // { beat }: the music's beat, 1 on each beat fading in ~110 ms. Found the way beat trackers do, from how the sound
  // repeats rather than from single hits (a loud mix barely dips between drum hits, and the bands arrive only 16-30
  // times a second): the onset strength of each new set of bands is how much the 64 bands rose. Every 500 ms the last
  // 8 s of it (a 10 ms grid, smoothed over 30 ms) give a guess: the tempo, the lag (320-1000 ms, leaning to 80-150 BPM,
  // read between the steps) where it, and it 2 and 4 beats on, repeats most, folded into 60-120 BPM; and the phase, where a comb of that period
  // (newer beats counting more) catches most. It locks when guesses 2 and 4 s apart agree on the tempo (5%) and the
  // beats (12% of one), and most of the hits land near those beats (or, folded, near the beats between). Locked, every 500 ms it asks the newest sound about
  // its own tempo and phase (does it still repeat there, do hits still land there) and each of its beats of the last
  // 3.5 s finds its nearest hit, pulling the phase and the tempo (a phase-locked loop); failing, trust drops and under
  // 0.3 it lets go. Locked with trust 0.5 or more and sound playing, it pulses on every beat, fully from 0.7, 70 ms
  // early as the sound reaches the page late. playing: sound is heard; per, ph: the beat's period and a beat (the
  // performance.now() time it was heard) while it pulses, 0 otherwise, for music breaks; n: which beat it is (a
  // count). { bpm, conf } for tests.
  const listeners = new WeakMap();
  function listenerOf(get) {
    if (typeof get !== "function") return null;
    if (listeners.has(get)) return listeners.get(get);
    let last = -1, slow = 0, top = 0, heard = 0, out = { loud: 0, beat: 0 };
    let sig = -1, prevB = null, env = [], lastEst = -1e9, hist = [], lock = null, last1 = null, drive = 0.5, feel = null;
    let rec = null, rate = 0, play = 0; // the song being measured for the sound memory (song()), hard hits a second
    // the level of the last 4.5 s ([time, mean band]), a cut-out going on ({ at, top }), when the last ended with the
    // sound back, the last lift, the hard hits (a count, the last's time) and the last frame's onset over the median
    let lvs = [], cut = null, backAt = -1e9, liftAt = -1e9, hitN = 0, hitAt = -1e9, prevR = 0;
    const WIN = 8000, N = WIN / 10, TOL = 0.05, C0 = 3, S0 = 2.5, SH = 0.45;
    const fold = per => { while (per < 500) per *= 2; while (per >= 1000) per /= 2; return per; };
    // The last 8 s, ready to ask: how much does it repeat after lag (10 ms steps, fractional), and how much of it lands
    // on a comb of that period at each phase.
    const look = now => {
      if (env.length < 40) return null;
      const t0 = now - WIN, g = new Float32Array(N), sm = new Float32Array(N);
      const mean = env.reduce((x, e) => x + e[1], 0) / env.length;
      for (const [t, v] of env) { const i = Math.round((t - t0) / 10); if (i >= 0 && i < N) g[i] += Math.max(0, v - mean); }
      for (let i = 0; i < N; i++) for (let j = -3; j <= 3; j++) { const k = i + j; if (k >= 0 && k < N && g[k]) sm[i] += g[k] * (1 - Math.abs(j) / 4); }
      let e0 = 0; for (let i = 0; i < N; i++) e0 += sm[i] * sm[i];
      if (e0 <= 0) return null;
      const ac1 = lag => { let x = 0; for (let i = 0; i + lag < N; i++) x += sm[i] * sm[i + lag]; return x / e0 * N / (N - lag); };
      const ac = lag => { const l = Math.floor(lag), f = lag - l; return ac1(l) * (1 - f) + (f ? ac1(l + 1) * f : 0); };
      let base = 0;
      for (let lag = 32; lag <= 100; lag++) base += ac1(lag) * Math.exp(-Math.pow(Math.log2(lag / 52), 2) / 0.5);
      base /= 69;
      // the comb at each phase (0..lag-1, 10 ms steps), newer beats counting more: [best phase, best, mean]
      const comb = lag => {
        let bp = 0, bs = -1, ss = 0; const n = Math.round(lag);
        for (let ph = 0; ph < n; ph++) {
          let x = 0;
          for (let j = 0, w = 1; ; j++, w *= 0.85) { const i = Math.round(N - 1 - ph - j * lag); if (i < 1) break; x += (sm[i] + 0.5 * (sm[i - 1] + (sm[i + 1] || 0))) * w; }
          ss += x; if (x > bs) { bs = x; bp = ph; }
        }
        return { ph: bp, best: bs, mean: ss / n, at: ph => { let x = 0; for (let j = 0, w = 1; ; j++, w *= 0.85) { const i = Math.round(N - 1 - ph - j * lag); if (i < 1) break; x += (sm[i] + 0.5 * (sm[i - 1] + (sm[i + 1] || 0))) * w; } return x; } };
      };
      // how much it repeats at a folded tempo: at its lag, or at half of it (a 136 BPM song folded to 68 repeats most
      // at the beat itself)
      const rep = lag => Math.max(ac(lag), lag / 2 >= 32 ? ac(lag / 2) : 0) / Math.max(1e-6, base);
      return { ac, ac1, base, comb, sm, t0, rep };
    };
    // Its own guess at the tempo: the lag that repeats most, also 2 and 4 of it on (a bar: a riff of 3 + 3 + 2 eighths
    // repeats after 1.5 beats nearly as much as after 1, but not after 3 and 6) (320-1000 ms, leaning to 80-150 BPM,
    // read between the 10 ms steps), half as fast when that repeats nearly as much, then folded into 500-1000 ms (60-120 BPM: an 82 BPM song
    // and its 164 read the same, a 170 BPM song pulses on every other beat).
    const guess = (lk, now) => {
      let best = 0, bl = 0;
      for (let lag = 32; lag <= 100; lag++) { const v = (lk.ac1(lag) + lk.ac1(2 * lag) + lk.ac1(4 * lag)) * Math.exp(-Math.pow(Math.log2(lag / 52), 2) / 0.5); if (v > best) { best = v; bl = lag; } }
      if (!bl || bl === 32 || bl === 100) return null;
      // the peak's centre (frames come every 30-60 ms, so one beat apart is several lags wide)
      const r = Math.max(2, Math.round(bl * 0.07)), lo = Math.max(32, bl - r), hi = Math.min(100, bl + r);
      let m = Infinity; for (let l = lo; l <= hi; l++) m = Math.min(m, lk.ac1(l));
      let sw = 0, sl = 0; for (let l = lo; l <= hi; l++) { const v = lk.ac1(l) - m; sw += v; sl += v * l; }
      const lag = fold((sw > 0 ? sl / sw : bl) * 10) / 10;
      const c = lk.comb(lag);
      return { per: lag * 10, beatAt: now - c.ph * 10, contrast: lk.rep(lag), sharp: c.best / Math.max(1e-6, c.mean), t: now };
    };
    const near = (a, b) => Math.abs(a - b) <= b * TOL;
    const inPhase = (a, b, per) => { const y = ((a - b) % per + per) % per; return Math.min(y, per - y) <= per * 0.12; };
    // A phase-locked loop on the hits themselves: each beat it says in the last 3.5 s (not the newest 100 ms) looks for
    // the strongest hit within 15% of a beat; err: their weighted mean error (ms, + late). share: how much of all the
    // hits of those 3.5 s land within 15% of a beat (on a steady beat most do; random bumps, about a third).
    const hits = (lk, per, ph, now) => {
      const { sm, t0 } = lk, win = per * 0.15, from = Math.max(t0 + 10, now - 3500), to = now - 100;
      let se = 0, sw = 0, n = 0, inside = 0, all = 0;
      for (let t = from; t <= to; t += 10) { const i = Math.round((t - t0) / 10); if (i > 0 && i < N) all += sm[i]; }
      for (let b = ph + Math.floor((to - ph) / per) * per; b > from; b -= per) {
        let bx = 0, bt = 0;
        for (let t = Math.max(from, b - win); t <= Math.min(to, b + win); t += 10) {
          const i = Math.round((t - t0) / 10);
          if (i > 0 && i < N) { inside += sm[i]; if (sm[i] > bx) { bx = sm[i]; bt = t; } }
        }
        if (bx > 0) { se += (bt - b) * bx; sw += bx; n++; }
      }
      return { err: sw ? se / sw : 0, share: all ? inside / all : 0, n };
    };
    // How much of the hits land on the beats; a fast beat folded to every other one (640 ms or more) is asked on its
    // own beats too, or the half of its hits between the folded beats count against it.
    const shareOf = (lk, per, ph, now) => Math.max(hits(lk, per, ph, now).share, per >= 640 ? hits(lk, per / 2, ph, now).share : 0);
    const track = now => {
      const lk = look(now), e = lk && guess(lk, now);
      last1 = e;
      const good = e && e.contrast >= C0 && e.sharp >= S0;
      hist.push(good ? e : null);
      if (hist.length > 9) hist.shift();
      if (lock) {
        // the lock's own tempo and phase, asked of the newest sound: does it still repeat at that lag, and do the beats
        // still land where it says (or near: follow them)?
        const lag = lock.per / 10, c = lk && lk.comb(lag);
        const ph = c ? Math.round(((now - lock.ph) % lock.per + lock.per) % lock.per / 10) : 0, n = Math.round(lag), w = Math.round(lag * 0.15);
        let bx = -1, bj = 0;
        if (c) for (let j = -w; j <= w; j++) { const x = c.at(((ph + j) % n + n) % n); if (x > bx) { bx = x; bj = j; } }
        const ok = c && lk.rep(lag) >= C0 * 0.8 && bx >= Math.max(c.mean * S0 * 0.8, c.best * 0.6) && (lock.sh += ((c ? shareOf(lk, lock.per, lock.ph, now) : 0) - lock.sh) * 0.3) >= SH;
        if (ok) {
          lock.c += (1 - lock.c) * 0.25;
          const h = hits(lk, lock.per, lock.ph, now);
          if (h.n) {
            lock.ph += h.err * 0.35;
            lock.per = Math.max(500, Math.min(1000, lock.per + h.err * 0.05));
          }
        } else {
          lock.c -= lock.c * 0.2;
          if (lock.c < 0.3) lock = null;
        }
      }
      // A lock needs the same tempo, with the beats where it said, in guesses 2 and 4 s apart (half their sound new).
      if (!lock && good && hist.length === 9) {
        const a = hist[4], b = hist[0];
        if (a && b && near(a.per, e.per) && near(b.per, e.per) && inPhase(e.beatAt, a.beatAt, e.per) && inPhase(e.beatAt, b.beatAt, e.per) && shareOf(lk, e.per, e.beatAt, now) >= SH + 0.05) lock = { per: e.per, ph: e.beatAt, c: 0.6, sh: SH + 0.1 };
      }
    };
    // Keep the four places on the existing grid. A strong backbeat can win, so this is a likely
    // accent, not a time signature. Two agreeing groups and a clear margin keep a lone crash out.
    let grid = null, lastSlot = null, down = null, winner = null, wins = 0;
    const slots = new Float64Array(4);
    const resetAccent = () => { grid = null; lastSlot = down = winner = null; wins = 0; slots.fill(0); };
    const accentOf = n => {
      if (grid !== lock || (lastSlot != null && (n < lastSlot - 1 || n > lastSlot + 1))) {
        resetAccent(); grid = lock; lastSlot = n;
      }
      if (n <= lastSlot) return down;
      const b = lock.ph + lastSlot * lock.per, i = (lastSlot % 4 + 4) % 4;
      slots[i] = hit(b - 55, b + 100);
      lastSlot = n;
      if (i !== 3) return down;
      let first = 0, second = 0, pos = 0;
      for (let j = 0; j < 4; j++) {
        if (slots[j] > first) { second = first; first = slots[j]; pos = j; }
        else second = Math.max(second, slots[j]);
      }
      const best = first >= 2 && first > second * 1.18 ? pos : null;
      wins = winner === best ? wins + 1 : 1;
      winner = best;
      if (wins >= 2) down = best;
      return down;
    };
    const at = now => {
      if (now - last < 12) return out;
      const sp = get(), dt = last < 0 ? 33 : Math.min(250, now - last); last = now;
      if (!sp || !sp.left || !sp.right) return (out = { loud: 0, beat: 0 });
      let all = 0;
      for (let i = 0; i < 64; i++) all += sp.left[i] + sp.right[i];
      all /= 128;
      slow += (all - slow) * (1 - Math.exp(-dt / 1500));
      top = Math.max(slow, top * Math.exp(-dt / 45000));
      heard = slow < 0.004 ? 0 : heard + dt;
      // (the sound memory measures only while a renderer says its song plays: not in a pause, nor a track without words;
      // and not the output's sound when the host was asked to hear Spotify alone (sp.src "mixed": Spotify is quiet
      // here, so the song plays elsewhere, or Windows is too old))
      const live = rec && !rec.saved && preferences.learning && rec.version === learningVersion && now - rec.at < 1000 && now >= rec.quiet && sp.src !== "mixed"; // (nor 5 s after a seek)
      if (live && slow >= 0.004) rec.music += dt;
      const x = slow < 0.004 ? 0 : clamp01((slow - 0.75 * top) / (0.25 * top));
      if (all !== sig) { // new bands from the host (frames between repeat them)
        sig = all;
        const b = new Float32Array(64);
        let f = 0, low = 0, high = 0;
        for (let i = 0; i < 64; i++) {
          b[i] = (sp.left[i] + sp.right[i]) / 2;
          if (!prevB) continue;
          const rise = Math.max(0, b[i] - prevB[i]);
          f += rise;
          if (i < 6) low += rise;
          else if (i >= 46) high += rise;
        }
        // Its tilt, for the sound memory: the top (bands 46-63, ~5-14 kHz) against the low end (0-5, up to ~140 Hz),
        // only when both are off the floor (bands are dB, so a volume change moves both alike).
        if (live && slow >= 0.004) {
          let lo = 0, hi = 0;
          for (let i = 0; i < 6; i++) lo += b[i];
          for (let i = 46; i < 64; i++) hi += b[i];
          lo /= 6; hi /= 18;
          if (lo > 0.05 && hi > 0.05) { rec.tiltS += hi - lo; rec.tiltN++; }
        }
        // Compare mean rises, so the 40 middle bands don't win just because there are more of them.
        // Only a clear winner colours a beat. An evenly rising mix keeps the style's ordinary accent.
        const mid = (f - low - high) / 40, bass = low / 6, treble = high / 18;
        const tone = bass > 1.5 * Math.max(mid, treble) ? "low" : treble > 1.5 * Math.max(mid, bass) ? "high"
          : mid > 1.5 * Math.max(bass, treble) ? "mid" : null;
        if (prevB) env.push([now, f / 64, tone]);
        prevB = b;
        while (env.length && now - env[0][0] >= WIN) env.shift();
        const before = hitN, wasBack = backAt;
        moments(now, b);
        if (live && slow >= 0.004 && heard >= 8000) {
          rec.frames++;
          if (all >= slow * 0.88) rec.sustained++;
          if (backAt !== wasBack) rec.stops++;
          if (hitN !== before) {
            rec.hits++;
            if (tone === "low") rec.lowHits++;
            if (tone === "high") rec.highHits++;
            rec.sharp += clamp01((prevR - 3) / 9);
            if (lock && lock.c >= 0.5) {
              const step = lock.per / (feel >= 0.75 ? 2 : 1);
              rec.gridHits++;
              if (Math.abs(now - lock.ph - Math.round((now - lock.ph) / step) * step) <= 65) rec.aligned++;
            }
          }
        }
      }
      if (now - lastEst >= 500) {
        lastEst = now; track(now); drive += (driveNow(now) - drive) * 0.12;
        // the sound memory: every 500 ms of music, once the first 8 s are heard (levels and the beat need them)
        if (live && slow >= 0.004 && heard >= 8000) { rec.ticks++; rec.loud.push(slow); rec.rate.push(rate); rec.drive.push(drive); if (lock && lock.c >= 0.5) rec.locked++; }
      }
      let beat = 0;
      const on = lock && lock.c >= 0.5 && slow >= 0.004;
      const n = on ? Math.floor((now + 70 - lock.ph) / lock.per) : 0;
      if (!on && grid) resetAccent();
      if (on) {
        const y = ((now + 70 - lock.ph) % lock.per + lock.per) % lock.per;
        beat = Math.exp(-y / 110) * clamp01((lock.c - 0.45) / 0.25);
      }
      return (out = { spectrum: sp, loud: x * x * clamp01(heard / 8000), beat, bpm: on ? Math.round(60000 / lock.per) : 0, conf: lock ? lock.c : 0, drive,
        playing: slow >= 0.004, per: on ? lock.per : 0, ph: on ? lock.ph - 70 : 0,
        n, down: on ? accentOf(n) : null,
        cut: cut ? cut.at : 0, back: backAt, lift: liftAt, hitN, hitAt, rate, half: on && feel != null && feel >= 0.75 });
    };
    // Moments in the music, from each new set of bands (b; their mean is the level: 60 dB from 0 to 1), at the
    // performance.now() time they came (about 70 ms after the sound is heard):
    // - a cut-out (the band stops for a moment, as at the end of a chorus): the level 12 dB or more under the top of
    //   the last 2 s in two sets running, after a steady sound (within 6 dB of that top in 70% of the sets 100-450 ms
    //   before: staccato chords or a lone kick drop as far between their hits, but aren't steady); it ends with the sound
    //   back (within 8 dB of that top: backAt), or after 1.2 s without (a quiet part, not a cut-out). The music thinning
    //   out or fading away doesn't fall that fast;
    // - a lift (a louder part lands, as a chorus after a verse): the last 330 ms 4 dB or more over the 4 s before,
    //   with a clear hit (twice the usual onset) in the last 400 ms; 6 s apart at most, and not within 4.5 s of a
    //   cut-out (the sound back after one is louder than the gap, and gets its own move);
    // - a hard hit (the "dun" of a riff, a snare crack): the onset 3 times the median of the last 8 s or more, as it
    //   gets there, 90 ms or more after the last.
    // On the recorded songs: cut-outs made in one (8 of 8, seen 70 ms in, back within 40 ms of the sound) and no other
    // but where it thins into its breakdown (no sound back: the words come back without a slam); its choruses and the
    // part after the breakdown lift, and 2 places in verses; in the riff of its verses 2.4 hard hits a second (most on
    // the riff's own hits), in its choruses 0.4.
    const DB = 1 / 60;
    function moments(now, b) {
      let lv = 0; for (let i = 0; i < 64; i++) lv += b[i];
      lv /= 64;
      lvs.push([now, lv]);
      while (lvs[0][0] < now - 4500) lvs.shift();
      const top = (a, z) => { let m = 0; for (const [t, v] of lvs) if (t >= now - a && t < now - z && v > m) m = v; return m; };
      const mean = (a, z) => { let m = 0, n = 0; for (const [t, v] of lvs) if (t >= now - a && t < now - z) { m += v; n++; } return n ? m / n : 0; };
      if (!cut) {
        const tp = top(2000, 100), n = lvs.length; // (2 s heard first)
        let near = 0, all = 0;
        for (const [t, v] of lvs) if (t >= now - 450 && t < now - 100) { all++; if (v >= tp - 6 * DB) near++; }
        if (tp > 0.2 && lvs[0][0] <= now - 2000 && lv <= tp - 12 * DB && lvs[n - 2][1] <= tp - 12 * DB && all && near >= 0.7 * all) cut = { at: now, top: tp };
      } else if (lv >= cut.top - 8 * DB) { cut = null; backAt = now; }
      else if (now - cut.at > 1200) cut = null;
      const r = env.length && env[env.length - 1][0] === now ? hit(now, now) : 0;
      if (r >= 3 && prevR < 3 && now - hitAt >= 90) { hitN++; hitAt = now; }
      prevR = r;
      if (!cut && now - backAt > 4500 && now - liftAt > 6000 && lvs[0][0] <= now - 4200 && mean(330, 0) - mean(4300, 330) >= 4 * DB && hit(now - 400, now) >= 2) liftAt = now;
    }
    // How hard the music hits between performance.now() times a and b: the strongest onset there over the median of
    // the last 8 s (2 or more: a clear hit), for music breaks.
    let medAt = null, med = 0; // the median, worked out once per new onset rather than on every call
    const hit = (a, b) => {
      if (env.length < 20) return 0;
      let top = 0; for (const [t, v] of env) if (t >= a && t <= b && v > top) top = v;
      const lastT = env[env.length - 1][0];
      if (medAt !== lastT) { const vs = env.map(e => e[1]).sort((x, y) => x - y); med = vs[vs.length >> 1]; medAt = lastT; }
      return top / Math.max(1e-6, med);
    };
    // How driving the music is (0-1): the tempo it feels like (the beat found, twice that when the half beats hit
    // nearly as hard as the beats: a 136 BPM song is found at 68) from 75 BPM (0) to 120 (1), and how often it hits
    // hard (3 times the usual onset or more, in 125 ms steps over the last 6 s) from 0.3 a second (0) to 1.5 (1), half
    // each; with no beat found, the hits alone, a little less. Eased over a few seconds (drive). On the recorded songs:
    // an 82 BPM song about 0.2-0.5, a 136 BPM one about 0.9.
    const driveNow = now => {
      if (env.length < 40 || slow < 0.004) return drive;
      let hard = 0;
      for (let a = now - 6000; a < now; a += 125) if (hit(a, a + 125) >= 3) hard++;
      rate = hard / 6;
      const busy = clamp01((hard / 6 - 0.3) / 1.2);
      if (!(lock && lock.c >= 0.5)) return 0.85 * busy;
      let on = 0, off = 0;
      for (let j = 1; j <= 8; j++) { const b = lock.ph + (Math.floor((now - lock.ph) / lock.per) - j) * lock.per; on += hit(b - 60, b + 60); off += hit(b + lock.per / 2 - 60, b + lock.per / 2 + 60); }
      const r = off / Math.max(1e-6, on);
      feel = feel == null ? r : feel + (r - feel) * 0.3;
      const bpm = 60000 / lock.per * (feel >= 0.75 ? 2 : 1);
      return 0.5 * clamp01((bpm - 75) / 45) + 0.5 * busy;
    };
    // The song playing, for the sound memory: key (its hash), pos (ms into it), end (its last line's time), now
    // (performance.now()). Called every frame by the renderers sharing this listener. A new song, or the same one
    // started again (back under 15 s from 20 s or more on), ends the play measured: saved when it was a full one (see
    // characterOf), as it is once it plays 3 s past its last line. Seeks (the position off by 3 s or more) are
    // counted, and the 5 s after one aren't measured. Returns which play this is (a count), for the renderers to plan a
    // song again when it starts again.
    const finish = () => {
      if (!rec || rec.saved || !preferences.learning || rec.version !== learningVersion) return;
      rec.saved = true;
      const c = characterOf(rec, rec.end);
      if (c) soundSave(rec.key, c, rec.play);
    };
    // wall: Date.now() (for tests), for the play's id.
    const song = (key, pos, end, now, wall = Date.now()) => {
      if (!key) { finish(); if (recording === rec) recording = null; rec = null; return play; }
      if (!rec || rec.version !== learningVersion || rec.key !== key || (pos < 15000 && rec.pos >= 20000 && pos < rec.pos - 5000)) {
        finish(); resetAccent();
        rec = { key, end, pos, at: now, music: 0, ticks: 0, loud: [], rate: [], drive: [], locked: 0, tiltS: 0, tiltN: 0, seeks: 0, saved: false, quiet: 0, play: Math.round((wall - pos) / 10000) };
        Object.assign(rec, { version: learningVersion, frames: 0, sustained: 0, hits: 0, lowHits: 0, highHits: 0, sharp: 0, gridHits: 0, aligned: 0, stops: 0 });
        recording = rec;
        const prior = soundOf(key);
        if (!preferences.learning || prior?.frozen && prior.visual?.v === VISUAL && prior.visual.confirmed) rec.saved = true;
        play++;
        return play;
      }
      if (now - rec.at < 1000 && Math.abs(pos - (rec.pos + (now - rec.at))) >= 3000) { rec.seeks++; rec.quiet = now + 5000; resetAccent(); } // (not after a pause or a hidden page)
      rec.pos = pos; rec.at = now;
      if (pos >= end + 3000) finish();
      return play;
    };
    // The strongest clear onset near the grid arrives about 70 ms after the visible beat.
    const toneAt = t => {
      if (hit(t + 20, t + 140) < 2) return null;
      let best = 0, tone = null;
      for (const [at, f, band] of env) if (at >= t + 20 && at <= t + 140 && f > best) { best = f; tone = band; }
      return tone;
    };
    const L = { at, hit, toneAt, song, debug: () => ({ slow, top, lock: lock && { ...lock }, est: last1 && { ...last1 }, rec: rec && { ...rec, loud: rec.loud.length } }) };
    listeners.set(get, L);
    return L;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Doodles (the Notebook and Rebus styles'): little hand-drawn pictures for the words they belong to, drawn in
  // as the word is sung, as if by a pen: a heart by "love", a flame by "fire", a calendar with Tuesday circled and an
  // arrow to it by "Tuesday", a clock turning to the time sung by "3 a.m.". Each is a few strokes in a box of
  // -50..50 that wobble a little while they stay, as drawn frame by frame. A block gets one or two, in free room
  // beside their word (never over other words); with no room, none: the words keep their size.
  // ---------------------------------------------------------------------------------------------------------------

  const TAU = Math.PI * 2;
  // An ellipse from angle a0, `turn` times round (a hand goes a little past where it started).
  const ovalPts = (cx, cy, rx, ry, a0 = -Math.PI / 2, turn = 1.06, n = 32) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + TAU * turn * i / n; return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)]; });
  const bez = (a, b, c, d, n = 12) => Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n, u = 1 - t;
    return [0, 1].map(k => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k]);
  });
  // Corners rounded off (Chaikin), for strokes drawn as curves.
  const rounded = (p, k = 3) => {
    for (let j = 0; j < k; j++) {
      const o = [p[0]];
      for (let i = 0; i + 1 < p.length; i++) { const a = p[i], b = p[i + 1]; o.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]); }
      o.push(p[p.length - 1]); p = o;
    }
    return p;
  };
  // A stroke: points every 3 units or so (so the wobble is even), its length, whether it is filled once drawn, and
  // whether it is in the marker's red (a prop's circle and arrow).
  function strokeOf(pts, o = {}) {
    const p = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 3));
      for (let k = 1; k <= n; k++) p.push([x0 + (x1 - x0) * k / n, y0 + (y1 - y0) * k / n]);
    }
    let len = 0;
    for (let i = 1; i < p.length; i++) len += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    return { p, len, fill: !!o.fill, w: o.w || 1, mark: !!o.mark };
  }
  const curve = (pts, o) => strokeOf(rounded(pts), o), line = (pts, o) => strokeOf(pts, o);
  const moved = (pts, dx, dy, k = 1) => pts.map(([x, y]) => [dx + x * k, dy + y * k]);
  const sparklePts = (x, y, r) => [[x, y - r], [x + r * 0.2, y - r * 0.2], [x + r, y], [x + r * 0.2, y + r * 0.2], [x, y + r], [x - r * 0.2, y + r * 0.2], [x - r, y], [x - r * 0.2, y - r * 0.2], [x, y - r]];
  // An arrowhead with its tip at (x, y), pointing along `ang`.
  const headPts = (x, y, ang, r = 13) => [[x + r * Math.cos(ang + 2.55), y + r * Math.sin(ang + 2.55)], [x, y], [x + r * Math.cos(ang - 2.55), y + r * Math.sin(ang - 2.55)]];
  const HEART = [...bez([0, -20], [-8, -46], [-50, -38], [-44, -6]), ...bez([-44, -6], [-38, 16], [-12, 30], [0, 42]).slice(1),
    ...bez([0, 42], [12, 30], [38, 16], [44, -6]).slice(1), ...bez([44, -6], [50, -38], [8, -46], [0, -20]).slice(1)];
  const MOON = [...ovalPts(0, 0, 40, 40, -Math.PI / 3, -2 / 3, 20), ...ovalPts(24, 0, 34.6, 34.6, 0.5 * Math.PI + 0.06, 0.5, 14).slice(1)];
  const CLOUD = [[-38, 14], [-46, 2], [-36, -10], [-22, -10], [-16, -26], [2, -32], [18, -20], [30, -24], [44, -10], [42, 8], [30, 14], [-38, 14]];
  const STAR = Array.from({ length: 11 }, (_, i) => { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 18 : 44; return [r * Math.cos(a), r * Math.sin(a) + 4]; });
  const waveRow = (y, amp, ph) => Array.from({ length: 25 }, (_, i) => [-46 + i * 92 / 24, y + amp * Math.sin(i / 24 * TAU * 1.5 + ph)]);
  const lemniscate = Array.from({ length: 49 }, (_, i) => { const t = i / 48 * TAU, d = 1 + Math.sin(t) ** 2; return [46 * Math.cos(t) / d, 46 * Math.sin(t) * Math.cos(t) / d]; });
  const blink = ms => (ms % 3200 < 160 ? 0.15 : 1);

  // Pictures: strokes (in drawing order), how they move while they stay (idle: sc, sx and sy about oy, rot, dx, dy),
  // and anything drawn on top (more).
  const DOODLES = {
    heart: { s: () => [line(HEART, { fill: true })], idle: ms => ({ sc: 1 + 0.09 * Math.pow(Math.max(0, Math.sin(ms / 1000 * TAU * 1.1)), 6) }) },
    broken: { s: () => [line(HEART), line([[0, -20], [-7, -4], [6, 8], [-5, 22], [0, 42]], { w: 0.8 })], idle: ms => ({ rot: 0.05 * Math.sin(ms / 260) }) },
    flame: {
      s: () => [curve([[0, 46], [-26, 40], [-34, 14], [-22, -10], [-18, -26], [-8, -14], [-2, -46], [14, -26], [28, -8], [34, 16], [26, 40], [0, 46]], { fill: true }),
        curve([[0, 40], [-12, 32], [-12, 14], [-2, 0], [4, -10], [8, 6], [14, 20], [10, 34], [0, 40]])],
      idle: ms => ({ sx: 1 + 0.04 * Math.sin(ms / 90), sy: 1 + 0.08 * Math.sin(ms / 130 + 1), oy: 46 }),
    },
    snow: {
      s: () => {
        const out = [];
        for (let k = 0; k < 3; k++) { const a = k * Math.PI / 3; out.push(line([[-44 * Math.cos(a), -44 * Math.sin(a)], [44 * Math.cos(a), 44 * Math.sin(a)]])); }
        for (let k = 0; k < 6; k++) {
          const a = k * Math.PI / 3, x = 28 * Math.cos(a), y = 28 * Math.sin(a);
          out.push(line([[x + 10 * Math.cos(a + 2.4), y + 10 * Math.sin(a + 2.4)], [x, y], [x + 10 * Math.cos(a - 2.4), y + 10 * Math.sin(a - 2.4)]], { w: 0.8 }));
        }
        return out;
      },
      idle: ms => ({ rot: ms * 0.0005 }),
    },
    star: { s: () => [line(STAR, { fill: true }), line(sparklePts(38, -36, 9), { w: 0.7 })], idle: ms => ({ sc: 1 + 0.06 * Math.sin(ms / 250), rot: 0.08 * Math.sin(ms / 700) }) },
    // a thought bubble: a cloud, and two little rounds trailing down from it, drifting
    dream: {
      s: () => [curve(moved(CLOUD, 6, -12, 0.95), { fill: true }), line(ovalPts(-28, 24, 8, 7)), line(ovalPts(-41, 40, 4.5, 4))],
      idle: ms => ({ dy: 3 * Math.sin(ms / 700), sc: 1 + 0.03 * Math.sin(ms / 520) }),
    },
    moon: { s: () => [line(MOON, { fill: true }), line(sparklePts(34, -30, 8), { w: 0.7 })], idle: ms => ({ rot: 0.1 * Math.sin(ms / 900) }) },
    sun: {
      s: () => [line(ovalPts(0, 0, 20, 20), { fill: true }), ...Array.from({ length: 8 }, (_, k) => { const a = k * Math.PI / 4; return line([[29 * Math.cos(a), 29 * Math.sin(a)], [43 * Math.cos(a), 43 * Math.sin(a)]]); })],
      idle: ms => ({ rot: ms * 0.0004, sc: 1 + 0.04 * Math.sin(ms / 400) }),
    },
    rain: {
      s: () => [curve(moved(CLOUD, 0, -14), { fill: true })],
      // drops falling from the cloud, on a loop
      more(ctx, ms) {
        for (let j = 0; j < 4; j++) {
          const ph = (ms / 700 + j / 4) % 1, x = -24 + j * 16 - ph * 6, y = 6 + ph * 36;
          ctx.save(); ctx.globalAlpha *= 1 - ph; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 3, y + 9); ctx.stroke(); ctx.restore();
        }
      },
    },
    bolt: { s: () => [line([[8, -46], [-22, 4], [2, 4], [-10, 46], [24, -8], [0, -8], [8, -46]], { fill: true })], idle: ms => ({ sc: ms % 1400 < 120 ? 1.12 : 1 }) },
    tear: { s: () => [curve([[0, -44], [-10, -20], [-24, 4], [-22, 26], [-8, 40], [8, 40], [22, 26], [24, 4], [10, -20], [0, -44]], { fill: true })], idle: ms => ({ dy: 3 * Math.sin(ms / 400) }) },
    coin: {
      s: () => [line(ovalPts(0, 0, 42, 42)), curve([[16, -18], [6, -24], [-10, -22], [-16, -12], [-8, -2], [8, 4], [16, 14], [8, 24], [-8, 24], [-18, 18]]), line([[0, -32], [0, 32]], { w: 0.8 })],
      idle: ms => ({ sx: 0.55 + 0.45 * Math.cos(ms / 600) }),
    },
    diamond: {
      s: () => [line([[-40, -12], [-24, -32], [24, -32], [40, -12], [0, 40], [-40, -12]], { fill: true }), line([[-40, -12], [40, -12]], { w: 0.8 }),
        line([[-10, -12], [0, -32], [10, -12]], { w: 0.7 }), line([[-10, -12], [0, 40], [10, -12]], { w: 0.7 }), line(sparklePts(38, -38, 8), { w: 0.7 })],
      idle: ms => ({ sc: 1 + 0.05 * Math.sin(ms / 300) }),
    },
    crown: {
      s: () => [line([[-40, 30], [-44, -22], [-20, 4], [0, -34], [20, 4], [44, -22], [40, 30], [-40, 30]], { fill: true }), line([[-38, 18], [38, 18]], { w: 0.8 }),
        line(ovalPts(0, -40, 5, 5), { w: 0.7 }), line(ovalPts(-46, -27, 4, 4), { w: 0.7 }), line(ovalPts(46, -27, 4, 4), { w: 0.7 })],
      idle: ms => ({ rot: 0.06 * Math.sin(ms / 500) }),
    },
    note: {
      s: () => [line(ovalPts(-30, 26, 11, 8, 0), { fill: true }), line([[-20, 24], [-20, -30]]), line([[-20, -30], [24, -40]], { w: 1.6 }), line([[24, -40], [24, 16]]), line(ovalPts(14, 18, 11, 8, 0), { fill: true })],
      idle: ms => ({ dy: 4 * Math.sin(ms / 300), rot: 0.1 * Math.sin(ms / 600) }),
    },
    phone: {
      s: () => [curve([[-14, -40], [14, -40], [20, -34], [20, 34], [14, 40], [-14, 40], [-20, 34], [-20, -34], [-14, -40]], { fill: true }), line([[-6, -32], [6, -32]], { w: 0.8 }),
        line(ovalPts(0, 32, 3, 3), { w: 0.6 }), line(ovalPts(22, -24, 14, 14, -1.1, 0.24, 8), { w: 0.8 }), line(ovalPts(22, -24, 24, 24, -1.1, 0.24, 10), { w: 0.8 })],
      idle: ms => ({ rot: ms % 1200 < 320 ? 0.12 * Math.sin(ms * 0.07) : 0 }),
    },
    car: {
      s: () => [line([[-46, 14], [-46, 0], [-34, -4], [-20, -20], [14, -20], [28, -4], [46, 0], [46, 14], [-46, 14]], { fill: true }), line([[-16, -4], [-10, -16], [10, -16], [20, -4], [-16, -4]], { w: 0.8 }),
        line(ovalPts(-26, 16, 9, 9), { fill: true }), line(ovalPts(26, 16, 9, 9), { fill: true })],
      idle: ms => ({ dy: -1.5 * Math.abs(Math.sin(ms / 110)) }),
      more(ctx, ms) { for (let j = 0; j < 3; j++) { const ph = (ms / 400 + j / 3) % 1; ctx.beginPath(); ctx.moveTo(-52 - ph * 8, -8 + j * 10); ctx.lineTo(-58 - ph * 8, -8 + j * 10); ctx.stroke(); } },
    },
    house: { s: () => [line([[-34, 40], [-34, -4], [0, -36], [34, -4], [34, 40], [-34, 40]], { fill: true }), line([[-8, 40], [-8, 16], [8, 16], [8, 40]], { w: 0.8 }), line([[18, -18], [18, -34], [26, -34], [26, -11]], { w: 0.8 })] },
    wave: { s: () => [line(waveRow(-10, 9, 0)), line(waveRow(12, 9, 1.4))], idle: ms => ({ dx: 4 * Math.sin(ms / 600) }) },
    bird: { s: () => [curve([[-40, -6], [-28, -18], [-18, -4], [-8, -18], [4, -6]]), curve([[10, 18], [18, 8], [26, 18], [34, 8], [42, 18]], { w: 0.8 })], idle: ms => ({ sy: 1 + 0.3 * Math.sin(ms / 140), dx: 3 * Math.sin(ms / 900) }) },
    eye: {
      s: () => [curve([[-46, 0], [-22, -24], [22, -24], [46, 0]]), curve([[46, 0], [22, 24], [-22, 24], [-46, 0]]), line(ovalPts(0, 0, 13, 13)), line(ovalPts(0, 0, 5, 5), { fill: true })],
      idle: ms => ({ sy: blink(ms) }),
    },
    infinity: { s: () => [line(lemniscate)], idle: ms => ({ sc: 1 + 0.05 * Math.sin(ms / 500) }) },
    grave: {
      s: () => [line([[-26, 40], [-26, -14], ...ovalPts(0, -14, 26, 26, Math.PI, 0.5, 12).slice(1), [26, 40]], { fill: true }), line([[-42, 40], [42, 40]]),
        line([[0, -20], [0, 16]], { w: 0.8 }), line([[-11, -8], [11, -8]], { w: 0.8 })],
    },
    sparkles: { s: () => [line(sparklePts(-14, 2, 30), { fill: true }), line(sparklePts(26, -26, 14)), line(sparklePts(28, 28, 10))], idle: ms => ({ sc: 1 + 0.08 * Math.sin(ms / 220) }) },
    flower: {
      s: () => [...Array.from({ length: 5 }, (_, k) => { const a = -Math.PI / 2 + k * TAU / 5; return line(ovalPts(15 * Math.cos(a), -14 + 15 * Math.sin(a), 11, 11, a + Math.PI, 1, 16)); }),
        line(ovalPts(0, -14, 7, 7), { fill: true }), curve([[0, -2], [3, 22], [0, 46]]), curve([[1, 30], [14, 20], [22, 26], [1, 34]], { fill: true })],
      idle: ms => ({ rot: 0.08 * Math.sin(ms / 700) }),
    },
    key: {
      s: () => [line(ovalPts(-26, 0, 16, 16), { fill: true }), line(ovalPts(-26, 0, 5, 5), { w: 0.7 }), line([[-10, 0], [44, 0]]), line([[30, 0], [30, 13]], { w: 0.9 }), line([[40, 0], [40, 10]], { w: 0.9 })],
      idle: ms => ({ rot: 0.1 * Math.sin(ms / 500) }),
    },
    door: {
      s: () => [line([[-26, 44], [-26, -44], [26, -44], [26, 44]]), line([[-26, 44], [-26, -44], [14, -36], [14, 48], [-26, 44]], { fill: true }), line(ovalPts(6, 4, 2.5, 2.5), { fill: true })],
      idle: ms => ({ sx: 1 - 0.06 * Math.abs(Math.sin(ms / 900)) }),
    },
    plane: {
      s: () => [line([[-42, -6], [28, -6], [44, 0], [28, 6], [-42, 6], [-42, -6]], { fill: true }), line([[-4, -6], [10, -34], [18, -34], [12, -6]]), line([[-4, 6], [10, 32], [18, 32], [12, 6]]),
        line([[-42, -6], [-48, -24], [-38, -24], [-30, -6]])],
      idle: ms => ({ dy: 3 * Math.sin(ms / 500), rot: 0.04 * Math.sin(ms / 700) }),
    },
    rocket: {
      s: () => [curve([[0, -46], [-14, -26], [-14, 22], [14, 22], [14, -26], [0, -46]], { fill: true }), line(ovalPts(0, -10, 6, 6), { w: 0.8 }),
        line([[-14, 6], [-26, 30], [-14, 22]], { w: 0.9 }), line([[14, 6], [26, 30], [14, 22]], { w: 0.9 })],
      idle: ms => ({ dx: 0.8 * Math.sin(ms / 30), dy: -2 * Math.abs(Math.sin(ms / 400)) }),
      // a flame flickering under it
      more(ctx, ms) { const f = 36 + 8 * Math.abs(Math.sin(ms / 60)); ctx.beginPath(); ctx.moveTo(-8, 26); ctx.lineTo(0, f); ctx.lineTo(8, 26); ctx.stroke(); },
    },
    ring: {
      s: () => [line(ovalPts(0, 12, 26, 26)), line([[-12, -16], [-6, -28], [6, -28], [12, -16], [0, -4], [-12, -16]], { fill: true }), line(sparklePts(26, -32, 8), { w: 0.7 })],
      idle: ms => ({ rot: 0.06 * Math.sin(ms / 600) }),
    },
    cup: {
      s: () => [line([[-26, -12], [-22, 36], [18, 36], [22, -12], [-26, -12]], { fill: true }), curve([[22, 0], [38, -2], [38, 20], [20, 24]], { w: 0.9 })],
      // steam rising
      more(ctx, ms) {
        for (let j = 0; j < 3; j++) {
          const ph = (ms / 1600 + j / 3) % 1, x = -12 + j * 12;
          ctx.save(); ctx.globalAlpha *= Math.sin(ph * Math.PI); ctx.lineWidth = 2.4; ctx.beginPath();
          for (let k = 0; k <= 6; k++) { const y = -18 - k * 4 - ph * 10, xx = x + 4 * Math.sin(k * 1.1 + ph * 6); k ? ctx.lineTo(xx, y) : ctx.moveTo(xx, y); }
          ctx.stroke(); ctx.restore();
        }
      },
    },
    glass: {
      s: () => [curve([[-20, -42], [-22, -14], [-12, 2], [0, 6], [12, 2], [22, -14], [20, -42]], { fill: true }), line([[-20, -42], [20, -42]], { w: 0.7 }),
        line([[-21, -20], [21, -20]], { w: 0.7 }), line([[0, 6], [0, 36]]), line([[-16, 40], [16, 40]])],
      idle: ms => ({ rot: 0.08 * Math.sin(ms / 450) }),
    },
    lips: {
      s: () => [curve([[-42, 0], [-22, -16], [-8, -12], [0, -6], [8, -12], [22, -16], [42, 0], [22, 20], [0, 24], [-22, 20], [-42, 0]], { fill: true }),
        curve([[-40, 0], [-14, 3], [0, 0], [14, 3], [40, 0]], { w: 0.7 })],
      idle: ms => ({ sc: 1 + 0.06 * Math.pow(Math.max(0, Math.sin(ms / 400)), 4) }),
    },
    smile: {
      s: () => [line(ovalPts(0, 0, 40, 40), { fill: true }), line([[-13, -16], [-13, -6]]), line([[13, -16], [13, -6]]), curve([[-22, 8], [-12, 22], [12, 22], [22, 8]])],
      idle: ms => ({ rot: 0.08 * Math.sin(ms / 350) }),
    },
    zzz: {
      s: () => [[-22, 24, 14], [0, 2, 20], [26, -24, 26]].map(([x, y, z]) => line([[x - z / 2, y - z / 2], [x + z / 2, y - z / 2], [x - z / 2, y + z / 2], [x + z / 2, y + z / 2]])),
      idle: ms => ({ dy: -4 * Math.sin(ms / 800), dx: 2 * Math.sin(ms / 600) }),
    },
    cat: {
      s: () => [line(ovalPts(0, 8, 32, 28, -Math.PI / 2, 1), { fill: true }), line([[-28, -6], [-24, -36], [-8, -19]], { fill: true }), line([[28, -6], [24, -36], [8, -19]], { fill: true }),
        line(ovalPts(-11, 2, 3, 4), { fill: true }), line(ovalPts(11, 2, 3, 4), { fill: true }), line([[-4, 14], [0, 18], [4, 14]], { w: 0.7 }),
        line([[-14, 16], [-40, 12]], { w: 0.6 }), line([[-14, 20], [-40, 24]], { w: 0.6 }), line([[14, 16], [40, 12]], { w: 0.6 }), line([[14, 20], [40, 24]], { w: 0.6 })],
      idle: ms => ({ sy: blink(ms + 900) < 1 ? 0.97 : 1, rot: 0.05 * Math.sin(ms / 800) }),
    },
    butterfly: {
      s: () => [curve([[0, -4], [-20, -36], [-46, -26], [-30, 0], [0, -4]], { fill: true }), curve([[0, -4], [20, -36], [46, -26], [30, 0], [0, -4]], { fill: true }),
        curve([[0, 2], [-26, 6], [-28, 32], [0, 8]], { fill: true }), curve([[0, 2], [26, 6], [28, 32], [0, 8]], { fill: true }), line([[0, -16], [0, 22]]),
        curve([[0, -16], [-6, -30], [-12, -36]], { w: 0.6 }), curve([[0, -16], [6, -30], [12, -36]], { w: 0.6 })],
      idle: ms => ({ sx: 1 - 0.4 * Math.abs(Math.sin(ms / 160)), dy: 3 * Math.sin(ms / 600) }),
    },
    camera: {
      s: () => [line([[-44, -22], [44, -22], [44, 32], [-44, 32], [-44, -22]], { fill: true }), line([[-16, -22], [-10, -34], [10, -34], [16, -22]]),
        line(ovalPts(0, 5, 17, 17)), line(ovalPts(0, 5, 6, 6), { w: 0.7 }), line([[28, -12], [36, -12]], { w: 0.8 })],
      // a flash now and then
      more(ctx, ms) { const t = ms % 2600; if (t < 160) { ctx.save(); ctx.globalAlpha *= 1 - t / 160; ctx.lineWidth = 2.6; for (let k = 0; k < 6; k++) { const a = k * TAU / 6; ctx.beginPath(); ctx.moveTo(32 + 8 * Math.cos(a), -38 + 8 * Math.sin(a)); ctx.lineTo(32 + 16 * Math.cos(a), -38 + 16 * Math.sin(a)); ctx.stroke(); } ctx.restore(); } },
    },
    train: {
      s: () => [line([[-44, -12], [30, -12], [30, 24], [-44, 24], [-44, -12]], { fill: true }), line([[8, -12], [8, -36], [30, -36], [30, -12]]), line([[-32, -12], [-32, -30], [-22, -30], [-22, -12]]),
        line(ovalPts(-30, 30, 8, 8), { fill: true }), line(ovalPts(-4, 30, 8, 8), { fill: true }), line(ovalPts(20, 30, 8, 8), { fill: true })],
      idle: ms => ({ dy: -1.2 * Math.abs(Math.sin(ms / 120)) }),
      // smoke puffs from the chimney
      more(ctx, ms) { for (let j = 0; j < 3; j++) { const ph = (ms / 1400 + j / 3) % 1; ctx.save(); ctx.globalAlpha *= 1 - ph; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.arc(-27 - ph * 14, -36 - ph * 14, 3 + ph * 6, 0, TAU); ctx.stroke(); ctx.restore(); } },
    },
    city: {
      s: () => [line([[-48, 40], [-48, -4], [-32, -4], [-32, -24], [-18, -24], [-18, 10], [-6, 10], [-6, -40], [10, -40], [10, -6], [22, -6], [22, -22], [36, -22], [36, 4], [48, 4], [48, 40], [-48, 40]], { fill: true }),
        ...[[-26, -14], [-26, 2], [2, -30], [2, -16], [2, -2], [28, -12], [28, 2]].map(([x, y]) => line([[x - 2, y], [x + 2, y]], { w: 0.8 }))],
    },
    mirror: {
      s: () => [line(ovalPts(0, -8, 26, 34), { fill: true }), line([[0, 26], [0, 46]]), line([[-12, -26], [-18, -12]], { w: 0.7 }), line([[-6, -32], [-9, -26]], { w: 0.6 })],
      idle: ms => ({ rot: 0.06 * Math.sin(ms / 700) }),
    },
    pin: {
      s: () => [curve([[0, 46], [-12, 22], [-28, 0], [-28, -18], [-16, -40], [0, -44], [16, -40], [28, -18], [28, 0], [12, 22], [0, 46]], { fill: true }), line(ovalPts(0, -16, 9, 9), { w: 0.9 })],
      idle: ms => ({ dy: -4 * Math.abs(Math.sin(ms / 500)) }),
    },
    road: {
      s: () => [line([[-46, 44], [-8, -40]]), line([[46, 44], [8, -40]]), line([[0, 40], [0, 26]], { w: 0.9 }), line([[0, 12], [0, 2]], { w: 0.8 }), line([[0, -10], [0, -16]], { w: 0.7 }), line([[0, -26], [0, -29]], { w: 0.6 })],
    },
    up: { s: () => [line([[0, 42], [0, -40]]), line(headPts(0, -42, -Math.PI / 2, 22))], idle: ms => ({ dy: -6 * Math.abs(Math.sin(ms / 300)) }) },
    down: { s: () => [line([[0, -42], [0, 40]]), line(headPts(0, 42, Math.PI / 2, 22))], idle: ms => ({ dy: 6 * Math.abs(Math.sin(ms / 300)) }) },
    back: {
      s: () => [curve([[30, 40], [30, -4], ...ovalPts(8, -6, 22, 22, 0, -0.5, 10).slice(1), [-14, 18]]), line(headPts(-14, 22, Math.PI / 2, 16))],
      idle: ms => ({ rot: 0.08 * Math.sin(ms / 400) }),
    },
    away: { s: () => [curve([[-44, 10], [-20, -4], [6, 6], [36, -4]]), line(headPts(40, -5, -0.3, 18))], idle: ms => ({ dx: 6 * Math.abs(Math.sin(ms / 300)) }) },
  };
  const ARROWS = new Set(["up", "down", "back", "away"]);
  // Which words get which picture (a trailing * matches any ending).
  // Which words get which picture (a trailing * matches any ending): English, then Polish (its words take many
  // endings, so mostly stems; none that start other common words: ŚPIEW* before ŚPI, no ZABI* for ZABIERAĆ).
  const DOODLE_WORDS = {
    heart: "love, lover*, loving, loved, heart, hearts, kocha*, kocham, miłoś*, serc*, zakocha*",
    broken: "broken, heartbreak*, heartbroken, złaman*",
    flame: "fire, fires, burn*, flame*, blaze*, hot, ogień, ognia, ogniu, ogniem, płon*, gorąc*",
    snow: "ice, icy, cold, freez*, frozen, snow*, winter, śnieg*, zima, zimą, zimno, zimny, zimna, mróz, mroz*, lód, lodu",
    star: "star, stars, wish*, gwiazd*",
    dream: "dream*, daydream*, marzeni*, marzę, marzyć, marzysz, marzy, marzył*, sen, sny, snu, śnię, śnisz, śnić",
    moon: "moon, moonlight, night, nights, tonight, noc, nocy, nocą, noce, księżyc*",
    sun: "sun, sunshine, sunlight, summer, sunny, daylight, słońc*, lato, latem",
    rain: "rain*, storm*, deszcz*, burz*, ulew*",
    bolt: "thunder*, lightning, electric*, piorun*, błyskawic*, grzmot*",
    tear: "tears, tear, cry, cries, crying, cried, łzy, łza, łzami, łez, płacz*, płak*",
    coin: "money, cash, rich, dollar*, paid, pay, pieniądz*, pieniędz*, kasa, kasy, kasę, kasą, hajs*, bogat*",
    diamond: "diamond*, diament*, brylant*",
    crown: "king, kings, queen*, crown*, król, króla, królem, królow*, korona, koronę",
    note: "song, songs, sing, singing, sang, music, melody, radio, dance, dancing, piosenk*, śpiew*, muzyk*, tańcz*, taniec, tańca",
    phone: "phone*, call, calling, called, text, texting, telefon*, dzwoni*, dzwoń",
    car: "car, cars, drive, driving, drove, ride, riding, samochod*, samochód, auto, autem, jedziemy, jadę, jedź, jechać",
    house: "home, house, dom, domu, domem, domy, domach, domów",
    wave: "ocean*, sea, wave*, water, morze, morza, morzu, morzem, fala, fale, falami, woda, wody, wodzie, wodę",
    bird: "fly, flying, wings, bird*, lecę, lecimy, lecieć, latać, latam, frunąć, skrzydł*, ptak*, ptasz*",
    eye: "eye, eyes, oczy, oczu, oczami, oko",
    infinity: "forever, infinite*, eternal*, wieczno*, wiecznie, nieskończon*",
    grave: "dead, die, dying, died, grave*, kill*, śmierć, śmierci, umrze*, umiera*, umarł*, zabij*, zabić, zabił*, grób, grobu",
    sparkles: "glow*, sparkl*, shine*, shining, glitter*, shimmer*, twinkl*, bright*, gold*, blask*, lśni*, złot*, świeci, świecisz, błyszcz*",
    flower: "rose, roses, flower*, bloom*, róża, róże, róży, różę, kwiat*",
    key: "key, keys, klucz*",
    door: "door, doors, drzwi",
    plane: "plane, planes, airplane*, jet, jets, flight*, samolot*",
    rocket: "rocket*, space, spaceship*, galax*, planet*, universe, rakiet*, kosmos*, kosmicz*, galakty*, wszechświat*",
    ring: "ring, rings, wedding*, marry, married, pierścion*, obrączk*, ślub*",
    cup: "coffee, tea, kawa, kawy, kawę, kawka, kawkę, herbat*",
    glass: "wine, champagne, drink*, drunk, cheers, bottle*, wino, winem, szampan*, pijan*, pijemy, piję, pić, napij*, wódk*",
    lips: "kiss*, lips, usta, ust, ustami, całuj*, całus*, pocałun*, pocałuj*",
    smile: "smile*, smiling, happy, laugh*, uśmiech*, szczęśliw*, śmiej*, śmiech*",
    zzz: "sleep, sleeping, slept, asleep, sleepless, tired, spać, śpię, śpisz, śpi, śpimy, zasn*, zmęczon*, bezsenn*",
    cat: "cat, cats, kitten*, kitty, kot, kota, koty, kotek, kotku",
    butterfly: "butterfl*, motyl*",
    camera: "camera*, photo, photos, photograph*, picture, pictures, zdjęci*, aparat*, fotk*, fotograf*",
    train: "train, trains, station, pociąg*",
    city: "city, cities, town, downtown, streets, miast*, mieście, ulic*",
    road: "road, roads, highway*, freeway*, journey, travel*, trip, roadtrip, miles, droga, drogą, drogi, drodze, drogę, podróż*, autostrad*, szos*",
    mirror: "mirror*, reflection*, lustr*, odbici*",
    up: "up, rise, rising, high, higher, above, wysoko, wyżej",
    down: "down, fall, falling, fell, low, lower, below, spadam, spadać, spada*, nisko, upad*",
    back: "back, again, return*, rewind, wracam, wróć, wracaj*, wrócę, wrócić, powrót*, znowu, znów",
    away: "away, leave, leaving, gone, run, running, runaway, uciekam, uciekać, uciekn*, odejdź, odchodz*, odszed*, odeszł*",
  };
  const dwExact = new Map(), dwPrefix = [];
  for (const [kind, list] of Object.entries(DOODLE_WORDS)) for (const raw of list.split(",")) {
    const w = norm(raw);
    if (/\*\s*$/.test(raw)) dwPrefix.push([w, kind]); else dwExact.set(w, kind);
  }
  dwPrefix.sort((a, b) => b[0].length - a[0].length);
  const doodleOf = w => dwExact.get(w) || (dwPrefix.find(([p]) => w.startsWith(p)) || [])[1] || null;

  // Props: pictures that read the words. A weekday (a calendar with its day circled and an arrow to it), "weekend"
  // (Saturday and Sunday), a month (its page, a day circled), a time ("3 a.m.", "3am", "3:30 pm", "three o'clock",
  // "midnight", "noon": a clock whose hands spin round to it). With night words in the block, a moon beside them.
  const WEEKDAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"];
  // (no March or May: more often a verb than a month)
  const MONTHS = ["JANUARY", "FEBRUARY", "", "APRIL", "", "JUNE", "JULY", "AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER"];
  const NUMBERS = ["ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE", "TEN", "ELEVEN", "TWELVE"];
  const NIGHTISH = new Set(["NIGHT", "NIGHTS", "TONIGHT", "LATE", "MIDNIGHT", "MOON", "MOONLIGHT", "DARK", "NOC", "NOCY", "NOCĄ", "KSIĘŻYC", "CIEMNO", "CIEMNOŚĆ"]);
  // Polish days and months, as sung (a day after "w" or "we" takes another ending: w piątek, we wtorek, w sobotę), each
  // with its name to write on the calendar (the first); the calendar's initials in Polish then.
  const PL_DAYS = ["PONIEDZIAŁEK PONIEDZIAŁKU PONIEDZIAŁKI", "WTOREK WTORKU WTORKI", "ŚRODA ŚRODĘ ŚRODY ŚRODZIE", "CZWARTEK CZWARTKU CZWARTKI",
    "PIĄTEK PIĄTKU PIĄTKI", "SOBOTA SOBOTĘ SOBOTY SOBOCIE", "NIEDZIELA NIEDZIELĘ NIEDZIELI NIEDZIELE"].map(x => x.split(" "));
  const PL_MONTHS = ["STYCZEŃ STYCZNIA STYCZNIU", "LUTY LUTEGO LUTYM", "MARZEC MARCA MARCU", "KWIECIEŃ KWIETNIA KWIETNIU", "MAJ MAJA MAJU",
    "CZERWIEC CZERWCA CZERWCU", "LIPIEC LIPCA LIPCU", "SIERPIEŃ SIERPNIA SIERPNIU", "WRZESIEŃ WRZEŚNIA WRZEŚNIU", "PAŹDZIERNIK PAŹDZIERNIKA PAŹDZIERNIKU",
    "LISTOPAD LISTOPADA LISTOPADZIE", "GRUDZIEŃ GRUDNIA GRUDNIU"].map(x => x.split(" "));
  // Places, for a pin (Map's route ends at it): one word, or two ("new york"); "LA" and the like are left out (la la la).
  const PLACES = new Map(["Paris", "London", "Tokyo", "Berlin", "Rome", "Madrid", "Barcelona", "Amsterdam", "Prague", "Vienna", "Moscow", "Dubai",
    "Seoul", "Bali", "Ibiza", "Miami", "Vegas", "Hollywood", "California", "Texas", "Brooklyn", "Manhattan", "Chicago", "Atlanta", "Detroit",
    "Houston", "Memphis", "Nashville", "Hawaii", "Mexico", "Tokio", "Rio", "Warszawa", "Kraków", "Gdańsk", "Wrocław", "Poznań", "Łódź", "Sopot",
    "Zakopane", "Polska", "Ameryka", "America", "Italy", "Spain", "France", "Londyn", "Paryż", "Paryżu", "Berlinie", "Londynie", "Warszawie",
    "Warszawy", "Krakowie", "Krakowa", "Gdańsku", "Wrocławiu", "Poznaniu", "Łodzi", "Sopocie", "Polsce", "Ameryce", "Wiedeń", "Wiedniu", "Rzym", "Rzymie"]
    .map(x => [norm(x), x]));
  const PLACES2 = new Map(["New York", "Los Angeles", "Las Vegas", "San Francisco", "New Orleans", "Rio de"].map(x => [x.split(" ").map(norm).join(" "), x === "Rio de" ? "Rio" : x]));
  // a place's name as written on the map: the city itself ("w Warszawie" -> Warszawa)
  const PLACE_AS = { PARYŻU: "Paryż", BERLINIE: "Berlin", LONDYNIE: "Londyn", WARSZAWIE: "Warszawa", WARSZAWY: "Warszawa", KRAKOWIE: "Kraków", KRAKOWA: "Kraków",
    GDAŃSKU: "Gdańsk", WROCŁAWIU: "Wrocław", POZNANIU: "Poznań", ŁODZI: "Łódź", SOPOCIE: "Sopot", POLSCE: "Polska", AMERYCE: "Ameryka", WIEDNIU: "Wiedeń", RZYMIE: "Rzym" };
  function timeAt(N, toks, i) {
    const w = N[i], nx = N[i + 1] || "";
    if (w === "MIDNIGHT") return { h: 12, m: 0, label: "12:00", night: true };
    if (w === "NOON") return { h: 12, m: 0, label: "12:00", night: false };
    let h, m = 0, ap = "", own = false;
    const d = /^(\d{1,2})(\d{2})?(AM|PM)?$/.exec(w);
    if (d) {
      h = +d[1]; ap = d[3] || "";
      if (d[2]) { if (!toks[i].w.includes(":")) return null; m = +d[2]; own = true; }
    } else if (NUMBERS.includes(w)) h = NUMBERS.indexOf(w) + 1;
    else return null;
    if (!ap && !toks[i].brk && (nx === "AM" || nx === "PM")) ap = nx; // (not "the one, am I")
    const oclock = !toks[i].brk && nx === "OCLOCK";
    if (!ap && !oclock && !own) return null;
    if (m > 59 || h > (ap ? 12 : 23) || (ap && h < 1)) return null;
    const night = ap === "AM" ? h < 5 || h === 12 : ap === "PM" ? h >= 8 && h < 12 : h >= 20 || h < 5;
    const label = oclock && !ap ? `${h} o'clock` : `${h}:${String(m).padStart(2, "0")}${ap ? " " + ap : ""}`;
    return { h, m, label, night };
  }
  // A block's words -> what could be drawn: [{ i (the word), kind, prio (props 3, pictures 2, arrows 1), ... }].
  function doodlesIn(toks) {
    const N = toks.map(t => norm(t.w)), out = [];
    const night = N.some(w => NIGHTISH.has(w));
    N.forEach((w, i) => {
      const wd = WEEKDAYS.findIndex(x => w === x || w === x + "S");
      if (wd >= 0) return out.push({ i, kind: "cal", days: [wd], label: WEEKDAYS[wd], night, prio: 3 });
      const pd = PL_DAYS.findIndex(x => x.includes(w));
      if (pd >= 0) return out.push({ i, kind: "cal", days: [pd], label: PL_DAYS[pd][0], night, prio: 3, pl: true });
      const pm = PL_MONTHS.findIndex(x => x.includes(w));
      if (pm >= 0) return out.push({ i, kind: "cal", days: [], label: PL_MONTHS[pm][0], night, prio: 3, pl: true });
      if (w.startsWith("WEEKEND")) return out.push({ i, kind: "cal", days: [5, 6], label: "WEEKEND", night, prio: 3 });
      const mo = w ? MONTHS.indexOf(w) : -1;
      if (mo >= 0) return out.push({ i, kind: "cal", days: [], label: MONTHS[mo], night, prio: 3 });
      const two = !toks[i].brk && PLACES2.get(w + " " + (N[i + 1] || ""));
      if (two || PLACES.has(w)) return out.push({ i, kind: "pin", label: two || PLACE_AS[w] || PLACES.get(w), prio: 2 });
      const tm = timeAt(N, toks, i);
      if (tm) return out.push({ i, kind: "clock", ...tm, night: tm.night || night, prio: 3 });
      const k = doodleOf(w);
      if (k) out.push({ i, kind: k, prio: ARROWS.has(k) ? 1 : 2 });
    });
    return out;
  }
  const HAND = `"Ink Free", "Segoe Print", "Comic Sans MS", cursive`, MARK = "#FF4F5E";
  const CAL_X = c => -39 + 13 * c;
  // A prop's strokes (made once per doodle: they depend on its day, its time).
  function propStrokes(d) {
    const out = [];
    if (d.kind === "cal") {
      out.push(line([[-46, -34], [46, -34], [46, 44], [-46, 44], [-46, -34]], { fill: true }), line([[-46, -14], [46, -14]], { w: 0.8 }),
        line([[-26, -44], [-26, -26]], { w: 1.2 }), line([[26, -44], [26, -26]], { w: 1.2 }));
      for (const y of [16, 30]) for (let c = 0; c < 7; c++) out.push(line([[CAL_X(c) - 0.8, y], [CAL_X(c) + 0.8, y]], { w: 0.75 }));
      if (d.night) out.push(line(moved(MOON, 44, -50, 0.26), { fill: true }));
      // the day circled (a month: a day of it, by the seed), then the arrow to it
      let tx, ty;
      if (d.days.length) {
        for (const c of d.days) out.push(line(ovalPts(CAL_X(c), 14, 8.5, 22, -1.9, 1.12), { w: 1.1, mark: true }));
        tx = CAL_X(d.days[0]); ty = 40;
      } else {
        const c = d.seed % 7, y = d.seed % 2 ? 16 : 30;
        out.push(line(ovalPts(CAL_X(c), y, 7.5, 7.5, -1.9, 1.15), { w: 1.1, mark: true }));
        tx = CAL_X(c); ty = y + 10;
      }
      const dir = tx > 0 ? -1 : 1, from = [tx + dir * 30, 68];
      const arc = bez(from, [from[0], 54], [tx + dir * 12, ty + 12], [tx + dir * 2, ty]);
      const [a, b] = arc.slice(-2);
      out.push(line(arc, { w: 1.1, mark: true }), line(headPts(b[0], b[1], Math.atan2(b[1] - a[1], b[0] - a[0]), 11), { w: 1.1, mark: true }));
    } else if (d.kind === "clock") {
      out.push(line(ovalPts(0, 0, 40, 40), { fill: true }));
      for (let k = 0; k < 12; k++) { const a = k * TAU / 12, r0 = k % 3 ? 34 : 30; out.push(line([[r0 * Math.cos(a), r0 * Math.sin(a)], [38 * Math.cos(a), 38 * Math.sin(a)]], { w: k % 3 ? 0.6 : 0.9 })); }
      if (d.night) out.push(line(moved(MOON, 42, -44, 0.26), { fill: true }));
    }
    return out;
  }
  // How much room each takes round its middle (units): [left, top, right, bottom].
  const EXT = { cal: [-50, -62, 56, 72], clock: [-50, -56, 54, 66], car: [-70, -50, 50, 50] }, EXT_ICON = [-50, -50, 50, 50];
  const doodleExt = kind => EXT[kind] || EXT_ICON;

  // A doodle `d` ({ kind, x, y, k: px per unit, rot, t (when its word is sung), seed, color, ... }) at `ms`, gone
  // by `t1`; (ox, oy): how far the block has moved (a shake); fade: how much shows (the music's moves).
  function drawDoodle(ctx, d, ms, t1, ox = 0, oy = 0, fade = 1) {
    const age = ms - d.t;
    if (age < 0 || ms >= t1) return;
    const prop = d.kind === "cal" || d.kind === "clock", def = DOODLES[d.kind] || {};
    const strokes = d.strokes ??= prop ? propStrokes(d) : def.s();
    const total = d.total ??= strokes.reduce((a, s) => a + s.len, 0);
    // (drawn in by the time 45% of its time on screen has gone)
    const dur = Math.max(300, Math.min(prop ? 1300 : 750, 0.45 * (t1 - d.t))), p = clamp01(age / dur);
    const idle = (def.idle && def.idle(ms + d.seed % 5000)) || {};
    const m = ctx.getTransform(), dev = Math.hypot(m.a, m.b) * d.k;
    ctx.save();
    ctx.globalAlpha *= fade * Math.min(1, age / 120, (t1 - ms) / 280);
    ctx.translate(d.x + ox, d.y + oy);
    ctx.rotate(d.rot + (idle.rot || 0));
    ctx.scale(d.k * (0.7 + 0.3 * easeBack(age / 280)) * (idle.sc ?? 1), d.k * (0.7 + 0.3 * easeBack(age / 280)) * (idle.sc ?? 1));
    if (idle.sx != null || idle.sy != null) { const py = idle.oy || 0; ctx.translate(0, py); ctx.scale(idle.sx ?? 1, idle.sy ?? 1); ctx.translate(0, -py); }
    ctx.translate(idle.dx || 0, idle.dy || 0);
    ctx.lineCap = ctx.lineJoin = "round"; ctx.setLineDash([]);
    ctx.strokeStyle = ctx.fillStyle = d.color;
    ctx.shadowColor = "rgba(0,0,0,0.55)"; ctx.shadowBlur = 5 * dev;
    // drawn frame by frame: the wobble changes 7 times a second
    const boil = Math.floor(ms / 140), wob = (i, k) => 0.8 * Math.sin(i * 0.9 + (boil + d.seed % 97) * (k ? 3.1 : 1.7) + k);
    let left = p * total;
    for (const s of strokes) {
      if (left <= 0) break;
      const upto = Math.min(s.len, left);
      left -= s.len;
      ctx.lineWidth = 4.6 * s.w;
      ctx.strokeStyle = ctx.fillStyle = s.mark ? MARK : d.color;
      ctx.beginPath();
      let run = 0;
      for (let i = 0; i < s.p.length; i++) {
        const [x, y] = s.p[i];
        if (i) { const [px, py] = s.p[i - 1], seg = Math.hypot(x - px, y - py); if (run + seg > upto) { const f = (upto - run) / seg; ctx.lineTo(px + (x - px) * f + wob(i, 0), py + (y - py) * f + wob(i, 1)); break; } run += seg; }
        i ? ctx.lineTo(x + wob(i, 0), y + wob(i, 1)) : ctx.moveTo(x + wob(i, 0), y + wob(i, 1));
      }
      ctx.stroke();
      if (s.fill && p >= 1) {
        ctx.save(); ctx.shadowBlur = 0; ctx.globalAlpha *= 0.22 * clamp01((age - dur) / 300); ctx.fill(); ctx.restore();
      }
    }
    ctx.shadowBlur = 3 * dev; ctx.strokeStyle = ctx.fillStyle = d.color;
    if (def.more && p >= 1) { ctx.lineWidth = 3.4; def.more(ctx, ms + d.seed % 5000); }
    if (d.kind === "cal") {
      ctx.globalAlpha *= clamp01((p - 0.3) / 0.25);
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.font = `bold 15px ${HAND}`;
      const w = ctx.measureText(d.label).width;
      if (w > 84) ctx.font = `bold ${Math.floor(15 * 84 / w)}px ${HAND}`;
      ctx.fillText(d.label, 0, -24);
      ctx.font = `10px ${HAND}`;
      (d.pl ? "PWŚCPSN" : "MTWTFSS").split("").forEach((ch, c) => ctx.fillText(ch, CAL_X(c), 2));
    } else if (d.kind === "clock") {
      // the hands spin round to the time sung, then tick
      const e = easeBack(clamp01((age - 250) / 1300)), tick = Math.floor(ms / 1000) % 60;
      const ha = ((d.h % 12) + d.m / 60) / 12 * TAU - Math.PI / 2 - (1 - e) * TAU / 4;
      const ma = d.m / 60 * TAU - Math.PI / 2 - (1 - e) * TAU * 2;
      const sa = tick / 60 * TAU - Math.PI / 2;
      ctx.globalAlpha *= clamp01(age / 400);
      ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(20 * Math.cos(ha), 20 * Math.sin(ha)); ctx.stroke();
      ctx.lineWidth = 3.4; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(31 * Math.cos(ma), 31 * Math.sin(ma)); ctx.stroke();
      if (p >= 1) { ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(33 * Math.cos(sa), 33 * Math.sin(sa)); ctx.stroke(); }
      ctx.beginPath(); ctx.arc(0, 0, 3.5, 0, TAU); ctx.fill();
      ctx.globalAlpha *= clamp01((p - 0.5) / 0.3);
      ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.font = `bold 14px ${HAND}`;
      ctx.fillText(d.label, 0, 56);
    }
    ctx.restore();
  }

  // What a block can draw: its doodles, props first, then pictures, then arrows (the commonest words), a kind once (a
  // broken heart says "heart" already), at most `most`.
  // ok: the kinds the song still lets it draw (pictureBudget), or null for any.
  function doodlePick(toks, most, ok = null) {
    const found = doodlesIn(toks).filter(f => !ok || ok.has(f.kind)), seen = new Set();
    if (found.some(f => f.kind === "broken")) seen.add("heart");
    return found.sort((a, b) => b.prio - a.prio || a.i - b.i).filter(f => !seen.has(f.kind) && seen.add(f.kind)).slice(0, most);
  }
  // A doodle as an item of a style's layout (`pic`): its ink is its box, so the engine's fit keeps it in the area as it
  // does the words; it comes in with its word and is drawn by the style's paint (paintPic). size: px for 100 units.
  const picItem = (f, word, cx, cy, size, rnd, px) => ({ word, text: "", cx, cy, px, rot: (rnd() - 0.5) * 0.25, tinted: true,
    pic: { ...f, x: 0, y: 0, k: size / 100, rot: 0, seed: Math.floor(rnd() * 1e6) } });
  // (lettersOnly's pass, for a glow or a ghost of the letters: it puts fillText on the context itself; no pictures or pen
  // marks in it)
  const lettersPass = ctx => Object.prototype.hasOwnProperty.call(ctx, "fillText");
  function paintPic(ctx, it, look, color, st) {
    if (lettersPass(ctx)) return;
    const d = it.pic;
    d.t = it.t;
    // in the line's tint, lighter (a thin line in the tint itself reads as dim), or its keyword's colour
    d.color = look.plain && it.tinted && isHex(st.colors.accent) ? mixHex(st.colors.accent, WHITE, 0.3) : isHex(color) ? color : WHITE;
    // (gone with the block: in a music break it stays as long as the words do)
    drawDoodle(ctx, d, look.now ?? it.t, st.brk ? Math.max(st.t1, st.brk.be) : st.t1);
  }
  // A pen mark under or round a word (Notebook's), drawn on once it is written: a wavy underline in the tint, or a loop
  // round it in the marker's red.
  function scribble(ctx, it, look, st) {
    if (lettersPass(ctx)) return;
    const p = clamp01(((look.now ?? it.t) - it.t - 280) / 380);
    if (p <= 0) return;
    const [l, t, r, b] = it.ink, px = it.px, ph = (it.word || 0) * 1.7;
    const pts = it.mark === "circle" ? ovalPts((l + r) / 2, (t + b) / 2, (r - l) / 2 + px * 0.22, (b - t) / 2 + px * 0.2, -2.2, 1.1, 40)
      : Array.from({ length: 17 }, (_, i) => [l - px * 0.05 + (r - l + px * 0.1) * i / 16, b + px * 0.14 + px * 0.03 * Math.sin(i * 1.3 + ph)]);
    const upto = p * (pts.length - 1), n = Math.floor(upto);
    ctx.save();
    ctx.lineCap = ctx.lineJoin = "round"; ctx.setLineDash([]);
    ctx.strokeStyle = it.mark === "circle" ? MARK : isHex(st.colors.accent) ? mixHex(st.colors.accent, WHITE, 0.25) : WHITE;
    ctx.lineWidth = px * 0.05; ctx.shadowColor = "rgba(0,0,0,0.5)"; ctx.shadowBlur = px * 0.08; ctx.shadowOffsetY = 0;
    ctx.beginPath(); ctx.moveTo(...pts[0]);
    for (let i = 1; i <= n; i++) ctx.lineTo(...pts[i]);
    if (n < pts.length - 1) { const [x0, y0] = pts[n], [x1, y1] = pts[n + 1], f = upto - n; ctx.lineTo(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f); }
    ctx.stroke();
    ctx.restore();
  }

  // Notebook: the line handwritten in lower case, as notes on a page: rows from the left, each word a little off the
  // line and turned, written on from the left. The words it has a picture for (doodlePick: two, one in a line under 4
  // words) get it drawn in the margin beside their row as they are sung (the margin nearer the word, the other if the
  // first picture has it), the word underlined to tie them; a line without one gets the word that stands out (shouted, the hook, else
  // its longest) underlined or circled, most of the time. Leans to blocks with pictures (`doodle`: leanOf, castOf).
  styles.notebook = {
    kind: "line", energy: "calm", most: 14, font: HAND, beatHollow: false, doodle: true,
    layout(L) {
      const n = L.words.length, rows = L.rowsOf(0, n, 3, 15).map(r => ({ ...r, f: 1 }));
      const items = L.placeRows(rows, L.base, "left");
      // lower case, packed again along each row (narrower than the capitals placeRows measured)
      const byRow = new Map();
      for (const it of items) (byRow.get(it.row) || byRow.set(it.row, []).get(it.row)).push(it);
      for (const row of byRow.values()) {
        let x = Math.min(...row.map(it => it.cx - it.w / 2));
        for (const it of row) {
          it.key = it.text; it.text = it.text.toLocaleLowerCase();
          const w = L.width(it.text, it.px, it.font, it.weight), cx = x + w / 2;
          it.cy += (cx - it.cx) * Math.tan(it.rot || 0); // (a tag row keeps its slope)
          it.cx = cx; it.w = w;
          x += w + L.width(" ", it.px, it.font, it.weight);
        }
      }
      for (const it of items) { it.rot = (it.rot || 0) + (L.rnd() - 0.5) * 5 * DEG; it.cy += (L.rnd() - 0.5) * it.px * 0.1; it.color = "main"; }
      const x0 = Math.min(...items.map(it => it.cx - it.w / 2)), x1 = Math.max(...items.map(it => it.cx + it.w / 2));
      const picks = doodlePick(L.marks, n >= 4 ? 2 : 1, L.kinds).filter(f => items.some(it => it.word === f.i));
      const sides = [];
      picks.forEach(f => {
        const it = items.find(x => x.word === f.i), prop = f.kind === "cal" || f.kind === "clock";
        const size = it.px * (prop ? 2.1 : 1.45), e = doodleExt(f.kind), kk = size / 100;
        // the margin nearer its word, unless the other picture has it
        let right = it.cx >= (x0 + x1) / 2;
        if (sides.includes(right)) right = !right;
        sides.push(right);
        const cx = right ? x1 + it.px * 0.35 - e[0] * kk : x0 - it.px * 0.35 - e[2] * kk;
        items.push(picItem(f, f.i, cx, it.cy - (e[1] + e[3]) / 2 * kk, size, L.rnd, it.px));
        it.mark = "under";
      });
      if (!picks.length && n >= 2 && L.rnd() < 0.75) {
        let best = -1, most = 0;
        for (let i = 0; i < n; i++) {
          const tk = L.marks[i], s = tk.aside ? 0 : (tk.bang ? 100 : 0) + (tk.hook ? 50 : 0) + (L.words[i].length >= 3 ? L.words[i].length : 0);
          if (s > most) { most = s; best = i; }
        }
        const it = items.find(x => x.word === best);
        if (it) it.mark = L.marks[best].bang || L.rnd() < 0.4 ? "circle" : "under";
      }
      return { items, tilt: (L.rnd() - 0.5) * 5 * DEG, zoom: 0.025 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0) return null;
      if (it.pic) return { now: ms, pad: it.pic.k * 14 };
      return { now: ms, reveal: easeOut(age / 320), alpha: Math.min(1, age / 60), pad: it.px * 0.45 };
    },
    paint(ctx, it, look, color, st) {
      if (it.pic) return paintPic(ctx, it, look, color, st);
      const [l] = it.ink;
      ctx.save();
      if (look.reveal < 1) { ctx.beginPath(); ctx.rect(l - it.px, -it.px * 2, (it.ink[2] - l + it.px) * look.reveal + it.px * 0.1, it.px * 4); ctx.clip(); }
      heavy(ctx, look, color, it.text);
      ctx.fillStyle = ctx.strokeStyle = color; ctx.lineWidth = it.px * 0.025; ctx.lineJoin = "round";
      ctx.fillText(it.text, 0, 0); ctx.strokeText(it.text, 0, 0);
      ctx.restore();
      if (it.mark) scribble(ctx, it, look, st);
    },
  };

  // Rebus: the line as a picture puzzle. The words it has a picture for (the block's first two kinds, doodlePick; up
  // to 4 words) are drawn instead of written, big, in the tint, each with its word small under it (a calendar or a
  // clock says it itself, and a clock takes the "a.m." after its number); the other words in a heavy rounded sans
  // around them, popping in as they are sung. Only for a block with a picture (`needs`: 2, a prop or a picture, not
  // an arrow alone), and only now and then: a `guest` isn't dealt like the other styles, planOf's guestPass gives it
  // a block it suits at times, so it stays a moment and not a habit.
  styles.rebus = {
    // (roomy: where its pictures leave the words small in a flat or small area, the block goes to another style)
    kind: "line", energy: "mid", most: 12, needs: 2, guest: true, roomy: true, font: ROUND, weight: "bold", beatHollow: false,
    layout(L) {
      const n = L.words.length, px = L.base * 1.05, N = L.words.map(norm);
      const kinds = new Set(doodlePick(L.marks, 2, L.kinds).map(f => f.kind));
      const pics = new Map(doodlesIn(L.marks).filter(f => kinds.has(f.kind)).slice(0, 4).map(f => [f.i, f]));
      const hide = new Set();
      for (const [i, f] of pics) if (f.kind === "clock" && /^\d+$|^[A-Z]+$/.test(N[i]) && !L.marks[i].brk && /^(AM|PM|OCLOCK)$/.test(N[i + 1] || "")) hide.add(i + 1);
      const sp = L.width(" ", px), rows = [];
      for (const r of L.rowsOf(0, n, 3, 14)) {
        const us = [];
        for (let i = r.from; i < r.to; i++) {
          if (hide.has(i)) continue;
          const f = pics.get(i);
          if (f) {
            const prop = f.kind === "cal" || f.kind === "clock", size = px * (prop ? 2.3 : 1.9), e = doodleExt(f.kind), k = size / 100;
            const hh = (e[3] - e[1]) / 2 * k, lw = prop ? 0 : L.width(L.words[i], px * 0.34);
            us.push({ i, f, size, e, k, hh, w: Math.max((e[2] - e[0]) * k, lw), up: hh, down: hh + (prop ? 0 : px * 0.5), gap: sp * 1.3 });
          } else us.push({ i, w: L.width(L.words[i], px), up: px * 0.45, down: px * 0.45, gap: sp });
        }
        if (!us.length) continue;
        rows.push({ us, w: us.reduce((a, u, j) => a + u.w + (j ? Math.max(u.gap, us[j - 1].gap) : 0), 0), up: Math.max(...us.map(u => u.up)), down: Math.max(...us.map(u => u.down)) });
      }
      const total = rows.reduce((a, r) => a + r.up + r.down, 0) + px * 0.12 * (rows.length - 1);
      const items = [];
      let y = -total / 2;
      for (const r of rows) {
        y += r.up;
        let x = -r.w / 2;
        r.us.forEach((u, j) => {
          if (j) x += Math.max(u.gap, r.us[j - 1].gap);
          const cx = x + u.w / 2;
          if (u.f) {
            items.push(picItem(u.f, u.i, cx - (u.e[0] + u.e[2]) / 2 * u.k, y - (u.e[1] + u.e[3]) / 2 * u.k, u.size, L.rnd, px));
            if (u.down > u.hh) items.push({ word: u.i, text: L.words[u.i], cx, cy: y + u.hh + px * 0.25, px: px * 0.34, color: "accent", label: true });
          } else items.push({ word: u.i, text: L.words[u.i], cx, cy: y, px, rot: (L.rnd() - 0.5) * 4 * DEG, color: "main" });
          x += u.w;
        });
        y += r.down + px * 0.12;
      }
      return { items, tilt: (L.rnd() - 0.5) * 4 * DEG, zoom: 0.04 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0) return null;
      if (it.pic) return { now: ms, pad: it.pic.k * 14 };
      if (it.label) { const a = age - 450; return a < 0 ? null : { alpha: Math.min(1, a / 200), dy: -(1 - easeOut(a / 260)) * it.px * 0.8, pad: it.px * 0.2 }; }
      return { sc: 0.55 + 0.45 * easeBack(age / 260), alpha: Math.min(1, age / 70), pad: it.px * 0.12 };
    },
    paint(ctx, it, look, color, st) {
      if (it.pic) return paintPic(ctx, it, look, color, st);
      face(ctx, it, look, color);
    },
  };

  // Weather: the line plain and clear, and the weather its words bring over the whole area: rain falling when it
  // sings of rain, snow drifting, embers rising from a fire, hearts floating up for love, stars coming out at night,
  // the sun's rays, petals, coins, notes, birds crossing... coming in as the word is sung and gone with the block.
  // A guest, for a block with weather to bring (`draws`), like Rebus.
  const SKY = {
    rain: "rain", tear: "drizzle", bolt: "storm", snow: "snow", flame: "embers", heart: "hearts", star: "stars", moon: "night", sun: "sun",
    sparkles: "glitter", diamond: "glitter", flower: "petals", coin: "coins", note: "notes", bird: "birds", butterfly: "butterflies", wave: "bubbles",
    dream: "clouds", zzz: "zzz",
  };
  const SKY_COLOR = { rain: "#9EC9FF", drizzle: "#9EC9FF", storm: "#B8C8FF", snow: "#FFFFFF", embers: "#FFA046", hearts: "#FF6B9A", stars: "#FFF6D8",
    night: "#FFF6D8", sun: "#FFD36E", glitter: "#FFF1B8", petals: "#FFA8C8", coins: "#FFD24A", notes: "#FFFFFF", birds: "#FFFFFF", butterflies: "#FFC3F0",
    bubbles: "#AEE6FF", clouds: "#FFFFFF", zzz: "#D6D2FF" };
  const fract = v => v - Math.floor(v);
  // (a number 0-1 for particle j, its n-th property: the same every frame, so a moment drawn again looks the same)
  const rnd01 = (seed, j, n) => fract(Math.sin(seed * 0.0131 + j * 127.1 + n * 311.7) * 43758.5453);
  function drawSky(ctx, sky, W, H, ms, k, seed) {
    const col = SKY_COLOR[sky] || WHITE, u = Math.max(Math.min(W, H) / 28, Math.hypot(W, H) / 95), h = (j, n) => rnd01(seed, j, n);
    // how many of them show: they come in one by one as k grows
    const on = j => clamp01((k - h(j, 9) * 0.6) / 0.4);
    ctx.save();
    ctx.lineCap = ctx.lineJoin = "round"; ctx.strokeStyle = ctx.fillStyle = col; ctx.shadowColor = col;
    const g0 = ctx.globalAlpha;
    const each = (n, f) => { for (let j = 0; j < n; j++) { const a = on(j); if (a <= 0) continue; ctx.globalAlpha = g0 * a; f(j); } };
    // falling (v: area heights a second), with a sway; rising when v < 0
    const fall = (j, v, sway = 0, m = 0.1) => {
      const span = H * (1 + 2 * m), y = ((h(j, 2) * span + ms / 1000 * v * H * (0.7 + 0.6 * h(j, 3))) % span + span) % span - H * m;
      const x = (h(j, 1) * W * 1.1 - W * 0.05) + sway * u * Math.sin(ms / (700 + 500 * h(j, 4)) + j);
      return v < 0 ? [x, H - y] : [x, y];
    };
    switch (sky) {
      case "rain": case "drizzle": case "storm": {
        const n = sky === "drizzle" ? 26 : sky === "storm" ? 80 : 60, len = u * (sky === "drizzle" ? 0.9 : 1.6);
        ctx.lineWidth = u * 0.09;
        each(n, j => {
          const [x0, y] = fall(j, sky === "drizzle" ? 0.55 : 1.4), x = ((x0 - y * 0.22) % W + W) % W;
          ctx.globalAlpha *= 0.5 + 0.35 * h(j, 5);
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - len * 0.22, y + len); ctx.stroke();
        });
        if (sky === "storm") {
          // lightning now and then: the area flashes and a bolt cracks down
          const T = 3400, n0 = Math.floor((ms + seed % T) / T), t = (ms + seed % T) % T;
          if (t < 260) {
            ctx.globalAlpha = g0 * k * 0.22 * (1 - t / 260); ctx.fillStyle = "#DDE6FF"; ctx.fillRect(0, 0, W, H);
            ctx.globalAlpha = g0 * k * (1 - t / 260); ctx.strokeStyle = WHITE; ctx.lineWidth = u * 0.22; ctx.shadowBlur = u * 1.5;
            let x = W * (0.2 + 0.6 * rnd01(seed, n0, 7)), y = 0;
            ctx.beginPath(); ctx.moveTo(x, y);
            for (let s = 1; s <= 7; s++) { x += (rnd01(seed, n0 * 9 + s, 8) - 0.5) * u * 4; y = H * 0.65 * s / 7; ctx.lineTo(x, y); }
            ctx.stroke();
          }
        }
        break;
      }
      case "snow":
        each(55, j => {
          const [x, y] = fall(j, 0.09, 1.6), r = u * (0.12 + 0.24 * h(j, 5));
          ctx.globalAlpha *= 0.65 + 0.35 * h(j, 6); ctx.shadowBlur = u * 0.4;
          if (r < u * 0.22) { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); return; }
          ctx.lineWidth = u * 0.05;
          const a0 = ms / 3000 + j;
          for (let q = 0; q < 3; q++) { const a = a0 + q * Math.PI / 3; ctx.beginPath(); ctx.moveTo(x - r * 1.6 * Math.cos(a), y - r * 1.6 * Math.sin(a)); ctx.lineTo(x + r * 1.6 * Math.cos(a), y + r * 1.6 * Math.sin(a)); ctx.stroke(); }
        });
        break;
      case "embers":
        ctx.shadowBlur = u * 0.8;
        each(55, j => {
          const [x, y] = fall(j, -0.22, 1.2, 0.02), hi = 1 - y / H;
          ctx.globalAlpha *= clamp01(1.3 - hi * 1.2) * (0.7 + 0.3 * Math.sin(ms / 90 + j * 3));
          ctx.fillStyle = ctx.shadowColor = hi > 0.5 ? "#FF5E3A" : col;
          ctx.beginPath(); ctx.arc(x, y, u * (0.1 + 0.14 * h(j, 5)), 0, TAU); ctx.fill();
        });
        break;
      case "hearts": case "notes": case "zzz": case "bubbles":
        each(sky === "bubbles" ? 30 : 16, j => {
          const [x, y] = fall(j, sky === "bubbles" ? -0.12 : -0.08, 1.4, 0.08), r = u * (sky === "bubbles" ? 0.4 + 0.4 * h(j, 5) : 0.55 + 0.45 * h(j, 5));
          ctx.globalAlpha *= 0.6 + 0.3 * h(j, 6);
          ctx.save(); ctx.translate(x, y); ctx.rotate(0.3 * Math.sin(ms / 800 + j));
          if (sky === "hearts") { ctx.scale(r / 44, r / 44); ctx.beginPath(); HEART.forEach(([px, py], i) => i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)); ctx.globalAlpha *= 0.6; ctx.fill(); ctx.globalAlpha /= 0.6; ctx.lineWidth = 4; ctx.stroke(); }
          else if (sky === "bubbles") { ctx.lineWidth = u * 0.05; ctx.beginPath(); ctx.arc(0, 0, r * 0.5, 0, TAU); ctx.stroke(); ctx.beginPath(); ctx.arc(-r * 0.18, -r * 0.18, r * 0.1, 0, TAU); ctx.fill(); }
          else { ctx.font = `bold ${Math.round(r * 2.6)}px ${sky === "zzz" ? HAND : UI}`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(sky === "zzz" ? "z" : j % 2 ? "♪" : "♫", 0, 0); }
          ctx.restore();
        });
        break;
      case "stars": case "night": case "glitter": {
        const n = sky === "glitter" ? 34 : 48;
        each(n, j => {
          const x = h(j, 1) * W, y = h(j, 2) * H * (sky === "glitter" ? 1 : 0.85), life = 2600 + 2000 * h(j, 3), t = (ms + h(j, 4) * life) % life;
          const tw = sky === "glitter" ? Math.sin(Math.PI * t / life) : 0.55 + 0.45 * Math.sin(ms / (300 + 400 * h(j, 5)) + j);
          ctx.globalAlpha *= tw * (0.55 + 0.45 * h(j, 6));
          const r = u * (0.06 + 0.13 * h(j, 7)) * (sky === "glitter" ? 2.2 : 1);
          ctx.shadowBlur = r * 4;
          if (r > u * 0.13) { ctx.beginPath(); sparklePts(x, y, r * 2.2).forEach(([px, py], i) => i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)); ctx.fill(); }
          else { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); }
        });
        if (sky === "night") {
          // a shooting star now and then
          const T = 5200, n0 = Math.floor((ms + seed % T) / T), t = (ms + seed % T) % T;
          if (t < 900) {
            const p = t / 900, x0 = W * (0.15 + 0.5 * rnd01(seed, n0, 3)), y0 = H * 0.1 * (1 + rnd01(seed, n0, 4)), dx = W * 0.35, dy = H * 0.25;
            const x = x0 + dx * p, y = y0 + dy * p, grd = ctx.createLinearGradient(x - dx * 0.25, y - dy * 0.25, x, y);
            grd.addColorStop(0, "rgba(255,255,255,0)"); grd.addColorStop(1, col);
            ctx.globalAlpha = g0 * k * Math.sin(Math.PI * p); ctx.strokeStyle = grd; ctx.lineWidth = u * 0.1; ctx.shadowBlur = u * 0.6;
            ctx.beginPath(); ctx.moveTo(x - dx * 0.25, y - dy * 0.25); ctx.lineTo(x, y); ctx.stroke();
          }
        }
        break;
      }
      case "sun": {
        // rays turning slowly from a top corner, and a warm glow; dust in the light
        const cx = seed % 2 ? W * 0.92 : W * 0.08, cy = -H * 0.08, R = Math.hypot(W, H);
        const grd = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.6);
        grd.addColorStop(0, "rgba(255,214,120,0.35)"); grd.addColorStop(1, "rgba(255,214,120,0)");
        ctx.globalAlpha = g0 * k; ctx.fillStyle = grd; ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = col;
        for (let q = 0; q < 9; q++) {
          const a = Math.PI / 2 + (q - 4) * 0.2 + 0.05 * Math.sin(ms / 3000 + q) + (seed % 2 ? 0.25 : -0.25);
          ctx.globalAlpha = g0 * k * (0.06 + 0.04 * Math.sin(ms / 900 + q * 2));
          ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + R * Math.cos(a - 0.04), cy + R * Math.sin(a - 0.04)); ctx.lineTo(cx + R * Math.cos(a + 0.04), cy + R * Math.sin(a + 0.04)); ctx.fill();
        }
        each(24, j => { const [x, y] = fall(j, 0.03, 2.5); ctx.globalAlpha *= 0.3 + 0.3 * Math.sin(ms / 500 + j); ctx.beginPath(); ctx.arc(x, y, u * 0.06, 0, TAU); ctx.fill(); });
        break;
      }
      case "petals": case "coins":
        each(sky === "coins" ? 20 : 26, j => {
          const [x, y] = fall(j, sky === "coins" ? 0.35 : 0.12, sky === "coins" ? 0.3 : 2), r = u * (0.4 + 0.25 * h(j, 5)), spin = Math.cos(ms / (300 + 300 * h(j, 6)) + j);
          ctx.globalAlpha *= 0.7 + 0.3 * h(j, 7);
          ctx.save(); ctx.translate(x, y); ctx.rotate(sky === "coins" ? 0 : ms / 1400 + j);
          ctx.scale(Math.max(0.12, Math.abs(spin)), 1);
          ctx.beginPath();
          if (sky === "coins") { ctx.arc(0, 0, r, 0, TAU); ctx.fill(); ctx.globalAlpha *= 0.6; ctx.strokeStyle = "#B8860B"; ctx.lineWidth = r * 0.18; ctx.beginPath(); ctx.arc(0, 0, r * 0.62, 0, TAU); ctx.stroke(); }
          else { ctx.ellipse(0, 0, r * 0.55, r, 0, 0, TAU); ctx.fill(); }
          ctx.restore();
        });
        break;
      case "birds": case "butterflies":
        each(sky === "birds" ? 6 : 7, j => {
          const v = sky === "birds" ? 0.09 : 0.05, span = W * 1.3, x = ((h(j, 1) * span + ms / 1000 * v * W * (0.8 + 0.4 * h(j, 2))) % span) - W * 0.15;
          const y = H * (0.1 + 0.55 * h(j, 3)) + u * 1.2 * Math.sin(ms / (900 + 400 * h(j, 4)) + j), r = u * (1 + 0.6 * h(j, 5)), flap = Math.sin(ms / (sky === "birds" ? 130 : 90) + j * 2);
          ctx.globalAlpha *= 0.8;
          ctx.save(); ctx.translate(x, y);
          if (sky === "birds") { ctx.lineWidth = u * 0.13; ctx.beginPath(); ctx.moveTo(-r, -r * 0.4 * flap); ctx.quadraticCurveTo(-r * 0.4, -r * 0.5 * flap - r * 0.2, 0, 0); ctx.quadraticCurveTo(r * 0.4, -r * 0.5 * flap - r * 0.2, r, -r * 0.4 * flap); ctx.stroke(); }
          else { ctx.scale(0.25 + 0.75 * Math.abs(flap), 1); ctx.beginPath(); ctx.ellipse(-r * 0.45, -r * 0.2, r * 0.45, r * 0.35, -0.5, 0, TAU); ctx.ellipse(r * 0.45, -r * 0.2, r * 0.45, r * 0.35, 0.5, 0, TAU); ctx.fill(); }
          ctx.restore();
        });
        break;
      case "clouds":
        each(5, j => {
          const span = W * 1.6, x = ((h(j, 1) * span + ms / 1000 * W * 0.02 * (0.6 + 0.8 * h(j, 2))) % span) - W * 0.3, y = H * (0.08 + 0.7 * h(j, 3)), r = u * (3 + 3 * h(j, 4));
          ctx.globalAlpha *= 0.16; ctx.save(); ctx.translate(x, y); ctx.scale(r / 44, r / 44);
          ctx.beginPath(); rounded(CLOUD).forEach(([px, py], i) => i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)); ctx.fill(); ctx.restore();
        });
        break;
    }
    ctx.restore();
  }
  styles.weather = {
    kind: "line", energy: "calm", most: 14, needs: 2, guest: true, font: UI, weight: "600", beatHollow: false,
    draws: new Set(Object.keys(SKY)),
    layout(L) {
      const out = phraseLayout(L), items = out.items;
      const picks = doodlePick(L.marks, 2, L.kinds).filter(f => SKY[f.kind]);
      // (the sky goes first: drawn behind the words)
      const skies = [], seen = new Set();
      for (const it of items) it.color = "main";
      for (const f of picks) {
        const sky = SKY[f.kind], it = items.find(x => x.word === f.i);
        if (!it || seen.has(sky)) continue;
        seen.add(sky);
        it.color = "accent"; it.weatherWord = true;
        skies.push({ word: f.i, text: "", cx: it.cx, cy: it.cy, px: it.px, rot: 0, box: [0, 0, 0, 0], sky, seed: Math.floor(L.rnd() * 1e6) });
      }
      return { items: [...skies, ...items], tilt: 0, zoom: 0.02 };
    },
    animate(it, ms) {
      const age = ms - it.t;
      if (age < 0) return null;
      if (it.sky) return { now: ms };
      return { alpha: Math.min(1, age / 260), dy: -(1 - easeOut(age / 500)) * it.px * 0.18, glow: it.weatherWord ? "tint" : undefined, pad: it.px * 0.3 };
    },
    paint(ctx, it, look, color, st) {
      if (!it.sky) return face(ctx, it, look, color);
      if (lettersPass(ctx) || !st.screen) return;
      const end = st.brk ? Math.max(st.t1, st.brk.be) : st.t1, ms = look.now;
      const k = Math.min(1, (ms - it.t) / 900, Math.max(0, (end - ms) / 700));
      if (k <= 0) return;
      ctx.save();
      ctx.setTransform(st.screen.m); ctx.shadowColor = "transparent"; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
      drawSky(ctx, it.sky, st.screen.W, st.screen.H, ms, k, it.seed);
      ctx.restore();
    },
  };

  // Map: the line, and under it the way it travels, drawn on as a dotted route on a map: from a start ring to a pin
  // (with the place's name, when it sings one: "Paris", "w Warszawie"), else an X. A car drives along it for
  // "drive", a plane flies it for "fly", a train for "train"; "back" goes out and comes round again. A guest, for a
  // block with somewhere to go (`draws`).
  const MAP_FONT = `Georgia, "Times New Roman", serif`;
  styles.map = {
    kind: "line", energy: "mid", most: 12, needs: 1, guest: true, roomy: true, font: MAP_FONT, weight: "bold", beatHollow: false,
    draws: new Set(["car", "plane", "train", "bird", "rocket", "away", "back", "pin", "road", "city", "house"]),
    layout(L) {
      const n = L.words.length, rows = L.rowsOf(0, n, 3, 12).map(r => ({ ...r, f: 1 }));
      const items = L.placeRows(rows, L.base * 0.9, "center");
      for (const it of items) { it.rot = (L.rnd() - 0.5) * 2 * DEG; it.color = "main"; }
      const found = doodlesIn(L.marks).filter(f => !L.kinds || L.kinds.has(f.kind));
      const by = kinds => found.find(f => kinds.includes(f.kind));
      const go = by(["plane", "rocket", "bird", "car", "train", "road", "away", "back"]) || by(["pin", "city", "house"]);
      if (!go || !items.length) return { items, tilt: 0, zoom: 0.02 };
      const place = by(["pin"]), home = by(["house"]), px = items[0].px;
      const vehicle = { plane: "plane", bird: "plane", rocket: "rocket", car: "car", road: "car", train: "train" }[go.kind] || null;
      const x0 = Math.min(...items.map(it => it.cx - it.w / 2)) - px * 0.2, x1 = Math.max(...items.map(it => it.cx + it.w / 2)) + px * 0.2;
      const y0 = Math.max(...items.map(it => it.cy)) + px * 1.4, back = go.kind === "back", bend = (L.rnd() < 0.5 ? 1 : -1) * px * 0.7;
      // the route: a curve under the words (back: out to the right and round again)
      const pts = back
        ? bez([x0, y0], [x1 + px * 0.8, y0 - px * 1.3], [x1 + px * 0.8, y0 + px * 1.1], [x0 + (x1 - x0) * 0.18, y0 + px * 0.25], 40)
        : bez([x0, y0], [x0 + (x1 - x0) * 0.33, y0 + bend], [x0 + (x1 - x0) * 0.66, y0 - bend], [x1, y0 - px * 0.15], 40);
      const ys = pts.map(p => p[1]), xs = pts.map(p => p[0]);
      const label = place ? place.label : home ? (L.words[home.i].length > 1 ? L.words[home.i].toLocaleLowerCase() : "home") : null;
      const end = pts[pts.length - 1], lw = label ? L.width(label, px * 0.42, MAP_FONT, "italic") : 0;
      const box = [Math.min(...xs, end[0] - lw / 2) - px * 0.35, Math.min(...ys) - px * 1.25, Math.max(...xs, end[0] + lw / 2) + px * 0.4, Math.max(...ys) + px * 0.85];
      // (its time: from the word that sets off; the pin lands when the place is sung, or at the end)
      items.unshift({ word: go.i, text: "", cx: 0, cy: 0, px, rot: 0, box, route: { pts, vehicle, label, place: place ? place.i : null, back, seed: Math.floor(L.rnd() * 1e6) } });
      return { items, tilt: 0, zoom: 0.02 };
    },
    animate(it, ms, st) {
      const age = ms - it.t;
      if (it.route) return age < 0 ? null : { now: ms };
      if (age < 0) return null;
      return { alpha: Math.min(1, age / 120), sc: 0.85 + 0.15 * easeOut(age / 220), pad: it.px * 0.2 };
    },
    paint(ctx, it, look, color, st) {
      if (!it.route) return face(ctx, it, look, color);
      if (lettersPass(ctx)) return;
      const R = it.route, ms = look.now, px = it.px, end = st.brk ? Math.max(st.t1, st.brk.be) : st.t1;
      const dur = Math.max(1200, Math.min(6000, (st.t1 - it.t) * 0.8)), p = easeOut(clamp01((ms - it.t) / dur) * 1.0) ;
      const tint = isHex(st.colors.accent) ? mixHex(st.colors.accent, WHITE, 0.35) : WHITE, pts = R.pts, last = pts.length - 1;
      const at = q => { const f = q * last, i = Math.min(last - 1, Math.floor(f)), r = f - i; return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * r, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * r, Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0])]; };
      ctx.save();
      ctx.globalAlpha *= Math.min(1, (end - ms) / 400);
      ctx.lineCap = ctx.lineJoin = "round"; ctx.shadowOffsetY = 0; ctx.shadowColor = "rgba(0,0,0,0.5)"; ctx.shadowBlur = px * 0.08;
      // the start: a ring
      ctx.strokeStyle = tint; ctx.lineWidth = px * 0.05;
      ctx.beginPath(); ctx.arc(pts[0][0], pts[0][1], px * 0.11, 0, TAU); ctx.stroke();
      // the route so far, dotted, marching
      ctx.setLineDash([px * 0.02, px * 0.17]); ctx.lineDashOffset = -ms / 1000 * px * 0.5; ctx.lineWidth = px * 0.09;
      ctx.beginPath(); ctx.moveTo(...pts[0]);
      const upto = p * last;
      for (let i = 1; i <= upto; i++) ctx.lineTo(...pts[i]);
      const [hx, hy, ha] = at(p);
      ctx.lineTo(hx, hy); ctx.stroke(); ctx.setLineDash([]);
      // the end: a pin dropping in (the place sung, or the route done), else an X
      const [ex, ey] = pts[last], placeT = R.place != null ? st.items.find(x => x.word === R.place && !x.route)?.t ?? it.t : null;
      const land = R.label ? Math.max(placeT ?? 0, it.t + dur * 0.85) : it.t + dur;
      const q = clamp01((ms - land) / 420);
      if (q > 0) {
        ctx.save();
        if (R.label) {
          const drop = (1 - easeBack(q)) * px * 0.8, r = px * 0.2;
          ctx.translate(ex, ey - drop);
          ctx.fillStyle = MARK; ctx.globalAlpha *= Math.min(1, q * 3);
          ctx.beginPath(); ctx.moveTo(0, 0); ctx.bezierCurveTo(-r * 0.4, -r * 0.9, -r * 1.2, -r * 1.5, -r * 1.2, -r * 2.4); ctx.arc(0, -r * 2.4, r * 1.2, Math.PI, 0); ctx.bezierCurveTo(r * 1.2, -r * 1.5, r * 0.4, -r * 0.9, 0, 0); ctx.fill();
          ctx.fillStyle = WHITE; ctx.beginPath(); ctx.arc(0, -r * 2.4, r * 0.45, 0, TAU); ctx.fill();
          ctx.translate(0, drop);
          ctx.globalAlpha *= clamp01((ms - land - 250) / 300);
          ctx.font = `italic ${px * 0.42}px ${MAP_FONT}`; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = tint;
          ctx.fillText(R.label, 0, px * 0.45);
        } else {
          const r = px * 0.16 * easeBack(q);
          ctx.strokeStyle = MARK; ctx.lineWidth = px * 0.08;
          ctx.beginPath(); ctx.moveTo(ex - r, ey - r); ctx.lineTo(ex + r, ey + r); ctx.moveTo(ex + r, ey - r); ctx.lineTo(ex - r, ey + r); ctx.stroke();
        }
        ctx.restore();
      }
      // what travels it: at the head of the route, facing along it (a car and a train stay upright, turned round to go left)
      if (p < 1 || R.vehicle) {
        // (it stops short of the end, not on the pin)
        const [vx, vy] = p > 0.86 ? at(0.86) : [hx, hy];
        ctx.save(); ctx.translate(vx, vy);
        const left = Math.cos(ha) < 0;
        if (R.vehicle) {
          const d = R.d ??= { kind: R.vehicle, x: 0, y: -(R.vehicle === "plane" || R.vehicle === "rocket" ? 0 : px * 0.38), k: px * (R.vehicle === "rocket" ? 0.75 : 0.95) / 100, rot: 0, seed: R.seed, color: WHITE };
          d.t = ms - 10000;
          if (R.vehicle === "plane") ctx.rotate(ha + (left ? Math.PI : 0));
          else if (R.vehicle === "rocket") ctx.rotate(ha + Math.PI / 2);
          else ctx.rotate(0.6 * Math.atan(Math.tan(ha)));
          if (left !== (R.vehicle === "train")) ctx.scale(-1, 1);
          drawDoodle(ctx, d, ms, Infinity);
        } else if (p < 1) {
          ctx.rotate(ha); ctx.strokeStyle = tint; ctx.lineWidth = px * 0.07;
          ctx.beginPath(); headPts(0, 0, 0, px * 0.22).forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.stroke();
        }
        ctx.restore();
      }
      ctx.restore();
    },
  };

  // Ransom: the line put together from cut-out letters, each from another magazine: its own face, paper, size and
  // tilt, some torn along a side, slapped down one after another as the word is sung; a beat rattles them. The scraps
  // are drawn as they are placed here (letterBox), always in these faces.
  const RANSOM_FACES = [[`Impact, "Arial Narrow", sans-serif`, ""], [`Georgia, serif`, "bold"], [`"Arial Black", sans-serif`, "900"], [`"Courier New", monospace`, "bold"],
    [SLAB, "bold"], [`"Times New Roman", serif`, "italic bold"], [`"Segoe UI", Arial, sans-serif`, "800"], [ROUND, "bold"], [SERIF, "bold"]];
  const RANSOM_PAPERS = [["#EFE7D3", "#1A1816"], ["#F8F6F0", "#161616"], ["#1B1A1C", "#F4F0E6"], ["#C9302C", "#FFF6EA"], ["#F0C02F", "#1A1712"],
    ["#DAD3C4", "#8E1F1B"], ["tint", null], ["#E9E5DB", "#1C1C1C"], ["#2F5575", "#F6F2E8"]];
  // (scripts whose letters join or stack: cut out word by word)
  const JOINED = /[\p{sc=Arabic}\p{sc=Syriac}\p{sc=Devanagari}\p{sc=Bengali}\p{sc=Tamil}\p{sc=Telugu}\p{sc=Kannada}\p{sc=Malayalam}\p{sc=Gujarati}\p{sc=Gurmukhi}\p{sc=Thai}\p{sc=Khmer}\p{sc=Myanmar}\p{sc=Hebrew}]/u;
  styles.ransom = {
    kind: "line", energy: "loud", most: 10, font: `"Arial Black", Impact, sans-serif`, weight: "900", keepFont: true, beatHollow: false, ownShadow: true, leave: "peel",
    layout(L) {
      const n = L.words.length, items = L.placeRows(L.rowsOf(0, n, 3, 12).map(r => ({ ...r, f: 1 })), L.base, "center");
      let face = -1, paper = -1;
      const other = (last, m) => { const k = Math.floor(L.rnd() * (m - (last < 0 ? 0 : 1))); return last >= 0 && k >= last ? k + 1 : k; };
      for (const it of items) {
        const want = L.width(it.text, it.px, it.font, it.weight) / it.px, chars = JOINED.test(it.text) ? [it.text] : [...it.text.normalize("NFC")];
        let x = 0;
        it.cuts = chars.map(ch => {
          face = other(face, RANSOM_FACES.length); paper = other(paper, RANSOM_PAPERS.length);
          const low = L.rnd() < 0.28 && !/[ILOSVWXZC0-9]/.test(ch) ? ch.toLocaleLowerCase() : ch;
          const [font, weight] = RANSOM_FACES[face], em = 0.86 + L.rnd() * 0.16, w = Math.max(0.36, L.width(low, 100, font, weight) / 100 * em + 0.2), h = 0.9 + L.rnd() * 0.14;
          // the scrap: four corners a little off, one side torn on some
          const j = () => (L.rnd() - 0.5) * 0.07, c = [[-w / 2 + j(), -h / 2 + j()], [w / 2 + j(), -h / 2 + j()], [w / 2 + j(), h / 2 + j()], [-w / 2 + j(), h / 2 + j()]];
          const torn = L.rnd() < 0.4 ? Math.floor(L.rnd() * 4) : -1, pts = [];
          c.forEach((p, k) => {
            pts.push(p);
            if (k !== torn) return;
            const q = c[(k + 1) % 4];
            for (let s = 1; s < 7; s++) pts.push([p[0] + (q[0] - p[0]) * s / 7 + j() * 0.55, p[1] + (q[1] - p[1]) * s / 7 + j() * 0.55]);
          });
          const cut = { ch: low, font, weight, em, w, pts, paper: RANSOM_PAPERS[paper], rot: (L.rnd() - 0.5) * 15 * DEG, x: x + w / 2, y: (L.rnd() - 0.5) * 0.1, seed: Math.floor(L.rnd() * 1e6), low: low !== ch };
          x += w * 0.97;
          return cut;
        });
        // as wide as the row has room for (the faces differ, so a word comes out a little wider or narrower)
        it.kx = want / x;
        for (const c of it.cuts) c.x = (c.x - x / 2) * it.kx;
        it.cy *= 1.1;
        it.letterBox = [-want / 2 - 0.05, -0.6, want / 2 + 0.05, 0.6];
      }
      return { items, tilt: (L.rnd() - 0.5) * 5 * DEG, zoom: 0.03 };
    },
    animate(it, ms) { return ms < it.t ? null : { now: ms, jolt: 0, pad: it.px * 0.1 }; },
    paint(ctx, it, a, color, st) {
      if (lettersPass(ctx)) return; // (paper has no glowing letters: its glow and ghost are below)
      const px = it.px, ms = a.now ?? it.t, step = Math.min(60, 280 / it.cuts.length), al = ctx.globalAlpha;
      const tint = isHex(st.colors.accent) ? st.colors.accent : "#E8E4DA", own = !a.plain && isHex(color) && !whitish(color) ? color : null;
      const glow = a.glowShadow && isHex(a.glowShadow.full) ? a.glowShadow : null, rattle = jitOf(Math.floor(ms / 60) * 31 + 7);
      ctx.save();
      ctx.shadowColor = "transparent"; ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
      it.cuts.forEach((c, i) => {
        const age = ms - it.t - i * step;
        if (age < 0) return;
        const e = easeOut(age / 130), far = 1 - e;
        // (a keyword or a mark: every other scrap in its colour)
        let [paper, ink] = c.paper;
        if (own && i % 2 === 0) { paper = own; ink = null; } else if (paper === "tint") paper = tint;
        ink ??= lum(paper) > 0.45 ? "#17151A" : "#FBF7EE";
        ctx.save();
        ctx.translate(c.x * px, (c.y - far * 0.12 + (rattle(i, 1) - 0.5) * 0.1 * a.jolt) * px);
        ctx.rotate(c.rot + far * (i % 2 ? 0.35 : -0.35) + (rattle(i, 2) - 0.5) * 0.3 * a.jolt);
        ctx.scale(px * it.kx * (1 + far * 0.5), px * (1 + far * 0.5));
        const shape = () => { ctx.beginPath(); c.pts.forEach((p, k) => (k ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.closePath(); };
        const cast = 0.035 + far * 0.12;
        ctx.globalAlpha = al * 0.38 * e; ctx.fillStyle = "#000";
        ctx.translate(cast * 0.6, cast); shape(); ctx.fill(); ctx.translate(-cast * 0.6, -cast);
        ctx.globalAlpha = al * Math.min(1, age / 40);
        if (a.ghost) for (const [dx, col] of [[-a.ghost, "#00E5FF"], [a.ghost, "#FF2BD6"]]) { ctx.save(); ctx.translate(dx / px, 0); shape(); ctx.fillStyle = col; ctx.globalAlpha *= 0.6; ctx.fill(); ctx.restore(); }
        shape();
        ctx.save(); if (glow) { ctx.shadowColor = glow.full + "AA"; ctx.shadowBlur = glow.blur; ctx.shadowOffsetY = 0; }
        ctx.fillStyle = paper; ctx.fill(); ctx.restore();
        ctx.lineWidth = 0.012; ctx.strokeStyle = lum(paper) > 0.45 ? "rgba(255,255,255,0.75)" : "rgba(255,255,255,0.22)"; ctx.stroke(); // the paper's cut edge
        ctx.fillStyle = ink; ctx.font = `${c.weight} ${c.em * 100}px ${c.font}`.trim();
        ctx.scale(0.01, 0.01); ctx.fillText(c.ch, 0, (c.low ? 0.24 : 0.33) * 100);
        ctx.restore();
      });
      ctx.restore();
    },
  };

  // Chalk: the line written on in chalk capitals, dusty and broken up as on a rough board, dust falling as each word is
  // written; as the line ends an eraser goes over it row by row, back and forth, leaving a smear that fades.
  const CHALK_FONT = `"Segoe Print", "Ink Free", "Comic Sans MS", cursive`;
  let chalkGrain = null;
  // What the rough board leaves out of a chalk stroke: specks, and thin streaks along the stroke's slant.
  function grainTile() {
    if (chalkGrain) return chalkGrain;
    const cv = chalkGrain = document.createElement("canvas"), c = cv.getContext("2d"), r = random(77), N = cv.width = cv.height = 256;
    const dot = (x, y, s) => { for (const u of [0, -N]) for (const v of [0, -N]) c.fillRect(x + u, y + v, s, s); };
    c.fillStyle = "#000";
    for (let i = 0; i < 9000; i++) { c.globalAlpha = 0.15 + 0.6 * r(); dot(r() * N, r() * N, 0.7 + r() * 1.5); }
    for (let i = 0; i < 130; i++) { const x = r() * N, y = r() * N, l = 10 + r() * 34; c.globalAlpha = 0.25 + 0.4 * r(); for (let k = 0; k < l; k++) if (r() < 0.75) dot((x + k * 0.75) % N, (y + N - k * 0.45) % N, 1 + r()); }
    return cv;
  }
  styles.chalk = {
    kind: "line", energy: "calm", most: 12, font: CHALK_FONT, weight: "bold", beatHollow: false, leave: "fade",
    layout(L) {
      const n = L.words.length, items = L.placeRows(L.rowsOf(0, n, 3, 14).map(r => ({ ...r, f: 1 })), L.base * 0.95, "center");
      for (const it of items) { it.rot = (it.rot || 0) + (L.rnd() - 0.5) * 4 * DEG; it.cy = it.cy * 1.06 + (L.rnd() - 0.5) * it.px * 0.07; it.color = "main"; it.seed = Math.floor(L.rnd() * 1e6); }
      const x0 = Math.min(...items.map(it => it.cx - it.w / 2)) - L.base * 0.2, x1 = Math.max(...items.map(it => it.cx + it.w / 2)) + L.base * 0.2;
      return { items, tilt: (L.rnd() - 0.5) * 3 * DEG, zoom: 0.02, wipe: { x0, x1, rows: Math.max(...items.map(it => it.row)) + 1, last: Math.max(...L.times) } };
    },
    animate(it, ms, st) {
      const age = ms - it.t;
      if (age < 0) return null;
      // the eraser: a pass over each row in the line's last moments (none where the words only just came in)
      const W = st.extra.wipe, len = Math.min(230 * W.rows + 120, (st.t1 - st.t0) * 0.24, st.t1 - W.last - 300), q = len > 160 ? clamp01((ms - (st.t1 - len)) / (len * 0.9)) * W.rows - it.row : -1;
      return { now: ms, reveal: easeOut(age / 340), wiped: clamp01(q), alpha: Math.min(1, age / 50) * (len > 160 ? 1 : clamp01((st.t1 - ms) / 120)), pad: it.px * 0.3 };
    },
    paint(ctx, it, a, color, st) {
      const [l, t, r, b] = it.ink, px = it.px, W = st.extra.wipe, back = it.row % 2 === 1;
      const from = l - px * 0.3, wide = r - l + px * 0.6, hi = Math.min(t, -px * 0.6) - px * 0.3, tall = Math.max(b, px * 0.6) + px * 0.3 - hi;
      if (lettersPass(ctx)) { if (a.wiped < 0.5) ctx.fillText(it.text, 0, 0); return; }
      // the word in chalk, kept while its colour and size on screen stay
      const m = ctx.getTransform(), sc = Math.max(0.2, Math.min(3, Math.round(Math.hypot(m.a, m.b) * 20) / 20)), key = `${color}\0${sc}\0${(a.hBold || 0).toFixed(1)}`;
      const C = it.chalk ??= { cv: document.createElement("canvas"), key: "" };
      if (C.key !== key) {
        C.key = key;
        const w = Math.max(1, Math.ceil(wide * sc)), h = Math.max(1, Math.ceil(tall * sc)), c = C.cv.getContext("2d");
        if (C.cv.width !== w || C.cv.height !== h) { C.cv.width = w; C.cv.height = h; } else { c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = "source-over"; c.clearRect(0, 0, w, h); }
        c.setTransform(sc, 0, 0, sc, -from * sc, -hi * sc);
        c.font = ctx.font; c.textAlign = "center"; c.textBaseline = "middle"; c.lineJoin = c.lineCap = "round";
        c.fillStyle = c.strokeStyle = color; c.lineWidth = px * 0.045 + (a.hBold || 0) * 2;
        c.fillText(it.text, 0, 0); c.strokeText(it.text, 0, 0);
        c.globalCompositeOperation = "destination-out";
        const p = c.createPattern(grainTile(), "repeat"), k = px / 150;
        p.setTransform(new DOMMatrix([k, 0, 0, k, it.seed % 256, it.seed % 199]));
        c.fillStyle = p; c.fillRect(from, hi, wide, tall);
      }
      const put = (dx = 0) => ctx.drawImage(C.cv, from + dx, hi, wide, tall);
      // the eraser's edge, across this word
      const front = (back ? W.x1 - (W.x1 - W.x0) * a.wiped : W.x0 + (W.x1 - W.x0) * a.wiped) - it.cx, al = ctx.globalAlpha;
      ctx.save();
      if (a.reveal < 1) { ctx.beginPath(); ctx.rect(from, hi - px, wide * a.reveal, tall + 2 * px); ctx.clip(); }
      if (a.wiped > 0) {
        const cut = Math.max(from, Math.min(from + wide, front));
        // still there, its edge rubbed thin
        for (let i = 0, d = px * 0.09; i < 6; i++) {
          const near = i ? i * d : 0, far = i < 5 ? near + d : Infinity, u = back ? cut - Math.min(far, cut - from) : cut + near, v = back ? cut - near : Math.min(from + wide, cut + far);
          if (v <= u) break;
          ctx.save(); ctx.beginPath(); ctx.rect(u, hi - px, v - u, tall + 2 * px); ctx.clip();
          ctx.globalAlpha = al * (i + 1) / 6; put(); ctx.restore();
        }
        ctx.save(); // smeared along
        ctx.beginPath(); if (back) ctx.rect(cut, hi - px, from + wide - cut + px, tall + 2 * px); else ctx.rect(from - px, hi - px, cut - from + px, tall + 2 * px); ctx.clip();
        ctx.shadowColor = "transparent";
        const gone = clamp01(Math.abs(front - (back ? r : l)) / (W.x1 - W.x0));
        ctx.globalAlpha = al * 0.09 * (1 - gone);
        for (let i = -2; i <= 3; i++) put((back ? -1 : 1) * i * px * 0.11);
        ctx.restore();
      } else put();
      ctx.restore();
      // dust off the stick, as it is written
      const age = a.now - it.t, d = clamp01(age / 900);
      if (d < 1 && a.wiped <= 0) {
        const still = jitOf(it.seed);
        ctx.save(); ctx.shadowColor = "transparent"; ctx.fillStyle = color;
        for (let i = 0; i < 12; i++) {
          const born = still(i, 1) * 0.4, q = (d - born) / 0.6;
          if (q <= 0 || q >= 1) continue;
          const s = px * (0.012 + 0.018 * still(i, 2));
          ctx.globalAlpha = al * 0.6 * (1 - q);
          ctx.fillRect(l + (r - l) * born / 0.4 + (still(i, 3) - 0.5) * px * 0.2, b * 0.6 + px * (0.05 + 0.5 * q * q + 0.1 * still(i, 4)), s, s);
        }
        ctx.restore();
      }
    },
  };

  // Polaroid: an instant photo dropped on the screen, a bit of tape over it, the picture of what is sung (Rebus's
  // doodles, the block's first two) coming up in it as it develops, the line written on its white edge. A guest, for a
  // block with something to draw.
  const PHOTO_INK = "#262833";
  styles.polaroid = {
    kind: "line", energy: "calm", most: 8, needs: 2, guest: true, roomy: true, font: HAND, weight: "bold", beatHollow: false, leaveRows: true, leave: "fade",
    layout(L) {
      const n = L.words.length, B = L.base * 1.3, px = B * 0.48;
      const items = L.placeRows(L.rowsOf(0, n, 4, 17).map(r => ({ ...r, f: 1 })), px, "center"), rows = new Map();
      for (const it of items) (rows.get(it.row) || rows.set(it.row, []).get(it.row)).push(it);
      // lower case, each row packed again and centred, all upright (the edge has room for rows only)
      const wide = [];
      [...rows.values()].forEach((row, k) => {
        for (const it of row) { it.key = it.text; it.text = it.text.toLocaleLowerCase(); it.w = L.width(it.text, it.px, it.font, it.weight); it.color = "main"; it.rot = (L.rnd() - 0.5) * 2.5 * DEG; }
        const sp = L.width(" ", px), w = row.reduce((s, it) => s + it.w, 0) + sp * (row.length - 1);
        let x = -w / 2;
        for (const it of row) { it.cx = x + it.w / 2; it.cy = px * (0.78 + k * 0.95); x += it.w + sp; it.row = 0; }
        wide.push(w);
      });
      const ph = B * 1.35, m = B * 0.12, pw = Math.max(ph * 1.05, Math.max(...wide) + m), low = px * (0.55 + 0.95 * rows.size);
      const box = [-pw / 2 - m, -ph - m, pw / 2 + m, low + m * 0.4];
      const t = Math.min(...L.times), picks = doodlePick(L.marks, pw > ph * 1.6 ? 2 : 1, L.kinds);
      const pics = picks.map((f, i) => {
        const e = doodleExt(f.kind), k = Math.min(ph * 0.78 / (e[3] - e[1]), pw / picks.length * 0.8 / (e[2] - e[0]));
        const it = picItem(f, f.i, pw * ((i + 0.5) / picks.length - 0.5) - (e[0] + e[2]) / 2 * k, -ph / 2 - (e[1] + e[3]) / 2 * k, k * 100, L.rnd, px);
        return { ...it, rot: it.rot * 0.4, row: 0, t: t + 260 + 200 * i };
      });
      // (`photo`: the card, under all the rest)
      return { items: [{ word: items[0].word, text: "", cx: 0, cy: 0, px, rot: 0, row: 0, t, box, photo: { pw, ph, m, seed: Math.floor(L.rnd() * 1e6) } }, ...pics, ...items], tilt: (L.rnd() < 0.5 ? -1 : 1) * (2 + L.rnd() * 3) * DEG, zoom: 0.02 };
    },
    animate(it, ms, st) {
      const age = ms - it.t, out = clamp01((st.t1 - ms) / 160);
      if (age < 0) return null;
      if (it.photo) { const s = 1 - easeOut(age / 260); return { now: ms, sc: 1 + 0.22 * s, rot: -5 * DEG * s, alpha: Math.min(1, age / 70) * out, pad: it.px * 0.1 }; }
      if (it.pic) return { now: ms, alpha: out };
      return { now: ms, reveal: easeOut(age / 260), alpha: Math.min(1, age / 60) * out, pad: it.px * 0.1 };
    },
    paint(ctx, it, a, color, st) {
      if (it.photo) {
        if (lettersPass(ctx)) return;
        const { pw, ph, m, seed } = it.photo, [x0, y0, x1, y1] = it.box, tint = isHex(st.colors.accent) ? st.colors.accent : "#6C7A92", still = jitOf(seed), age = a.now - it.t;
        ctx.save();
        ctx.shadowColor = "rgba(0,0,0,0.5)"; ctx.shadowBlur = m * 1.6; ctx.shadowOffsetY = m * 0.5;
        ctx.fillStyle = "#F6F3EA"; ctx.beginPath(); ctx.roundRect(x0, y0, x1 - x0, y1 - y0, m * 0.18); ctx.fill();
        ctx.shadowColor = "transparent";
        // the photo: dusk in the line's tint, over a ground
        const g = ctx.createLinearGradient(0, -ph, 0, 0);
        g.addColorStop(0, mixHex(tint, "#0B0D18", 0.82)); g.addColorStop(0.7, mixHex(tint, "#0B0D18", 0.5)); g.addColorStop(1, mixHex(tint, "#0B0D18", 0.35));
        ctx.beginPath(); ctx.rect(-pw / 2, -ph, pw, ph); ctx.clip();
        ctx.fillStyle = g; ctx.fillRect(-pw / 2, -ph, pw, ph);
        const v = ctx.createRadialGradient(0, -ph / 2, ph * 0.3, 0, -ph / 2, Math.max(pw, ph) * 0.75);
        v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(0,0,0,0.45)");
        ctx.fillStyle = v; ctx.fillRect(-pw / 2, -ph, pw, ph);
        // (not developed yet)
        const milk = 1 - clamp01((age - 150) / 1100);
        if (milk > 0) { ctx.globalAlpha *= milk; ctx.fillStyle = "#8E9188"; ctx.fillRect(-pw / 2, -ph, pw, ph); }
        ctx.restore();
        ctx.save(); // the tape
        ctx.translate((still(1, 1) - 0.5) * pw * 0.3, y0 + m * 0.1); ctx.rotate((still(1, 2) - 0.5) * 12 * DEG);
        ctx.shadowColor = "transparent"; ctx.fillStyle = "rgba(238,226,178,0.72)"; ctx.fillRect(-ph * 0.2, -m * 0.75, ph * 0.4, m * 1.5);
        ctx.fillStyle = "rgba(255,255,255,0.22)"; ctx.fillRect(-ph * 0.2, -m * 0.35, ph * 0.4, m * 0.4);
        ctx.restore();
        return;
      }
      if (it.pic) return paintPic(ctx, it, a, color, st);
      // (dark ink: the edge is white; a keyword's colour, darker)
      const ink = !a.plain && isHex(color) && !whitish(color) ? mixHex(color, "#101018", 0.3) : PHOTO_INK, [l, , r] = it.ink;
      ctx.save();
      if (!a.glowShadow) ctx.shadowColor = "transparent";
      if (a.reveal < 1) { ctx.beginPath(); ctx.rect(l - it.px * 0.2, -it.px * 2, (r - l + it.px * 0.4) * a.reveal, it.px * 4); ctx.clip(); }
      heavy(ctx, a, ink, it.text);
      ctx.fillStyle = ink; ctx.fillText(it.text, 0, 0);
      ctx.restore();
    },
  };

  // ---------------------------------------------------------------------------------------------------------------
  // The engine.
  // ---------------------------------------------------------------------------------------------------------------

  // o: { size (base point size; a point is ~3.4 px), family() (the CSS font family, or null for each style's own),
  //      colors (hex tints for songs to take one of; white ones are left out), audio() (the sound, for
  //      listenerOf; none: no sound effects), styles (names to mix), mix ("line": a style per line, "song": one per song),
  //      held ("off" | "big"; else normal), beat ("off" | "strong"; else subtle), breaks ("off" | "leave"; else words leave
  //      and come back), cover (false: no tints from the song's cover) }
  // getSong(): { playing, title, artist, sync, lines: [{t, w}] }; nowMs(): the song position to draw.
  // Subtitles' look by the block's style (renderer's drawSub): font (the area's own font comes first), weight, tint
  // (how much of the line's tint is in the white), glow (in the tint), split (a colour split), hollow (an outline in
  // the tint), band (on a band of the tint), sweep (fills with the tint as the line is sung), type (typed in),
  // upper (capitals), track (letter spacing, of the size). Any style not here: SUB_PLAIN.
  const SUB_PLAIN = { font: UI, weight: "600" };
  const SUB_SERIF = { font: `Georgia, "Times New Roman", serif`, weight: "italic 600", tint: 0.08 };
  const SUB_MONO = { font: `Consolas, "Courier New", monospace`, weight: "bold", split: true, tint: 0.1 };
  const SUB_LOOKS = {
    cinema: SUB_SERIF, credits: SUB_SERIF, stardust: { ...SUB_SERIF, glow: true, tint: 0.3 },
    typewriter: { font: `Consolas, "Courier New", monospace`, weight: "600", type: true, tint: 0.05 },
    glitch: SUB_MONO, vhs: SUB_MONO, split: { ...SUB_PLAIN, weight: "700", split: true },
    neon: { font: UI, weight: "600", glow: true, tint: 0.55 },
    outline: { font: UI, weight: "800", hollow: true },
    karaoke: { font: UI, weight: "700", sweep: true, tint: 0 },
    western: { font: SLAB, weight: "bold", tint: 0.2 },
    sticker: { font: ROUND, weight: "bold", band: true }, marker: { font: UI, weight: "700", band: true },
    drip: { font: UI, weight: "800", band: true }, ribbon: { font: UI, weight: "700", band: true, upper: true, track: 0.04 },
    manga: { font: HEAVY, weight: "italic 900", tint: 0.25 }, scrawl: { font: SCRAWL_FONT, weight: "bold", upper: true, track: 0.03, tint: 0.25 }, afterburn: { font: UI, weight: "italic 800", tint: 0.3 },
    ransom: { font: `"Courier New", monospace`, weight: "bold", band: true }, chalk: { font: CHALK_FONT, weight: "bold", tint: 0.1 }, polaroid: { font: HAND, weight: "bold", tint: 0.05 },
    slash: { font: UI, weight: "italic 800", tint: 0.2 }, elastic: { font: ROUND, weight: "bold", tint: 0.25 },
    giant: { font: CONDENSED, weight: "", upper: true, track: 0.03 }, headline: { font: CONDENSED, weight: "", upper: true, track: 0.03 },
    soundwave: { font: CONDENSED, weight: "", upper: true, track: 0.03 },
    wide: { font: UI, weight: "600", upper: true, track: 0.18 }, tracking: { font: UI, weight: "600", upper: true, track: 0.22 },
    magnet: { font: UI, weight: "700", tint: 0.25 }, gravity: { font: UI, weight: "800" }, tunnel: { font: UI, weight: "800", glow: true, tint: 0.35 },
    parallax: { font: UI, weight: "800" },
  };

  // Word glosses (translations "under each word", SongFeed.GlossAsync): the song says which ({gloss: "service:to"}),
  // the page asks the host for its words' (glossWanted) and hands the answers here (setGloss), for every renderer
  // on the page. A word is glossed when it has letters of another script than Latin and than the language it goes
  // into (Japanese, Korean, Chinese, Cyrillic... into English; Korean into Japanese): word for word, Latin-script
  // languages read as noise ("Bajo la luz" as "low the light"), so their songs keep the line's subtitle.
  // (marker: "service:to:from", the song's language last, as a word in Chinese characters alone means one thing
  // in a Japanese song and another in a Chinese one; failed: the host's last answer said the service refused or
  // couldn't be reached, so words it left out won't come for now)
  const GLOSS = { marker: null, map: new Map(), version: 0, asked: new Map(), failed: false };
  const OWN_SCRIPT = { ja: /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u, zh: /\p{sc=Han}/u, ko: /\p{sc=Hangul}/u, ru: /\p{sc=Cyrillic}/u, uk: /\p{sc=Cyrillic}/u };
  function glossable(w, to) {
    const other = [...String(w)].filter(c => /\p{L}/u.test(c) && !/\p{sc=Latin}/u.test(c));
    if (!other.length) return false;
    const own = OWN_SCRIPT[to];
    return !own || other.some(c => !own.test(c));
  }
  const glossTarget = marker => (typeof marker === "string" && marker.split(":")[1]) || null;
  // A song message ({t:"song"}): the words to ask the host for, or null. Each word is asked once a song's service and
  // language (again after 60 s without an answer: the host was busy or offline).
  function glossWanted(d) {
    if (!d || typeof d.gloss !== "string" || !Array.isArray(d.lines)) return null;
    if (d.gloss !== GLOSS.marker) { GLOSS.marker = d.gloss; GLOSS.map = new Map(); GLOSS.asked = new Map(); GLOSS.failed = false; GLOSS.version++; }
    const to = glossTarget(d.gloss), now = Date.now(), out = [];
    for (const l of d.lines) for (const t of toksOf(l && l.w)) {
      const w = t.w;
      if (w.length > 60 || GLOSS.map.has(w) || now - (GLOSS.asked.get(w) || 0) < 60000 || !glossable(w, to) || out.includes(w)) continue;
      out.push(w); GLOSS.asked.set(w, now);
    }
    return out.length ? out.slice(0, 1000) : null;
  }
  // The host's answer ({t:"gloss", gloss, map: {word: translation, "" where the same}, failed?: words left out
  // won't come for now}).
  function setGloss(m) {
    if (!m || m.gloss !== GLOSS.marker || !m.map || typeof m.map !== "object") return;
    for (const [k, v] of Object.entries(m.map)) if (typeof v === "string") GLOSS.map.set(k, v);
    GLOSS.failed = !!m.failed;
    GLOSS.version++;
  }
  // As shown: no full stop at the end, a capital letter only where the translation needs one (German nouns, "I").
  function tidyGloss(s, to) {
    let t = String(s).trim().replace(/[.。]+$/u, "");
    if (to !== "de" && /^\p{Lu}\p{Ll}/u.test(t) && !/^I(\b|')/.test(t)) t = t[0].toLocaleLowerCase() + t.slice(1);
    return t;
  }
  // Where a style's words get theirs: "under" (the default), "over" (Drip: its drops fall down from the letters), or
  // "line" (the line's subtitle instead: words standing up in columns, or on a ring).
  const GLOSS_SIDE = { vertical: "line", orbit: "line", polaroid: "line", drip: "over" };
  // What a style draws past its letters, [above, below] (its slip of paper, band, tile, drops, bars), in words'
  // heights: a gloss goes beyond that, and the next word clears it.
  const GLOSS_PAD = { typewriter: [0.24, 0.24], ribbon: [0.3, 0.3], sticker: [0.26, 0.26], marker: [0.14, 0.14], negative: [0.2, 0.2],
    mosaic: [0.24, 0.24], drip: [0.06, 0.95], soundwave: [0.34, 0.34], headline: [0.08, 0.08] };

  function renderer(o, getSong, nowMs) {
    const given = (o.colors || []).map(c => String(c).toUpperCase()).join() === OLD_COLORS ? [] : o.colors || [];
    const own = given.filter(c => isHex(c) && !whitish(c)), tints = own.length ? own : TINTS;
    // Tints from the cover (o.cover, on by default): a song's cover's strongest hues (song.cover, from the host's
    // CoverColors, strongest first). With no colours of the area's own: each made a tint like the built-in five
    // (pastelOf), in their place. With the area's own (a palette that suits its wallpaper): for each cover hue, the
    // area's colour nearest it, within 60° (one further off wouldn't follow the cover: none, the colours as without a
    // cover), so the lyrics keep to the wallpaper and follow the cover. A hue within 30° of a
    // keyword's colour is left out (the keyword would stand out less), unless that leaves none. A cover with little
    // colour sends none: the colours as without a cover. The song's seed and its theme pick among the result.
    const COVER = o.cover !== false;
    const tintsOf = song => {
      const hs = COVER && Array.isArray(song.cover) ? song.cover.filter(h => Number.isFinite(h)).slice(0, 3) : [];
      if (!hs.length) return tints;
      const kh = kwHues(), clear = hs.filter(h => !kh.some(k => hueDist(h, k) < 30)), use = clear.length ? clear : hs;
      if (!own.length) return use.map(pastelOf);
      const near = h => own.reduce((a, c) => { const x = hueOf(c), d = x == null ? 999 : hueDist(x, h); return d < a.d ? { c, d } : a; }, { c: null, d: 61 }).c;
      const pick = [...new Set(use.map(near).filter(Boolean))];
      return pick.length ? pick : tints;
    };
    const ear = listenerOf(o.audio);
    // "Held words": off, normal (1) or big (1.6). "Beat": off, subtle (1) or strong (2); none without the sound.
    const HELD = o.held === "off" ? 0 : o.held === "big" ? 1.6 : 1;
    const BEAT = !ear || o.beat === "off" ? 0 : o.beat === "strong" ? 2 : 1;
    // "Music breaks": off, leave (1: the words leave on strong beats) or words (2, the default: and come back in their
    // places as others leave); none without the sound.
    const BRK = !ear || o.breaks === "off" ? 0 : o.breaks === "leave" ? 1 : 2;
    // On a beat a word kicks by this much at most (a held word most), by the style's energy: loud ones harder, calm
    // ones barely (they mostly glow).
    // k: the song's part (PARTS: the verse holds back, the peak hits hardest).
    const beatOf = (S, k = 1) => BEAT * k * (S.energy === "loud" ? 1.3 : S.energy === "calm" ? 0.45 : 1);
    const beatMost = (S, k) => (BEAT ? Math.min(0.08, 0.03 * beatOf(S, k) * 2.5) : 0);
    const names = (o.styles || []).filter(n => styles[n]);
    // (a style only for Japanese or Chinese, `cjk`, is left out of other songs: planOf)
    // Keep the old seeded draws for areas without beat effects. Kinetic can still be selected there. (By the Beat
    // setting alone, not by whether music is heard as the song is planned: a plan is made again as the cover's tints
    // come, and two areas plan at different moments, so that would change a song's styles as it plays.)
    const useAll = names.length ? names : Object.keys(styles).filter(n => BEAT || !BEAT_STYLES.has(n));
    let stencil;
    const mask = () => stencil ??= { canvas: new OffscreenCanvas(2048, 512) };
    let use = useAll, deal = useAll;
    // "shape" (the default): the song decides (shapeOf, castOf); "line": a new style each line; "song": one per song.
    const SHAPE = useAll.length > 1 && o.mix !== "line" && o.mix !== "song";
    const meas = document.createElement("canvas").getContext("2d");
    meas.textAlign = "center"; meas.textBaseline = "middle";
    let cur = null, curGap = false, key = "", paceKey = "", pace = 0, lastSpot = -1, wordKey = "", wordMed = 0;

    // How fast a song is sung, in ms per letter (a word counts its letters + 2, for the gap between words). Spotify
    // gives only when each line starts; a line with no pause after it is sung through most of the time until the
    // next, so the song's pace shows in its tighter lines: 85% of the 35th percentile of (time to the next line /
    // letters), between 30 and 140 ms. Lines followed by a pause (a break, a long note) don't stretch: their words
    // still come at that pace. Fewer than 4 lines: 47 ms (about 0.28 s a word).
    // A word's weight is mostly its syllables (sung time goes by syllables: "through" is one, "every" three), a little
    // its letters, and 2 for the gap after it; on average about its letters + 2, so the pace bounds above still hold.
    // Words with no Latin vowels ("hmm", other scripts) keep letters + 2.
    const syllablesOf = x => {
      const w = x.toLowerCase().replace(/[^\p{L}]/gu, ""), v = w.match(/[aeiouyàáâãäåæèéêëìíîïòóôõöøùúûüýÿąęó]+/g);
      if (!v) return 0;
      return Math.max(1, v.length - (v.length > 1 && /[^aeiouy]e$/.test(w) && !/[^aeiouy]le$/.test(w) ? 1 : 0)); // silent e
    };
    // Japanese, Chinese and Korean go by syllables too: a kana, a Korean block or a Chinese character is one, a
    // Japanese kanji about 1.6 (most are read with one or two sounds), a small kana (ゃ ゅ ょ...) none.
    const cjkSylOf = x => {
      const n = re => (x.match(re) || []).length, han = n(/\p{sc=Han}/gu);
      const k = n(/[\p{sc=Hiragana}\p{sc=Katakana}ー]/gu) - n(/[ぁぃぅぇぉゃゅょゎァィゥェォャュョヮ]/gu) + n(/\p{sc=Hangul}/gu);
      return han || k ? k + han * (script === "ja" ? 1.6 : 1) : 0;
    };
    const weightOf = x => { const c = WIDE.test(x) && cjkSylOf(x); WIDE.lastIndex = 0; if (c) return 2 + 2.8 * c; const s = syllablesOf(x); return s ? 2 + (x.length + 4 * s) / 2 : x.length + 2; };
    function paceOf(song, toks) {
      const lines = song.lines, k = `${song.title}\0${song.artist}\0${lines.length}\0${lines[0].t}`;
      if (k === paceKey) return pace;
      const rates = [];
      for (let i = 0; i + 1 < lines.length; i++) {
        const ws = toks[i].map(t => t.w);
        const gap = lines[i + 1].t - lines[i].t;
        if (ws.length && gap > 0) rates.push(gap / ws.reduce((a, x) => a + weightOf(x), 0));
      }
      rates.sort((a, b) => a - b);
      paceKey = k;
      pace = rates.length < 4 ? 47 : Math.min(140, Math.max(30, rates[Math.floor(rates.length * 0.35)] * 0.85));
      return pace;
    }

    // The song's script (scriptOf), and the fonts for its letters after the style's own (which have none of them):
    // Windows' own, so Japanese kanji get Japanese shapes, not Chinese ones.
    let script = null, cjkTail = "";
    const GENERIC = /,\s*(sans-serif|serif|monospace|cursive|fantasy|system-ui)\s*$/;
    const HEAVY_SELF = /^["']?(Impact|Arial Black|Segoe UI Black|Rockwell Extra Bold|Arial Rounded MT Bold)\b/, CJK_KO = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u;
    const fontOf = (px, fam, weight) => `${weight ? weight + " " : ""}${px}px ${cjkTail ? (GENERIC.test(fam) ? fam.replace(GENERIC, `, ${cjkTail}$&`) : `${fam}, ${cjkTail}`) : fam}`;
    // The song's plan, worked out once: its words (toksOf, with repeats and the hook marked), its blocks and a style
    // for each block.
    // Blocks: a line, or a run of short lines (each on screen under MIN_SHOW ms, together at most MOST_WORDS words), so
    // fast parts don't flash by a line at a time. [{ from, to (lines [from, to)), t, n (words), dur, seed, ref, style }]
    // Styles are dealt like cards: every style once (in an order shuffled per song) before any comes again, never the
    // same twice in a row, and each to a block it suits (`most` words, at least `slow` ms a word): a card that doesn't
    // suit waits for one that does; of the cards that suit, the one that leans most to the block (leanOf: its words, speed,
    // "!" and hook), the first dealt among equals. A chorus coming back (a line sung more than 3 lines before) gets the style it had,
    // and the same layout when the whole block is the same. "song" mix: one style per song.
    // Chaining: in a fast part (each line on screen under CHAIN_GAP ms), lines keep joining the block, each coming in
    // under the last while those stay, so more of the part is on screen at once: up to CHAIN_LINES lines, CHAIN_WORDS
    // words and CHAIN_LETTERS letters (so the text doesn't shrink too far) within CHAIN_SPAN ms. A chain ends at a slow
    // line, an empty one, or a line sung before (a chorus coming back starts a block of its own, and keeps its look).
    const MIN_SHOW = 1500, MOST_WORDS = 12, CHAIN_GAP = 2300, CHAIN_LINES = 4, CHAIN_WORDS = 16, CHAIN_LETTERS = 64, CHAIN_SPAN = 7000;
    let planKey = "", plan = null, planLines = null, planWords = 0, playNo = 0, keyLines = null, songKey = "";
    // A song's key for the sound memory: its title, artist and words (a live version or a remaster with other words
    // keeps its own), hashed once per lines.
    const songKeyOf = song => {
      if (song.lines !== keyLines) { keyLines = song.lines; songKey = soundKeyOf(song); }
      return songKey;
    };
    const suits = (name, cu) => { const S = styles[name]; return (!S.cjk || cu.cjk) && (!S.most || cu.n <= S.most) && (!S.slow || cu.dur / Math.max(1, cu.n) >= S.slow) && (!S.needs || (cu.found || []).some(f => f.prio >= S.needs && (!S.draws || S.draws.has(f.kind)))); };
    // How each part of a song plays: [beat (times the area's Beat), held words (times Held words)]. The verse holds
    // back, the chorus lifts, the bridge stands apart, the last chorus is the peak and the outro winds down. (Not the
    // size: most blocks fill the area, and the fit takes a bigger one back down to it.)
    const PARTS = { verse: [0.8, 1], chorus: [1.15, 1.1], bridge: [0.9, 1.1], peak: [1.45, 1.3], outro: [0.55, 0.85] };
    const hueGap = (c, hue) => { const h = hueOf(c); return h == null ? 999 : Math.min(Math.abs(h - hue), 360 - Math.abs(h - hue)); };
    // The song's cast: a pool of styles for its verses (4), its chorus (3; the peak too) and its bridge (2), from the
    // area's styles, none in two pools, each with a style for the whole line where there is one (for long blocks). A
    // part deals its pool like cards (an order shuffled per song, each to a block it suits, never the same twice in a
    // row), so a song shows up to 9 styles of its own and each part keeps its look; a chorus line coming back keeps the
    // style it had. Picked by the song's energy (the verse a step under it when loud, the chorus a step over, the bridge
    // apart), its theme's styles (mostly those of the part's energy: a slow song about fire stays calm), the part's
    // blocks (word styles for short, roomy ones; never for 8+ words) and a seeded draw, so songs alike still differ.
    // Without a chorus, the blocks with the hook take the chorus's (when they are under half the blocks).
    // { verse: [styles], chorus, bridge }.
    const POOL = { verse: 4, chorus: 3, bridge: 2 };
    // From a song's second play its sound (P.sound) helps too: a driving, busy song is a step louder than its words say,
    // a slow, sparse one a step calmer; and the styles of its sound's family lean in (soundLean).
    function castOf(chunks, P, th, tag) {
      const ch = P.sound;
      const E = Math.max(0, Math.min(2, ENERGIES.indexOf(P.texture.energy) + (ch ? (ch.pulse === 3 && ch.density >= 1 ? 1 : 0) - (ch.pulse <= 1 && ch.density === 0 ? 1 : 0) : 0)));
      P.energy = ENERGIES[E];
      const lean = soundLean(ch);
      const aim = { verse: E === 2 ? 1 : E, chorus: Math.min(2, E + 1), bridge: E === 1 ? 0 : 1 };
      const castRole = r => (r === "peak" ? "chorus" : r === "outro" ? "verse" : r);
      const hooks = !P.shaped && chunks.filter(cu => cu.hook).length < 0.5 * chunks.filter(cu => cu.n).length;
      chunks.forEach(cu => {
        cu.role = hooks && cu.hook ? "chorus" : P.roles[cu.from] || "verse";
        [cu.beatK, cu.heldK] = PARTS[cu.role];
      });
      const score = (name, role, group, rnd) => {
        const S = styles[name], m = Math.max(1, group.length);
        const ok = group.filter(cu => suits(name, cu)).length / m, n = group.reduce((a, cu) => a + cu.n, 0) / m;
        const per = group.reduce((a, cu) => a + cu.dur / Math.max(1, cu.n), 0) / m;
        const off = Math.abs(ENERGIES.indexOf(S.energy) - aim[role]);
        let s = 2 - 1.5 * off;
        if (th && th.styles.includes(name)) s += off ? 0.4 : 1.2; // the theme leans within the energy, barely across it
        if (S.cjk) s += 2.5; // a style made for the song's script gets a part of the song
        if (S.doodle) s += 2 * group.filter(cu => cu.doodle >= 2).length / m; // pictures, for a part with things to draw
        s += 1.2 * (lean[name] || 0); // the sound's family
        s += 1.65 * (P.personality?.lean[name] || 0);
        if (S.kind === "word") s += n <= 5 && per >= 300 ? 0.8 : n >= 8 ? -3 : -0.5;
        else if (n >= 7) s += 0.5;
        return s + 3 * (ok - 1) + 1.5 * rnd();
      };
      const cast = {}, taken = new Set();
      for (const role of ["chorus", "verse", "bridge"]) {
        const group = chunks.filter(cu => cu.n && castRole(cu.role) === role);
        if (!group.length) continue;
        const rnd = random(hash(`${tag}\0${role}\0cast`));
        const ranked = deal.map(n => [n, score(n, role, group, rnd)]).sort((a, b) => b[1] - a[1]).map(x => x[0]);
        const free = ranked.filter(n => !taken.has(n));
        const pool = (free.length ? free : ranked).slice(0, POOL[role]);
        if (!pool.some(n => styles[n].kind !== "word")) { // a style for the whole line, for long blocks
          const line = free.find(n => styles[n].kind !== "word") || ranked.find(n => styles[n].kind !== "word");
          if (line) pool[pool.length - 1] = line;
        }
        for (const n of pool) taken.add(n);
        cast[role] = pool;
      }
      const hands = {}, deals = {};
      let prev = null;
      chunks.forEach(cu => {
        if (!cu.n) { cu.style = deal[0]; return; } // nothing to show (a line of only punctuation)
        const role = cast[castRole(cu.role)] ? castRole(cu.role) : cast.verse ? "verse" : Object.keys(cast)[0], pool = cast[role];
        const ref = cu.ref != null ? chunks[cu.ref] : null;
        if (ref && castRole(ref.role) === castRole(cu.role) && suits(ref.style, cu)) { cu.style = prev = ref.style; return; }
        if (!hands[role] || !hands[role].length) {
          const rnd = random(hash(`${tag}\0${role}\0${deals[role] = (deals[role] || 0) + 1}\0hand`));
          const h = [...pool];
          for (let i = h.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [h[i], h[j]] = [h[j], h[i]]; }
          if (h.length > 1 && h[0] === prev) [h[0], h[1]] = [h[1], h[0]];
          hands[role] = h;
        }
        const hand = hands[role];
        let i = -1, most = -Infinity;
        hand.forEach((n, k) => { const l = n !== prev && suits(n, cu) ? leanOf(styles[n], cu) : -Infinity; if (l > -2 && l > most) { most = l; i = k; } });
        if (i >= 0) { cu.style = hand.splice(i, 1)[0]; prev = cu.style; return; }
        cu.style = pool.find(n => n !== prev && suits(n, cu) && leanOf(styles[n], cu) > -2) || pool.find(n => suits(n, cu))
          || deal.filter(n => suits(n, cu)).sort((a, b) => leanOf(styles[b], cu) - leanOf(styles[a], cu))[0] || pool[0];
        prev = cu.style;
      });
      return cast;
    }
    // A guest style (Rebus) isn't dealt like the others: now and then it takes a block it suits (one with a picture),
    // 3 blocks or more after the last it took, most times for a prop (a calendar, a clock: 70%), less for a picture
    // (45%); a chorus coming back takes it again where it had it. A moment, not a habit.
    function guestPass(chunks, tag) {
      const guests = use.filter(n => styles[n].guest);
      if (!guests.length || deal === use) return;
      let last = -9;
      chunks.forEach((cu, c) => {
        if (!cu.n) return;
        const ref = cu.ref != null ? chunks[cu.ref] : null;
        if (ref) { if (guests.includes(ref.style) && suits(ref.style, cu)) { cu.dealt = cu.style; cu.style = ref.style; last = c; } return; }
        const g = guests.filter(n => suits(n, cu));
        if (!g.length || c - last < 3) return;
        const r = random(hash(`${tag}\0${cu.seed}\0guest`));
        if (r() < (cu.doodle >= 3 ? 0.7 : 0.45)) { cu.dealt = cu.style; cu.style = g[Math.floor(r() * g.length)]; last = c; }
      });
    }
    // The chorus grows: each time it comes round its blocks are a little bigger and bolder and beat harder than the time
    // before, up to all the area holds at the song's last (cu.grow, 0 to 1; none in a song that sings it once). Smaller
    // first rather than bigger last: most blocks fill their area as it is.
    const GROW = 0.13;
    function chorusGrowth(chunks, roles, keyOf) {
      const visits = [];
      let run = null;
      for (const cu of chunks) {
        if (!cu.n) continue;
        const r = roles[cu.from], k = keyOf(cu.from);
        if (r !== "chorus" && r !== "peak") { run = null; continue; }
        // (one straight after another: its first line again, after 3 blocks or more)
        if (!run || run.length >= 3 && k === keyOf(run[0].from)) visits.push(run = []);
        run.push(cu);
      }
      if (visits.length > 1) visits.forEach((v, i) => v.forEach(cu => { cu.grow = i / (visits.length - 1); }));
    }
    // Duets: lyrics put a second singer in brackets. A run of 3 words or more in brackets (or a whole line of 2) that
    // isn't only ooh and yeah is a voice of its own; in a song with two of those or more, that voice shows on the right,
    // full size, in the colour of brackets and a style of its own (one through the song, a second for blocks where the
    // first voice has it), and the first keeps left. Other brackets stay the tag on their line (placeRows).
    // cu.duet: "all" (the second voice's block) or "both" (cu.voice: which words are the second's, per line).
    const ADLIB = /^(O+H*|U+H*|A+H+|E+H+|H+E+Y+|Y+E+A+H*|Y+A+H*|Y+O+|A+Y+E*|M+|H+M+|L+A+|N+A+|D+A+|D+O+|W+O+A*H*|W+H*O+A+H*|H+U+H+|(HA)+H*|O?K|OKAY|SKR+T*|B+R+)$/;
    function duetPass(chunks, toks, tag) {
      const voice = toks.map(ts => {
        const f = ts.map(() => false);
        for (let i = 0; i < ts.length; i++) {
          if (!ts[i].aside) continue;
          let j = i; while (j < ts.length && ts[j].aside) j++;
          const sung = ts.slice(i, j).filter(t => !ADLIB.test(norm(t.w))).length;
          if (sung >= 2 && (j - i >= 3 || j - i === ts.length)) f.fill(true, i, j);
          i = j;
        }
        return f;
      });
      if (voice.reduce((a, f) => a + f.filter((v, i) => v && !f[i - 1]).length, 0) < 2) return;
      // the second voice's styles: for a whole line, not loud, none that takes the whole area
      const ok = use.filter(n => { const S = styles[n]; return S.kind === "line" && !S.guest && !S.roomy && !S.cjk && !S.block && !S.doodle; });
      const calm = ok.filter(n => styles[n].energy !== "loud"), rnd = random(hash(`${tag}\0duet`)), pool = [...(calm.length ? calm : ok)], picks = [];
      while (pool.length && picks.length < 3) picks.push(pool.splice(Math.floor(rnd() * pool.length), 1)[0]);
      for (const cu of chunks) {
        if (!cu.n) continue;
        const v = voice.slice(cu.from, cu.to), f = v.flat(), n = f.filter(Boolean).length;
        cu.side = -1;
        if (!n) continue;
        // (two voices come before a guest's picture)
        if (n < f.length && f.length - n >= 2 && styles[cu.style].guest && cu.dealt) { cu.style = cu.dealt; cu.kinds = null; }
        const other = picks.find(p => p !== cu.style && (!styles[p].most || n <= styles[p].most)) || picks[0] || cu.style;
        if (n === f.length) { cu.duet = "all"; cu.side = 1; cu.style = other; }
        else if (f.length - n >= 2 && !styles[cu.style].guest) { cu.duet = "both"; cu.voice = v; cu.second = other; }
      }
    }
    // Pictures wear out: a song draws each kind in 3 blocks at most (a chorus coming back counts), and never in two
    // blocks running, so a song full of "star" or "night" doesn't draw the same star line after line; the blocks
    // between just have their words. Counted where a picture style draws it (Notebook: 2 a block, 1 under 4
    // words; the others: their first 2 kinds). A guest (Rebus, Weather, Map) left with nothing to draw goes
    // back to the style it was dealt.
    function pictureBudget(chunks, toks) {
      const used = {}, last = {};
      chunks.forEach((cu, c) => {
        if (!cu.n) return;
        const ts = toks.slice(cu.from, cu.to).flat(), found = doodlesIn(ts);
        let S = styles[cu.style];
        const okFor = S => new Set(found.map(f => f.kind).filter(k => (used[k] || 0) < 3 && last[k] !== c - 1 && (!S.draws || S.draws.has(k))));
        let ok = okFor(S);
        if (S.needs && cu.dealt && !found.some(f => ok.has(f.kind) && f.prio >= S.needs)) { cu.style = cu.dealt; S = styles[cu.style]; ok = okFor(S); }
        if (!(S.doodle || S.needs)) return;
        cu.kinds = ok;
        for (const f of doodlePick(ts, S.needs ? 2 : cu.n >= 4 ? 2 : 1, ok)) { used[f.kind] = (used[f.kind] || 0) + 1; last[f.kind] = c; }
      });
    }
    function planOf(song) {
      const lines = song.lines;
      // (the words too: corrected lyrics with the same times are planned again; hashed only when the lines change)
      if (lines !== planLines) { planLines = lines; planWords = hash(lines.map(l => l.w).join("\n")); }
      // (and which play: a song started again is planned again, with what the sound memory has learned of it since)
      // (and the tints: a cover's colours arrive a moment after the song; the line on screen keeps its colours, the next
      // takes the new tint)
      const pal = tintsOf(song);
      const k = `${song.title}\0${song.artist}\0${lines.length}\0${lines[0].t}\0${lines[lines.length - 1].t}\0${planWords}\0${playNo}\0${pal.join()}\0${visualVersion}`;
      if (k === planKey) return plan;
      planKey = k;
      const toks = lines.map(l => toksOf(l.w));
      script = scriptOf(lines); cjkTail = script ? CJK_FONTS[script] : "";
      const vert = script === "ja" || script === "zh";
      use = vert ? useAll : useAll.filter(n => !styles[n].cjk);
      if (!use.length) use = useAll;
      // (a guest style is not dealt: guestPass)
      deal = use.filter(n => !styles[n].guest); if (!deal.length) deal = use;
      markRepeats(toks);
      const hook = markHook(toks, song.title);
      const chunks = [], chunkOf = [];
      const letters = k => toks[k].reduce((a, t) => a + wideLen(t.w) + 1, 0), keyAt = k => toks[k].map(t => norm(t.w)).join(" ");
      const seen = new Set();
      for (let i = 0; i < lines.length;) {
        let j = i + 1, n = toks[i].length, chars = letters(i);
        if (n) while (j < lines.length) {
          const m = toks[j].length;
          if (!m) break;
          const since = lines[j].t - lines[i].t;
          // A few words on screen under 0.8 s join the next line even when that makes a long block.
          const quick = since < MIN_SHOW && n + m <= (since < 800 && n <= 4 ? 2 * MOST_WORDS : MOST_WORDS);
          const chain = lines[j].t - lines[j - 1].t < CHAIN_GAP && since < CHAIN_SPAN && j - i < CHAIN_LINES && n + m <= CHAIN_WORDS && chars + letters(j) <= CHAIN_LETTERS
            && !(seen.has(keyAt(j)) && j - i >= 1 && !seen.has(keyAt(i)));
          if (!quick && !chain) break;
          n += m; chars += letters(j); j++;
        }
        for (let x = i; x < j; x++) seen.add(keyAt(x));
        for (let x = i; x < j; x++) chunkOf[x] = chunks.length;
        chunks.push({ from: i, to: j, t: lines[i].t, n, seed: i, ref: null });
        i = j;
      }
      chunks.forEach((cu, c) => {
        cu.dur = (c + 1 < chunks.length ? chunks[c + 1].t : lines[cu.to - 1].t + 5000) - cu.t;
        const ts = toks.slice(cu.from, cu.to).flat();
        cu.bang = ts.some(t => t.bang); cu.hook = ts.some(t => t.hook);
        // what it could draw (Notebook's and Rebus's pictures): 3 a prop (a calendar, a clock), 2 a picture, 1 an arrow
        cu.found = doodlesIn(ts).map(d => ({ kind: d.kind, prio: d.prio }));
        cu.doodle = cu.found.reduce((a, d) => Math.max(a, d.prio), 0);
        // mostly Japanese or Chinese letters: a block a `cjk` style suits
        const all = ts.map(t => t.w).join(""); cu.cjk = vert && (all.match(CJK_ALL) || []).length >= 0.5 * lettersIn(all).length;
      });
      const keyOf = i => toks[i].map(t => norm(t.w)).join(" ");
      chunks.forEach(cu => {
        const key = keyOf(cu.from);
        if (!key) return;
        for (let j = cu.from - 4; j >= 0; j--) if (keyOf(j) === key) {
          const ref = chunks[chunkOf[j]];
          cu.ref = chunkOf[j];
          const same = ref.to - ref.from === cu.to - cu.from && Array.from({ length: cu.to - cu.from }, (_, x) => keyOf(cu.from + x) === keyOf(ref.from + x)).every(Boolean);
          if (same) cu.seed = ref.seed;
          break;
        }
      });
      const tag = `${song.title}\0${song.artist}`;
      let profile = null, tint = pal[hash(`${tag}\0tint`) % pal.length];
      const mem = ear ? soundOf(songKeyOf(song)) : null;
      const vocals = BEAT ? vocalTraits(lines, toks) : null;
      const personality = BEAT ? personalityOf(mem?.visual, vocals) : null;
      if (SHAPE) {
        profile = shapeOf(lines, toks);
        profile.personality = personality;
        // From a song's second play: what it sounded like (soundOf), when the area hears the sound.
        if (mem) soundTouch(songKeyOf(song));
        profile.sound = mem && { weight: mem.weight ?? 0, density: mem.density, dynamics: mem.dynamics, pulse: mem.pulse, steady: mem.steady, frozen: !!mem.frozen };
        const th = THEMES.find(x => x.name === profile.theme);
        // a theme: one of the two colours nearest its hue, by the song's seed (so songs of a theme still differ)
        if (th) { const near = [...pal].sort((a, b) => hueGap(a, th.hue) - hueGap(b, th.hue)); tint = near[hash(`${tag}\0tint`) % Math.min(2, near.length)]; }
        profile.cast = castOf(chunks, profile, th, tag);
        profile.tint = tint;
      } else if (use.length === 1 || o.mix === "song") {
        const one = deal[deal.length === 1 ? 0 : hash(`${tag}\0style`) % deal.length];
        for (const cu of chunks) cu.style = one;
      } else {
        let hand = [], round = 0, prev = null;
        const used = {};
        chunks.forEach(cu => {
          if (!cu.n) { cu.style = deal[0]; return; } // nothing to show (a line of only punctuation)
          let name = cu.ref != null && suits(chunks[cu.ref].style, cu) ? chunks[cu.ref].style : null;
          if (!name) {
            if (!hand.length) {
              const rnd = random(hash(`${tag}\0${round++}\0deck`));
              hand = [...deal];
              for (let i = hand.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [hand[i], hand[j]] = [hand[j], hand[i]]; }
              if (hand[0] === prev) [hand[0], hand[1]] = [hand[1], hand[0]];
            }
            let i = -1, most = -Infinity;
            hand.forEach((x, k) => { const l = x !== prev && suits(x, cu) ? leanOf(styles[x], cu) : -Infinity; if (l > -2 && l > most) { most = l; i = k; } });
            if (i < 0) { // no card left this round suits it: the least used style that does, else the next card anyway
              const ok = deal.filter(x => x !== prev && suits(x, cu)).sort((a, b) => (used[a] || 0) - (used[b] || 0) || leanOf(styles[b], cu) - leanOf(styles[a], cu));
              name = ok[0] || hand[0];
              i = hand.indexOf(name);
            } else name = hand[i];
            if (i >= 0) hand.splice(i, 1);
          }
          cu.style = name; used[name] = (used[name] || 0) + 1; prev = name;
        });
      }
      if (SHAPE || o.mix !== "song") guestPass(chunks, tag); // (one style per song: that one only)
      pictureBudget(chunks, toks);
      // A fixed style and the per-line mix can also recognise a returning chorus without changing their cast.
      if (BEAT && !SHAPE && (personality || chunks.some(c => c.ref != null))) {
        const { roles } = shapeOf(lines, toks);
        for (const cu of chunks) cu.role = roles[cu.from];
      }
      const parts = shapeOf(lines, toks);
      // (which part of the song a block is, whatever mixes the styles; without a chorus to find, the hook's blocks count)
      for (const cu of chunks) cu.section = (parts.shaped ? parts.roles[cu.from] : cu.hook ? "chorus" : null) || null;
      chorusGrowth(chunks, parts.roles, keyOf);
      if (SHAPE || o.mix !== "song") duetPass(chunks, toks, tag); // (one style per song: brackets stay a tag)
      if (personality) for (const cu of chunks) cu.motion = motionOf(personality, cu, cu.style, tag);
      plan = { toks, chunks, hook, profile, tint, personality,
        visual: { key: songKey, names: personality?.names || [], vocals, version: visualVersion } };
      return plan;
    }

    // Held words. Where the host has word times, the time from a word to the next one in its line is mostly the word
    // being sung, so a word that takes much longer than the song's usual word is held: at least 2.4 times the median
    // gap inside lines (counted over the song's word-timed lines, 20 gaps or more), at least 650 ms, at least 1.5 times
    // the median per syllable (long words take longer anyway), at most 6 s. A line's last word counts only when its
    // line has a real end ("e" at least 150 ms before the next line starts). Estimated times say nothing: no word is held.
    function wordMedianOf(song, toks) {
      const k = `${song.title}\0${song.artist}\0${song.lines.length}\0${song.words || ""}`;
      if (k === wordKey) return wordMed;
      const gaps = [];
      song.lines.forEach((l, i) => { const d = l.d; if (Array.isArray(d) && d.length === toks[i].length) for (let j = 1; j < d.length; j++) if (d[j] > d[j - 1]) gaps.push(d[j] - d[j - 1]); });
      gaps.sort((a, b) => a - b);
      wordKey = k; wordMed = gaps.length >= 20 ? gaps[gaps.length >> 1] : 0;
      return wordMed;
    }

    // A style that needs room (roomy: orbit's rings, which shrink whole to fit) gives way to another of the area's
    // styles where the area leaves its words small: under 36 px (curved words need more than straight ones), or under
    // 35% of the size the other gets there (classic where the area has it, otherwise one by the block's seed). In a
    // full-screen area at the usual size orbit's words are 50-60 px and stay; in an 800 x 300 one 17-24 px and go.
    // part (scenezones.js, with several lyrics areas): for a block with both, "main", the block without its side words
    // (sideOf), "side", only those; "hook", only the first run of the hook's words in it (hookRun).
    function layout(song, ci, W, H, part) {
      const spot = lastSpot, st = layoutAs(song, ci, W, H, null, part);
      if (!st || !st.S.roomy) return st;
      const cu = planOf(song).chunks[ci], alt = deal.filter(n => !styles[n].roomy && suits(n, cu));
      if (!alt.length) return st;
      const other = alt.includes("classic") ? "classic" : alt[hash(`${song.title}\0${cu.seed}`) % alt.length];
      const mine = textPx(st), after = lastSpot;
      lastSpot = spot;
      const st2 = layoutAs(song, ci, W, H, other, part);
      if (st2 && (mine < 36 || mine < 0.35 * textPx(st2))) return st2;
      lastSpot = after;
      return st;
    }
    const textPx = st => { const v = st.items.map(it => it.px || 0).sort((a, b) => a - b); return (v[v.length >> 1] || 0) * st.fit; };
    function layoutAs(song, ci, W, H, force, part) {
      const lines = song.lines, P = planOf(song), ch = P.chunks, cu = ch[ci], at = cu.seed;
      const mine = P.toks.slice(cu.from, cu.to);
      const duo = part === "lead" || part === "second";
      const mark = duo ? cu.voice : part === "hook" ? hookRun(mine) : part && hasSide(mine) ? mine.map(sideOf) : null, split = !!mark;
      let toks = split ? mine.flatMap((l, i) => l.map((t, j) => (mark[i][j] ? { ...t, side: true } : t))) : mine.flat();
      // (a duet's second voice: words of their own, not a tag on the line)
      if (!part && cu.duet === "all" || duo) toks = toks.map(t => (t.side || !duo ? { ...t, aside: false, voice: true } : t));
      if (!toks.length) return null;
      const t0 = cu.t, t1 = ci + 1 < ch.length ? ch[ci + 1].t : lines[cu.to - 1].t + 5000;
      const name = force || (part === "second" && cu.second) || cu.style, S = styles[name];
      const fam = (S.keepFont && S.font) || (o.family && o.family()) || S.font || FALLBACK, weight = S.weight || "";
      const rnd = random(hash(`${song.title}\0${song.artist}\0${at}`)), pick = a => a[Math.floor(rnd() * a.length)];
      const width = (s, px, f, wt) => { meas.font = fontOf(px, f || fam, wt ?? weight); return meas.measureText(s).width; };
      // Words in quotes (someone else's words, a sign, a title) read as spoken: a bold italic serif, a little bigger
      // (a serif looks smaller at the same size), where words sit in rows; where the area has a font of its own or the
      // style keeps its own, that font in italic. Anywhere else (a word laid out by the style alone), the word's own
      // font in italic, so it keeps the room it was given.
      const ownQ = (o.family && o.family()) || S.keepFont;
      const QUOTE = ownQ ? { font: fam, weight: `italic ${weight}`.trim(), k: 1 } : { font: SERIF, weight: "italic bold", k: 1.08 };
      // A word with "!" is shouted: a wide, black sans (against the usual tall, narrow Impact), 15% bigger, leaning
      // back 5°, with a glow of the tint (markLook); with a font of the area's or the style's own, that font at its
      // heaviest. A word in quotes keeps its spoken font and still gets the size, the lean and the glow.
      const BANG = ownQ ? { font: fam, weight: "900", k: 1.15 } : { font: `"Segoe UI Black", "Arial Black", sans-serif`, weight: "900", k: 1.15 };
      // A word with "?" wonders: a thin, light sans (Segoe UI Light), 10% bigger as thin letters look small, in the
      // tint's light colour, swaying a little for as long as it shows (markLook); with a font of the area's or the
      // style's own, that font at its lightest.
      const ASK = ownQ ? { font: fam, weight: "300", k: 1.05 } : { font: `"Segoe UI Light", "Segoe UI", sans-serif`, weight: "300", k: 1.1 };
      const lookOf = i => (toks[i].quote ? QUOTE : toks[i].bang ? BANG : toks[i].ask ? ASK : null);
      // When each word comes in: line by line, when it is sung where the host knows (a line's "d": ms after its start,
      // per word, from LRCLIB; "e": when its last word ends), otherwise at the song's own pace (paceOf), by length,
      // leaving the last word on screen 350 ms or so (at least half the line's time goes to words coming in).
      const times = [], holds = []; let end = t0;
      const med = wordMedianOf(song, P.toks);
      const segs = []; // each line's words: [first, past the last, latest a word may come in]
      for (let k = cu.from; k < cu.to; k++) {
        const ws = P.toks[k].map(t => t.w);
        if (!ws.length) continue;
        segs.push([times.length, times.length + ws.length, (k + 1 < cu.to ? lines[k + 1].t : t1) - 150]);
        const s0 = lines[k].t, gap = (k + 1 < cu.to ? lines[k + 1].t : t1) - s0, d = lines[k].d;
        if (Array.isArray(d) && d.length === ws.length) {
          const next = k + 1 < lines.length ? lines[k + 1].t - s0 : Infinity;
          d.forEach((x, j) => {
            const at = Math.max(0, Math.min(+x || 0, gap - 150)), e = +lines[k].e || 0;
            const to = j + 1 < d.length ? +d[j + 1] : e && e <= next - 150 ? e : NaN, dur = to - x;
            const long = med && dur >= Math.max(650, 2.4 * med) && dur <= 6000 && dur >= (syllablesOf(ws[j]) || 1) * med * 1.5;
            holds[times.length] = long || (stretched(ws[j]) && dur >= 450 && dur <= 6000) ? { t: s0 + at, end: s0 + Math.min(to, gap) } : null;
            times.push(s0 + at);
          });
          end = s0 + Math.min(gap, Math.max(d[d.length - 1] + 300, +lines[k].e || 0));
          continue;
        }
        const all = ws.reduce((a, x) => a + weightOf(x), 0) || 1, room = Math.max(gap * 0.5, Math.min(gap * 0.9, gap - 350));
        const span = Math.max(Math.min(300, room), Math.min(all * paceOf(song, P.toks), room));
        let done = 0;
        const i0 = times.length;
        for (const x of ws) { times.push(s0 + span * done / all); done += weightOf(x); }
        end = s0 + span;
        // Held words without word times, guessed (est: shown a little less): a word spelled long ("sooo", "o-o-oh")
        // until the next word, 700 ms at least (it is sung longer than its letters say); and a short line's last word (6 words at most) when the line lasts much longer than
        // its words take (900 ms or more, and 2.5 words' time, to spare) and a line with words follows: that time is
        // mostly the word held, up to 3 s of it.
        const stop = s0 + gap - 200;
        ws.forEach((x, j) => {
          const t = times[i0 + j], to = j + 1 < ws.length ? times[i0 + j + 1] : stop;
          const e2 = Math.min(stop, t + 4000, Math.max(to, t + 700));
          if (stretched(x) && e2 - t >= 400) holds[i0 + j] = { t, end: e2, est: true };
        });
        const last = i0 + ws.length - 1;
        if (!holds[last] && k + 1 < lines.length && P.toks[k + 1].length && ws.length <= 6 && gap - span >= Math.max(900, 2.5 * span / ws.length)) {
          const t = times[last], to = Math.min(stop, t + 3000);
          if (to - t >= 700) holds[last] = { t, end: to, est: true };
        }
      }
      // Only the block's main words, or only its side words (part), each when it is sung; a line's last one kept ends
      // its row.
      if (split) {
        const keep = t => !!t.side === (part !== "main" && part !== "lead"), nt = [], ntimes = [], nholds = [], nsegs = [];
        for (const [a, b, last] of segs) {
          const n0 = nt.length;
          for (let i = a; i < b; i++) if (keep(toks[i])) { nt.push(toks[i]); ntimes.push(times[i]); nholds.push(holds[i] || null); }
          if (nt.length > n0) { nt[nt.length - 1] = { ...nt[nt.length - 1], brk: true }; nsegs.push([n0, nt.length, last]); }
        }
        if (!nt.length) return null;
        toks = nt; times.splice(0, times.length, ...ntimes); holds.splice(0, holds.length, ...nholds); segs.splice(0, segs.length, ...nsegs);
      }
      // Words in brackets (backing vocals, ad-libs) go after their line's main words, on a row of their own, and come
      // in after them: "(oh) I love you (love you)" shows I LOVE YOU, then OH LOVE YOU below. A line all in brackets
      // stays as it is.
      if (toks.some(t => t.aside)) {
        const order = [];
        for (const [a, b] of segs) {
          const idx = Array.from({ length: b - a }, (_, j) => a + j), main = idx.filter(i => !toks[i].aside);
          order.push(...(main.length && main.length < idx.length ? [...main, ...idx.filter(i => toks[i].aside)] : idx));
        }
        const nt = [], ntimes = [], nholds = [];
        for (const [a, b, last] of segs) {
          const part = order.slice(a, b);
          part.forEach((i, j) => {
            const tk = { ...toks[i] }, moved = tk.aside && part.slice(0, j).some(x => x > i);
            const next = part[j + 1]; // a row breaks where the brackets start and at the line's end
            tk.brk = toks[i].brk || next == null || !!toks[next].aside !== !!tk.aside;
            const prev = ntimes.length > a ? ntimes[ntimes.length - 1] : -Infinity;
            const t = moved ? Math.min(last, Math.max(times[i], prev + 220)) : Math.max(times[i], prev);
            nt.push(tk); ntimes.push(t); nholds.push(t === times[i] ? holds[i] : null);
          });
        }
        toks = nt; times.splice(0, times.length, ...ntimes); holds.splice(0, holds.length, ...nholds);
        end = Math.max(end, Math.min(t1, Math.max(...ntimes) + 300));
      }
      // Words in quotes start and end a row of their own, so they can hang off the line too (placeRows).
      if (toks.some(t => t.quote) && toks.some(t => !t.quote))
        toks = toks.map((t, k) => (k + 1 < toks.length && !t.brk && !!toks[k + 1].quote !== !!t.quote ? { ...t, brk: true } : t));
      // The hook's words, and words said again in their own line (an echo: "running RUNNING RUNNING"), in a line with
      // other words (not in brackets or quotes), hang off it the same way (`hang`): a row of their own. A line that is
      // all hook stays a line. An echo hangs only where it reads as one: right after the word it repeats ("running
      // running"), or running to a phrase's end ("don't you stop, she said, don't you stop"); "every window, every door"
      // stays together.
      if (toks.some(t => t.hook || t.echo)) {
        const plain = t => !t.aside && !t.quote, ok = new Set();
        for (const [a, b] of segs) for (let i = a; i < b; i++) {
          if (!plain(toks[i]) || !toks[i].echo || toks[i].hook || (i > a && toks[i - 1].echo && plain(toks[i - 1]) && !toks[i - 1].hook)) continue;
          let j = i; while (j + 1 < b && plain(toks[j + 1]) && toks[j + 1].echo && !toks[j + 1].hook) j++;
          if (toks[j].brk || (i > a && norm(toks[i - 1].w) === norm(toks[i].w))) for (let k = i; k <= j; k++) ok.add(k);
        }
        const hangs = i => plain(toks[i]) && (toks[i].hook || ok.has(i));
        for (const [a, b] of segs) {
          const idx = Array.from({ length: b - a }, (_, j) => a + j);
          if (idx.some(i => plain(toks[i]) && !hangs(i)) && idx.some(hangs))
            for (const i of idx.filter(hangs)) toks[i] = { ...toks[i], hang: true };
        }
        toks = toks.map((t, k) => (k + 1 < toks.length && !t.brk && !!toks[k + 1].hang !== !!t.hang ? { ...t, brk: true } : t));
      }
      const words = toks.map(t => t.w.toLocaleUpperCase());
      rnd(); // (was the line's colour pick: kept so each line's layout stays as it was)
      // White text; the song's tint, its hue drifting up to 25° either way through the song; flash: the tint, lighter.
      const tag = `${song.title}\0${song.artist}`, songEnd = Math.max(60000, lines[lines.length - 1].t);
      const motion = cu.motion, treatment = motion?.treatment;
      const arc = treatment === "bounce" ? 36 : treatment === "fade" || treatment === "drift" ? 12 : 25;
      const accent = hueTurn(P.tint, arc * Math.sin(2 * Math.PI * t0 / songEnd + hash(tag) % 7));
      const main = WHITE, flash = mixHex(accent, WHITE, 0.45);
      // Words in brackets: the tint's hue turned a third of the way round or more, the deepest of those (a pale one
      // would read as white): blue gives coral, pink periwinkle, violet peach, mint purple, amber indigo.
      const aside = [120, 150, 180, -150, -120].map(d => hueTurn(accent, d)).reduce((x, y) => (lum(y) < lum(x) ? y : x));
      const L = {
        words, marks: toks, t0, t1, end, times, W, H, base: o.size * 3.4, rnd, pick, width, family: fam,
        lines: segs.map(([a, b]) => [a, b]), // each line's words [from, past the last]
        ownFont: !!(o.family && o.family()) && !S.keepFont, // the area has a font set: styles keep to it
        role: cu.section, // the block's part of the song: "chorus", "peak" (its last)...
        kinds: cu.kinds || null, // the pictures the song still lets this block draw (pictureBudget)
        // Rows of words [from, to): at most `most` words or `letters` letters (a longer word gets a row of its own); a
        // row ends where a phrase does (a comma, a full stop, the end of a line...).
        rowsOf(from, to, most = 2, letters = 13) {
          // The area's shape stretches rows: a wide, flat area (wider than 2.2:1) takes longer rows, up to 4 times, so a
          // long line isn't stacked tall and shrunk to nothing; a thin upright one (narrower than 0.8:1) shorter ones.
          const shape = W / Math.max(1, H), k = shape > 2.2 ? Math.min(4, shape / 2.2) : shape < 0.8 ? Math.max(0.45, shape / 0.8) : 1;
          most = Math.max(1, Math.round(most * k)); letters = Math.max(6, Math.round(letters * k));
          const rows = [];
          for (let k = from; k < to; k++) {
            const r = rows[rows.length - 1];
            if (r && r.to - r.from < most && !toks[k - 1].brk && wideLen(words.slice(r.from, k + 1).join(" ")) <= letters) r.to = k + 1;
            else rows.push({ from: k, to: k + 1 });
          }
          return rows;
        },
        // Words of rows {from, to, f (size factor)} as items, rows stacked around 0; align: "center", "left", "right",
        // "stairs" (rows step right up to the widest), "mirror" (the other way).
        placeRows(rows, base, align) {
          // Each word's size: a "big" keyword gets room to grow, a word in brackets is smaller.
          const grow = i => (keywordOf(words[i])?.effect === "big" ? BIG : 1), size = i => (toks[i].aside ? ASIDE : 1) * (toks[i].quote ? QUOTE.k : 1) * (toks[i].bang ? BANG.k : toks[i].ask ? ASK.k : 1);
          const wOf = (i, px) => { const q = lookOf(i); return (q ? width(words[i], px * size(i), q.font, q.weight) : width(words[i], px * size(i))) * grow(i); };
          for (const r of rows) {
            r.px = base * r.f;
            r.w = width(" ", r.px) * (r.to - r.from - 1);
            for (let i = r.from; i < r.to; i++) r.w += wOf(i, r.px);
          }
          // Words in brackets or quotes, or the hook, in a block with other words, hang off the line as an add-on, tilted up 7°: after
          // a row of the line, a tag tucked under that row's end, sticking out to the right; before the line (a quote that
          // opens it), a tag over the start of its first row, sticking out to the left. Rows of them in a run share a start.
          const all = (r, m) => { for (let i = r.from; i < r.to; i++) if (!toks[i][m]) return false; return true; };
          rows.forEach(r => { r.kind = all(r, "aside") ? "aside" : all(r, "quote") ? "quote" : all(r, "hang") ? "hang" : "main"; });
          const first = rows.findIndex(r => r.kind === "main");
          rows.forEach((r, k) => { r.tag = first >= 0 && r.kind !== "main"; r.before = r.tag && k < first; });
          const step = r => (r.tag ? r.px * (r.kind === "aside" ? ASIDE : 1) * 0.9 : r.px * 0.95), TAG = -7 * DEG;
          const total = rows.reduce((a, r) => a + step(r), 0), bw = Math.max(...rows.filter(r => !r.tag).map(r => r.w));
          const big = rows.findIndex(r => r.w === bw);
          const xOf = (r, k) => (align === "left" ? -bw / 2 : align === "right" ? bw / 2 - r.w
            : align === "stairs" || align === "mirror" ? ((align === "stairs") === (k < big) ? bw / 2 - r.w : -bw / 2) : -r.w / 2);
          // A tag after the line clears the row above it: its letters' tops (measured, in its font) below that row's
          // letters' bottoms, with a gap, the 7° tilt's lift over the part tucked under counted; a long tag tucks under
          // 1.2 letters' height at most. (A fixed step let a tall font, or a long tilted word, run into the row.)
          const inkOf = (r, down) => {
            let m = 0;
            meas.textBaseline = "middle";
            for (let i = r.from; i < r.to; i++) {
              const q = lookOf(i), b = (meas.font = fontOf(r.px * size(i), q ? q.font : fam, q ? q.weight : weight), meas.measureText(words[i]));
              m = Math.max(m, down ? b.actualBoundingBoxDescent ?? r.px * 0.35 : b.actualBoundingBoxAscent ?? r.px * 0.35);
            }
            return m; // (meas stays on "middle", as every word's ink is measured)
          };
          const items = []; let y = -total / 2, lastX = 0, lastW = 0, tagX = null, more = 0;
          const firstX = first >= 0 ? xOf(rows[first], first) : 0;
          rows.forEach((r, k) => {
            y += step(r);
            let x = xOf(r, k);
            const h = r.tag && r.kind === "aside" ? ASIDE : 1;
            if (r.before) x = tagX ??= firstX - Math.max(...rows.filter(q => q.before).map(q => q.w)) * 0.75;
            else if (r.tag) {
              x = tagX ??= lastX + lastW - Math.min(r.w * 0.25, r.px * h * 1.2);
              const p = rows[k - 1];
              if (p) {
                const hp = p.tag && p.kind === "aside" ? ASIDE : 1, under = p.tag ? 0 : Math.max(0, lastX + lastW - x);
                const dcy = step(r) + p.px * hp * 0.35 - r.px * h * 0.35;
                const need = inkOf(p, true) + inkOf(r, false) + r.px * 0.1 + under * Math.tan(-TAG);
                if (need > dcy) { y += need - dcy; more += need - dcy; }
              }
            } else { tagX = null; lastX = x; lastW = r.w; }
            const x0 = x, space = width(" ", r.px) * (r.tag ? 0.85 : 1);
            for (let i = r.from; i < r.to; i++) {
              const ww = wOf(i, r.px), cx = x + ww / 2;
              items.push({ word: i, text: words[i], cx, cy: y - r.px * h * 0.35 + (r.tag ? (cx - x0) * Math.tan(TAG) : 0),
                px: r.px * size(i), w: ww, row: k, sized: true, ...(r.tag ? { rot: TAG } : {}),
                ...(lookOf(i) ? { font: lookOf(i).font, weight: lookOf(i).weight, quoted: toks[i].quote } : {}) });
              x += ww + space;
            }
          });
          if (more) for (const it of items) it.cy -= more / 2; // still centred
          return items;
        },
      };
      const out = S.layout(L);
      const st = {
        name, S, family: fam, weight, items: out.items, t0, t1, base: L.base, width, motion,
        grow: part === "side" || part === "hook" ? null : cu.grow ?? null,
        beatK: (cu.beatK ?? 1) * (cu.grow == null ? 1 : 0.85 + 0.15 * cu.grow), heldK: (cu.heldK ?? 1) * (motion?.held ?? 1),
        role: cu.role, reprise: cu.ref == null || part === "side" || part === "hook" ? 0 : cu.role === "peak" ? 2 : cu.role === "chorus" ? 1 : 0,
        colors: { main, accent, flash, aside }, extra: out, mask,
        entrance: out.entrance && treatment ? (treatment === "drift" || treatment === "fade" ? "slide" : treatment === "slam" ? "zoom" : "pop") : out.entrance,
      };
      // (was the draw for swapping the line's colours halfway, taken out: kept so each line's tilt and place stay as they were)
      if (name !== "ribbon" && t1 - t0 > 3500) rnd();
      for (const it of st.items) {
        // Marks (punctuation, repeats, the hook) go to items that show one word (not two words at once).
        const tk = toks[it.word], one = !!tk && String(it.key ?? it.text).toLocaleUpperCase() === words[it.word];
        if (one && (tk.aside || tk.voice || tk.quote || tk.bang || tk.ask || tk.rep > 1 || tk.again > 1 || tk.hook)) {
          it.mk = tk;
          if (tk.aside && !it.sized) it.px *= ASIDE;
          if (tk.quote && (!it.quoted || it.font !== QUOTE.font) && !/italic/.test(it.weight ?? weight)) it.weight = `italic ${it.weight ?? weight}`.trim();
          if (tk.bang) it.rot = (it.rot ?? 0) - 5 * DEG;
          else if (tk.ask && !tk.quote && !it.sized) it.weight = "300"; // lighter letters are narrower: it still fits
        }
        it.t ??= times[it.word] ?? t0; it.rot ??= 0; it.font ??= fam;
        if (it.pic) { // a picture (Notebook's, Rebus's: picItem): its box, its keyword's colour
          const e = doodleExt(it.pic.kind), k = it.pic.k, kc = keywordOf(words[it.word]);
          it.ink = e.map(v => v * k); it.w = it.ink[2] - it.ink[0]; it.kw = null;
          if (kc && isHex(kc.color) && !whitish(kc.color)) it.color = kc.color;
          continue;
        }
        if (it.box) { it.ink = it.box; it.w = it.box[2] - it.box[0]; it.kw = null; continue; } // a shape of the style's own (Map's route, Weather's sky)
        if (HELD && holds[it.word] && one && it.t === holds[it.word].t) {
          const h = it.hold = holds[it.word];
          it.holdEnd = it.end != null && it.end - h.end < 350 ? Math.max(h.t + (h.end - h.t) * 0.6, Math.min(h.end, it.end - 300)) : h.end;
        }
        // key: the word as sung, when the text is spaced out or recased
        it.kw = keywordOf(it.key ?? it.text) || (one && tk.hook ? HOOK : null);
        // Japanese, Chinese or Korean letters in a face that is heavy by itself (Impact, Arial Black...: no weight given)
        // come from a font without that heaviness (fontOf): drawn bold, so they keep the style's weight.
        const wt = it.weight ?? weight;
        if (cjkTail && !/bold|\d/.test(wt) && HEAVY_SELF.test(it.font) && CJK_KO.test(it.text)) it.weight = `${wt} bold`.trim();
        if (it.letterBox) { it.ink = it.letterBox.map(v => v * it.px); it.w = it.ink[2] - it.ink[0]; continue; } // letters of the style's own (Scrawl's)
        it.w = width(it.text, it.px, it.font, it.weight);
        meas.font = fontOf(it.px, it.font, it.weight ?? weight);
        const m = meas.measureText(it.text);
        it.ink = [-(m.actualBoundingBoxLeft || m.width / 2), -(m.actualBoundingBoxAscent || it.px * 0.45),
          m.actualBoundingBoxRight || m.width / 2, m.actualBoundingBoxDescent || it.px * 0.45];
      }
      if (glossNow) st.glossed = glossLay(st, toks, glossNow);
      st.washes = st.items.filter(it => it.kw && !it.kw.own).map(it => ({ item: it, t: it.t + SWITCH, color: it.kw.color && isHex(it.kw.color) ? it.kw.color : null, effect: it.kw.effect }))
        .filter((w, k, all) => all.findIndex(x => x.item.word === w.item.word) === k); // a word drawn as several items washes once
      // A music break after the block (breaks): the singing ends (bs: the last word sung, a held one let go) 4 s or
      // more before the next words (be: the next block with words, past empty and ♪ lines; 25 s after the song's last
      // line for the last block).
      if (BRK) {
        let be = t1;
        for (let j = ci + 1; j < ch.length && !ch[j].n; j++) be = j + 1 < ch.length ? ch[j + 1].t : lines[lines.length - 1].t + 25000;
        if (ci + 1 >= ch.length) be = lines[lines.length - 1].t + 25000;
        const bs = Math.max(end, ...st.items.map(it => (it.hold ? it.holdEnd : it.t + 400))); // (held words Off: none held)
        if (be - bs >= 4000) st.brk = { bs, be, kind: leaveKind(name, S) };
      }
      // The ink of every word through its animation (sampled), shadow included, and through its leaving in a break;
      // then of the block as it moves.
      const beatRoom = 1 + beatMost(S, st.beatK);
      const box = [Infinity, Infinity, -Infinity, -Infinity];
      for (const it of st.items) {
        const hold = it.hold ? [it.holdEnd - 1, it.holdEnd + 40, it.holdEnd + 150] : [];
        const at = [t0, ...[0, 20, 45, 80, 120, 160, 220, 300, 450, 700, 1200].map(a => it.t + a), ...hold, t1 - 1].map(ms => [ms]);
        if (Number.isFinite(it.nextRow)) at.push([it.nextRow], [it.nextRow + 210]);
        // (a word that grows as it goes, as Tunnel's flying past: its last moments, still partly seen)
        if (Number.isFinite(it.end) && it.end > it.t && it.end < t1) at.push([it.end - 60], [it.end - 25], [it.end - 1]);
        if (st.brk) { const tl = st.brk.bs, d = leaveDur(it, st.brk.kind); at.push(...[0.25, 0.5, 0.75, 0.95].map(f => [tl + d * f, tl])); }
        inkOf(st, it, at, beatRoom, box);
      }
      let [x0, y0, x1, y1] = box;
      if (!isFinite(x0)) return null;
      st.tilt = out.tilt ?? (rnd() - 0.5) * 9 * DEG;
      st.zoom = out.zoom ?? 0.06;
      let zmax = 1, shake = 0, brot = 0;
      for (let k = 0; k <= 8; k++) {
        const b = blockAt(st, k / 8, t0 + (t1 - t0) * k / 8);
        zmax = Math.max(zmax, b.zoom); shake = Math.max(shake, b.shake || 0, Math.abs(b.dx || 0), Math.abs(b.dy || 0)); brot = Math.max(brot, Math.abs(b.rot || 0));
      }
      st.cx = (x0 + x1) / 2; st.cy = (y0 + y1) / 2;
      const bw2 = (x1 - x0) / 2, bh2 = (y1 - y0) / 2, ang = Math.abs(st.tilt) + brot;
      const c = Math.abs(Math.cos(ang)), s = Math.abs(Math.sin(ang));
      const reachX = (bw2 * c + bh2 * s) * zmax, reachY = (bw2 * s + bh2 * c) * zmax;
      st.fit = Math.min(1, (W * SAFE - shake) / reachX, (H * SAFE - shake) / reachY);
      if (st.grow != null) st.fit *= 1 - GROW * (1 - st.grow);
      // Where in the area: with room to spare (a big area, a short line), one of nine spots (a corner, an edge's middle,
      // the middle), never the last line's; otherwise a little off the middle.
      const roomX = Math.max(0, W * SAFE - shake - reachX * st.fit), roomY = Math.max(0, H * SAFE - shake - reachY * st.fit);
      // (in a duet each voice keeps to its side)
      const side = part === "second" ? 1 : part === "lead" ? -1 : part ? 0 : cu.side || 0;
      if (side || roomX > W * 0.08 || roomY > H * 0.08) {
        let spot = Math.floor(rnd() * 9);
        if (spot === lastSpot) spot = (spot + 1 + Math.floor(rnd() * 8)) % 9;
        if (side) spot = duo ? 3 + side + 1 : spot - spot % 3 + side + 1;
        lastSpot = spot;
        st.jx = ((spot % 3) - 1) * roomX * 0.85 + (rnd() - 0.5) * roomX * 0.15;
        st.jy = (Math.floor(spot / 3) - 1) * roomY * 0.85 + (rnd() - 0.5) * roomY * 0.15;
      } else {
        st.jx = (rnd() - 0.5) * 2 * roomX * 0.6;
        st.jy = (rnd() - 0.5) * 2 * roomY * 0.6;
      }
      st.reach = [reachX * st.fit + shake, reachY * st.fit + shake];
      return st;
    }

    // Glosses for the block's words (glossable: another script's): each word's on one of its items, under it (or over,
    // by GLOSS_SIDE) at 30% of its size, in the style's subtitle font (SUB_LOOKS), as wide as the word and half the
    // space to its neighbours in the row (a lone word: up to twice its own width); rows of words move apart where a
    // gloss would touch the row below (the block stays centred). A word drawn as copies (echo): on the biggest copy;
    // as pieces in a row (its letters): under them all. A gloss moves, turns and fades with its word, as it's drawn
    // in the word's own place (paintItem). [any glossed]
    function glossLay(st, toks, to) {
      const look = SUB_LOOKS[st.name] || SUB_PLAIN, side = GLOSS_SIDE[st.name] || "under";
      const fam = (o.family && o.family()) || look.font || UI, weight = look.weight === "bold" || look.weight === "900" ? "700" : "600";
      const flat = it => Math.abs(it.rot || 0) < 0.35;
      const byWord = new Map();
      for (const it of st.items) if (it.word != null && toks[it.word] && it.text) (byWord.get(it.word) || byWord.set(it.word, []).get(it.word)).push(it);
      const hosts = [];
      for (const [i, its] of byWord) {
        const w = toks[i].w;
        if (!glossable(w, to)) continue;
        let host, x0, x1;
        if (its.length === 1 || its.every(it => it.text === its[0].text)) {
          host = its.reduce((a, b) => (b.px >= a.px ? b : a));
          x0 = -host.w / 2; x1 = host.w / 2;
        } else {
          host = its[0];
          if (!its.every(it => flat(it) && Math.abs((it.rot || 0) - (host.rot || 0)) < 0.05 && Math.abs(it.cy - host.cy) < host.px * 0.3)) continue;
          x0 = Math.min(...its.map(it => it.cx - it.w / 2)) - host.cx; x1 = Math.max(...its.map(it => it.cx + it.w / 2)) - host.cx;
        }
        // (30% of the word, at least a quarter of the block's own size, so small words' glosses stay readable, at most 45%)
        const gp = Math.max(10, Math.min(Math.max(host.px * 0.3, st.base * 0.25), st.base * 0.45)), r = host.rot || 0, pads = GLOSS_PAD[st.name] || [0, 0];
        // (a word standing up, as side's first: its gloss on the outer side, away from the words beside it)
        const sd = Math.abs(r) > 1 ? (r < 0 ? "over" : "under") : side;
        host.gl = { word: w, to, px: gp, x: (x0 + x1) / 2, span: x1 - x0, side: sd, fam, weight, upper: !!look.upper, glow: !!look.glow, maxW: Math.max(x1 - x0, gp * 3) };
        host.gl.y = sd === "over" ? host.ink[1] - host.px * pads[0] - gp * 0.75 : host.ink[3] + host.px * pads[1] + gp * 0.75;
        hosts.push(host);
      }
      if (!hosts.length) return false;
      // rows: the flat items by height
      const rows = [];
      for (const it of st.items.filter(flat).sort((a, b) => a.cy - b.cy)) {
        const r = rows.find(r => Math.abs(r.cy - it.cy) < Math.max(r.px, it.px) * 0.3);
        if (r) r.items.push(it); else rows.push({ cy: it.cy, px: it.px, items: [it] });
      }
      // widths: half the gap to the next word either side in its row
      for (const h of hosts) {
        if (!flat(h)) { h.gl.maxW = Math.max(h.gl.span, h.gl.px * 4); continue; }
        const row = rows.find(r => r.items.includes(h)), c = h.cx + h.gl.x, half = h.gl.span / 2;
        let room = Infinity;
        for (const o2 of row ? row.items : []) {
          if (o2 === h || o2.word === h.word) continue;
          const oc = o2.cx, ow = (o2.gl ? Math.max(o2.w, o2.gl.span) : o2.w) / 2;
          const gap = Math.abs(oc - c) - ow - half;
          if (gap >= -h.px * 0.05) room = Math.min(room, half + Math.max(0, gap) / 2);
        }
        h.gl.maxW = room === Infinity ? Math.max(h.gl.span * 2, h.gl.px * 8) : Math.max(h.gl.span, room * 2);
      }
      // the gloss's ink: its text's width where known by now, else a little wider than its word, five letters' height
      // at least; then that's all it may take when the host's answer comes (the block isn't laid out again: it would
      // move): a longer one is cut short
      const glW = h => {
        const raw = GLOSS.map.get(h.gl.word);
        if (!raw) return (h.gl.capW = Math.min(h.gl.maxW, Math.max(h.gl.span * 1.15, h.gl.px * 5)));
        subMeas.font = `${h.gl.weight} ${h.gl.px}px ${h.gl.fam}`;
        return Math.min(h.gl.maxW, subMeas.measureText(h.gl.upper ? raw.toLocaleUpperCase() : raw).width);
      };
      const PAD = GLOSS_PAD[st.name] || [0, 0];
      const ext = it => { // [left, top, right, bottom] around its centre, what the style draws and gloss included
        const [l, t, r, b] = [it.ink[0], it.ink[1] - it.px * PAD[0], it.ink[2], it.ink[3] + it.px * PAD[1]];
        if (!it.gl) return [l, t, r, b];
        const g = it.gl, w2 = glW(it) / 2;
        return [Math.min(l, g.x - w2), Math.min(t, g.y - g.px * 0.7), Math.max(r, g.x + w2), Math.max(b, g.y + g.px * 0.7)];
      };
      // (as placed: a word tilted a little, as a row of the stairs or a word shouted, rises at one end)
      const turned = it => {
        const [l, t, r, b] = ext(it), c = Math.cos(it.rot || 0), s = Math.sin(it.rot || 0);
        const pts = [[l, t], [r, t], [l, b], [r, b]].map(([u, v]) => [u * c - v * s, u * s + v * c]);
        return [Math.min(...pts.map(q => q[0])), Math.min(...pts.map(q => q[1])), Math.max(...pts.map(q => q[0])), Math.max(...pts.map(q => q[1]))];
      };
      // apart: top to bottom, each word (and all below it) moves down until it clears the glosses under the words
      // above it, and its own gloss over it the words above, by a gap; then the block is centred again. (Word by
      // word, not by heights: a style's rows of very different sizes, a big word under small ones, overlap in
      // height.) A row a style laid out (placeRows' `row`) moves whole, so its band or slip stays under all of it.
      const flatItems = st.items.filter(flat), units = [];
      for (const it of flatItems) {
        const u = it.row != null ? units.find(u => u.row === it.row) : null;
        if (u) u.items.push(it); else units.push({ row: it.row ?? null, items: [it] });
      }
      const topOf = u => Math.min(...u.items.map(it => it.cy + it.ink[1]));
      units.sort((a, b) => topOf(a) - topOf(b));
      let acc = 0;
      units.forEach((unit, k) => {
        let need = 0;
        for (const lo of unit.items) {
          const el = turned(lo);
          for (let j = 0; j < k; j++) for (const up of units[j].items) {
            if (up.word === lo.word || !((up.gl && up.gl.side === "under") || (lo.gl && lo.gl.side === "over"))) continue;
            const eu = turned(up);
            if (up.cx + eu[2] <= lo.cx + el[0] || lo.cx + el[2] <= up.cx + eu[0]) continue; // side by side
            // (only a word below: its top under the other's middle; words in one place, shown one at a time as
            // oneword's, or rows a style moves itself as credits', stay)
            if (lo.cy + lo.ink[1] < up.cy + (up.ink[1] + up.ink[3]) / 2) continue;
            need = Math.max(need, up.cy + eu[3] + Math.max(up.px, lo.px) * 0.1 - (lo.cy + el[1]));
          }
        }
        if (need > 0.5) { for (let j = k; j < units.length; j++) for (const it of units[j].items) it.cy += need; acc += need; }
      });
      if (acc) for (const it of st.items) it.cy -= acc / 2;
      for (const h of hosts) h.inkG = ext(h);
      return true;
    }
    // A word's gloss, in the word's own place (paintItem's), fitted to its room once per answer from the host:
    // smaller to 72% before it is cut short ("…").
    function glossFit(g) {
      const raw = GLOSS.map.get(g.word);
      if (!raw) return null;
      let f = g.fit;
      if (!f || f.v !== GLOSS.version) {
        let text = tidyGloss(raw, g.to);
        if (g.upper) text = text.toLocaleUpperCase();
        let font = "";
        const most = Math.min(g.maxW, g.capW ?? Infinity);
        for (const k of [1, 0.86, 0.72]) {
          font = `${g.weight} ${Math.max(9, g.px * k).toFixed(1)}px ${g.fam}`; subMeas.font = font;
          if (subMeas.measureText(text).width <= most) break;
        }
        if (subMeas.measureText(text).width > most) {
          while (text.length > 1 && subMeas.measureText(text + "…").width > most) text = text.slice(0, -1);
          text = text.trimEnd() + "…";
        }
        subMeas.font = font;
        f = g.fit = { v: GLOSS.version, text, font, w: subMeas.measureText(text).width };
      }
      return f.text ? f : null;
    }
    function paintGloss(ctx, st, it, color) {
      const g = it.gl, f = glossFit(g);
      if (!f) return;
      ctx.save();
      ctx.font = f.font; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.filter = "none";
      ctx.globalAlpha *= 0.92;
      if (g.glow) { ctx.shadowColor = isHex(st.colors.accent) ? st.colors.accent : "rgba(0,0,0,0.6)"; ctx.shadowBlur = g.px * 0.6; ctx.shadowOffsetY = 0; }
      else { ctx.shadowColor = "rgba(0,0,0,0.65)"; ctx.shadowBlur = g.px * 0.35; ctx.shadowOffsetY = g.px * 0.06; }
      ctx.fillStyle = isHex(color) ? mixHex(color, WHITE, 0.6) : WHITE;
      C2D.fillText.call(ctx, f.text, g.x, g.y);
      ctx.restore();
    }

    // Grows box [x0, y0, x1, y1] to the ink of item `it` at each [ms, tl?] (tl: leaving from then), shadow included.
    function inkOf(st, it, at, beatRoom, box) {
      const sx = st.brk ? { ...st, t1: Math.max(st.t1, st.brk.be) } : st;
      for (const [ms, tl] of at) {
        const a = tl == null ? look(st, it, ms) : leaveLook(look(sx, it, tl), it, ms, tl, st.brk.kind);
        if (!a) continue;
        const sc = (a.sc ?? 1) * beatRoom, pad = (a.pad || 0) + (a.halo || 0) + Math.abs(a.ghost || 0) + it.px * 0.16 + Math.abs(a.split || 0) + (BEAT ? it.px * 0.2 : 0), r = it.rot + (a.rot || 0); // the beat: room for its glow too
        const [l, t, rr, b] = it.inkG || it.ink, c = Math.cos(r), s = Math.sin(r), px = pad + (a.padX || 0); // padX: sideways only (inkG: its gloss too)
        const pb = pad + (a.rain != null ? it.px : 0); // a keyword's rain falls about a word's height below it
        for (const [u, v] of [[l - px, t - pad], [rr + px, t - pad], [l - px, b + pb], [rr + px, b + pb]]) {
          const X = it.cx + (a.dx || 0) + (u * c - v * s) * sc, Y = it.cy + (a.dy || 0) + (u * s + v * c) * sc;
          box[0] = Math.min(box[0], X); box[2] = Math.max(box[2], X); box[1] = Math.min(box[1], Y); box[3] = Math.max(box[3], Y);
        }
      }
      return box;
    }
    const blockAt = (st, prog, ms) => {
      const b = st.S.block ? st.S.block(prog, ms, st) : {};
      return { zoom: b.zoom ?? 1 + st.zoom * clamp01(prog), dx: b.dx || 0, dy: b.dy || 0, rot: b.rot || 0, shake: b.shake || 0 };
    };
    // The words on screen as a keyword switches (keywordLook): its colour (or the tint, for one without), most at
    // first and gone in WASH ms, with a glow, and a shake for a shaking or glitching keyword, a beat for a pulsing or
    // big one. Each keyword word washes once; the hook doesn't (it comes too often).
    function washLook(st, it, ms, a) {
      let w = null;
      for (const x of st.washes) if (x.item !== it && ms >= x.t && ms < x.t + WASH && ms >= it.t) w = x;
      if (!w) return a;
      const e = Math.pow(1 - (ms - w.t) / WASH, 2), c = w.color || st.colors.accent;
      a = { ...a, wash: { color: c, k: 0.8 * e } };
      if (!a.glow && isHex(c)) { a.glow = c; a.washGlow = true; a.halo = Math.max(a.halo || 0, it.px * 0.25 * e); }
      if (w.effect === "shake" || w.effect === "glitch") {
        a.dx = (a.dx || 0) + it.px * 0.04 * e * noise(ms, 40, (it.word || 0) + 3); a.dy = (a.dy || 0) + it.px * 0.04 * e * noise(ms, 40, (it.word || 0) + 11);
      } else if (w.effect === "pulse" || w.effect === "big") a.sc = (a.sc ?? 1) * (1 + 0.1 * e);
      return a;
    }
    function look(st, it, ms) {
      let a = st.S.animate ? st.S.animate(it, ms, st) : entranceLook(it, ms, st.entrance);
      if (!a) return a;
      if (st.washes && st.washes.length && !it.kw) a = washLook(st, it, ms, a);
      if (it.kw) a = keywordLook({ ...a }, it, ms);
      if (it.mk) a = markLook(it.kw ? a : { ...a }, it, ms);
      if (st.grow && st.S.energy !== "calm") { a = it.kw || it.mk ? a : { ...a }; a.hBold = Math.max(a.hBold || 0, it.px * 0.014 * st.grow); } // (the chorus grown: bolder)
      if (it.hold && ms >= it.t) a = holdLook(it.kw || it.mk ? a : { ...a }, it, ms, HELD * (st.heldK ?? 1), st.S);
      return a;
    }
    function colorOf(st, role) {
      if (role === "main") return st.colors.main;
      if (role === "accent") return st.colors.accent;
      if (role === "flash") return st.colors.flash;
      if (role === "aside") return st.colors.aside;
      return role || st.colors.main;
    }

    // Subtitles: the host translated the song's lyrics (song.tr, each line's "x": Program settings, "Translate lyrics").
    // The translation of the line being sung shows in a calm row under the block, upright, in the block's style's way
    // (SUB_LOOKS), wherever the block went; the room for it (st.room, at the area's bottom) is kept out of the block's
    // fit, so the block moves up and fits as before, and the row always has room under it. Only for all of the lyrics
    // or their main part: not side words, an echo, a block leaving, a gap or a music break. Off with o.subtitles === false; a song without "tr" draws as it always did.
    const SUBS = o.subtitles !== false, SUB_BOTTOM = 0.055;
    const subMeas = document.createElement("canvas").getContext("2d");
    const subIdx = (song, cu) => { const out = []; for (let i = cu.from; i < cu.to; i++) { const x = song.lines[i]?.x; if (typeof x === "string" && x.trim()) out.push(i); } return out; };
    // Words into rows of at most `max` px at `font`: [rows] (a word longer than a row stays whole; Japanese and
    // Chinese, written without spaces, break between any two characters, as they do).
    const SUB_CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u;
    function subRows(text, font, max, track = 0) {
      subMeas.font = font;
      const wd = s => subMeas.measureText(s).width + track * s.length;
      const rows = []; let row = "";
      const units = String(text).split(/(\s+)/).flatMap(w => (SUB_CJK.test(w) ? [...w] : [w])).filter(w => w !== "");
      for (const u of units) {
        if (/^\s+$/.test(u)) { if (row) row += " "; continue; }
        const t = row + u;
        if (row.trim() && wd(t.trimEnd()) > max) { rows.push(row.trimEnd()); row = u; } else row = t;
      }
      row = row.trimEnd();
      if (row) rows.push(row);
      return { rows, wd };
    }
    // The room under a block for its subtitles: type 7.5% of the area's height (at most 5% of its width, 44 px), in
    // as many rows as the longest translation of the block needs at 88% of the width (2 at most: a longer one gets
    // smaller type), 5.5% of the area under them; at most 30% of the area. None below 12 px (unreadable).
    function subRoomOf(song, cu, W, H, part) {
      if (!SUBS || !song.tr || (part && part !== "main") || !cu) return null;
      const idx = subIdx(song, cu);
      if (!idx.length) return null;
      let px = Math.round(Math.min(H * 0.075, W * 0.05, 44));
      const longest = idx.map(i => song.lines[i].x).reduce((a, b) => (b.length > a.length ? b : a), "");
      let rows = subRows(longest, `600 ${px}px ${UI}`, W * 0.88).rows.length;
      if (rows > 2) { px = Math.max(12, Math.round(px * 0.82)); rows = Math.min(2, subRows(longest, `600 ${px}px ${UI}`, W * 0.88).rows.length); }
      // (its rows, a gap above them, and 5.5% of the area below: the subtitle doesn't move, so it needs a little less
      // than the block's 6%, but its shadow and a heavy font reach a little below its line)
      const roomOf = p => rows * p * 1.3 + p * 0.35 + H * SUB_BOTTOM;
      if (roomOf(px) > H * 0.3) px = Math.floor((H * (0.3 - SUB_BOTTOM)) / (rows * 1.3 + 0.35));
      if (px < 12) return null;
      return { px, rows, room: roomOf(px), idx };
    }
    // Glosses for block `cu`: the language they go into, when the song has them (and the page their words), the
    // style takes them, and the block has a word to gloss with one known or still to come (none come after the
    // host said the service failed; none where every word is the same in both languages): else the line's subtitle.
    function glossFor(song, cu) {
      if (!SUBS || !cu || !song.gloss || song.gloss !== GLOSS.marker || GLOSS_SIDE[cu.style] === "line") return null;
      const to = glossTarget(song.gloss);
      let any = false, coming = false;
      for (const l of planOf(song).toks.slice(cu.from, cu.to)) for (const t of l) {
        if (!glossable(t.w, to)) continue;
        const g = GLOSS.map.get(t.w);
        if (g) return to;
        any = true;
        if (g == null && !GLOSS.failed) coming = true;
      }
      return any && coming ? to : null;
    }
    let glossNow = null; // (layoutAs: the language glosses go into, while laying out a block with them)
    function layoutIn(song, ci, W, H, part) {
      const cu = planOf(song).chunks[ci], to = glossFor(song, cu);
      if (to) {
        const spot = lastSpot;
        glossNow = to;
        let st = null;
        try { st = layout(song, ci, W, H, part); } finally { glossNow = null; }
        // (glosses under 11 px on screen can't be read: a small area, a block shrunk to fit)
        const small = st && st.glossed && Math.min(...st.items.filter(it => it.gl).map(it => it.gl.px)) * st.fit < 11;
        if (st && st.glossed && !small) { st.room = 0; st.sub = null; return st; }
        lastSpot = spot; // (laid out by a style without them, as a small area's, or too small: the line's subtitle instead)
      }
      const R = subRoomOf(song, cu, W, H, part);
      const st = layout(song, ci, W, R ? H - R.room : H, part);
      if (st) { st.room = R ? R.room : 0; st.sub = R; }
      return st;
    }
    // Where block `st`'s words are on screen at rest (laid out, before and after their motion: a style's words can
    // come from far off, and its reach covers that), as its middle across, the middle of its height and half of each;
    // kept on it.
    function restOf(st, W, H) {
      if (st.rest) return st.rest;
      const ox = W / 2 + st.jx, oy = (H - (st.room || 0)) / 2 + st.jy, k = st.fit * (1 + st.zoom);
      const c = Math.cos(st.tilt), s = Math.sin(st.tilt);
      // (what the style draws past the letters, as Drip's drops and Marker's stroke: GLOSS_PAD's)
      const [pt, pb] = GLOSS_PAD[st.name] || [0, 0];
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const it of st.items) {
        const [l, t0, r, b0] = it.inkG || it.ink, pad = it.px * 0.16, cr = Math.cos(it.rot), sr = Math.sin(it.rot);
        const t = t0 - it.px * pt, b = b0 + it.px * pb;
        for (const [u, v] of [[l - pad, t - pad], [r + pad, t - pad], [l - pad, b + pad], [r + pad, b + pad]]) {
          const lx = it.cx + u * cr - v * sr - st.cx, ly = it.cy + u * sr + v * cr - st.cy;
          const X = ox + (lx * c - ly * s) * k, Y = oy + (lx * s + ly * c) * k;
          x0 = Math.min(x0, X); x1 = Math.max(x1, X); y0 = Math.min(y0, Y); y1 = Math.max(y1, Y);
        }
      }
      if (!isFinite(x0)) { const [rx, ry] = st.reach || [W / 2, 0]; return (st.rest = { bx: ox, by: oy, rx, ry }); }
      return (st.rest = { bx: (x0 + x1) / 2, by: (y0 + y1) / 2, rx: (x1 - x0) / 2, ry: (y1 - y0) / 2 });
    }
    function drawSub(ctx, W, H, st, ms, song, B) {
      const R = st.sub;
      if (!R || !Array.isArray(song.lines)) return;
      const lines = song.lines;
      // the line being sung: the last of the block's to have started (before the first: the first)
      let li = -1;
      for (const i of R.idx) if (lines[i] && lines[i].t <= ms) li = i;
      if (li < 0) li = R.idx[0];
      const line = lines[li], text = line && typeof line.x === "string" ? line.x.trim() : "";
      if (!text) return;
      const lt = Math.max(st.t0, line.t);
      let alpha = clamp01((ms - lt) / 260) * clamp01((st.t1 - ms) / 180 + (st.brk ? 1 : 0));
      if (B) alpha *= 1 - clamp01((ms - st.brk.bs) / 500); // a music break: the words go, and so does it
      if (alpha <= 0.01) return;
      const look = SUB_LOOKS[st.name] || SUB_PLAIN;
      const fam = (o.family && o.family()) || look.font || UI;
      // With the block, wherever it went (one of nine spots): just under its words at rest, centred on them, at most as
      // wide as they are and a half (and no less than 45% of the area); never lower than at the area's bottom, where
      // its room is.
      // (a narrow block, as Vertical's columns, has rows to spare under it: up to 3 then, as they fit)
      const { bx, by, rx, ry } = restOf(st, W, H);
      const bandK = look.band ? 0.25 : 0, floorY = H - H * SUB_BOTTOM;
      let px = R.px, font, fit, most = R.rows;
      const max = Math.min(W * 0.88, Math.max(W * 0.45, rx * 2 * 1.5)), track = look.track ? px * look.track : 0;
      for (;;) { // smaller until it fits its rows (a line longer than the block's longest is rare: the block's own)
        font = `${look.weight || "600"} ${px}px ${fam}`;
        fit = subRows(look.upper ? text.toLocaleUpperCase() : text, font, max, track);
        const top = Math.min(by + ry + px * 0.3, floorY - R.rows * px * 1.3);
        most = Math.max(R.rows, Math.min(3, Math.floor((floorY - top - px * bandK) / (px * 1.3))));
        if (fit.rows.length <= most || px <= 12) break;
        px = Math.max(12, Math.round(px * 0.9));
      }
      let rows = fit.rows;
      if (rows.length > most) { rows = rows.slice(0, most); rows[most - 1] += "…"; }
      // (rows down from just under the block; at the lowest, up from 5.5% of the area above its bottom)
      // (a band, and its shadow, reach further down: a quarter of a letter higher)
      const lineH = px * 1.3, low = floorY - (rows.length - 0.5) * lineH - px * bandK;
      const y0 = Math.min(low, by + ry + px * 0.3 + lineH * 0.5);
      // (sideways: on the block's middle, kept 6% in from the area's sides, band and all: by the whole line, so a
      // typed one doesn't move as it's typed)
      const wide = Math.max(...rows.map(r => fit.wd(r))) + (look.band ? px * 0.7 : 0);
      const x = wide >= W * 0.88 ? W / 2 : Math.min(Math.max(bx, W * 0.06 + wide / 2), W * 0.94 - wide / 2);
      // (typewriter: its letters typed in, about 28 ms each)
      if (look.type) {
        let left = Math.max(0, Math.floor((ms - lt) / 28));
        rows = rows.map(r => { const s = r.slice(0, left); left = Math.max(0, left - r.length - 1); return s; });
      }
      const accent = st.colors.accent, ink = mixHex(WHITE, accent, look.tint ?? 0.15);
      // karaoke: the row fills with the tint as the line is sung (to the next line's start, 4 s at most)
      const nextT = li + 1 < lines.length ? lines[li + 1].t : line.t + 4000;
      const sung = look.sweep ? clamp01((ms - line.t) / Math.max(400, Math.min(nextT - line.t, 6000) * 0.9)) : 0;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = font; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      if (track && "letterSpacing" in ctx) ctx.letterSpacing = `${track}px`;
      const total = rows.reduce((a, r) => a + fit.wd(r), 0);
      let done = 0;
      rows.forEach((r, k) => {
        const y = y0 + k * lineH, w = fit.wd(r);
        if (look.band) { // a band of the tint behind the row, the words dark on it (a light tint) or white
          const pad = px * 0.35, h = px * 1.15;
          ctx.save();
          ctx.shadowColor = "rgba(0,0,0,0.35)"; ctx.shadowBlur = px * 0.25; ctx.shadowOffsetY = px * 0.06;
          ctx.fillStyle = accent;
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(x - w / 2 - pad, y - h / 2, w + pad * 2, h, px * 0.22); else ctx.rect(x - w / 2 - pad, y - h / 2, w + pad * 2, h);
          ctx.fill();
          ctx.restore();
          ctx.fillStyle = lum(accent) > 0.55 ? "#141414" : WHITE;
          ctx.fillText(r, x, y);
          return;
        }
        ctx.shadowColor = look.glow ? accent : "rgba(0,0,0,0.65)";
        ctx.shadowBlur = px * (look.glow ? 0.45 : 0.2); ctx.shadowOffsetY = look.glow ? 0 : px * 0.05;
        if (look.split) { // a colour split, a hair either side
          ctx.save(); ctx.shadowColor = "transparent"; ctx.globalAlpha = alpha * 0.55;
          ctx.fillStyle = "#ff3b6b"; ctx.fillText(r, x - px * 0.06, y);
          ctx.fillStyle = "#3bf0ff"; ctx.fillText(r, x + px * 0.06, y);
          ctx.restore();
        }
        if (look.hollow) {
          ctx.lineWidth = Math.max(1, px * 0.07); ctx.lineJoin = "round"; ctx.strokeStyle = accent;
          ctx.strokeText(r, x, y);
          ctx.shadowColor = "transparent"; ctx.fillStyle = "rgba(255,255,255,0.18)";
        } else ctx.fillStyle = ink;
        ctx.fillText(r, x, y);
        if (look.sweep && sung > 0) { // the sung part again, in the tint
          const part = clamp01((sung * total - done) / Math.max(1, w));
          if (part > 0) {
            ctx.save();
            ctx.beginPath(); ctx.rect(x - w / 2 - px, y - lineH, (w + px) * part + (part >= 1 ? px : 0), lineH * 2); ctx.clip();
            ctx.shadowColor = "transparent"; ctx.fillStyle = mixHex(accent, WHITE, 0.2);
            ctx.fillText(r, x, y);
            ctx.restore();
          }
        }
        done += w;
      });
      ctx.restore();
    }

    // A duet's block with both voices ("both": duetPass) is two blocks at once: the first voice at the top left of the
    // area, the second at the bottom right (side by side where the area is very wide), each laid out, animated and on
    // the beat for itself: `other` keeps the second's state while the first is drawn. Not with subtitles, whose row
    // needs the area's bottom: its brackets stay a tag then.
    let other = { cur: null, key: "", curGap: false, past: null };
    function asOther(f) {
      const swap = () => { const o1 = { cur, key, curGap, past }; ({ cur, key, curGap, past } = other); other = o1; };
      swap();
      try { return f(); } finally { swap(); }
    }
    const duetAt = (song, ci) => { const cu = planOf(song).chunks[ci]; return !!cu && cu.duet === "both" && !subRoomOf(song, cu, 1600, 900) && !glossFor(song, cu); };
    // (not in an area so small that either voice comes out under 30 px and smaller than with the tag)
    const duetRoom = new WeakMap();
    function duetFits(song, ci, W, H) {
      const cu = planOf(song).chunks[ci], k = `${W | 0}x${H | 0}`;
      let m = duetRoom.get(cu);
      if (!m) duetRoom.set(cu, m = new Map());
      if (!m.has(k)) {
        const spot = lastSpot, [a, b] = duetBoxes(W, H), px = (w, h, part) => { const st = layout(song, ci, w, h, part); return st ? textPx(st) : 0; };
        const least = Math.min(px(a[2], a[3], "lead"), px(b[2], b[3], "second"));
        m.set(k, least >= 30 || least >= px(W, H));
        lastSpot = spot;
      }
      return m.get(k);
    }
    const duetBoxes = (W, H) => (W > H * 3.4 ? [[0, 0, W * 0.6, H], [W * 0.54, 0, W * 0.46, H]] : [[0, 0, W * 0.94, H * 0.62], [W * 0.26, H * 0.54, W * 0.74, H * 0.46]]);
    // f(W, H, part) for each voice in its place on ctx: whether any drew.
    function voices(ctx, W, H, f) {
      const [a, b] = duetBoxes(W, H), at = ([x, y, w, h], part) => { ctx.save(); ctx.translate(x, y); try { return f(w, h, part); } finally { ctx.restore(); } };
      const one = at(a, "lead"), two = asOther(() => at(b, "second"));
      return one || two;
    }
    // The block now as draw() lays it out (for the tests' readings): a duet's first voice.
    function currentShown(W, H) {
      const song = getSong(), ci = shownBlock();
      if (!song || ci < 0 || !duetAt(song, ci) || !duetFits(song, ci, W, H)) return current(W, H);
      const [, , w, h] = duetBoxes(W, H)[0];
      return current(w, h, "lead");
    }
    function current(W, H, part) {
      const song = getSong();
      if (!song || !song.playing || song.sync !== "LINE_SYNCED" || !Array.isArray(song.lines) || !song.lines.length) return null;
      const ch = planOf(song).chunks, ci = lineAt(ch, nowMs());
      if (ci < 0) return null;
      // In an empty (or ♪) line, the block before it, for its music break; draw() shows it only in one.
      let cj = ci;
      if (BRK) while (cj > 0 && !ch[cj].n) cj--;
      curGap = cj !== ci;
      const k = `${song.title}\0${song.artist}\0${cj}\0${ch[cj].t}\0${W | 0}x${H | 0}\0${kwVersion}\0${song.words || ""}\0${part || ""}\0${visualVersion}\0${playNo}\0${SUBS && song.tr || ""}\0${glossFor(song, ch[cj]) || ""}`;
      if (k !== key) { key = k; cur = layoutIn(song, cj, W, H, part); if (cur) Object.assign(cur, { ci: cj, W, H, part }); }
      return cur;
    }
    // The block whose words show at the song's time now (in an empty line with music breaks on: the block before it),
    // or -1. A scene with several lyrics areas keeps a block in one area by it (scenezones.js).
    function shownBlock() {
      const song = getSong();
      if (!song || !Array.isArray(song.lines) || !song.lines.length) return -1;
      const ch = planOf(song).chunks;
      let ci = lineAt(ch, nowMs());
      if (ci < 0) return -1;
      if (BRK) while (ci > 0 && !ch[ci].n) ci--;
      return ci;
    }
    // A block that has gone on to another area (scenezones.js), leaving this one from `at` (this renderer's song ms):
    // "hand" (the default): its words (rows, for a style that leaves by rows) go one by one in reading order, each as
    // a word of the next block lands there and at least 120-220 ms apart, the style's own way (as in a music break),
    // all by 2.6 s; "teleport": all
    // at once, glitching out, within 0.3 s. Words a music break had taken stay gone. Returns whether any is left.
    let past = null;
    // A word shown until its block's end (in a word-at-a-time style, the block's last word), while the block is drawn
    // on past that end (a music break, a hand-over): the same word with its end moved to t1, so it stays until it
    // leaves rather than vanishing as the next line's time comes.
    const stays = new WeakMap();
    function stayTo(it, end0, t1) {
      if (it.end == null || it.end < end0 - 1 || it.end >= t1) return it;
      let c = stays.get(it);
      if (!c || c.end !== t1) { c = { ...it, end: t1 }; stays.set(it, c); }
      return c;
    }
    function drawPast(ctx, W, H, ci, at, how, part) {
      const song = getSong();
      if (!song || !song.playing || !Array.isArray(song.lines) || !song.lines.length) return false;
      if (!part && duetAt(song, ci) && duetFits(song, ci, W, H)) return voices(ctx, W, H, (w, h, p) => drawPast(ctx, w, h, ci, at, how, p));
      const ch = planOf(song).chunks;
      if (!ch[ci] || !ch[ci].n) return false;
      // (moves on the music: a block that went on the beat is gone; in a cut-out, nothing shows)
      if (BEAT) {
        if (Math.abs((exited.get(ch[ci]) ?? -1e9) - at) < 2000) return false;
        const snd = ear.at(performance.now());
        if (snd.cut && performance.now() - snd.cut < 900) return true;
      }
      const k = `${song.title}\0${song.artist}\0${ci}\0${W | 0}x${H | 0}\0${at}\0${how}\0${part || ""}`;
      if (!past || past.k !== k) {
        // the block as this area drew it last (its music break with it), else laid out again
        const st = cur && cur.ci === ci && cur.W === W && cur.H === H && cur.part === part ? cur : layoutIn(song, ci, W, H, part);
        if (!st) return false;
        const B = st === cur && st.brk && st.brk.state;
        if (B && B.done) { past = { k, gone: true }; return false; }
        let nj = ci + 1;
        while (nj < ch.length && !ch[nj].n) nj++;
        const nl = nj < ch.length ? layout(song, nj, W, H) : null;
        const next = nl ? nl.items.map(it => it.t).filter(t => t >= at).sort((a, b) => a - b) : [];
        const order = st.items.slice().sort((a, b) => (a.row ?? 0) - (b.row ?? 0) || a.cx - b.cx);
        const groups = st.S.leaveRows ? [...new Set(order.map(it => it.row))].map(r => order.filter(it => it.row === r)) : byWord(order);
        const tele = how === "teleport", left = new Map();
        const last = next.length ? next[next.length - 1] : at;
        // one at a time: each as a new word lands, but at least `gap` after the one before (220 ms, less in a long
        // block so all are gone by 2.6 s, never under 120)
        const gap = Math.min(220, Math.max(120, 2400 / groups.length));
        let prev = at;
        groups.forEach((g, i) => {
          const t = tele ? at + Math.min(300, 40 * i) : Math.min(at + 2600, Math.max(prev + (i ? gap : 150), next[i] ?? last + gap * (i - next.length + 1)));
          prev = t;
          for (const it of g) left.set(it, t);
        });
        // what hard hits had already taken stays gone (or goes on going), as what a music break had
        if (st.tail) for (const [it, t] of st.tail.left) if (left.has(it)) left.set(it, Math.min(left.get(it), t));
        if (B) for (const [it, evs] of B.ev) {
          let ev = null;
          for (const v of evs) if (v.t <= at) ev = v;
          if (ev && ev.out && left.has(it)) left.set(it, Math.min(left.get(it), ev.t));
        }
        past = { k, st: { ...st, t1: Math.max(st.t1, at + 4000), spinTo: st.t1 }, end0: st.t1, left, kind: tele ? "glitch" : leaveKind(st.name, st.S), at };
      }
      if (past.gone) return false;
      const ms = nowMs(), st = past.st;
      if (ms < at) return false;
      const b = blockAt(st, 1, ms);
      ctx.save();
      ctx.translate(W / 2 + st.jx + b.dx, (H - (st.room || 0)) / 2 + st.jy + b.dy); ctx.rotate(st.tilt + b.rot); // (room: subtitles under it)
      ctx.scale(b.zoom * st.fit, b.zoom * st.fit);
      ctx.translate(-st.cx, -st.cy);
      let any = false;
      for (const it of st.items) {
        const w = stayTo(it, past.end0, st.t1), a0 = look(st, w, ms), a = a0 && leaveLook(a0, w, ms, past.left.get(it), past.kind);
        if (!a) { if (ms < past.left.get(it)) any = true; continue; }
        any = true;
        paintItem(ctx, st, w, a, ms, { loud: 0 });
      }
      ctx.restore();
      return any;
    }

    // Moves on moments of the music heard (listenerOf: moments; with the Beat on, as the song plays, not in a drawn
    // moment), on top of the style's own; as the beat look, none but cut-outs in a ballad (drive under 0.15) and under
    // 0.5 softer (half the kicks, line changes zoom), and the kicks within the room the fit leaves for the beat (8% at
    // most):
    // - a cut-out: the words vanish as the music stops (at most 0.9 s, then they fade back: a quiet part, not a
    //   cut-out), and slam back (big, in the light tint) as it hits again;
    // - a lift (a louder part landing): the block kicks;
    // - hard hits after a line is sung: from 400 ms after its last word (a held one let go) until the next block, in
    //   a gap under a music break's 4 s, each hard hit takes the next word (row, for a style that leaves by rows) in
    //   reading order, the style's own way; more at a time (40 ms apart) when far fewer hits are likely before the
    //   next block (at the rate they came lately); what is left goes with the line change. Only while hard hits come
    //   a second or more (a lone snare in a chorus doesn't take a word);
    // - a line change on the beat: with the beat found (on the half beats when they hit nearly as hard as the beats), on
    //   the last beat 90-520 ms before the next block (and 400 ms or more after its last word is sung) the block goes at once (a
    //   whip, a slam or a zoom, by the block; calm styles zoom), so the next comes in on the beat (an area the block
    //   moves on from doesn't hand it over word by word then); a block that starts within 100 ms of a beat lands with
    //   a kick. Not into a music break (its moves do that).
    // Taught by two songs mapped by hand (their stops, riff hits, build-ups and line changes, on their own clock):
    // these are the ones the sound tells as they happen (a build-up is only clear once it has landed).
    const exited = new WeakMap(); // blocks that went on the beat: when (drawn time)
    const nextBlock = (ch, ci) => { let j = ci + 1; while (j < ch.length && !ch[j].n) j++; return j < ch.length ? ch[j] : null; };
    const kick = (age, k, len = 90) => (age >= 0 && age < len * 5 ? k * Math.exp(-age / len) : 0);
    const stepOf = snd => (snd.half ? snd.per / 2 : snd.per);
    // (sung: when the block's last word is sung, a held one let go, and 400 ms on)
    const sungOf = st => Math.max(...st.items.map(it => (it.hold ? it.holdEnd : it.t + 400)));
    function exitOf(st, ms, snd, ch, nowP, soft) {
      const nb = ch[st.ci + 1];
      if (!snd.per || !nb || !nb.n || st.brk) return null; // (an empty line next: a music break, or the block's end)
      const step = stepOf(snd), pNext = nowP + (nb.t - ms), tb = snd.ph + Math.floor((pNext - 90 - snd.ph) / step) * step;
      if (pNext - tb > 520 || tb <= nowP + (Math.max(st.t0 + 400, sungOf(st)) - ms)) return null;
      const r = hash(`${st.t0}\0exit`) % 3, treatment = st.motion?.treatment;
      const kind = soft || st.S.energy === "calm" || (BEAT_STYLES.has(st.name) && st.name !== "kinetic") || st.motion?.quiet ? "zoom"
        : treatment === "slam" || treatment === "press" ? "slam" : treatment ? "zoom" : ["whip", "slam", "zoom"][r];
      return { t: ms + (tb - nowP), d: Math.min(pNext - tb, 260), kind, dir: r === 1 ? 1 : -1 };
    }
    // { hide, zoom, dx, alpha, flash, leave: Map(item -> drawn time it leaves), kind } for block st at ms.
    function liveMove(st, ms, snd, ch, inBreak) {
      const mv = { hide: false, zoom: 1, dx: 0, alpha: 1, flash: false, leave: null, kind: null }, nowP = performance.now();
      // as the beat look: softer in calm music, and but for cut-outs none in a ballad; kicks within the room the fit
      // leaves for the beat
      const d = driveOf(snd), soft = d < 0.5, room = beatMost(st.S, st.beatK) * (soft ? 0.5 : 1) * (st.motion?.major ?? 1);
      // cut-outs (even in a ballad: a steady sound stopping dead is clear in any song) and lifts
      if (snd.cut) {
        const age = nowP - snd.cut;
        if (st.tail?.left.size) { mv.leave = st.tail.left; mv.kind = leaveKind(st.name, st.S); }
        // Hold the pose at the cut, including the style's own movement. Keep the song clock running
        // so the return can go straight to the right word. Never bring back words already taken.
        if (st.cutAt !== snd.cut) {
          st.cutAt = snd.cut; st.still = ms - age;
          st.stop = inBreak || mv.leave || st.exit && ms >= st.exit.t || st.still < st.t0 ? 0
            : soft || st.S.energy === "calm" ? 1 : st.motion?.stop ?? hash(`${st.t0}\0${st.name}\0stop`) % 3;
        }
        if (age < 900) {
          if (!st.stop) mv.hide = true;
          else {
            mv.still = st.still;
            mv.alpha = (st.stop === 1 ? 0.72 : 0.88) * clamp01((900 - age) / 300);
            mv.skeleton = st.stop === 2 && !st.S.paint;
          }
          return mv;
        }
        mv.alpha = clamp01((age - 900) / 300);
        return mv;
      }
      const back = nowP - snd.back;
      if (back >= 0 && back < 260) { mv.zoom += room * Math.pow(1 - back / 260, 3); mv.flash = !soft && !st.motion?.quiet && back < 110; }
      const backZoom = mv.zoom; // (the return's slam, kept while words leave)
      if (d < 0.15) return mv;
      // Only a driving chorus gets the heavier landing. The word shapes compress on impact and
      // settle in place. A verse gets the ordinary kick. Neither adds to a return or an exit.
      const age = nowP - snd.lift;
      if (!inBreak && mv.zoom === 1 && age >= 0 && age < 550 && age <= ms - st.t0) {
        if (snd.drive >= 0.55 && (st.role === "chorus" || st.role === "peak") && (!st.part || st.part === "main") && st.S.energy !== "calm" && (st.motion?.major ?? 1) >= 0.65) {
          const force = (st.role === "peak" ? 1 : 0.78) * room;
          mv.press = force * Math.pow(clamp01(1 - age / 220), 2);
          mv.zoom += force * Math.pow(clamp01(1 - age / 360), 2);
        } else mv.zoom += kick(age, room * 0.75, 110);
      }
      if (st.ci == null || inBreak || st.brk) return mv;
      const nb = nextBlock(ch, st.ci);
      // hard hits take the words
      const from = sungOf(st), to = nb ? nb.t - 60 : -Infinity;
      if (st.tail && ms < from - 100) st.tail = null; // (played back to before it)
      if (to - from >= 500 && ms >= from && ms < to && (snd.rate || 0) >= 1) {
        let T = st.tail;
        if (!T) {
          const order = st.items.slice().sort((a, b) => (a.row ?? 0) - (b.row ?? 0) || a.cx - b.cx);
          T = st.tail = { n: snd.hitN, left: new Map(), groups: st.S.leaveRows ? [...new Set(order.map(it => it.row))].map(r => order.filter(it => it.row === r)) : byWord(order), i: 0 };
        }
        if (snd.hitN !== T.n) {
          T.n = snd.hitN;
          const R = T.groups.length - T.i;
          if (R > 0 && nowP - snd.hitAt < 150) {
            const k = Math.max(1, Math.round(R / Math.max(1, (snd.rate || 0) * (to - ms) / 1000)));
            for (let j = 0; j < k && T.i < T.groups.length; j++, T.i++) for (const it of T.groups[T.i]) T.left.set(it, ms + 40 * j);
          }
        }
      }
      if (st.tail && st.tail.left.size) { mv.leave = st.tail.left; mv.kind = leaveKind(st.name, st.S); mv.zoom = backZoom; mv.press = 0; }
      // the line change on the beat (worked out until it starts, then kept)
      if (!(st.exit && ms >= st.exit.t)) st.exit = exitOf(st, ms, snd, ch, nowP, soft);
      const ex = st.exit;
      if (ex && ms >= ex.t) {
        mv.zoom = 1; mv.press = 0; mv.flash = false;
        const e = Math.min(1, (ms - ex.t) / ex.d);
        if (e >= 1) { exited.set(ch[st.ci], ex.t); mv.hide = true; return mv; }
        if (ex.kind === "whip") {
          // Kinetic has already moved the whole poster. A short exit keeps its wide rows inside the area.
          mv.dx += ex.dir * st.W * (st.name === "kinetic" ? 0.09 : 0.45) * e * e;
          mv.alpha *= 1 - e * e;
        }
        else if (ex.kind === "slam") { mv.zoom *= 1 + room * e; mv.alpha *= 1 - e; mv.flash = mv.flash || e < 0.3; }
        else { mv.zoom *= 1 - 0.35 * e * e; mv.alpha *= 1 - e * e; }
      }
      // landing on a beat (decided as the block starts)
      if (st.land === undefined && ms >= st.t0) {
        st.land = null;
        if (snd.per && ms - st.t0 < 150) {
          const step = stepOf(snd), p0 = nowP + (st.t0 - ms), tb = snd.ph + Math.round((p0 - snd.ph) / step) * step;
          if (Math.abs(tb - p0) <= 100) st.land = st.t0 + Math.max(0, tb - p0);
        }
      }
      if (st.land != null && !mv.leave && mv.alpha === 1 && mv.zoom === 1) mv.zoom += kick(ms - st.land, room * 0.75, 70);
      return mv;
    }
    // A look moved by the music: leaving (from mv.leave), faded, in the light tint.
    function liveLook(a, it0, it, ms, mv) {
      if (mv.leave && mv.leave.has(it0)) { a = leaveLook(a, it, ms, mv.leave.get(it0), mv.kind); if (!a) return null; }
      if (mv.alpha < 1 || mv.flash) a = { ...a, alpha: (a.alpha ?? 1) * mv.alpha, ...(mv.flash ? { color: "flash" } : {}) };
      if (mv.skeleton) a.beatHollow = 0.94;
      if (mv.press) a.beatY = 1 - 1.65 * mv.press;
      return a;
    }

    // Draws the line playing into ctx (W x H). Returns whether anything was drawn.
    function draw(ctx, W, H, msOverride, part) {
      // The sound: in loud parts words lean to the tint; the beat. Heard on every frame, words or not,
      // so the beat is already found when the words come in.
      const live = msOverride == null;
      const snd = live && ear ? ear.at(performance.now()) : { loud: 0 };
      // The sound memory hears which song plays, and where (only from the live position, not a drawn moment).
      if (ear && msOverride == null) {
        const song = getSong();
        if (song && song.playing && Array.isArray(song.lines) && song.lines.length) playNo = ear.song(songKeyOf(song), nowMs(), song.lines[song.lines.length - 1].t, performance.now());
      }
      if (!part) {
        const song = getSong(), ci = song && song.playing ? shownBlock() : -1;
        if (ci >= 0 && duetAt(song, ci) && duetFits(song, ci, W, H)) return voices(ctx, W, H, (w, h, p) => drawBlock(ctx, w, h, msOverride, p, snd));
      }
      return drawBlock(ctx, W, H, msOverride, part, snd);
    }
    function drawBlock(ctx, W, H, msOverride, part, snd) {
      const live = msOverride == null;
      const st = current(W, H, part);
      if (!st) return false;
      if (live && BEAT) currentVisual = plan.visual;
      let ms = msOverride ?? nowMs();
      const ms0 = ms;
      // A music break: the words leave on strong beats, and come back in their places as others leave (B.ev). In an
      // empty line there is nothing to draw but one.
      // (played back to before a break's moves: it is worked out again)
      if (live && st.brk && st.brk.state && ms < st.brk.state.from - 300) st.brk.state = null;
      const B = live && st.brk && ms >= st.brk.bs ? breakAt(st, ms, snd) : null;
      if (curGap && !B) return false;
      const sx = B ? B.st : st;
      // (a line on past its end, as through a music break, keeps the block where it ended: the fit only covers 0-1)
      let mv = null;
      if (BEAT && msOverride == null) {
        mv = liveMove(st, ms, snd, planOf(getSong()).chunks, !!B || curGap);
        if (mv.hide) { st.pulse = null; return true; }
        ms = mv.still ?? ms;
      }
      // (the area as it is before the block's moves: Weather draws over all of it)
      st.screen = sx.screen = { m: ctx.getTransform(), W, H };
      const b = blockAt(st, Math.min(1, (ms - st.t0) / Math.max(1, st.t1 - st.t0)), ms);
      if (mv) { b.zoom *= Math.min(mv.zoom, 1 + beatMost(st.S, st.beatK)); b.dx += mv.dx; }
      ctx.save();
      ctx.translate(W / 2 + st.jx + b.dx, (H - (st.room || 0)) / 2 + st.jy + b.dy); ctx.rotate(st.tilt + b.rot); // (room: subtitles under it)
      ctx.scale(b.zoom * st.fit, b.zoom * st.fit);
      ctx.translate(-st.cx, -st.cy);
      // A section landing, exit or break already owns the movement. Never stack a word kick on a block kick.
      const pulse = mv && beatAt(st, ms, snd, !!B || mv.flash || mv.zoom !== 1 || mv.alpha < 1 || mv.leave);
      for (let it of st.items) {
        let a;
        const it0 = it, ev = B && lastEvent(B, it, ms);
        if (!ev) { if (B) it = stayTo(it, st.t1, sx.t1); a = look(sx, it, ms); }
        else if (ev.out) { it = stayTo(ev.base, st.t1, sx.t1); const a0 = look(sx, it, ms); a = a0 && leaveLook(a0, it, ms, ev.t, st.brk.state.kind); }
        else { it = ev.again; a = look(sx, it, ms); } // back: the word again, its entrance from then
        if (a && mv) a = liveLook(a, it0, it, ms, mv);
        if (!a) continue;
        if (pulse && it.word === pulse.word && it.t <= pulse.ms - 120) onBeat(a, it, st, pulse);
        paintItem(ctx, sx, it, a, ms, snd);
      }
      ctx.restore();
      if (st.sub) drawSub(ctx, W, H, st, ms0, getSong(), B);
      return true;
    }
    // How much the music drives it (snd.drive, 0-1; Strong counts 0.3 more after the ballad cutoff): under 0.15 none; under 0.5
    // every 8th beat; then once a bar (Strong: every 2nd beat from 0.7); and gentler the calmer it is.
    const driveOf = snd => snd.drive < 0.15 ? snd.drive : clamp01((snd.drive ?? 0.5) + (BEAT === 2 ? 0.3 : 0));
    // Music breaks go by the music alone: a Strong beat (a look on the words) doesn't make a ballad's break busier.
    const breakDrive = snd => clamp01(snd.drive ?? 0.5);
    // A word's items together (echo's copies, a word drawn in parts): one group to leave and come back.
    const byWord = items => { const m = new Map(); for (const it of items) { const k = it.word ?? it; (m.get(k) || m.set(k, []).get(k)).push(it); } return [...m.values()]; };
    // Choose once at the grid time. A late frame must pick the same word, and the next beat mustn't
    // cut a recovery short. Each area owns its pulse because its visible words can be different.
    let accentAt = -Infinity;
    function beatAt(st, ms, snd, busy) {
      const d = driveOf(snd), now = performance.now();
      if (busy || !snd.per || d < 0.15) { st.pulse = null; return null; }
      let p = st.pulse;
      if (p && (now - p.at >= 740 || Math.abs(ms - p.ms - (now - p.at)) > 180)) p = st.pulse = null;
      if (!p) {
        const every = d < 0.5 || st.motion?.quiet ? 8 : BEAT === 2 && d >= 0.7 ? 2 : 4;
        const ahead = d >= 0.5 && snd.conf >= 0.8 && st.S.energy !== "calm" && !st.motion?.quiet ? 110 : 0;
        const n = Math.floor((now + ahead - snd.ph) / snd.per);
        const at = snd.ph + n * snd.per, t = ms + at - now;
        // Moving the accent mustn't squeeze two pulses together when the preferred place changes.
        if ((n - (snd.down ?? 0)) % every || now - at > 100 || t < st.t0 || t >= st.t1 ||
          (st.lastBeat != null && Math.abs(at - st.lastBeat) < 0.8 * every * snd.per)) return null;
        if (st.motion && (at - accentAt < st.motion.gap || at - Math.max(snd.lift, snd.back) < 850)) return null;
        let word = null, latest = -Infinity;
        for (const it of st.items) {
          if (it.t > t - 120 || it.t < latest || it.end <= t || !look(st, it, t)) continue;
          word = it.word; latest = it.t;
        }
        st.lastBeat = at;
        if (word == null || st.motion && (t - latest < 220 && st.S.energy === "loud" ||
          st.name === "kinetic" && st.extra.steps.some(s => s.t <= t && t - s.t < 210))) return null;
        accentAt = at;
        const strength = beatOf(st.S, st.beatK) * (0.45 + 0.55 * clamp01((d - 0.15) / 0.6)) * (st.motion?.beat ?? 1);
        p = st.pulse = { at, ms: t, word, strength, tone: null, age: 0, sampled: false };
      }
      p.age = now - p.at;
      if (!p.sampled && p.age >= 140) { p.tone = ear.toneAt(p.at); p.sampled = true; }
      return p;
    }

    // The grid supplies the impact. Its sound arrives later and shapes the recovery, never a second kick.
    function onBeat(a, it, st, p) {
      if (a.wash || a.hRelease || a.ghost || a.rain != null || a.out || a.burst > 0.05) return;
      const age = p.age, power = Math.min(1, p.strength);
      if (age < 0) {
        a.sc = (a.sc ?? 1) * (1 - 0.022 * power * Math.pow(clamp01(1 + age / 110), 2));
        return;
      }
      const env = age < 90 ? age / 90 : clamp01(1 - (age - 90) / 650);
      const k = env * power, impact = Math.pow(clamp01(1 - age / 310), 2);
      const kick = Math.min(beatMost(st.S, st.beatK), 0.03 * p.strength * (1 + 1.5 * (a.held || 0)));
      const detail = power * Math.sin(Math.PI * clamp01((age - 140) / 270));
      const squash = st.name === "sticker" || st.name === "kinetic" || st.name === "ribbon";
      a.sc = (a.sc ?? 1) * (1 + kick * impact);
      if (squash) a.beatY = 1 - 1.6 * kick * impact;
      if (p.tone === "low") a.beatY = (a.beatY ?? 1) - 0.045 * detail;
      if (p.tone === "mid") a.hBold = Math.max(a.hBold || 0, it.px * (st.name === "kinetic" ? 0.009 : 0.018) * detail);
      if (p.tone === "high") a.shine = detail;
      switch (st.name) {
        case "split": a.seam = Math.max(a.seam, it.px * 0.085 * impact * power); break;
        case "afterburn": a.trail = Math.max(a.trail, 0.3 * impact * power); break;
        case "credits": a.glow ||= "tint"; a.hGlow = Math.max(a.hGlow || 1, 1 + k); break;
        case "parallax": a.dx += it.depth * it.px * 0.13 * k; break;
        case "vhs": a.tear = Math.max(a.tear, 0.23 * k); break;
        case "elastic": a.sc *= 1 + 0.085 * k; a.beatY *= 1 - 0.19 * k; break;
        case "soundwave": a.amplitude += 0.19 * k; break;
        case "manga": a.rays = Math.max(a.rays, k); break;
        case "scrawl": case "ransom": a.jolt = Math.max(a.jolt || 0, k); break;
        case "slash": a.gap = Math.max(a.gap, 0.14 * k); break;
        case "stardust": a.scatter += 0.22 * k; a.dust = Math.max(a.dust, k); break;
        case "gravity": a.dy -= it.px * 0.15 * k; break;
        case "tunnel": a.dy += it.px * 0.09 * k; break;
        case "magnet": a.dx -= it.rx * k * 0.12; a.dy -= it.ry * k * 0.12; break;
        case "mosaic": a.open *= 1 - 0.06 * impact * power; break;
        case "glitch": a.split = Math.max(a.split || 0, it.px * 0.065 * impact * power); break;
        case "neon": a.hGlow = Math.max(a.hGlow || 1, 1 + 0.42 * k); break;
        case "tracking": a.spread *= 1 - 0.22 * k; break;
        case "echo": if (it.echo) a.dy = (a.dy || 0) + it.echo * it.px * 0.065 * k; break;
        case "western": a.press = 0.045 * k; break;
        case "drip": a.drip = 1 + 0.10 * k; break;
        case "wide": a.split = Math.max(a.split || 0, it.px * 0.035 * k); break;
        case "orbit": a.dx += it.spin * it.px * 0.055 * k; break;
        case "typewriter": case "headline": a.dy = (a.dy || 0) + it.px * 0.045 * impact * power; break;
        case "marker": case "karaoke": case "vertical": a.shine = Math.max(a.shine || 0, k); break;
        default:
          if (squash || st.S.beatHollow === false) break;
          switch (st.motion?.treatment) {
            case "fade": case "drift": a.shine = k; break;
            case "bounce": a.dy = (a.dy || 0) - it.px * 0.055 * k; break;
            case "press": a.hBold = Math.max(a.hBold || 0, it.px * 0.014 * k); break;
            case "slam": a.beatY = 1 - kick * impact; break;
            case "snap": a.beatHollow = 0.55 * k * clamp01(1 - age / 325); break;
            default: a.beatHollow = 0.62 * k;
          }
      }
      // A returning chorus trades the hollow for a short rule. At the peak it opens from the centre
      // to the full word. Painted backgrounds and curved text keep their own geometry.
      if (st.reprise && !it.mk?.aside) {
        a.beatHollow = 0;
        if (st.S.paint || st.name === "vertical") a.shine = Math.max(a.shine || 0, k * (st.reprise === 2 ? 1 : 0.55));
        else {
          a.rule = (st.reprise === 2 ? 1 : 0.55) * easeOut(age / 210);
          a.ruleAlpha = k;
        }
      }
    }
    // The word's letters only, drawn as its style places them (bent round orbit's arc, spaced by tracking, typed so
    // far by typewriter, squeezed by sticker, in shatter's pieces): every text the style's paint would fill or stroke
    // goes to draw(text, x, y) instead, and its other fills (a band, a backing, drips, sparks) are left out.
    const C2D = CanvasRenderingContext2D.prototype;
    function lettersOnly(ctx, st, it, a, color, draw) {
      ctx.save();
      if (!st.S.paint) draw(it.text, 0, 0);
      else {
        const no = () => {};
        ctx.fillText = ctx.strokeText = (t, x, y) => draw(t, x, y);
        ctx.fill = ctx.fillRect = ctx.drawImage = no;
        try { st.S.paint(ctx, it, { ...a, beatHollow: 0, ghost: 0 }, color, st); }
        finally { delete ctx.fillText; delete ctx.strokeText; delete ctx.fill; delete ctx.fillRect; delete ctx.drawImage; }
      }
      ctx.restore();
    }
    // One word, its look worked out, at its place (it.cx, it.cy) in the current transform.
    function paintItem(ctx, st, it, a, ms, snd) {
      const sc = a.sc ?? 1;
      ctx.save();
      ctx.globalAlpha = clamp01(a.alpha ?? 1);
      ctx.translate(it.cx + (a.dx || 0), it.cy + (a.dy || 0)); ctx.rotate(it.rot + (a.rot || 0)); ctx.scale(sc, sc * (a.beatY ?? 1));
      ctx.font = fontOf(it.px, it.font, it.weight ?? st.weight);
      ctx.textBaseline = "middle"; ctx.textAlign = "center";
      ctx.shadowColor = "rgba(0,0,0,0.45)"; ctx.shadowBlur = it.px * 0.12; ctx.shadowOffsetY = it.px * 0.04;
      const role = a.color ?? it.color;
      let color = colorOf(st, role);
      // Plain words (the line's own colours, or white ones) come in in the tint and turn white; keyword colours,
      // marks and colourless keywords (keep) don't. a.plain tells a style's paint which it has.
      a.plain = !a.kwColor && !a.keep && (role === "main" || role === "accent" || role === "flash" || (isHex(color) && whitish(color)));
      if (a.plain) {
        // A word shown alone until the next (one-word styles) turns white in half its time, so they settle too.
        // A held word keeps the full tint until the hold ends, then settles like the line's main word.
        const h = it.hold, age = ms - (h ? it.holdEnd ?? h.end : it.t), accent = !!h || role === "accent" || it.color === "accent";
        const dur = Math.min(accent ? SETTLE : FADE, it.end && !h ? Math.max(180, (it.end - it.t) * 0.5) : Infinity);
        color = ms < it.t ? WHITE : age < 0 ? st.colors.accent : mixHex(accent ? st.colors.accent : st.colors.flash, WHITE, easeOut(age / dur));
        if (snd.loud > 0.01 && ms >= it.t) {
          // Loud: up to 30% of the tint in the white (no glow: a tint glow behind the words was taken out).
          color = mixHex(color, st.colors.accent, 0.3 * snd.loud);
        }
      }
      if (a.wash && isHex(color)) color = mixHex(color, a.wash.color, a.wash.k); // a keyword switching: its colour on the line
      // Held: lighter while held, a white flash as it lets go.
      if (a.hLight && isHex(color)) color = mixHex(color, WHITE, a.hLight);
      if (a.hRelease && isHex(color)) color = mixHex(color, WHITE, 0.7 * a.hRelease);
      if (a.shine && isHex(color)) color = mixHex(color, st.colors.accent, 0.55 * a.shine);
      if (a.rule) {
        ctx.save();
        ctx.globalAlpha *= a.ruleAlpha;
        ctx.fillStyle = st.colors.accent;
        ctx.shadowColor = "transparent";
        const w = it.w * a.rule;
        ctx.fillRect(-w / 2, it.ink[3] + it.px * 0.035, w, it.px * 0.032);
        ctx.restore();
      }
      if (a.glow) { // soft: the colour at half strength, close to the letters (wider and stronger for a held word)
        const g = a.glow === true ? color : a.glow === "tint" ? st.colors.accent : a.glow, m = /^#([0-9a-f]{6})$/i.exec(g);
        const k = a.hGlow || 1, al = Math.min(0.6, 0.45 * Math.sqrt(k));
        ctx.shadowColor = m ? `rgba(${parseInt(m[1].slice(0, 2), 16)},${parseInt(m[1].slice(2, 4), 16)},${parseInt(m[1].slice(4), 16)},${al.toFixed(2)})` : g;
        ctx.shadowBlur = it.px * 0.2 * k; ctx.shadowOffsetY = 0;
        // for a style that draws the glow itself (ribbon: not the line's brief glow as a keyword switches, which would
        // colour the whole band)
        if (!a.washGlow) a.glowShadow = { full: m ? `#${m[1]}` : g, blur: ctx.shadowBlur };
      }
      // A glow in a style that sets its own shadow (typewriter, ribbon, sticker, western, tracking, wide): drawn
      // first, the letters in the glow's shadow, and the style paints over them.
      if (a.glow && st.S.ownShadow) {
        const g = ctx.globalAlpha;
        lettersOnly(ctx, st, it, a, color, (t, x, y) => { ctx.globalAlpha = g; ctx.fillStyle = isHex(color) ? color : st.colors.main; C2D.fillText.call(ctx, t, x, y); });
        ctx.shadowColor = "rgba(0,0,0,0.45)"; ctx.shadowBlur = it.px * 0.12; ctx.shadowOffsetY = it.px * 0.04;
      }
      if (a.ghost) { // a keyword's glitch: cyan and magenta copies either side, of the letters as the style draws them
        const g = ctx.globalAlpha;
        for (const [dx, col] of [[-a.ghost, "#00E5FF"], [a.ghost, "#FF2BD6"]]) {
          ctx.save(); ctx.translate(dx, 0);
          lettersOnly(ctx, st, it, a, color, (t, x, y) => { ctx.globalAlpha = g * 0.85; ctx.fillStyle = col; C2D.fillText.call(ctx, t, x, y); });
          ctx.restore();
        }
      }
      // The beat: the word (all the style draws) fades by `hol` and its outline shows in its colour.
      const hol = a.beatHollow > 0.02 && st.S.beatHollow !== false ? a.beatHollow : 0, g0 = ctx.globalAlpha, f0 = ctx.font;
      if (hol) ctx.globalAlpha = g0 * (1 - hol);
      if (st.S.paint) st.S.paint(ctx, it, a, color, st, snd);
      else { heavy(ctx, a, color, it.text); ctx.fillStyle = color; ctx.fillText(it.text, 0, 0); }
      if (hol) {
        ctx.font = f0; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        const sc = isHex(color) ? color : st.colors.main;
        lettersOnly(ctx, st, it, a, color, (t, x, y) => {
          ctx.globalAlpha = g0 * Math.min(1, hol * 1.6); ctx.filter = "none"; ctx.shadowColor = "transparent";
          ctx.lineWidth = it.px * 0.045; ctx.lineJoin = "round"; ctx.strokeStyle = sc; C2D.strokeText.call(ctx, t, x, y);
        });
        ctx.globalAlpha = g0;
      }
      if (it.gl && !(a.wiped >= 1)) { ctx.save(); ctx.globalAlpha *= 1 - (a.wiped || 0); paintGloss(ctx, st, it, color); ctx.restore(); } // (wiped off with its word: Chalk)
      if (a.hSpark != null) { // a loud style's held word letting go: a ring of sparks flying out from it
        const [l, t, r, b] = it.ink, d = easeOut(a.hSpark), n = 12, cx = (l + r) / 2, cy = (t + b) / 2;
        ctx.shadowColor = "transparent"; ctx.fillStyle = color;
        ctx.globalAlpha = clamp01(a.alpha ?? 1) * (1 - a.hSpark);
        for (let i = 0; i < n; i++) {
          const ang = (i + 0.5 * (i % 2)) / n * Math.PI * 2 + (it.word || 0) * 0.7, rx = (r - l) / 2 + it.px * 0.4 * d, ry = (b - t) / 2 + it.px * 0.4 * d;
          ctx.beginPath(); ctx.arc(cx + Math.cos(ang) * rx, cy + Math.sin(ang) * ry, it.px * 0.045 * (1 - 0.6 * d), 0, Math.PI * 2); ctx.fill();
        }
      }
      if (a.rain != null) { // a keyword's rain: thin drops falling from under the letters, each on its own beat
        const [l, , r, b] = it.ink, n = Math.max(3, Math.round((r - l) / (it.px * 0.28)));
        ctx.shadowColor = "transparent"; ctx.fillStyle = color;
        for (let i = 0; i < n; i++) {
          const ph = ((a.rain + i * 337 + (it.word || 0) * 151) % 950) / 950;
          ctx.globalAlpha = clamp01(a.alpha ?? 1) * 0.85 * (1 - ph) * Math.min(1, a.rain / 300);
          const dx = l + (r - l) * (i + 0.5) / n + it.px * 0.04 * Math.sin(i * 2.3);
          const y = b + it.px * (0.04 + ph * 0.75), w = it.px * 0.06, h = it.px * 0.22;
          ctx.beginPath(); ctx.moveTo(dx, y); ctx.quadraticCurveTo(dx + w, y + h * 0.75, dx, y + h); ctx.quadraticCurveTo(dx - w, y + h * 0.75, dx, y); ctx.fill(); // a drop
        }
      }
      ctx.restore();
    }

    // A music break, worked out as it plays (as the beat is heard), from its start (decided once, with music playing;
    // otherwise the line stays as it is). The line stays where it is; on the music's strong beats its words (or rows,
    // for a style that leaves by rows) leave one at a time in a shuffled order, each style its own way, until half
    // are gone; then ("words", the default) each move brings back the word that left first, in its place
    // with its style's entrance, as another leaves, so the line keeps changing; a one-word line goes and comes back.
    // 2 beats before the singing is back, what is left leaves, so the next line lands on a clean area.
    // When: with the beat found, on every beat (every other one in a calm song; a once-a-bar pace felt like it missed
    // beats, the words changing on every 3rd or 4th); without, a hit three times the usual onset or more, 900 ms apart
    // (any 2.4 s).
    function breakAt(st, ms, snd) {
      const br = st.brk;
      if (!br.state) {
        if (!snd.playing || ms >= br.be) return null;
        const sx = { ...st, t1: Math.max(st.t1, br.be) }; // the style's own leaving waits for the break's end
        const rnd = random(hash(`${st.t0}\0${br.bs}\0${st.name}`));
        const shown = st.items.filter(it => { const a = look(sx, it, br.bs); return a && (a.alpha ?? 1) > 0.05; });
        const groups = st.S.leaveRows ? [...new Set(shown.map(it => it.row))].map(r => shown.filter(it => it.row === r)) : byWord(shown);
        for (let i = groups.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [groups[i], groups[j]] = [groups[j], groups[i]]; }
        // A calm song (drive under 0.45) moves every other bar, and its words fade where they are rather than leave
        // the style's own way; a ballad (under 0.15) keeps the line until the singing is near, then fades it.
        const d = breakDrive(snd);
        br.state = { from: ms, kind: d < 0.45 ? "fade" : br.kind, pace: d < 0.15 ? 0 : d < 0.45 ? 2 : 1, bars: 0, st: sx, rnd, order: groups, on: groups.slice(), off: [], ev: new Map(), ln: null, lastAt: -Infinity, done: false, back: null, moves: 0, cur: new Map() };
      }
      const B = br.state;
      if (B.done) return B;
      const per = snd.per || 0, step = per || 700, nowP = performance.now();
      // an item leaves as it is drawn now (itself, or the copy that came back); one coming back is a copy from then
      const mark = (g, t, out) => {
        for (const it of g) {
          const e = { t, out };
          if (out) e.base = B.cur.get(it) || it;
          else B.cur.set(it, e.again = { ...it, t, end: it.end != null ? br.be : it.end, hold: null, holdEnd: null });
          (B.ev.get(it) || B.ev.set(it, []).get(it)).push(e);
        }
      };
      // A move: words (rows) leave one at a time (two, 220 ms apart, in a block of more than 8) until half have gone;
      // then ("Leave and come back") on each move the word that left first comes back in its place and, a third of a
      // beat later (260 ms at most), another leaves. Near the end what is left goes, 120 ms apart at most.
      const act = t => {
        B.lastAt = t; B.moves++; B.back = null;
        if (t >= br.be - 2 * step) {
          const gap = Math.min(120, 1.5 * step / Math.max(1, B.on.length));
          B.on.forEach((g, k) => mark(g, t + gap * k, true));
          B.off.push(...B.on); B.on = []; B.done = true; return;
        }
        const total = B.order.length, half = Math.ceil(total / 2);
        const leave = (n, t0) => {
          const pick = B.on.filter(g => g !== B.back); // not the one just back
          for (let k = 0; k < Math.min(n, pick.length); k++) {
            const g = pick.splice(Math.floor(B.rnd() * pick.length), 1)[0];
            mark(g, t0 + Math.min(220, step * 0.4) * k, true); B.on.splice(B.on.indexOf(g), 1); B.off.push(g);
          }
        };
        if (BRK === 1 || B.off.length < half) { leave(Math.min(total > 8 ? 2 : 1, BRK === 1 ? total : half - B.off.length), t); return; }
        const g = B.off.shift(); mark(g, t, false); B.on.push(g); B.back = g;
        leave(1, t + Math.min(260, step / 3));
      };
      if (per) {
        // Each beat as it comes round (beats missed in a slow frame are skipped, not caught up on); a beat grid found
        // anew starts over.
        const cn = snd.n;
        if (B.ln == null || cn < B.ln - 2 || cn > B.ln + 8) B.ln = cn; // (a count a beat back as the tempo settles: wait)
        while (!B.done && B.ln < cn) {
          B.ln++;
          const t = ms + (snd.ph + B.ln * per - nowP);
          if (B.ln !== cn || t < br.bs + 200) continue;
          if (t >= br.be - 2 * step) act(t);
          else if (B.pace && B.bars++ % B.pace === 0) act(t);
        }
      } else if (ms >= br.bs + 200) {
        const since = ms - Math.max(B.lastAt, br.bs);
        if (ms >= br.be - 2 * step) act(ms); // the end: all that is left goes
        else if (B.pace && (since >= 900 * B.pace && ear.hit(nowP - 120, nowP) >= 3 || since >= 2400 * B.pace)) act(ms - 60);
      }
      return B;
    }
    // What a break last did to an item by `ms`: { t, out, base } (leaving from t, as drawn: base) or { t, again } (back
    // from t, as `again`).
    function lastEvent(B, it, ms) {
      const evs = B.ev.get(it);
      if (!evs) return null;
      let e = null;
      for (const x of evs) if (x.t <= ms) e = x;
      return e;
    }

    return {
      draw, shownBlock, drawPast,
      // The sound as the renderer hears it, for tests: { loud } now, and the listener's state.
      sound: () => ear && { ...ear.at(performance.now()), ...ear.debug() },
      // The line playing's layout, for tests: { style, pace, t0, t1, times: [t...], held: [[text, ms held]...], reach: [x, y], fit, center }.
      info(W, H) {
        const st = currentShown(W, H);
        return st && { style: st.name, pace, t0: st.t0, t1: st.t1, times: st.items.map(it => it.t), held: st.items.filter(it => it.hold).map(it => [it.text, it.hold.end - it.hold.t]), reach: st.reach, fit: st.fit, center: [W / 2 + st.jx, (H - (st.room || 0)) / 2 + st.jy], sub: st.sub ? { px: st.sub.px, rows: st.sub.rows, room: st.sub.room } : null,
          brk: st.brk && { bs: st.brk.bs, be: st.brk.be, kind: st.brk.kind, on: !!st.brk.state, off: st.brk.state ? st.brk.state.off.length : 0, moves: st.brk.state ? st.brk.state.moves : 0 } };
      },
      // The line playing's words and glosses where they are now, for tests: { words: [{ word, text, ink: [x0, y0,
      // x1, y1], gl: [...] or null }] } in the block's own frame (before its tilt and fit).
      glosses(W, H, rest) {
        const st = currentShown(W, H);
        if (!st) return null;
        const ms = nowMs(), words = [];
        const boxOf = (it, a, [l, t, r, b]) => {
          const rot = it.rot + (a.rot || 0), c = Math.cos(rot), s = Math.sin(rot), sc = a.sc ?? 1, X = it.cx + (a.dx || 0), Y = it.cy + (a.dy || 0);
          const pts = [[l, t], [r, t], [l, b], [r, b]].map(([u, v]) => [X + (u * c - v * s) * sc, Y + (u * s + v * c) * sc]);
          return [Math.min(...pts.map(q => q[0])), Math.min(...pts.map(q => q[1])), Math.max(...pts.map(q => q[0])), Math.max(...pts.map(q => q[1]))];
        };
        for (const it of st.items) {
          const a = rest ? {} : look(st, it, ms);
          if (!a || (a.alpha ?? 1) < 0.05) continue;
          const f = it.gl && glossFit(it.gl), g = it.gl;
          words.push({ word: it.word, text: it.text, ink: boxOf(it, a, it.ink), gl: f ? boxOf(it, a, [g.x - f.w / 2, g.y - g.px * 0.55, g.x + f.w / 2, g.y + g.px * 0.55]) : null });
        }
        return { style: st.name, glossed: !!st.glossed, words };
      },
      // The song's plan, for tests: its hook and blocks { from, to, n, style, ref }, and every line's words as drawn.
      plan() {
        const song = getSong();
        if (!song || !Array.isArray(song.lines) || !song.lines.length) return null;
        const P = planOf(song);
        return { hook: P.hook, profile: P.profile, chunks: P.chunks.map(({ from, to, n, style, ref, t, dur, hook, role, grow, duet, second }) => ({ from, to, n, style, ref, t, dur, hook, role, grow, duet, second, side: hasSide(P.toks.slice(from, to)), hookRun: !!hookRun(P.toks.slice(from, to)) })), words: P.toks.map(ts => ts.map(t => t.w)), marks: P.toks };
      },
    };
  }

  // Styles made for the beat: in an area's automatic mix (all styles) only with the Beat on (renderer); the text editor
  // marks them (info().beatStyles).
  const BEAT_STYLES = new Set(["kinetic", "split", "negative", "afterburn", "mosaic", "magnet", "manga", "slash", "stardust", "gravity", "tunnel", "credits", "parallax", "vhs", "elastic", "soundwave"]);
  window.LaioLyrics = { beatStyles: [...BEAT_STYLES], renderer, styles, lineAt, SAFE, setKeywords, keywordOf, EFFECTS, toksOf, listenerOf, shapeOf, THEMES, soundOf, soundLean, soundKeyOf, setPersonality, personalityStatus, glossWanted, setGloss };
})();
