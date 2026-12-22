// Checks the "shape" mix of lyricsengine.js (the song decides its look) on made-up songs of real shapes, in node:
//   node tools/lyrics-shape-check.mjs          (add -v to print every block)
// Made-up lyrics only, as everywhere in testing (docs/lyrics-styles.md).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const here = fileURLToPath(new URL(".", import.meta.url));
globalThis.window = {};
globalThis.document = { createElement: () => ({ getContext: () => ({ measureText: s => ({ width: String(s).length * 10 }) }) }) };
globalThis.CanvasRenderingContext2D = function () {};
new Function(readFileSync(here + "../src/LAIOWallpaper.Host/web/lyricsengine.js", "utf8"))();
const { renderer } = window.LaioLyrics;
const verbose = process.argv.includes("-v");

// Lines one after another, `gap` ms apart (a section's own gap where given), a 6 s pause between sections.
function song(title, sections, gap = 2600) {
  const lines = [];
  let t = 12000;
  for (const s of sections) {
    for (const w of s.lines) { lines.push({ t, w }); t += s.gap || gap; }
    t += 6000;
  }
  return { playing: true, title, artist: "Test Artist", sync: true, lines };
}
const plan = (s, o = {}) => renderer({ size: 56, ...o }, () => s, () => 0).plan();

const V = (...lines) => ({ lines });
const chorus = V("we run into the night again", "under every falling star", "we run into the night again", "and the dark is where we are");
const pop = song("Into The Night", [
  V("cold coffee on the window sill", "the radio is playing low", "a car is waiting down the hill", "i never told you so"),
  chorus,
  V("your jacket on the passenger seat", "the city humming in the street", "we count the lights to twenty three", "and nothing else is free"),
  chorus,
  V("and if the morning never comes", "i will hold the sound of drums", "a different song, a different key"),
  chorus,
  V("into the night", "into the night"),
]);
const W = "paper concrete window signal pocket ticket shadow engine morning silver corner number station letter".split(" ");
const bars = n => Array.from({ length: n }, (_, i) => `${W[i % 14]} on the ${W[(i * 5 + 3) % 14]} and the ${W[(i * 3 + 7) % 14]} in my ${W[(i * 11 + 1) % 14]} ${i}`);
const rap = song("Paper Trail", [V(...bars(16)), V(...bars(32).slice(16))], 1700);
const balladChorus = V("hold my heart a little longer", "love is all i ever knew");
const ballad = song("A Little Longer", [
  { lines: ["the evening settles on the lake", "and every word is slow"], gap: 5200 },
  { ...balladChorus, gap: 5200 },
  { lines: ["your letters folded in a drawer", "your name upon the door"], gap: 5200 },
  { ...balladChorus, gap: 5200 },
  { ...balladChorus, gap: 5200 },
]);
const shout = song("Hey Hey Go", [
  V("jump up now!", "hands up high!", "turn it up!", "we go go go!"),
  V("everybody move!", "jump up now!", "hands up high!", "turn it up!"),
  V("we go go go!", "everybody move!", "jump up now!", "hands up high!"),
], 1400);
const plain = song("Grocery List", [V("milk and bread and seven eggs", "a bag of rice for later", "the bus is late on mondays", "my shoes are by the door", "a letter came for you today", "i put it on the table")]);
const polish = song("Noc", [
  V("idziemy przez miasto", "noc jest bardzo cicha"),
  V("ta noc jest nasza", "pod niebem pełnym gwiazd"),
  V("ktoś śpiewa na rogu", "a my idziemy dalej"),
  V("ta noc jest nasza", "pod niebem pełnym gwiazd"),
]);

// A long rap verse with no pause in it: it still changes look now and then.
const nonstop = song("No Breaks", [V(...bars(60).map(l => l.replace(/\d+$/, "")).map((l, i) => `${i % 3 ? "and" : "so"} ${l} ${["again", "today", "for real", "right now"][i % 4]} ${i}`))], 1500);
const all = { pop, rap, ballad, shout, plain, polish, nonstop };
const casts = {};
for (const [name, s] of Object.entries(all)) {
  const P = plan(s), pr = P.profile;
  const styles = new Set(P.chunks.filter(c => c.n).map(c => c.style));
  casts[name] = JSON.stringify(pr.cast);
  console.log(`${name.padEnd(7)} ${pr.shaped ? "shaped" : "flat  "} ${pr.texture.energy.padEnd(4)} ${String(pr.texture.per).padStart(5)} ms/word  theme ${String(pr.theme).padEnd(5)} tint ${pr.tint}  ${styles.size} styles  cast ${casts[name]}`);
  if (verbose) for (const c of P.chunks) console.log(`   ${String(c.from).padStart(3)}-${String(c.to).padEnd(3)} ${String(c.role).padEnd(6)} ${c.style.padEnd(10)} ${s.lines[c.from].w}`);
  // (a guest style, Rebus, comes on top of the cast now and then)
  const cast = [...styles].filter(n => !window.LaioLyrics.styles[n].guest);
  assert.ok(cast.length <= 9, `${name}: a cast of its own (got ${cast.length})`);
  assert.deepEqual(plan(s).chunks.map(c => c.style), P.chunks.map(c => c.style), `${name}: the same song always looks the same`);
}

// Pop: verse, chorus, verse, chorus, bridge, peak, outro.
const P = plan(pop), roleOf = i => P.chunks.find(c => c.from <= i && i < c.to).role;
assert.equal(P.profile.shaped, true);
assert.deepEqual([0, 4, 8, 12, 16, 19, 23].map(roleOf), ["verse", "chorus", "verse", "chorus", "bridge", "peak", "outro"]);
assert.equal(P.profile.theme, "night");
const chorusStyles = new Set(P.chunks.filter(c => c.role === "chorus" || c.role === "peak").map(c => c.style));
const verseStyles = new Set(P.chunks.filter(c => c.role === "verse").map(c => c.style));
assert.ok([...chorusStyles].every(s => !verseStyles.has(s)), "the chorus looks unlike the verses");
assert.equal(plan(rap).profile.shaped, false, "no repeats: no chorus");
assert.equal(plan(ballad).profile.texture.energy, "calm");
assert.equal(plan(shout).profile.texture.energy, "loud");
assert.equal(plan(polish).profile.theme, "night");
assert.equal(plan(plain).profile.theme, null);
assert.ok(new Set(plan(nonstop).chunks.filter(c => c.n).map(c => c.style)).size >= 2, "a long song without pauses still changes");
assert.ok(new Set(Object.values(casts)).size >= 5, "songs get casts of their own");

// The old mixes stay as they were: every line a new style (never twice in a row), or one per song.
const line = plan(pop, { mix: "line" }).chunks.filter(c => c.n).map(c => c.style);
assert.ok(line.every((s, i) => !i || s !== line[i - 1]) && !plan(pop, { mix: "line" }).profile);
assert.equal(new Set(plan(pop, { mix: "song" }).chunks.filter(c => c.n).map(c => c.style)).size, 1);
// An area's own styles: the cast keeps to them.
const own = ["classic", "neon", "giant"];
assert.ok(plan(pop, { styles: own }).chunks.filter(c => c.n).every(c => own.includes(c.style)));
// An area's own colours: the tint is one of them (of the two nearest the theme's hue).
assert.ok(["#FF8800", "#3355FF"].includes(plan(pop, { colors: ["#FF8800", "#3355FF", "#22CC88"] }).profile.tint));
assert.equal(plan(pop, { colors: ["#3355FF"] }).profile.tint, "#3355FF");
// The first row lifts and recedes when the next one arrives. No sound is needed for the typography.
const kinetic = window.LaioLyrics.styles.kinetic;
const layout = kinetic.layout({
  words: ["WE", "FOLD", "PAPER", "PLANETS"], marks: [{}, {}, {}, {}], times: [0, 500, 1000, 1500],
  base: 100, t0: 0, t1: 2100,
  placeRows: rows => rows.map((r, i) => ({ word: i, cy: i * 100, cx: 0, t: i * 500, px: r.f * 100 })),
});
const frame = (i, ms) => kinetic.animate(layout.items[i], ms, { extra: layout });
assert.equal(frame(1, 490), null);
assert.ok(frame(0, 750).dy < frame(0, 490).dy && frame(0, 750).sc < frame(0, 490).sc);
assert.equal(frame(3, 1800).sc, 1);
assert.equal(layout.items[3].color, "accent");
assert.deepEqual(plan(pop, { audio: () => null, beat: "off" }).chunks, plan(pop).chunks);
// With the Beat on the cast doesn't depend on whether music is heard yet (a plan made in a song's first silence and
// again as its cover's tints come must agree).
const loud = { left: new Float32Array(64).fill(0.5), right: new Float32Array(64).fill(0.5) }, hear = () => loud;
{ const now = performance.now; let t = 0; performance.now = () => t;
  try { const r = renderer({ size: 56, audio: hear }, () => pop, () => 0); for (; t < 3000; t += 33) r.sound(); assert.ok(r.sound().playing, "it hears the music"); }
  finally { performance.now = now; } }
for (let i = 0; i < 12; i++) {
  const s = { ...pop, title: `${pop.title} ${i}` };
  assert.deepEqual(plan(s, { audio: () => null }).chunks.map(c => c.style), plan(s, { audio: hear }).chunks.map(c => c.style), "heard or not, the same styles");
}
// The chorus grows each time it comes back, up to 1 at the last; nothing else does.
{
  const ch = plan(pop).chunks, g = ch.filter(c => c.grow != null);
  assert.deepEqual([...new Set(g.map(c => c.grow))], [0, 0.5, 1], "three choruses: 0, 0.5, 1");
  assert.ok(g.every(c => c.role === "chorus" || c.role === "peak"), "only the chorus grows");
  assert.ok(plan(plain).chunks.every(c => c.grow == null), "no chorus, no growth");
}
// Duets: a second singer's words in brackets are a voice of their own; ad-libs, or brackets once, aren't.
{
  const duet = song("Two Of Us", [V("i waited by the paper window", "(you never even called my name)", "so tell me where the station is (anywhere you are tonight)", "i know you do (oh yeah yeah)")]);
  const ch = plan(duet).chunks;
  assert.deepEqual(ch.map(c => c.duet ?? null), [null, "all", "both", null]);
  assert.ok(ch[2].second && ch[2].second !== ch[2].style, "the second voice has a style of its own");
  const adlib = song("Oh Yeah", [V("i waited by the window (oh oh oh)", "the paper on the floor (yeah yeah yeah)", "a ticket in my pocket (na na na na)")]);
  const once = song("Once", [V("i waited by the paper window (you never called my name)", "the letter on the floor", "a ticket in my pocket")]);
  for (const s of [adlib, once, pop]) assert.ok(plan(s).chunks.every(c => !c.duet), s.title);
}
// Personality affects both the automatic cast and the motion of explicitly pinned styles.
const { styles, setPersonality } = window.LaioLyrics;
const favourites = { manga: "impact", slash: "raw", stardust: "dream", tunnel: "cinematic", gravity: "playful",
  credits: "intimate", parallax: "cinematic", vhs: "raw", elastic: "playful", soundwave: "electric" };
const sample = { words: ["RISE", "ABOVE"], times: [0, 500], t0: 0, t1: 1200, base: 100,
  rnd: () => 0.3, rowsOf: () => [{ from: 0, to: 2 }],
  placeRows: () => [0, 1].map(word => ({ word, px: 100, row: 0, cx: word ? 100 : -100, cy: 0 })) };
for (const [name, mode] of Object.entries(favourites)) {
  setPersonality({ mode, influence: 100 });
  assert.equal(plan(pop, { audio: hear }).profile.personality.lean[name], 1, name);
  assert.ok(plan(pop, { styles: [name], beat: "off" }).chunks.every(c => !c.n || c.style === name));
  const S = styles[name], items = S.layout(sample).items;
  const at = (ms, beat, i = 0) => S.animate({ ...items[i], t: sample.times[i] }, ms, { t0: 0, t1: sample.t1, motion: { beat } });
  assert.equal(at(-1, 1), null);
  assert.notDeepEqual(at(65, 0.22), at(65, 1), name);
  for (const v of Object.values(at(65, 1))) if (typeof v === "number") assert.ok(Number.isFinite(v), name);
  assert.deepEqual(at(65, 1), at(65, 1), name);
  if (S.kind === "word") assert.equal(at(500, 1), null);
  if (name === "tunnel") assert.ok(at(300, 1, 1).distant && at(300, 1, 1).sc < at(500, 1, 1).sc);
  if (name === "gravity") assert.ok(at(240, 1).dy < at(160, 1).dy && at(480, 1).dy === 0);
  if (name === "stardust") assert.ok(at(1180, 1).scatter > at(650, 1).scatter);
  if (name === "elastic") assert.ok(at(0, 1).sc < 1 && at(90, 1).sc > 1);
  if (name === "credits") assert.ok(at(800, 1).dy < at(300, 1).dy);
}
setPersonality({ mode: "auto" });
// The text editor's style groups: every style in exactly one, each with a label and a line saying what it does; the
// beat styles it marks are styles.
{
  const src = readFileSync(here + "../src/LAIOWallpaper.Host/web/menu/textzones.js", "utf8");
  const TZ = new Function(src + "\nreturn TextZones;")();
  const grouped = TZ._groups.flatMap(([, names]) => names), all = Object.keys(styles);
  assert.equal(new Set(grouped).size, grouped.length, "a style in two groups");
  assert.deepEqual([...grouped].sort(), [...all].sort(), "the groups and the styles differ");
  for (const n of all) { assert.ok(TZ._labels[n], `no label: ${n}`); assert.ok(TZ._info[n], `no description: ${n}`); }
  for (const n of window.LaioLyrics.beatStyles) assert.ok(styles[n], `beat style ${n} isn't a style`);
}
console.log("all checks passed");
