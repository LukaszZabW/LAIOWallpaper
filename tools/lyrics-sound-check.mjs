// Checks the sound memory of lyricsengine.js in node (and the moments it hears: cut-outs, hard hits, lifts, the line
// change on the beat): a made-up sound played into the listener for a whole song is
// remembered as the song's character, and from its second play it changes the song's cast.
//   node tools/lyrics-sound-check.mjs
// The sounds are made up (a 120 BPM kick over a steady bed; a sparse, swelling one), as are the songs. The
// thresholds are untested on real songs: see docs/lyrics-styles.md.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const here = fileURLToPath(new URL(".", import.meta.url));
const mem = new Map();
globalThis.window = { localStorage: { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) } };
globalThis.document = { createElement: () => ({ getContext: () => ({ measureText: s => ({ width: String(s).length * 10 }) }) }) };
globalThis.CanvasRenderingContext2D = function () {};
new Function(readFileSync(here + "../src/LAIOWallpaper.Host/web/lyricsengine.js", "utf8"))();
const { renderer, listenerOf, soundOf, soundKeyOf } = window.LaioLyrics;

// A song of made-up lines, one every 2.6 s from 12 s, with a chorus.
const C = ["we run into the night again", "under every falling star", "we run into the night again", "and the dark is where we are"];
const words = [["cold coffee on the window sill", "the radio is playing low", "a car is waiting down the hill", "i never told you so"], C,
  ["your jacket on the passenger seat", "the city humming in the street", "we count the lights to twenty three", "and nothing else is free"], C,
  ["and if the morning never comes", "i will hold the sound of drums", "a different song, a different key"], C, C, ["into the night"]].flat();
const songOf = title => ({ playing: true, title, artist: "Test Artist", sync: true, lines: words.map((w, i) => ({ t: 12000 + i * 5800, w })) });

// Plays `sound(t)` (bands 0..1 at song time t ms) into a fresh listener for the whole song, 25 sets of bands a second.
// Each play starts 10 minutes after the last (its wall clock, for the play's id); `same` replays the last start (the
// same play heard by a second monitor's page).
let seed = 1, wall0 = Date.now();
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
function play(song, sound, same = false, src = null) {
  if (!same) wall0 += 600000;
  const sp = { left: new Float32Array(64), right: new Float32Array(64), src }, get = () => sp, L = listenerOf(get);
  const end = song.lines[song.lines.length - 1].t, key = soundKeyOf(song);
  for (let t = 0; t <= end + 5000; t += 40) {
    const b = sound(t);
    for (let i = 0; i < 64; i++) sp.left[i] = sp.right[i] = Math.min(1, Math.max(0, b[i] + 0.01 * noise()));
    L.at(1e6 + t);
    L.song(key, t, end, 1e6 + t, wall0 + t);
  }
  return soundOf(key);
}
// Driving: a kick every 500 ms (bands 0-6) and a hat on the off-beat (bands 46-63) over a steady, full bed.
const driving = t => {
  const ph = (t % 500) / 500, kick = Math.exp(-ph * 9), hat = Math.exp(-(((t + 250) % 500) / 500) * 14);
  return Array.from({ length: 64 }, (_, i) => 0.3 + (i <= 6 ? 0.45 * kick + 0.15 : 0) + (i >= 46 ? 0.2 * hat : 0));
};
// Sparse: a quiet bed, a soft hit every 3.5 s (no steady beat), much louder in its second half.
const sparse = t => {
  const k = t < 70000 ? 0.12 : 0.4, hit = Math.exp(-((t % 3500) / 3500) * 12);
  return Array.from({ length: 64 }, (_, i) => (i < 40 ? k + 0.12 * hit : k * 0.4));
};

const a = songOf("Night Drive"), b = songOf("Quiet Room");
const plan = (s, audio) => renderer({ size: 56, audio }, () => s, () => 0).plan();
const first = plan(a, () => null).profile;
assert.equal(first.sound, null, "a first play has no sound memory");

const da = play(a, driving), db = play(b, sparse);
console.log("driving:", JSON.stringify(da));
console.log("sparse: ", JSON.stringify(db));
assert.ok(da && db, "a full play is remembered");
assert.equal(da.steady, 1, "a steady kick locks");
assert.ok(da.pulse >= 2, "a 120 BPM kick drives");
assert.equal(da.dynamics, 0, "a steady bed is flat");
assert.equal(db.pulse, 0, "no steady beat: no pulse");
assert.equal(db.dynamics, 2, "quiet, then loud: wide");
assert.equal(db.density, 0, "few hits: sparse");
assert.ok(!da.frozen, "one play is not frozen yet");

// The same play measured by a second monitor's page: not a second play.
const two = songOf("Two Screens");
play(two, driving);
assert.equal(play(two, driving, true).plays, 1, "one play heard on two monitors counts once");
// Played again the same way: frozen, and the look stays put from then on.
assert.ok(play(a, driving).frozen, "two plays that agree freeze it");
// A play that disagrees doesn't replace the first; two in a row that agree with each other do.
const c = songOf("Edge Case");
play(c, driving);
assert.equal(play(c, sparse).density, 2, "one play that disagrees: the first stays");
assert.equal(play(c, sparse).density, 0, "two that agree with each other: replaced");

// The host was asked to hear Spotify alone, but Spotify is quiet here (it plays on another device): the output's
// sound isn't the song's, and nothing is kept.
assert.equal(play(songOf("Elsewhere"), driving, false, "mixed"), null, "the output while Spotify alone was asked for: nothing kept");
assert.ok(play(songOf("Here"), driving, false, "spotify"), "Spotify's own sound: kept");

// Half a song, then 3 minutes of other sound while no song is reported (a pause, a video, a track without words),
// then another song: the half play isn't remembered, and the other sound isn't counted as the song's.
{
  const d = songOf("Cut Short"), sp = { left: new Float32Array(64), right: new Float32Array(64) }, L = listenerOf(() => sp);
  const end = d.lines[d.lines.length - 1].t, key = soundKeyOf(d);
  const put = b => { for (let i = 0; i < 64; i++) sp.left[i] = sp.right[i] = Math.min(1, Math.max(0, b[i] + 0.01 * noise())); };
  let t = 0;
  for (; t <= end / 2; t += 40) { put(driving(t)); L.at(1e7 + t); L.song(key, t, end, 1e7 + t); }
  for (const t0 = t; t < t0 + 180000; t += 40) { put(driving(t)); L.at(1e7 + t); }
  L.song(soundKeyOf(songOf("Next One")), 0, end, 1e7 + t);
  assert.equal(soundOf(key), null, "half a play and other sound: nothing remembered");
}

// The second play's plan: its sound is in the profile and leans the cast (sparse: hand and paper styles).
const sb = plan(b, () => null).profile;
console.log("sparse song, 2nd play:", sb.energy, JSON.stringify(sb.cast));
assert.ok(sb.sound && sb.sound.density === 0);
const hand = ["marker", "typewriter", "karaoke"];
assert.ok(Object.values(sb.cast).flat().some(n => hand.includes(n)), "a sparse song leans to hand styles");
assert.notEqual(JSON.stringify(sb.cast), JSON.stringify(plan(b).profile.cast), "with the sound the cast differs from without (no audio: no memory)");
// An area that doesn't hear the sound ignores the memory.
assert.equal(plan(b).profile.sound, null);

// Moments in the music (listenerOf: moments): made-up bands, 30 sets a second, into a fresh listener.
function moments(sound, ms) {
  const sp = { left: new Float32Array(64), right: new Float32Array(64) }, L = listenerOf(() => sp), ev = { cuts: [], backs: [], lifts: 0, hits: 0 };
  let last = null;
  for (let t = 0; t <= ms; t += 1000 / 30) {
    const b = sound(t);
    for (let i = 0; i < 64; i++) sp.left[i] = sp.right[i] = Math.min(1, Math.max(0, b[i] + 0.01 * noise()));
    const o = L.at(2e6 + t);
    if (last && o.cut && o.cut !== last.cut) ev.cuts.push(Math.round(t));
    if (last && o.back !== last.back) ev.backs.push(Math.round(t));
    if (last && o.lift !== last.lift) ev.lifts++;
    if (last && o.hitN !== last.hitN) ev.hits++;
    last = o;
  }
  return ev;
}
const bed = (t, k = 0.55) => Array.from({ length: 64 }, (_, i) => k + 0.05 * Math.sin(t / 97 + i));
// A full, steady sound that stops dead twice (20 dB, 560 and 390 ms; as at the end of a chorus): two cut-outs, each
// seen within 100 ms and over as the sound is back.
const stops = [[20000, 560], [21000, 390]];
const ev1 = moments(t => (stops.some(([a, l]) => t >= a && t < a + l) ? bed(t, 0.55 - 20 / 60) : bed(t)), 30000);
console.log("cut-outs:", JSON.stringify(ev1));
assert.equal(ev1.cuts.length, 2, "two cut-outs");
stops.forEach(([a, l], k) => {
  assert.ok(ev1.cuts[k] >= a && ev1.cuts[k] <= a + 100, "seen as the sound stops");
  assert.ok(ev1.backs[k] >= a + l && ev1.backs[k] <= a + l + 70, "over as it is back");
});
// Staccato chords (120 ms of a full sound every 500 ms, quiet between), a lone loud kick, a fade-out over 6 s: none.
const stacc = moments(t => bed(t, t % 500 < 120 ? 0.6 : 0.15), 30000);
const kick = moments(t => Array.from({ length: 64 }, (_, i) => (i < 20 ? 0.15 + 0.75 * Math.exp(-(t % 600) / 60) : 0.1)), 30000);
const fade = moments(t => bed(t, t < 20000 ? 0.55 : Math.max(0, 0.55 - (t - 20000) / 6000 * 0.55)), 30000);
console.log("staccato:", JSON.stringify(stacc.cuts), "kick:", JSON.stringify(kick.cuts), "fade:", JSON.stringify(fade.cuts));
assert.equal(stacc.cuts.length + kick.cuts.length + fade.cuts.length, 0, "staccato, a lone kick and a fade aren't cut-outs");
// Hard hits: the driving kick and its off-beat hat give one each (4 a second), a steady bed none.
const dh = moments(driving, 20000), sh = moments(t => bed(t), 20000);
console.log("hard hits in 20 s: driving", dh.hits, "steady", sh.hits);
assert.ok(dh.hits >= 70 && dh.hits <= 82, "a hard hit on each kick and hat");
assert.equal(sh.hits, 0, "a steady sound has no hard hits");
// A louder part landing (the bed 6 dB up, with a kick): one lift.
const lift = moments(t => (t < 15000 ? bed(t, 0.35) : bed(t, 0.45).map((v, i) => v + (i < 8 ? 0.4 * Math.exp(-(t - 15000) / 80) : 0))), 25000);
console.log("lifts:", lift.lifts);
assert.equal(lift.lifts, 1, "a louder part lands once");

// The line change on the beat waits for the line to be sung: a driving song whose lines' last words come late (2.7
// s into 3 s lines) never loses a word before it has been sung for 400 ms; lines sung early go on a beat before the
// next one.
{
  const P = new Proxy(function () {}, { get: (t, k) => (k === "measureText" ? s => ({ width: String(s).length * 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: String(s).length * 10 }) : k === Symbol.toPrimitive ? () => 0 : k === "fillText" ? () => { drawn++; } : P), set: () => true, apply: () => P });
  globalThis.CanvasRenderingContext2D.prototype = P;
  let drawn = 0, ms = 0;
  const lineOf = d => ({ w: "made up words here now", d });
  const late = [0, 600, 1200, 1900, 2700], early = [0, 250, 500, 750, 1000];
  for (const [d, name] of [[late, "late"], [early, "early"]]) {
    const song = { playing: true, title: "Beat " + name, artist: "Test Artist", sync: "LINE_SYNCED", words: "lrclib", lines: Array.from({ length: 30 }, (_, i) => ({ t: 12000 + i * 3000, ...lineOf(d) })) };
    const sp = { left: new Float32Array(64), right: new Float32Array(64) }, r = renderer({ size: 56, audio: () => sp }, () => song, () => ms);
    const realNow = performance.now, T0 = 3e6;
    let early0 = 0, gone = 0;
    try {
      for (let t = 0; t < 100000; t += 1000 / 60) {
        ms = t; performance.now = () => T0 + t;
        const b = driving(t); for (let i = 0; i < 64; i++) sp.left[i] = sp.right[i] = b[i];
        drawn = 0; r.draw(P, 1920, 1080);
        const into = (t - 12000) % 3000;
        if (t > 40000 && t < 99000 && drawn === 0) { if (into < d[4] + 400) early0++; else gone++; }
      }
    } finally { performance.now = realNow; }
    console.log(`lines sung ${name}: hidden before sung ${early0} frames, gone on the beat ${gone} frames`);
    assert.equal(early0, 0, "no line goes before it is sung");
    if (name === "early") assert.ok(gone > 0, "a line sung early goes on a beat before the next");
  }
}
console.log("all checks passed");
